// OpenColumns: an engine for games about editing the news under pressure, where everything is
// configured (a game folder: game.toml, params.toml, GlassBox and event scripts, the stories)
// and measured (a record for every edition, an event log, the simulator).
//
//   import { createEngine } from './vendor/opencolumns/src/index.js';
//   import { loadGameUrl } from './vendor/opencolumns/src/browser.js';
//   const engine = createEngine(await loadGameUrl(new URL('game/', location.href)));
//   const st = engine.newGame({ seed: 'ink-4242' });
//   engine.print(st, { lead: { story: st.desks.lantern.wire[0].id, slant: 'straight' } });
//   engine.nextDay(st);
import * as E from './engine.js';
import { govName } from './text.js';

export { loadGame, GameError, buildWorld, checkContent } from './game.js';
export { storyTools } from './story.js';
export { RULE_TABLE, DEFAULT_RULES, DEFAULT_WORDS, SYSTEM_FLAGS, REPORT_LINES, PLACEHOLDERS, snake } from './defaults.js';
export { QUANTITIES, TRIGGERS } from './script.js';
export { SCORINGS, fingerprint } from './engine.js';
export { seedFrom } from './rng.js';
export const VERSION = '0.2.0';

/**
 * An engine for a loaded game. Its functions take and change a plain JSON state; `on(type, fn)`
 * subscribes to the event log: start, submit, edition (the metrics record), event, election,
 * government, decision, over, day, reporter.
 */
export function createEngine(game) {
  const listeners = new Map();
  const emit = (type, data) => {
    for (const fn of listeners.get(type) || []) fn(data);
    for (const fn of listeners.get('*') || []) fn({ type, ...data });
  };
  const C = E.context(game, emit);
  const tools = C.tools;
  return {
    game, world: game.world, rules: game.world.rules, words: game.world.words, bank: C.bank, tools, context: C,
    on(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
      return () => listeners.get(type).delete(fn);
    },
    newGame: (opts) => E.newGame(C, opts),
    print: (st, layout, seat) => E.print(C, st, layout, seat),
    submit: (st, seat, layout) => E.submit(C, st, seat, layout),
    place: (st, seat, slot, story, slant) => E.place(C, st, seat, slot, story, slant),
    unplace: (st, seat, slot) => E.unplace(C, st, seat, slot),
    send: (st, seat, region, opts) => E.send(C, st, seat, region, opts),
    decide: (st, seat, decision) => E.decide(C, st, seat, decision),
    knowledge: (st, seat) => E.knowledge(C, st, seat),
    localStories: (st, region) => E.localStories(C, st, region),
    frontPages: E.frontPages,
    standings: (st, scoring) => E.standings(C, st, scoring),
    fingerprint: E.fingerprint,
    resolve: (st) => E.resolve(C, st),
    nextDay: (st, opts = {}) => E.nextDay(C, st, opts),
    replay: (seed, log) => E.replay(C, seed, log),
    commandsOf: E.commandsOf,
    desk: E.deskOf,
    desks: E.desksOf,
    view: (st, seat) => E.view(C, st, seat),
    preview: (st, layout, seat) => E.preview(C, st, E.deskOf(st, seat), layout),
    placed: (st, layout, seat) => E.placed(C, st, E.deskOf(st, seat), layout),
    blocked: (st, slant, seat) => E.blocked(C, st, E.deskOf(st, seat), slant),
    leanOf: (st, slant) => E.leanOf(C, st, slant),
    meets: (st, when, seat) => E.meets(C, st, E.deskOf(st, seat), when),
    elect: (st, noise) => E.elect(C, st, noise),
    meanOpinion: (st) => E.meanOpinion(C, st),
    groupPositions: (st) => E.groupPositions(C, st),
    stageCap: (st) => E.stageCap(C, st),
    sameGovernment: E.sameGovernment,
    bestDecision: (st, seat) => E.bestDecision(C, st, seat),
    govName: (st) => govName(game.world, st),
    fill: (st, text, extra, seat) => E.fill(C, st, E.deskOf(st, seat), text, extra),
    summary: (st, seat) => E.summary(C, st, seat),
    ending: (st, seat) => E.ending(C, st, seat),
    compact: (st, day, seat) => E.compact(C, st, day, seat),
    metrics: E.metrics,
  };
}
