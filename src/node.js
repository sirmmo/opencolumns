// Loading a game folder from disk, in Node: loadGameDir('path/to/game', { params: { days: 20 } }).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadGame } from './game.js';
import { createEngine } from './index.js';

/** The game in a folder, loaded and checked (see loadGame). */
export function loadGameDir(dir, opts = {}) {
  return loadGame((name) => readFileSync(join(dir, name), 'utf8'), opts);
}

/** An engine for the game in a folder. */
export async function engineFromDir(dir, opts = {}) {
  return createEngine(await loadGameDir(dir, opts));
}
