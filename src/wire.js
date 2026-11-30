// The live wire, on the game's side: each day's stories from the best source that answers,
//
//   1. the player's own OpenRouter account, if connected (src/openrouter.js),
//   2. the relay, if the game has one and it answers (a server holding the game's own key),
//   3. the archive (the game's own stories, drawn by the engine).
//
// It asks for tomorrow's wire in the background while today's edition is laid out; when the
// player moves on it waits at most `wait` ms (3 s), then uses the archive. Whatever comes back is
// checked again here with the game's story rules. `stamp(source)` names the source for the page.
import { writer, seedNum } from './generate.js';

/** The relay's URL: the game's default, ?relay=<url>, or none with ?relay=off. */
export function relayUrl(search = typeof location !== 'undefined' ? location.search : '', fallback = null) {
  const q = new URLSearchParams(search).get('relay');
  if (q === null) return fallback;
  if (q === '' || q === 'off' || q === 'none') return null;
  return q.replace(/\/+$/, '');
}

async function post(base, path, body, timeout) {
  if (!base || typeof fetch !== 'function') return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Resolves to the promise's value, or to `fallback` after `ms`. */
export function within(promise, ms, fallback = null) {
  return Promise.race([promise, new Promise((r) => setTimeout(() => r(fallback), ms))]);
}

/** What the wire's stamp says for each source. */
export const STAMPS = {
  openrouter: 'live · your OpenRouter',
  relay: 'live · relay',
  archive: 'archive',
  checking: 'checking…',
  off: 'archive',
};
export const stamp = (source) => STAMPS[source] || 'archive';

/**
 * A wire client for a game. Options: engine (createEngine's), relay (a URL or null), openrouter
 * (a createOpenRouter client or null), wait (ms, 3000), timeout (ms per request), onProblem(text).
 */
export function createWire({ engine, relay = null, openrouter = null, wait = 3000, timeout = 60000, onProblem = () => {} }) {
  const G = writer(engine.game);
  let prefetch = null;      // { day, seat, gov, promise, result }

  /** Asks the model through the player's key: { stories } or null. */
  async function viaOpenRouter(job) {
    if (!openrouter || !openrouter.connected) return null;
    const seed = await seedNum(job.seedText);
    let r = await openrouter.chat(G.chatBody(job, openrouter.model, { seed }), { timeout });
    if (r.problem === 'fail' && [400, 404, 422].includes(r.status)) r = await openrouter.chat(G.chatBody(job, openrouter.model, { seed, structured: false }), { timeout });
    if (r.problem) { onProblem(r.problem); return null; }
    const out = G.finish(job, r.content);
    if (!out) onProblem('fail');
    return out;
  }

  /** A day's wire for a compact state: { stories, source } (source 'archive' with no stories). */
  async function fetchDay(compactState) {
    let req;
    try { req = G.wireRequest(compactState); } catch { return { stories: null, source: 'archive' }; }
    const mine = await viaOpenRouter(G.wireJob(req));
    if (mine) return { stories: mine.stories, source: 'openrouter' };
    const raw = await post(relay, '/wire', compactState, timeout);
    const stories = raw ? G.tools.repairWire(raw, compactState.day) : null;
    return stories ? { stories, source: 'relay' } : { stories: null, source: 'archive' };
  }

  const api = {
    /** Which sources are on: 'openrouter', 'relay', or 'off' (the archive only). */
    get sources() { return [openrouter && openrouter.connected ? 'openrouter' : null, relay ? 'relay' : null].filter(Boolean); },
    fetchDay,
    /** Starts asking for the next day's wire for an outlet, from the state as it is now. */
    prefetch(st, seat) {
      const day = st.day + 1;
      if (!api.sources.length || st.phase === 'over' || day > engine.world.days) { prefetch = null; return null; }
      const p = { day, seat, gov: JSON.parse(JSON.stringify(st.gov)), result: undefined, sources: api.sources.join() };
      p.promise = fetchDay(engine.compact(st, day, seat)).then((r) => { p.result = r; return r; });
      prefetch = p;
      return p.promise;
    },
    /** The wire for the day about to start: { stories, source }, at most `wait` ms late. */
    async liveFor(st, day, seat) {
      if (!api.sources.length) return { stories: null, source: 'off' };
      // A wire asked for under another government, or from other sources, is stale.
      if (!prefetch || prefetch.day !== day || prefetch.seat !== seat || prefetch.sources !== api.sources.join() || !engine.sameGovernment({ gov: prefetch.gov }, st)) api.prefetch(st, seat);
      if (!prefetch || prefetch.day !== day) return { stories: null, source: 'archive' };
      if (prefetch.result !== undefined) return prefetch.result;
      return within(prefetch.promise, wait, { stories: null, source: 'archive' });
    },
    /** The first day's wire for a new game with this seed (asked while the title screen shows). */
    firstDay(seed, papers) {
      if (!api.sources.length) return Promise.resolve({ stories: null, source: 'off' });
      const probe = engine.newGame({ seed, papers });
      return fetchDay(engine.compact(probe, 1));
    },
    /** A live ending for a summary (with seed and headlines): { title, paragraphs, source } or null. */
    async ending(req) {
      let r;
      try { r = G.endingRequest(req); } catch { return null; }
      const mine = await viaOpenRouter(G.endingJob(r));
      if (mine) return { ...mine, source: 'openrouter' };
      const raw = await post(relay, '/ending', req, 15000);
      const e = raw ? G.tools.repairEnding(raw) : null;
      return e ? { ...e, source: 'relay' } : null;
    },
    get pending() { return prefetch; },
  };
  return api;
}
