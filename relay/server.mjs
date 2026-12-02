// The OpenColumns relay: writes wire stories and endings for a game with a language model on
// OpenRouter (any OpenAI-compatible API), checks them strictly against the game's own story shape,
// and hands them to the game in the browser; and keeps a small store of days' wires for games
// played online. The game is a folder (GAME_DIR): the relay reads its game.toml and params.toml
// for the world, the prompts' voice ([relay]) and the story rules.
//
//   POST /wire        a compact game state -> { stories: [8-12 stories in the bank's shape] }
//   POST /local       the same and { regions } -> { stories: [one story from each, with its region] }
//   POST /ending      a game's summary     -> { title, paragraphs }
//   POST /store       a day's wire for an online game (checked) -> { key: its SHA-256 }
//   GET  /wire/<key>  that wire, as stored
//   GET  /healthz     -> { ok, model, key, store, ... }
//
// Without a model key the relay only stores and serves: /wire, /local and /ending answer 503
// (or from the cache of answers, if a key once filled it).
// Only the game's own origins may call it; each IP and the whole service have rate limits, so the
// model costs stay bounded; answers are cached by a hash of the request, stored wires on disk by
// the hash of their text. Configured by environment (see configFromEnv below and the
// documentation). Never logs the key or players' requests.
import http from 'node:http';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import OpenAI from 'openai';
import { loadGameDir } from '../src/node.js';
import { writer, parseJson, requests } from '../src/generate.js';

export { parseJson, requests };

export const DEFAULT_ORIGINS = 'https://ingmmo.com,https://*.builds.wavedashcdn.com,https://*.itch.zone,http://localhost,http://127.0.0.1';

/** The configuration from the environment. */
export function configFromEnv(env = process.env) {
  const num = (k, d) => (env[k] !== undefined && env[k] !== '' && Number.isFinite(Number(env[k])) ? Number(env[k]) : d);
  let key = env.OPENROUTER_API_KEY || '';
  const secret = env.OPENROUTER_KEY_FILE || '/run/secrets/openrouter_key';
  if (existsSync(secret)) key = readFileSync(secret, 'utf8').trim() || key;
  return {
    port: num('PORT', 8080),
    gameDir: env.GAME_DIR || new URL('../game/', import.meta.url).pathname,
    model: env.MODEL || 'anthropic/claude-haiku-5.5',
    baseURL: env.OPENAI_BASE_URL || 'https://openrouter.ai/api/v1',
    apiKey: key,
    origins: (env.ALLOWED_ORIGINS || DEFAULT_ORIGINS).split(',').map((s) => s.trim()).filter(Boolean),
    perIp: num('RATE_PER_IP', 40),
    window: num('RATE_WINDOW_MS', 3600_000),
    dailyCap: num('DAILY_CAP', 400),
    cacheDir: env.CACHE_DIR || '',
    cacheMax: num('CACHE_MAX', 500),
    timeout: num('UPSTREAM_TIMEOUT_MS', 60_000),
    structured: env.STRUCTURED || 'auto',      // auto | json_schema | prompt
    trustProxy: env.TRUST_PROXY !== '0',
    maxBody: num('MAX_BODY', 16_384),
    storeDir: env.STORE_DIR || '',
    storeMax: num('STORE_MAX', 2000),             // wires kept in memory (all of them on disk)
    storeBody: num('STORE_BODY', 393_216),        // bytes a stored wire may take
    storePerIp: num('STORE_PER_IP', 120),         // POST /store per IP per window
    fetchPerIp: num('FETCH_PER_IP', 1200),        // GET /wire/<key> per IP per window
  };
}

// ---------------------------------------------------------------------------------------------
// Origins

/** Does an Origin header match the allowed list? `https://*.x.com` matches any subdomain; an
 * allowed `http://localhost` or `http://127.0.0.1` matches any port. */
export function originAllowed(origin, allowed) {
  if (!origin || typeof origin !== 'string') return false;
  let u;
  try { u = new URL(origin); } catch { return false; }
  if (u.origin !== origin) return false;
  for (const a of allowed) {
    if (a === origin) return true;
    const m = /^(https?):\/\/\*\.(.+)$/.exec(a);
    if (m && u.protocol === `${m[1]}:` && u.hostname.endsWith(`.${m[2]}`) && !u.port) return true;
    if ((a === 'http://localhost' || a === 'http://127.0.0.1') && u.protocol === 'http:' && u.hostname === new URL(a).hostname) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// Requests

// ---------------------------------------------------------------------------------------------
// Rate limits and the cache

export class Limits {
  constructor({ perIp, window, dailyCap }, now = () => Date.now()) {
    Object.assign(this, { perIp, window, dailyCap, now });
    this.hits = new Map();
    this.day = '';
    this.used = 0;
  }
  /** Seconds to wait if this IP is over its limit, else 0 (and the hit is counted). */
  ip(ip) {
    const t = this.now();
    const list = (this.hits.get(ip) || []).filter((x) => t - x < this.window);
    if (list.length >= this.perIp) {
      this.hits.set(ip, list);
      return Math.max(1, Math.ceil((list[0] + this.window - t) / 1000));
    }
    list.push(t);
    this.hits.set(ip, list);
    if (this.hits.size > 50_000) for (const [k, v] of this.hits) if (!v.some((x) => t - x < this.window)) this.hits.delete(k);
    return 0;
  }
  /** Takes one call to the model from today's allowance; false when it is spent. */
  upstream() {
    const today = new Date(this.now()).toISOString().slice(0, 10);
    if (today !== this.day) { this.day = today; this.used = 0; }
    if (this.used >= this.dailyCap) return false;
    this.used += 1;
    return true;
  }
}

export class Cache {
  constructor(max, dir) {
    this.max = max;
    this.dir = dir;
    this.mem = new Map();
    if (dir) mkdirSync(dir, { recursive: true });
  }
  get(key) {
    if (this.mem.has(key)) {
      const v = this.mem.get(key);
      this.mem.delete(key);
      this.mem.set(key, v);
      return v;
    }
    if (this.dir) {
      const f = join(this.dir, `${key}.json`);
      if (existsSync(f)) {
        try { const v = JSON.parse(readFileSync(f, 'utf8')); this.set(key, v, false); return v; } catch { /* a broken file: ask again */ }
      }
    }
    return undefined;
  }
  set(key, value, persist = true) {
    this.mem.set(key, value);
    while (this.mem.size > this.max) this.mem.delete(this.mem.keys().next().value);
    if (persist && this.dir) { try { writeFileSync(join(this.dir, `${key}.json`), JSON.stringify(value)); } catch { /* memory still has it */ } }
  }
}

// ---------------------------------------------------------------------------------------------
// The story store: days' wires for games played online

const HEX64 = /^[0-9a-f]{64}$/;

/**
 * A day's wire for the store, checked against the game's story rules and rebuilt in one fixed
 * shape (so the same stories always make the same text, and the same key):
 *   { v: 1, world, day, wires: { outlet: [8-12 stories] }, local: { region: story } }
 * Stories are in the bank's shape, without conditions, with the ids the game gives live stories
 * (`live-<day>-<n>`, `local-<day>-<region>`). Throws with what is wrong.
 */
export function storeDoc(game, raw) {
  const W = game.world;
  const tools = writer(game).tools;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('expected a JSON object');
  if (raw.v !== 1) throw new Error('v must be 1');
  if (raw.world !== undefined && raw.world !== W.id) throw new Error(`this store keeps wires for ${W.id}`);
  if (!Number.isInteger(raw.day) || raw.day < 1 || raw.day > W.days * 2) throw new Error(`day must be 1-${W.days * 2}`);
  const day = raw.day;
  const story = (s, id) => {
    if (!s || typeof s !== 'object' || s.when !== undefined) throw new Error(`${id}: not a live story`);
    if (s.id !== id) throw new Error(`${id}: the id must be ${id}`);
    const problems = tools.checkStory(s);
    if (problems.length) throw new Error(problems[0]);
    return {
      id: s.id, topic: s.topic, importance: s.importance, facts: s.facts, actors: [...s.actors], groups: [...s.groups],
      slants: s.slants.map((k) => ({ id: k.id, label: k.label, headline: k.headline, lede: k.lede, spin: k.spin,
        lean: k.lean === 'gov' ? 'gov' : Object.fromEntries(W.axisIds.map((a) => [a, k.lean[a]])), gov: k.gov })),
    };
  };
  const obj = (x, what) => { if (x === undefined) return {}; if (!x || typeof x !== 'object' || Array.isArray(x)) throw new Error(`${what} must be an object`); return x; };
  const wires = {};
  for (const seat of Object.keys(obj(raw.wires, 'wires')).sort()) {
    if (!W.papers[seat]) throw new Error(`there is no outlet ${seat}`);
    const list = raw.wires[seat];
    if (!Array.isArray(list) || list.length < tools.LIMITS.wire[0] || list.length > tools.LIMITS.wire[1]) throw new Error(`wires.${seat}: ${tools.LIMITS.wire[0]}-${tools.LIMITS.wire[1]} stories`);
    wires[seat] = list.map((s, i) => story(s, `live-${day}-${i + 1}`));
  }
  const local = {};
  for (const r of Object.keys(obj(raw.local, 'local')).sort()) {
    if (!W.regionIds.includes(r)) throw new Error(`there is no region ${r}`);
    local[r] = story(raw.local[r], `local-${day}-${r}`);
  }
  if (!Object.keys(wires).length && !Object.keys(local).length) throw new Error('an empty wire');
  return { v: 1, world: W.id, day, wires, local };
}

// ---------------------------------------------------------------------------------------------
// The model

class UpstreamError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function makeModel(cfg, client, W, G) {
  const openai = client || new OpenAI({
    baseURL: cfg.baseURL,
    apiKey: cfg.apiKey || 'missing',
    timeout: cfg.timeout,
    maxRetries: 1,
    defaultHeaders: { 'HTTP-Referer': (W.relay && W.relay.referer) || 'https://ingmmo.com/opencolumns/', 'X-Title': (W.relay && W.relay.title) || W.name },
  });
  const openrouter = /openrouter\.ai/.test(cfg.baseURL);
  let structured = cfg.structured !== 'prompt';     // switched off for good if the model refuses it
  return {
    get structured() { return structured; },
    async ask(job, seed) {
      const call = async (withSchema) => {
        const body = G.chatBody(job, cfg.model, { seed, structured: withSchema, openrouter });
        const res = await openai.chat.completions.create(body, { timeout: cfg.timeout });
        return res && res.choices && res.choices[0] && res.choices[0].message ? res.choices[0].message.content : null;
      };
      try {
        return await call(structured);
      } catch (e) {
        const status = e && e.status;
        // The model (or every provider for it) does not do structured output: ask in the prompt.
        if (structured && cfg.structured === 'auto' && [400, 404, 422].includes(status)) {
          structured = false;
          return call(false);
        }
        if (e && (e.name === 'APIConnectionTimeoutError' || /timed? ?out/i.test(String(e.message)))) throw new UpstreamError(504, 'the model took too long');
        throw new UpstreamError(502, `the model failed${status ? ` (${status})` : ''}`);
      }
    },
  };
}

const seedNum = (s) => parseInt(createHash('sha256').update(s).digest('hex').slice(0, 8), 16) % 2_000_000_000;

// ---------------------------------------------------------------------------------------------
// The server

/** The relay's HTTP server for a loaded game (src/game.js loadGame). */
export function createRelay(cfg, game, { client, now } = {}) {
  const W = game.world;
  const G = writer(game);
  const { wireRequest, endingRequest } = G;
  const limits = new Limits(cfg, now);
  const cache = new Cache(cfg.cacheMax, cfg.cacheDir);
  const store = new Cache(cfg.storeMax, cfg.storeDir);
  const storeLimits = new Limits({ perIp: cfg.storePerIp, window: cfg.window, dailyCap: Infinity }, now);
  const fetchLimits = new Limits({ perIp: cfg.fetchPerIp, window: cfg.window, dailyCap: Infinity }, now);
  const keyed = !!cfg.apiKey;
  const model = makeModel(cfg, client, W, G);
  const inflight = new Map();
  const stats = { wire: 0, local: 0, ending: 0, cached: 0, rejected: 0, stored: 0, served: 0 };

  async function answer(kind, req) {
    const key = createHash('sha256').update(`${kind}\n${cfg.model}\n${JSON.stringify(req)}`).digest('hex');
    const hit = cache.get(key);
    if (hit) { stats.cached += 1; return hit; }
    if (inflight.has(key)) return inflight.get(key);
    const job = (async () => {
      // Without a key the relay only stores (and answers from its cache, if a key once filled it).
      if (!keyed) throw new UpstreamError(503, 'this relay has no model key: it only stores and serves wires');
      if (!limits.upstream()) throw new UpstreamError(429, 'the daily allowance is spent');
      const job = kind === 'wire' ? G.wireJob(req) : kind === 'local' ? G.localJob(req) : G.endingJob(req);
      const text = await model.ask(job, seedNum(job.seedText));
      const result = G.finish(job, text);
      if (!result) { stats.rejected += 1; throw new UpstreamError(502, 'the model gave an answer that does not fit'); }
      stats[kind] += 1;
      cache.set(key, result);
      return result;
    })();
    inflight.set(key, job);
    try { return await job; } finally { inflight.delete(key); }
  }

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    const allowed = originAllowed(origin, cfg.origins);
    const send = (status, body, extra = {}) => {
      const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', vary: 'Origin', ...extra };
      if (allowed) headers['access-control-allow-origin'] = origin;
      res.writeHead(status, headers);
      res.end(body === null ? '' : typeof body === 'string' ? body : JSON.stringify(body));
    };
    const url = new URL(req.url, 'http://relay');
    if (req.method === 'GET' && url.pathname === '/healthz') {
      return send(200, { ok: true, game: W.name, world: W.id, model: keyed ? cfg.model : null, structured: model.structured, key: keyed, store: true, today: limits.used, cap: cfg.dailyCap, ...stats });
    }
    const fetchWire = /^\/wire\/([0-9a-f]{64})$/.exec(url.pathname);
    const known = ['/wire', '/local', '/ending', '/store'].includes(url.pathname) || fetchWire;
    if (!known) return send(404, { error: 'not found' });
    if (!allowed) return send(403, { error: 'origin not allowed' });
    const methods = fetchWire ? 'GET, OPTIONS' : 'POST, OPTIONS';
    if (req.method === 'OPTIONS') {
      return send(204, null, { 'access-control-allow-methods': methods, 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' });
    }
    const fwd = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    const ip = (cfg.trustProxy && fwd.length ? fwd[fwd.length - 1] : req.socket.remoteAddress) || 'unknown';
    if (fetchWire) {
      if (req.method !== 'GET') return send(405, { error: 'GET only' }, { allow: methods });
      const wait = fetchLimits.ip(ip);
      if (wait) return send(429, { error: 'too many requests' }, { 'retry-after': String(wait) });
      const text = store.get(fetchWire[1]);
      if (typeof text !== 'string') return send(404, { error: 'no such wire' });
      stats.served += 1;
      // A stored wire never changes: its key is the hash of its text.
      return send(200, text, { 'cache-control': 'public, max-age=31536000, immutable' });
    }
    if (req.method !== 'POST') return send(405, { error: 'POST only' }, { allow: methods });
    if (url.pathname === '/store') {
      const wait = storeLimits.ip(ip);
      if (wait) return send(429, { error: 'too many requests' }, { 'retry-after': String(wait) });
      let doc;
      try {
        doc = storeDoc(game, JSON.parse(await readBody(req, cfg.storeBody)));
      } catch (e) {
        return send(e.status || 400, { error: e.status ? e.message : `bad wire: ${e.message}` });
      }
      const text = JSON.stringify(doc);
      const key = createHash('sha256').update(text).digest('hex');
      if (store.get(key) === undefined) { store.set(key, text); stats.stored += 1; }
      return send(200, { key, day: doc.day });
    }
    const wait = limits.ip(ip);
    if (wait) return send(429, { error: 'too many requests' }, { 'retry-after': String(wait) });
    let body;
    try {
      body = JSON.parse(await readBody(req, cfg.maxBody));
    } catch (e) {
      return send(e.status || 400, { error: e.status ? e.message : 'bad JSON' });
    }
    let parsed;
    try {
      parsed = url.pathname === '/wire' ? wireRequest(body) : url.pathname === '/local' ? G.localRequest(body) : endingRequest(body);
    } catch (e) {
      return send(400, { error: `bad request: ${e.message}` });
    }
    try {
      const out = await answer(url.pathname.slice(1), parsed);
      return send(200, out);
    } catch (e) {
      const status = e instanceof UpstreamError ? e.status : 500;
      return send(status, { error: e instanceof UpstreamError ? e.message : 'internal error' }, status === 429 ? { 'retry-after': '3600' } : {});
    }
  });
  server.requestTimeout = cfg.timeout + 15_000;
  server.headersTimeout = 15_000;
  return server;
}

function readBody(req, max) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let over = false;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > max) over = true;   // keep reading (and dropping) so the answer still gets through
      else chunks.push(c);
    });
    req.on('end', () => {
      if (!over) return resolve(Buffer.concat(chunks).toString('utf8'));
      const e = new Error('request too large');
      e.status = 413;
      return reject(e);
    });
    req.on('error', reject);
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const cfg = configFromEnv();
  if (!cfg.apiKey) console.warn('No model key (the secret openrouter_key or OPENROUTER_API_KEY): the relay only stores and serves wires; /wire, /local and /ending answer 503.');
  const game = await loadGameDir(cfg.gameDir);
  createRelay(cfg, game).listen(cfg.port, () => console.log(`relay for ${game.world.name} on :${cfg.port}, ${cfg.apiKey ? `model ${cfg.model}, ${cfg.baseURL}` : 'store only'}${cfg.storeDir ? `, wires in ${cfg.storeDir}` : ''}`));
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => process.exit(0));
}
