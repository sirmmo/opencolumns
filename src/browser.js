// Loading a game folder in a browser, by fetch: loadGameUrl(new URL('game/', location.href)).
import { loadGame } from './game.js';
import { createEngine } from './index.js';

/** The game in the folder at `base` (a URL ending in /), loaded and checked. */
export function loadGameUrl(base, opts = {}) {
  return loadGame(async (name) => {
    const res = await fetch(new URL(name, base));
    if (!res.ok) throw new Error(`${name}: ${res.status}`);
    return res.text();
  }, opts);
}

/** An engine for the game in the folder at `base`. */
export async function engineFromUrl(base, opts = {}) {
  return createEngine(await loadGameUrl(base, opts));
}
