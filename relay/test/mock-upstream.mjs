// A stand-in for OpenRouter in the tests (and for trying a game with a "live" wire locally): an
// OpenAI-compatible POST /chat/completions that answers with stories taken from a game's archive,
// and OpenRouter's PKCE pages for the player's own key (GET /auth, POST /api/v1/auth/keys) and
// its list of models (GET /api/v1/models). CORS is open, as OpenRouter's is.
//   node relay/test/mock-upstream.mjs [port] [game folder]
// (then run the relay with OPENAI_BASE_URL=http://127.0.0.1:<port>, or open the game with
// ?openrouter=http://127.0.0.1:<port>)
// Its behaviour is set with POST /__mode {"mode": ...}: ok, messy, garbage, few, no-schema, slow, fail.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseToml } from '../../src/toml.js';
import { readParams, substitute } from '../../src/params.js';

/** The stories of a game folder (as listed in its game.toml). */
export function bankOf(dir) {
  let params = {};
  try { params = readParams(readFileSync(join(dir, 'params.toml'), 'utf8')); } catch { /* none */ }
  const doc = parseToml(substitute(params, 'game.toml', readFileSync(join(dir, 'game.toml'), 'utf8'))).value;
  return [].concat(doc.content.stories).flatMap((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
}
let BANK = bankOf(new URL('../../examples/carrowmere/', import.meta.url).pathname);

function stories(n, day) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const s = structuredClone(BANK[(day * 37 + i * 11) % BANK.length]);
    delete s.id;
    delete s.when;
    s.facts = `${s.facts}`;
    out.push(s);
  }
  return out;
}

function messy(n, day) {
  const list = stories(n + 4, day);
  list[0].importance = 9;                                 // clamped to 5
  list[0].slants[0].spin = 1.7;                           // clamped
  list[0].slants[0].extra = 'x';                          // dropped
  list[1].groups = [list[1].groups[0], 'pirates'];        // pirates dropped
  list[1].slants[1].headline += '.';                      // full stop dropped
  list[2].slants = list[2].slants.slice(0, 2);            // too few slants: the story goes
  list[3].facts = 'Ministers met their counterparts in France to talk about fish.'; // a real country: the story goes
  list[4].slants.forEach((k) => { if (k.lean !== 'gov') for (const a of Object.keys(k.lean)) k.lean[a] = a.length % 2 ? 3 : -4; });  // clamped
  list[5].actors = ['party:nonsense', 'company:Grell Shipping'];                  // the unknown party goes
  return list;
}

export const MODELS = [
  { id: 'anthropic/claude-haiku-5.5', name: 'Anthropic: Claude Haiku 5.5', pricing: { prompt: '0.000001', completion: '0.000005' }, supported_parameters: ['response_format', 'structured_outputs', 'seed'] },
  { id: 'google/gemini-3-flash', name: 'Google: Gemini 3 Flash', pricing: { prompt: '0.0000003', completion: '0.0000025' }, supported_parameters: ['response_format', 'structured_outputs'] },
  { id: 'some/tiny-model', name: 'Tiny', pricing: { prompt: '0.0000001', completion: '0.0000001' }, supported_parameters: ['seed'] },
];

/** A mock server. `opts.dir` is the game folder whose stories it answers with. */
export function startMock(port = 0, opts = {}) {
  if (opts.dir) BANK = bankOf(opts.dir);
  const state = { mode: 'ok', calls: 0, bodies: [], keys: 0, codes: new Map(), auths: [] };
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
  const server = http.createServer((req, res) => {
    let data = '';
    req.on('data', (c) => { data += c; });
    req.on('end', async () => {
      const url = new URL(req.url, 'http://mock');
      const reply = (status, obj) => { res.writeHead(status, { 'content-type': 'application/json', ...cors }); res.end(JSON.stringify(obj)); };
      if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
      if (url.pathname === '/__mode') { Object.assign(state, JSON.parse(data || '{}')); reply(200, {}); return; }
      if (url.pathname === '/__state') { reply(200, { calls: state.calls, mode: state.mode, keys: state.keys, auths: state.auths, last: state.bodies[state.bodies.length - 1] || null, headers: state.headers || null }); return; }
      // OpenRouter's PKCE: the sign-in page answers at once, back to the callback with a code.
      if (url.pathname === '/auth') {
        const code = `code-${state.codes.size + 1}`;
        state.codes.set(code, url.searchParams.get('code_challenge'));
        state.auths.push(Object.fromEntries(url.searchParams));
        const back = new URL(url.searchParams.get('callback_url'));
        back.searchParams.set('code', code);
        if (url.searchParams.get('state')) back.searchParams.set('state', url.searchParams.get('state'));
        res.writeHead(302, { location: back.href });
        res.end();
        return;
      }
      if (url.pathname === '/api/v1/auth/keys') {
        const b = JSON.parse(data || '{}');
        const challenge = state.codes.get(b.code);
        if (!challenge) return reply(400, { error: { message: 'invalid code' } });
        const { createHash } = await import('node:crypto');
        const want = createHash('sha256').update(b.code_verifier || '').digest('base64url');
        state.codes.delete(b.code);
        if (want !== challenge || b.code_challenge_method !== 'S256') return reply(403, { error: { message: 'code_verifier does not match' } });
        state.keys += 1;
        return reply(200, { key: `sk-or-v1-mock-${state.keys}`, user_id: 'user-mock' });
      }
      if (url.pathname === '/api/v1/models') return reply(200, { data: MODELS });
      if (!url.pathname.endsWith('/chat/completions')) { res.writeHead(404, cors); res.end('{}'); return; }
      state.calls += 1;
      const body = JSON.parse(data);
      state.bodies.push(body);
      state.headers = { authorization: req.headers.authorization || null, referer: req.headers['http-referer'] || null, title: req.headers['x-openrouter-title'] || req.headers['x-title'] || null };
      if (state.mode === 'fail') return reply(500, { error: { message: 'upstream down' } });
      if (state.mode === 'nokey') return reply(401, { error: { message: 'No auth credentials found' } });
      if (state.mode === 'credit') return reply(402, { error: { message: 'Insufficient credits' } });
      if (state.mode === 'limited') return reply(429, { error: { message: 'Rate limit exceeded' } });
      if (state.mode === 'no-schema' && body.response_format) return reply(400, { error: { message: 'response_format is not supported' } });
      if (state.mode === 'slow') await new Promise((r) => setTimeout(r, state.delay || 3000));
      const sys = body.messages[0].content;
      const user = body.messages[body.messages.length - 1].content;
      let content;
      if (/ending of a game/.test(sys)) {
        content = JSON.stringify({ title: 'The presses roll on', paragraphs: [
          'The country came through the month a little wiser and a good deal more argumentative, which is how its people like it.',
          'The outlet ends the month believed by most of its readers, a fact its owner finds both useful and inconvenient.',
          'The editor has some savings, a tolerable conscience, and a standing table at the cafe across the square.'] });
      } else if (/Write one local news story from each of these places in .+?, for day (\d+) of \d+: (.+?)\. A reporter/.test(user)) {
        // The local wire: one story from each place asked for, marked with its place.
        const m = /for day (\d+) of \d+: (.+?)\. A reporter/.exec(user);
        const places = m[2].split(', ');
        const list = stories(places.length, Number(m[1]) + 5).map((x, i) => ({ region: places[i], ...x, facts: `${x.facts}`.slice(0, 400) }));
        content = state.mode === 'garbage' ? 'No.' : JSON.stringify({ stories: list });
        if (!body.response_format && state.mode !== 'garbage') content = `\`\`\`json\n${content}\n\`\`\``;
      } else {
        const m = /Write (\d+) wire stories for day (\d+)/.exec(user);
        state.asked = m ? Number(m[1]) : null;
        const n = m ? Number(m[1]) : 10; const day = m ? Number(m[2]) : 1;
        const list = state.mode === 'messy' ? messy(n, day) : state.mode === 'few' ? stories(3, day) : stories(n, day);
        content = state.mode === 'garbage' ? 'Sorry, I cannot help with that.' : JSON.stringify({ stories: list });
        if (!body.response_format && state.mode !== 'garbage') content = `Here you are:\n\`\`\`json\n${content}\n\`\`\``;
      }
      reply(200, { id: 'mock', object: 'chat.completion', model: body.model, choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] });
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, state, port: server.address().port, bank: BANK })));
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const { port } = await startMock(Number(process.argv[2] || 0), { dir: process.argv[3] });
  console.log(`mock upstream on http://127.0.0.1:${port}`);
}
