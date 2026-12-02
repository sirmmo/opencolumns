// Writing the live wire with a language model, the same way wherever it runs: in the relay (Node,
// with the openai SDK) and in the browser (with the player's own OpenRouter key, by fetch). It
// checks and reduces the request, builds the prompts and the chat request (a strict JSON schema),
// and repairs and checks the answer with the game's story rules. Isomorphic: no Node, no DOM.
import { storyTools } from './story.js';
import { prompts } from './prompts.js';

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const r2 = (x) => Math.round(Math.max(-1, Math.min(1, x)) * 100) / 100;
const str = (x, max) => (typeof x === 'string' ? x.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, max) : '');

/** The request checks for a world: { wireRequest(body), endingRequest(body) }. */
export function requests(W, causes = ['end', 'fired', 'closed', 'broke']) {
  const AXES = W.axisIds;
  const point = (p) => {
    if (!p || !AXES.every((a) => isNum(p[a]))) throw new Error(`a line must be {${AXES.join(', ')}}`);
    return Object.fromEntries(AXES.map((a) => [a, r2(p[a])]));
  };
  const shifts = ['none', ...W.axes.flatMap((a) => [a.low.id, a.high.id])];

  /** The /wire request, checked and reduced to what the prompt uses (numbers rounded, for the cache). */
  function wireRequest(b) {
    if (!b || typeof b !== 'object') throw new Error('expected a JSON object');
    if (!Number.isInteger(b.day) || b.day < 1 || b.day > W.days * 2) throw new Error(`day must be 1-${W.days * 2}`);
    const seed = str(b.seed, 64);
    if (!seed) throw new Error('seed is required');
    const g = b.gov || {};
    if (!['single', 'coalition', 'junta'].includes(g.kind)) throw new Error('gov.kind');
    const parties = Array.isArray(g.parties) ? g.parties.filter((p) => W.partyIds.includes(p)).slice(0, 2) : [];
    const groups = {};
    for (const id of W.groupIds) {
      const x = b.groups && b.groups[id];
      if (!x || !AXES.every((a) => isNum(x[a]))) throw new Error(`groups.${id}`);
      groups[id] = {};
      for (const a of AXES) groups[id][a] = r2(x[a]);
      groups[id].mood = r2(isNum(x.mood) ? x.mood : 0);
    }
    const out = {
      day: b.day,
      seed,
      paper: str(b.paper, 40) || W.papers[W.paperIds[0]].name,
      gov: { name: str(g.name, 80), kind: g.kind, parties, line: point(g.line) },
      owner: { name: str(b.owner && b.owner.name, 60), line: point(b.owner && b.owner.line) },
      groups,
      flags: (Array.isArray(b.flags) ? b.flags : []).filter((f) => W.flagIds.includes(f)).slice(0, 12).sort(),
      recent: (Array.isArray(b.recent) ? b.recent : []).map((x) => str(x, 140)).filter(Boolean).slice(0, 8),
      topics: (Array.isArray(b.topics) ? b.topics : []).filter((t) => W.topicIds.includes(t)).slice(0, 12),
    };
    const region = str(b.region, 60);
    if (region && W.regions.some((r) => r.name === region)) out.region = region;
    return out;
  }

  /** The /ending request, checked and reduced. */
  function endingRequest(b) {
    if (!b || typeof b !== 'object') throw new Error('expected a JSON object');
    if (!causes.includes(b.cause)) throw new Error('cause');
    const n = (x, lo, hi) => (isNum(x) ? Math.max(lo, Math.min(hi, Math.round(x * 100) / 100)) : 0);
    return {
      seed: str(b.seed, 64),
      cause: b.cause,
      day: Math.round(n(b.day, 1, W.days * 2)),
      paper: str(b.paper, 40),
      owner: str(b.owner, 60),
      gov: str(b.gov, 80),
      govKind: ['single', 'coalition', 'junta'].includes(b.govKind) ? b.govKind : 'single',
      governments: (Array.isArray(b.governments) ? b.governments : []).map((x) => str(x, 80)).filter(Boolean).slice(0, 8),
      cred: n(b.cred, 0, 1),
      conscience: Math.round(n(b.conscience, 0, 100)),
      savings: Math.round(n(b.savings, -10000, 100000)),
      circulation: Math.round(n(b.circulation, 0, 10_000_000)),
      shift: shifts.includes(b.shift) ? b.shift : 'none',
      paperLean: b.paperLean ? point(b.paperLean) : Object.fromEntries(AXES.map((a) => [a, 0])),
      headlines: (Array.isArray(b.headlines) ? b.headlines : []).map((x) => str(x, 120)).filter(Boolean).slice(-12),
    };
  }
  /** The /local request: a /wire request and the places to write from (names or ids). */
  function localRequest(b) {
    const req = wireRequest(b);
    const names = (Array.isArray(b.regions) ? b.regions : [])
      .map((x) => W.regions.find((r) => r.name === x || r.id === x)).filter(Boolean).map((r) => r.name);
    req.regions = [...new Set(names)];
    if (!req.regions.length) throw new Error('regions: the places to write from');
    delete req.region;
    return req;
  }
  return { wireRequest, endingRequest, localRequest };
}

/** The JSON object in a model's reply (fences and chatter around it are dropped). */
export function parseJson(text) {
  if (typeof text !== 'string') return null;
  const t = text.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '');
  try { return JSON.parse(t); } catch { /* look for the object inside */ }
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(t.slice(a, b + 1)); } catch { return null; }
}


/** The causes a game can end with: "end", and every `do over <cause>` in its scripts. */
export const causesOf = (game) => ['end', ...new Set(game.script.events.flatMap((e) => e.effects.filter((x) => x.t === 'over').map((x) => x.cause)))];

/** A number from a text, for the model's `seed` (the first 32 bits of its SHA-256, mod 2e9). */
export async function seedNum(text) {
  const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  const hex = [...new Uint8Array(buf)].slice(0, 4).map((b) => b.toString(16).padStart(2, '0')).join('');
  return parseInt(hex, 16) % 2_000_000_000;
}

/**
 * The live wire's writer for a game: { wireRequest, endingRequest, wireJob(req), endingJob(req),
 * chatBody(job, model, opts), finish(job, text), prompts, tools }. A job is what to ask the model;
 * finish() parses and repairs its answer (null if it does not fit).
 */
export function writer(game) {
  const W = game.world;
  const tools = storyTools(W);
  const P = prompts(W);
  const { wireRequest, endingRequest, localRequest } = requests(W, causesOf(game));
  return {
    W, tools, prompts: P, wireRequest, endingRequest, localRequest,
    localJob: (req) => ({ kind: 'local', req, system: P.wireSystem, user: P.localUser(req), schema: tools.LOCAL_SCHEMA, name: 'local', maxTokens: 1200 + 900 * req.regions.length, seedText: `${req.seed}:${req.day}:local:${req.regions.join(',')}` }),
    wireJob: (req) => ({ kind: 'wire', req, system: P.wireSystem, user: P.wireUser(req), schema: tools.WIRE_SCHEMA, name: 'wire', maxTokens: 9000, seedText: `${req.seed}:${req.day}` }),
    endingJob: (req) => ({ kind: 'ending', req, system: P.endingSystem, user: P.endingUser(req), schema: tools.ENDING_SCHEMA, name: 'ending', maxTokens: 1500, seedText: `${req.seed}:end` }),
    /** The chat request (OpenAI-compatible); `structured` false asks for JSON in the prompt instead. */
    chatBody(job, model, { seed, structured = true, openrouter = true, temperature = 0.9 } = {}) {
      const body = {
        model,
        messages: [{ role: 'system', content: job.system }, { role: 'user', content: job.user }],
        max_tokens: job.maxTokens,
        temperature,
        seed,
      };
      if (structured) {
        body.response_format = { type: 'json_schema', json_schema: { name: job.name, strict: true, schema: job.schema } };
        if (openrouter) body.provider = { require_parameters: true };
      } else {
        body.messages = [body.messages[0], { role: 'user', content: `${job.user}\n\nReply with one JSON object only, no prose, following this JSON schema:\n${JSON.stringify(job.schema)}` }];
      }
      return body;
    },
    /** The model's reply, parsed, repaired and checked: { stories } or { title, paragraphs }, or null. */
    finish(job, text) {
      if (job.kind === 'wire') {
        const stories = tools.repairWire(parseJson(text), job.req.day);
        return stories ? { stories } : null;
      }
      if (job.kind === 'local') {
        const local = tools.repairLocal(parseJson(text), job.req.day);
        return local ? { local } : null;
      }
      return tools.repairEnding(parseJson(text));
    },
  };
}
