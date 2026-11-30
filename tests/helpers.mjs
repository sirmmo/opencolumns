// Shared by the tests: the example game, and an in-memory game folder to break on purpose.
import { readFileSync } from 'node:fs';
import { loadGame } from '../src/game.js';
import { loadGameDir } from '../src/node.js';
import { createEngine } from '../src/index.js';

export const EXAMPLE = new URL('../examples/carrowmere/', import.meta.url).pathname;
export const example = await loadGameDir(EXAMPLE);
export const engine = () => createEngine(example);

/** The example's files, with some replaced: loadWith({ 'game.toml': (t) => t.replace(...) }). */
export function loadWith(changes = {}, opts = {}) {
  return loadGame((name) => {
    const f = changes[name];
    if (typeof f === 'string') return f;
    const text = readFileSync(`${EXAMPLE}${name}`, 'utf8');
    return f ? f(text) : text;
  }, opts);
}

/** A page from today's wire: the most important stories, each with the slant `pick` chooses. */
export function page(en, st, seat, pick = (s) => s.slants[0]) {
  const d = st.desks[seat];
  const stories = [...d.wire].sort((a, b) => b.importance - a.importance);
  const layout = {};
  en.world.slots.forEach((slot, i) => {
    const s = stories[i];
    if (!s) return;
    const ok = s.slants.filter((k) => !en.blocked(st, k, seat));
    layout[slot.id] = { story: s.id, slant: (pick(s, ok) || ok[0]).id };
  });
  return layout;
}
