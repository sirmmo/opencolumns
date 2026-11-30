// The live wire on the game's side: the player's own OpenRouter key (PKCE sign-in in a popup or
// by redirect, the key kept in memory only), then the relay, then the archive; all against a mock
// of OpenRouter (relay/test/mock-upstream.mjs). Nothing here calls the real OpenRouter.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { engine, example } from './helpers.mjs';
import { startMock } from '../relay/test/mock-upstream.mjs';
import { createOpenRouter, challengeOf, costPerDay, costText, MESSAGE } from '../src/openrouter.js';
import { createWire, relayUrl, within, stamp } from '../src/wire.js';
import { writer } from '../src/generate.js';

const memory = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };

/** Just enough of a browser window for the client. */
function fakeWindow({ blocked = false } = {}) {
  const listeners = [];
  const win = {
    location: new URL('http://127.0.0.1:8000/play/index.html?seed=x'),
    localStorage: memory(),
    sessionStorage: memory(),
    history: { replaceState: (s, t, url) => { win.location = new URL(url); } },
    addEventListener: (type, fn) => { if (type === 'message') listeners.push(fn); },
    post: (data, origin = win.location.origin) => listeners.forEach((fn) => fn({ data, origin })),
    assigned: null,
    popup: null,
    open() {
      if (blocked) return null;
      win.popup = { closed: false, url: null, location: { set href(u) { win.popup.url = u; } } };
      return win.popup;
    },
  };
  win.location.assign = (u) => { win.assigned = u; };
  return win;
}

/** Follows OpenRouter's (mock) sign-in page: the callback URL it sends the player back to. */
async function signIn(url) {
  const res = await fetch(url, { redirect: 'manual' });
  return new URL(res.headers.get('location'));
}
const tick = () => new Promise((r) => setTimeout(r, 20));

async function setup(t) {
  const mock = await startMock(0, { dir: new URL('../examples/carrowmere/', import.meta.url).pathname });
  t.after(() => { mock.server.closeAllConnections(); mock.server.close(); });
  const base = `http://127.0.0.1:${mock.port}`;
  const mode = (m, extra = {}) => fetch(`${base}/__mode`, { method: 'POST', body: JSON.stringify({ mode: m, ...extra }) });
  return { mock, base, mode };
}

test('PKCE: the challenge is base64url(SHA-256(verifier))', async () => {
  assert.equal(await challengeOf('abc'), createHash('sha256').update('abc').digest('base64url'));
});

test('connect in a popup: the challenge, state, label, limit and expiry; the code exchanged; the key in memory only', async (t) => {
  const { base, mock } = await setup(t);
  const win = fakeWindow();
  const or = createOpenRouter({ base, win, label: 'The Bells of Carrowmere', limit: 1, expiration: '30-days', callbackUrl: '/vendor/opencolumns/web/openrouter-callback.html' });
  const done = or.connect();
  await tick();
  const auth = new URL(win.popup.url);
  assert.equal(auth.pathname, '/auth');
  assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(auth.searchParams.get('key_label'), 'The Bells of Carrowmere');
  assert.equal(auth.searchParams.get('limit'), '1');
  assert.equal(auth.searchParams.get('expiration'), '30-days');
  assert.equal(auth.searchParams.get('callback_url'), 'http://127.0.0.1:8000/vendor/opencolumns/web/openrouter-callback.html');
  assert.ok(!auth.href.includes('verifier'), 'the verifier never goes in a URL');
  const back = await signIn(auth.href);
  // A message from another origin, or with another state, is ignored.
  win.post({ type: MESSAGE, code: back.searchParams.get('code'), state: back.searchParams.get('state') }, 'https://evil.example');
  win.post({ type: MESSAGE, code: back.searchParams.get('code'), state: 'forged' });
  assert.equal(or.connected, false);
  // The callback page (in the popup, same origin) hands the code over.
  win.post({ type: MESSAGE, code: back.searchParams.get('code'), state: back.searchParams.get('state') });
  assert.equal(await done, true);
  assert.equal(or.connected, true);
  assert.equal(mock.state.keys, 1);
  const stored = [...win.localStorage.m.values(), ...win.sessionStorage.m.values()].join(' ');
  assert.ok(!stored.includes('sk-or'), 'the key is in no browser storage');
  or.disconnect();
  assert.equal(or.connected, false);
});

test('a blocked popup: the page goes to OpenRouter and back, and finishes the sign-in on return', async (t) => {
  const { base } = await setup(t);
  const win = fakeWindow({ blocked: true });
  const or = createOpenRouter({ base, win });
  let saved = false;
  or.connect({ beforeRedirect: () => { saved = true; } });
  await tick();
  assert.ok(saved, 'the game is saved first');
  assert.ok(win.assigned.startsWith(`${base}/auth?`));
  assert.ok(win.sessionStorage.getItem('opencolumns.openrouter.pending').includes('verifier'), 'only the verifier waits in sessionStorage');
  const back = await signIn(win.assigned);
  assert.equal(back.pathname, '/play/index.html');
  const again = fakeWindow();
  again.sessionStorage = win.sessionStorage;
  again.location = back;
  const or2 = createOpenRouter({ base, win: again });
  assert.equal(await or2.completeRedirect(), true);
  assert.equal(or2.connected, true);
  assert.equal(again.location.searchParams.get('code'), null, 'the code is taken out of the address');
  assert.equal(again.location.searchParams.get('seed'), 'x');
  assert.equal(win.sessionStorage.getItem('opencolumns.openrouter.pending'), null);
});

async function connected(base) {
  const win = fakeWindow();
  const or = createOpenRouter({ base, win, title: 'The Bells of Carrowmere', referer: 'http://127.0.0.1:8000' });
  const done = or.connect();
  await tick();
  const back = await signIn(win.popup.url);
  win.post({ type: MESSAGE, code: back.searchParams.get('code'), state: back.searchParams.get('state') });
  await done;
  return or;
}

test('the wire through the player\'s key: the same prompts and schema as the relay, checked stories', async (t) => {
  const { base, mock } = await setup(t);
  const or = await connected(base);
  const en = engine();
  const wire = createWire({ engine: en, openrouter: or });
  const st = en.newGame({ seed: 'byok' });
  const r = await wire.fetchDay(en.compact(st, 2));
  assert.equal(r.source, 'openrouter');
  assert.ok(r.stories.length >= 5);
  for (const s of r.stories) assert.deepEqual(en.tools.checkStory(s), []);
  const sent = mock.state.bodies[0];
  const G = writer(example);
  assert.equal(sent.messages[0].content, G.prompts.wireSystem, 'the relay\'s prompt, word for word');
  assert.equal(sent.model, 'anthropic/claude-haiku-5.5');
  assert.equal(sent.response_format.json_schema.strict, true);
  assert.deepEqual(sent.provider, { require_parameters: true });
  assert.match(mock.state.headers.authorization, /^Bearer sk-or-v1-mock-/);
  assert.equal(mock.state.headers.title, 'The Bells of Carrowmere');
  assert.equal(mock.state.headers.referer, 'http://127.0.0.1:8000');
  // The engine takes them as the day's live wire.
  en.print(st, {});
  en.nextDay(st, { live: r.stories });
  assert.equal(st.desks.bell.wireSource, 'live');
  assert.equal(stamp(r.source), 'live · your OpenRouter');
});

test('out of credit, rate limited, a bad key: a short line, then the relay, then the archive', async (t) => {
  const { base, mode } = await setup(t);
  const or = await connected(base);
  const en = engine();
  const problems = [];
  // A relay that answers with stories from the archive.
  const relay = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ stories: en.bank.stories.slice(0, 6).map(({ id, when, ...s }) => s) }));
  });
  await new Promise((r) => relay.listen(0, '127.0.0.1', r));
  t.after(() => relay.close());
  const wire = createWire({ engine: en, openrouter: or, relay: `http://127.0.0.1:${relay.address().port}`, onProblem: (p) => problems.push(p) });
  const req = en.compact(en.newGame({ seed: 'errors' }), 2);
  await mode('credit');
  assert.equal((await wire.fetchDay(req)).source, 'relay');
  await mode('limited');
  assert.equal((await wire.fetchDay(req)).source, 'relay');
  await mode('nokey');
  assert.equal((await wire.fetchDay(req)).source, 'relay');
  assert.deepEqual(problems, ['credit', 'rate', 'key']);
  assert.equal(or.connected, false, 'a key OpenRouter refuses is dropped: reconnect');
  relay.close();
  const offline = createWire({ engine: en, openrouter: or, relay: 'http://127.0.0.1:9' });
  assert.equal((await offline.fetchDay(req)).source, 'archive');
});

test('prefetch, and at most three seconds\' wait for a late wire', async (t) => {
  const { base, mode } = await setup(t);
  const or = await connected(base);
  const en = engine();
  const wire = createWire({ engine: en, openrouter: or, wait: 200 });
  const st = en.newGame({ seed: 'late' });
  await mode('slow', { delay: 1500 });
  wire.prefetch(st, 'bell');
  en.print(st, {});
  const t0 = Date.now();
  const r = await wire.liveFor(st, 2, 'bell');
  assert.equal(r.stories, null);
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(createWire({ engine: en }).sources.length, 0, 'no key, no relay: the archive only');
});

test('models and what a day costs, from OpenRouter\'s public list', async (t) => {
  const { base } = await setup(t);
  const or = createOpenRouter({ base, win: fakeWindow() });
  const models = await or.models();
  const haiku = models.find((m) => m.id === 'anthropic/claude-haiku-5.5');
  assert.equal(haiku.structured, true);
  assert.equal(models.find((m) => m.id === 'some/tiny-model').structured, false);
  assert.equal(costText(costPerDay(haiku)), 'about 4¢ a day');
  assert.equal(costText(0.004), 'about 0.4¢ a day');
  or.model = 'google/gemini-3-flash';
  assert.equal(or.model, 'google/gemini-3-flash');
});

test('the relay URL: a default, ?relay=, ?relay=off', async () => {
  assert.equal(relayUrl('', 'https://r.example'), 'https://r.example');
  assert.equal(relayUrl('?relay=http://127.0.0.1:9000/'), 'http://127.0.0.1:9000');
  assert.equal(relayUrl('?relay=off', 'https://r.example'), null);
  assert.equal(await within(new Promise(() => {}), 30, 'late'), 'late');
});
