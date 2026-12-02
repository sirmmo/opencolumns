// The relay against a mock OpenAI-compatible upstream (test/mock-upstream.mjs), for the example
// game (examples/carrowmere): origins and CORS, rate limits, request checks, structured output and
// its fallback, repair and rejection, caching.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRelay, configFromEnv, originAllowed, parseJson, Limits, DEFAULT_ORIGINS } from '../server.mjs';
import { startMock } from './mock-upstream.mjs';
import { loadGameDir } from '../../src/node.js';
import { createEngine } from '../../src/index.js';
import { writer } from '../../src/generate.js';

const ORIGIN = 'https://ingmmo.com';
const game = await loadGameDir(new URL('../../examples/carrowmere/', import.meta.url).pathname);
const engine = createEngine(game);
const { checkStory, LIMITS } = engine.tools;
const { wireRequest } = writer(game);
const gameState = () => engine.compact(engine.newGame({ seed: 'relay-test' }), 2);

async function setup(env = {}) {
  const mock = await startMock();
  const cfg = configFromEnv({ OPENAI_BASE_URL: `http://127.0.0.1:${mock.port}`, OPENROUTER_API_KEY: 'test', OPENROUTER_KEY_FILE: '/nonexistent', MODEL: 'test/model', ...env });
  const relay = createRelay(cfg, game);
  await new Promise((r) => relay.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${relay.address().port}`;
  const mode = (m, extra = {}) => fetch(`http://127.0.0.1:${mock.port}/__mode`, { method: 'POST', body: JSON.stringify({ mode: m, ...extra }) });
  const post = (path, body, headers = {}) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const close = () => { relay.closeAllConnections(); relay.close(); mock.server.closeAllConnections(); mock.server.close(); };
  return { mock, relay, base, mode, post, close };
}

test('origins: the game, Wavedash and itch.io subdomains, localhost on any port; nothing else', () => {
  const allowed = DEFAULT_ORIGINS.split(',');
  for (const o of ['https://ingmmo.com', 'https://abc123.builds.wavedashcdn.com', 'https://html-classic.itch.zone', 'http://localhost:8080', 'http://127.0.0.1:5500', 'http://localhost']) {
    assert.ok(originAllowed(o, allowed), o);
  }
  for (const o of ['https://evil.com', 'http://ingmmo.com', 'https://ingmmo.com.evil.com', 'https://builds.wavedashcdn.com', 'https://x.itch.zone.evil.com',
    'https://evilitch.zone', 'http://localhost.evil.com', 'null', '', undefined, 'https://ingmmo.com/path']) {
    assert.ok(!originAllowed(o, allowed), String(o));
  }
});

test('CORS: preflight and answers echo allowed origins only', async (t) => {
  const r = await setup();
  t.after(r.close);
  const pre = await fetch(`${r.base}/wire`, { method: 'OPTIONS', headers: { origin: 'https://x1.builds.wavedashcdn.com', 'access-control-request-method': 'POST' } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), 'https://x1.builds.wavedashcdn.com');
  assert.match(pre.headers.get('access-control-allow-methods'), /POST/);
  const bad = await fetch(`${r.base}/wire`, { method: 'OPTIONS', headers: { origin: 'https://evil.com' } });
  assert.equal(bad.status, 403);
  assert.equal(bad.headers.get('access-control-allow-origin'), null);
  const noOrigin = await fetch(`${r.base}/wire`, { method: 'POST', body: JSON.stringify(gameState()) });
  assert.equal(noOrigin.status, 403);
  assert.equal(r.mock.state.calls, 0);
  const health = await fetch(`${r.base}/healthz`);
  assert.equal(health.status, 200);
  const h = await health.json();
  assert.equal(h.ok, true);
  assert.equal(h.model, 'test/model');
  assert.equal(JSON.stringify(h).includes('test"'), false, 'never shows the key');
});

test('/wire: valid stories in the bank\'s shape, asked with a JSON schema', async (t) => {
  const r = await setup();
  t.after(r.close);
  const res = await r.post('/wire', gameState());
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), ORIGIN);
  const { stories } = await res.json();
  assert.ok(stories.length >= LIMITS.wire[0] && stories.length <= LIMITS.wire[1], `${stories.length} stories`);
  for (const s of stories) assert.deepEqual(checkStory(s), []);
  assert.ok(stories.every((s) => s.id.startsWith('live-2-')));
  const sent = r.mock.state.bodies[0];
  assert.equal(sent.model, 'test/model');
  assert.equal(sent.response_format.type, 'json_schema');
  assert.equal(sent.response_format.json_schema.strict, true);
  assert.match(sent.messages[0].content, /fantasy kind/);
  assert.match(sent.messages[0].content, /Carrowmere/);
  assert.match(sent.messages[1].content, /day 2 of 5/);
  assert.equal(sent.provider, undefined, 'provider routing only for openrouter.ai');
});

test('/wire: messy answers are repaired, broken ones rejected, never passed on', async (t) => {
  const r = await setup();
  t.after(r.close);
  await r.mode('messy');
  const res = await r.post('/wire', gameState());
  assert.equal(res.status, 200);
  const { stories } = await res.json();
  assert.ok(stories.length >= LIMITS.wire[0]);
  for (const s of stories) assert.deepEqual(checkStory(s), []);
  assert.ok(!JSON.stringify(stories).includes('France'));
  assert.ok(!JSON.stringify(stories).includes('pirates'));
  assert.ok(stories.every((s) => s.importance <= 5 && s.slants.every((k) => k.spin <= 1 && Math.abs(k.lean.purse ?? 0) <= 1)));
  for (const [m, day] of [['garbage', 3], ['few', 4], ['fail', 5]]) {
    await r.mode(m);
    const bad = await r.post('/wire', { ...gameState(), day });
    assert.equal(bad.status, 502, m);
    assert.ok((await bad.json()).error);
  }
});

test('/wire: falls back to asking in the prompt when structured output is refused', async (t) => {
  const r = await setup();
  t.after(r.close);
  await r.mode('no-schema');
  const res = await r.post('/wire', gameState());
  assert.equal(res.status, 200);
  const { stories } = await res.json();
  assert.ok(stories.length >= LIMITS.wire[0]);
  assert.equal(r.mock.state.calls, 2);
  assert.equal(r.mock.state.bodies[1].response_format, undefined);
  assert.match(r.mock.state.bodies[1].messages[1].content, /JSON schema/);
  // And it remembers: the next request goes straight to the prompt.
  await r.post('/wire', { ...gameState(), day: 3 });
  assert.equal(r.mock.state.calls, 3);
  assert.equal((await (await fetch(`${r.base}/healthz`)).json()).structured, false);
});

test('/wire: the same state and seed reuse the cached answer, in memory and on disk', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-cache-'));
  const r = await setup({ CACHE_DIR: dir });
  t.after(r.close);
  const body = gameState();
  const a = await (await r.post('/wire', body)).json();
  const b = await (await r.post('/wire', { ...body, groups: JSON.parse(JSON.stringify(body.groups)) })).json();
  assert.deepEqual(a, b);
  assert.equal(r.mock.state.calls, 1);
  assert.equal(readdirSync(dir).length, 1);
  await r.post('/wire', { ...body, seed: 'other' });
  assert.equal(r.mock.state.calls, 2);
  // A new relay with the same volume answers from disk.
  const r2 = createRelay(configFromEnv({ OPENAI_BASE_URL: 'http://127.0.0.1:9', OPENROUTER_KEY_FILE: '/nonexistent', MODEL: 'test/model', CACHE_DIR: dir }), game);
  await new Promise((ok) => r2.listen(0, '127.0.0.1', ok));
  t.after(() => r2.close());
  const c = await fetch(`http://127.0.0.1:${r2.address().port}/wire`, { method: 'POST', headers: { origin: ORIGIN }, body: JSON.stringify(body) });
  assert.equal(c.status, 200);
  assert.deepEqual(await c.json(), a);
});

test('rate limits: per IP, and a daily cap on calls to the model', async (t) => {
  const r = await setup({ RATE_PER_IP: '3', DAILY_CAP: '2' });
  t.after(r.close);
  const ip = (n) => ({ 'x-forwarded-for': `203.0.113.${n}` });
  const codes = [];
  for (let i = 0; i < 4; i++) codes.push((await r.post('/wire', { ...gameState(), day: 2 }, ip(1))).status);
  assert.deepEqual(codes, [200, 200, 200, 429]);
  const limited = await r.post('/wire', gameState(), ip(1));
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  // Another IP is fine, while the cache serves; new requests hit the daily cap of two model calls.
  assert.equal((await r.post('/wire', { ...gameState(), day: 3 }, ip(2))).status, 200);
  assert.equal((await r.post('/wire', { ...gameState(), day: 4 }, ip(3))).status, 429);
  assert.equal(r.mock.state.calls, 2);
  // The client IP is the last X-Forwarded-For entry (the one Traefik adds), not a spoofed first one.
  const L = new Limits({ perIp: 1, window: 1000, dailyCap: 1 }, () => 0);
  assert.equal(L.ip('a'), 0);
  assert.ok(L.ip('a') > 0);
  assert.equal(L.upstream(), true);
  assert.equal(L.upstream(), false);
});

test('requests are checked: bad JSON, bad shapes, oversized bodies, wrong methods', async (t) => {
  const r = await setup({ MAX_BODY: '4000' });
  t.after(r.close);
  assert.equal((await r.post('/wire', '{nope')).status, 400);
  assert.equal((await r.post('/wire', { ...gameState(), day: 0 })).status, 400);
  assert.equal((await r.post('/wire', { ...gameState(), groups: {} })).status, 400);
  assert.equal((await r.post('/wire', { ...gameState(), recent: ['x'.repeat(5000)] })).status, 413);
  assert.equal((await r.post('/ending', { cause: 'won' })).status, 400);
  assert.equal((await fetch(`${r.base}/wire`, { headers: { origin: ORIGIN } })).status, 405);
  assert.equal((await fetch(`${r.base}/other`)).status, 404);
  assert.equal(r.mock.state.calls, 0);
  // Unknown flags, topics and parties are dropped, numbers rounded (so near-identical states share a cache entry).
  const req = wireRequest({ ...gameState(), flags: ['fog', 'hack'], topics: ['trade', 'x'], gov: { ...gameState().gov, parties: ['houses', 'zzz'] } });
  assert.deepEqual(req.flags, ['fog']);
  assert.deepEqual(req.topics, ['trade']);
  assert.deepEqual(req.gov.parties, ['houses']);
});

test('/ending: a title and paragraphs', async (t) => {
  const r = await setup();
  t.after(r.close);
  const st = engine.newGame({ seed: 'end' });
  st.desks.bell.over = { cause: 'silenced', day: 4 };
  const res = await r.post('/ending', { ...engine.summary(st), seed: 'end', headlines: ['A headline'] });
  assert.equal(res.status, 200);
  const e = await res.json();
  assert.ok(e.title.length > 3);
  assert.ok(e.paragraphs.length >= 2);
  assert.match(r.mock.state.bodies[0].messages[0].content, /ending/);
  assert.match(r.mock.state.bodies[0].messages[1].content, /"cause":"silenced"/, 'a cause from the game\'s own scripts');
  assert.equal((await r.post('/ending', { ...engine.summary(st), cause: 'fired' })).status, 400, 'not a cause this game has');
});

test('a slow model times out with 504', async (t) => {
  const r = await setup({ UPSTREAM_TIMEOUT_MS: '300' });
  t.after(r.close);
  await r.mode('slow', { delay: 1500 });
  const res = await r.post('/wire', gameState());
  assert.equal(res.status, 504);
});

test('parseJson finds the object in fenced or chatty replies', () => {
  assert.deepEqual(parseJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJson('Sure! {"a":{"b":2}} Hope that helps'), { a: { b: 2 } });
  assert.equal(parseJson('no json here'), null);
});

// ---------------------------------------------------------------------------------------------
// The story store, and the relay without a key

const liveDoc = (day = 3) => {
  const raw = JSON.parse(JSON.stringify(game.content.stories.filter((s) => !s.when).slice(0, 5)));
  const live = raw.map((s, i) => ({ ...s, id: `live-${day}-${i + 1}` }));
  const local = { ...raw[0], id: `local-${day}-lowgate` };
  return { v: 1, world: 'carrowmere', day, wires: { bell: live, wren: [...live].reverse().map((s, i) => ({ ...s, id: `live-${day}-${i + 1}` })) }, local: { lowgate: local } };
};

test('the store: a checked wire in, its key out, the same text back by the key', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-store-'));
  const r = await setup({ STORE_DIR: dir });
  t.after(r.close);
  const res = await r.post('/store', liveDoc());
  assert.equal(res.status, 200);
  const { key, day } = await res.json();
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.equal(day, 3);
  // The same wire with its keys in another order: the same key.
  const d = liveDoc();
  const again = await (await r.post('/store', { local: d.local, wires: { wren: d.wires.wren, bell: d.wires.bell }, day: 3, v: 1 })).json();
  assert.equal(again.key, key);
  const got = await fetch(`${r.base}/wire/${key}`, { headers: { origin: ORIGIN } });
  assert.equal(got.status, 200);
  assert.equal(got.headers.get('access-control-allow-origin'), ORIGIN);
  const text = await got.text();
  const { createHash } = await import('node:crypto');
  assert.equal(createHash('sha256').update(text).digest('hex'), key, 'the key is the hash of the text');
  const doc = JSON.parse(text);
  assert.deepEqual(Object.keys(doc.wires), ['bell', 'wren']);
  assert.equal(doc.local.lowgate.id, 'local-3-lowgate');
  assert.equal(readdirSync(dir).length, 1, 'kept on the volume');
  assert.equal((await fetch(`${r.base}/wire/${'0'.repeat(64)}`, { headers: { origin: ORIGIN } })).status, 404);
  assert.equal((await fetch(`${r.base}/wire/${key}`, { headers: { origin: 'https://evil.com' } })).status, 403);
  // A new relay on the same volume serves it.
  const r2 = createRelay(configFromEnv({ OPENROUTER_KEY_FILE: '/nonexistent', STORE_DIR: dir }), game);
  await new Promise((ok) => r2.listen(0, '127.0.0.1', ok));
  t.after(() => r2.close());
  const c = await fetch(`http://127.0.0.1:${r2.address().port}/wire/${key}`, { headers: { origin: ORIGIN } });
  assert.equal(await c.text(), text);
  assert.equal(r.mock.state.calls, 0, 'storing never asks the model');
});

test('the store refuses what is not a day\'s wire for the game', async (t) => {
  const r = await setup({ STORE_BODY: '60000' });
  t.after(r.close);
  const bad = async (doc, why) => {
    const res = await r.post('/store', doc);
    assert.equal(res.status, 400, why);
    return (await res.json()).error;
  };
  const d = () => liveDoc();
  await bad({ ...d(), v: 2 }, 'version');
  await bad({ ...d(), world: 'ardesca' }, 'another world');
  await bad({ ...d(), day: 0 }, 'day');
  await bad({ ...d(), wires: { nobody: d().wires.bell } }, 'unknown outlet');
  await bad({ ...d(), local: { atlantis: d().local.lowgate } }, 'unknown region');
  const short = d(); short.wires.bell = short.wires.bell.slice(0, 2);
  await bad(short, 'too few stories');
  const ids = d(); ids.wires.bell[0].id = 'live-9-1';
  assert.match(await bad(ids, 'ids'), /live-3-1/);
  const cond = d(); cond.local.lowgate.when = { day: [1, 2] };
  await bad(cond, 'conditions');
  const real = d(); real.wires.bell[1].facts = 'The fleet sailed to France and back again in a single tide.';
  assert.match(await bad(real, 'a real place'), /real place/);
  const slant = d(); slant.wires.bell[2].slants[0].spin = 3;
  await bad(slant, 'out of range');
  await bad({ v: 1, day: 3 }, 'empty');
  await bad('[1,2]', 'not an object');
  const big = d(); big.wires.bell[0].facts = 'x'.repeat(200); big.pad = 'y'.repeat(70000);
  assert.equal((await r.post('/store', big)).status, 413, 'size limit');
});

test('the store has its own rate limits; without a key the relay only stores', async (t) => {
  const r = await setup({ STORE_PER_IP: '2', OPENROUTER_API_KEY: '' });
  t.after(r.close);
  const h = await (await fetch(`${r.base}/healthz`)).json();
  assert.equal(h.key, false);
  assert.equal(h.store, true);
  assert.equal(h.model, null);
  const ip = { 'x-forwarded-for': '203.0.113.9' };
  assert.equal((await r.post('/store', liveDoc(), ip)).status, 200);
  assert.equal((await r.post('/store', liveDoc(4), ip)).status, 200);
  assert.equal((await r.post('/store', liveDoc(), ip)).status, 429);
  for (const path of ['/wire', '/local', '/ending']) {
    const res = await r.post(path, path === '/ending' ? { cause: 'end' } : { ...gameState(), regions: ['the Lowgate'] });
    assert.ok([503, 400].includes(res.status), `${path}: ${res.status}`);
  }
  assert.equal((await r.post('/wire', gameState())).status, 503);
  assert.equal(r.mock.state.calls, 0);
});

test('/local: one story from each place, with its region', async (t) => {
  const r = await setup();
  t.after(r.close);
  const res = await r.post('/local', { ...gameState(), regions: ['the Lowgate', 'saltings', 'Atlantis'] });
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.deepEqual(Object.keys(out.local).sort(), ['lowgate', 'saltings']);
  for (const [k, s] of Object.entries(out.local)) { assert.equal(s.id, `local-2-${k}`); assert.deepEqual(checkStory(s), []); }
  assert.match(r.mock.state.bodies[0].messages[1].content, /the Lowgate, the Saltings/);
  assert.equal((await r.post('/local', gameState())).status, 400, 'no places');
});
