// The engine on the example game: determinism and replay, editions, scripts at night, several
// outlets in one country, the regional maps, metrics and the event log, the simulator.
import test from 'node:test';
import assert from 'node:assert/strict';
import { engine, page, loadWith } from './helpers.mjs';
import { createEngine } from '../src/index.js';
import { simulate, playGame, builtinStrategies } from '../src/simulate.js';

const clone = (x) => JSON.parse(JSON.stringify(x));
const straight = (s, ok) => ok.reduce((a, b) => (b.spin < a.spin ? b : a));
const critical = (s, ok) => ok.reduce((a, b) => (b.gov < a.gov ? b : a));

function playOut(en, st, pick = straight) {
  while (st.phase !== 'over') {
    for (const seat of st.seats) if (!st.desks[seat].over) en.submit(st, seat, page(en, st, seat, pick));
    if (st.seats.length === 1) { const l = st.desks[st.seats[0]].page; st.log.pop(); st.desks[st.seats[0]].page = null; en.print(st, l); } else en.resolve(st);
    if (st.phase !== 'over') en.nextDay(st);
  }
  return st;
}

test('a game is set by its seed; the state is plain JSON', () => {
  const en = engine();
  const a = en.newGame({ seed: 'x' });
  const b = en.newGame({ seed: 'x' });
  assert.deepEqual(a, b);
  assert.notDeepEqual(en.newGame({ seed: 'y' }).desks.bell.wire.map((s) => s.id), a.desks.bell.wire.map((s) => s.id));
  assert.equal(JSON.stringify(JSON.parse(JSON.stringify(a))), JSON.stringify(a));
  assert.ok(a.desks.bell.wire.length >= 4 && a.desks.bell.wire.length <= 5);
});

test('a whole game replays exactly from its seed and log, live stories included', () => {
  const en = engine();
  const st = en.newGame({ seed: 'replay' });
  en.print(st, page(en, st, 'bell'));
  const live = clone(en.bank.stories.slice(0, 5)).map((s, i) => { delete s.when; return { ...s, id: `live-2-${i + 1}` }; });
  en.nextDay(st, { live });
  assert.equal(st.desks.bell.wireSource, 'live');
  playOut(en, st);
  assert.ok(st.desks.bell.over);
  assert.deepEqual(en.replay(st.seed, clone(st.log)), st);
});

test('an edition: interest sells, spin costs credibility, criticism raises pressure', () => {
  const en = engine();
  const st = en.newGame({ seed: 'edition' });
  const honest = clone(st); const liar = clone(st); const empty = clone(st);
  en.print(honest, page(en, honest, 'bell', straight));
  en.print(liar, page(en, liar, 'bell', critical));
  en.print(empty, {});
  assert.ok(honest.desks.bell.circulation > empty.desks.bell.circulation);
  assert.ok(honest.desks.bell.cred > st.desks.bell.cred);
  assert.ok(liar.desks.bell.cred < honest.desks.bell.cred);
  assert.ok(liar.desks.bell.pressure > honest.desks.bell.pressure);
  assert.ok(empty.desks.bell.report.lines.some((l) => l.k === 'nolead'));
  assert.throws(() => en.print(clone(st), { tale: { story: 'nope', slant: 'plain' } }), /not on today's wire/);
});

test('scripts: groups fire once, outlet events reach their report, the Chamberlain steps up to silence', () => {
  const en = engine();
  const st = en.newGame({ seed: 'steps' });
  const seen = [];
  for (let d = 0; d < 5 && !st.desks.bell.over; d++) {
    st.desks.bell.pressure = 95;                      // past every step: one step a night
    en.print(st, page(en, st, 'bell'));
    seen.push(...st.desks.bell.report.events.map((e) => e.id));
    if (st.phase !== 'over') en.nextDay(st);
  }
  assert.deepEqual(seen.filter((x) => /chamberlain|silenced/.test(x)), ['chamberlain-calls', 'chamberlain-fines', 'silenced']);
  assert.equal(st.desks.bell.over.cause, 'silenced');
  assert.equal(st.desks.bell.stage, 3);
});

test('an election on its day, by the groups\' opinions; the event log tells of it', () => {
  const en = engine();
  const log = [];
  en.on('election', (e) => log.push(e));
  const st = en.newGame({ seed: 'vote' });
  for (const m of Object.keys(st.markets)) for (const g of Object.keys(st.markets[m])) st.markets[m][g].pos = { purse: 0.6, rule: -0.45 };
  for (let d = 1; d < 3; d++) { en.print(st, page(en, st, 'bell')); en.nextDay(st); }
  for (const m of Object.keys(st.markets)) for (const g of Object.keys(st.markets[m])) st.markets[m][g].pos = { purse: 0.6, rule: -0.45 };
  en.print(st, page(en, st, 'bell'));
  assert.equal(log.length, 1);
  assert.equal(log[0].day, 3);
  assert.deepEqual(st.gov.parties, ['companies']);
  assert.ok(st.desks.bell.report.election);
  assert.ok(st.desks.bell.report.events.some((e) => e.id === 'council-changes'));
});

test('two outlets in one country: separate command streams, one resolve, shared readers', () => {
  const en = engine();
  const st = en.newGame({ seed: 'hot-seat', papers: ['bell', 'wren'] });
  assert.deepEqual(st.seats, ['bell', 'wren']);
  en.submit(st, 'bell', page(en, st, 'bell', straight));
  const w = page(en, st, 'wren', critical);
  for (const [slot, p] of Object.entries(w)) en.place(st, 'wren', slot, p.story, p.slant);
  en.unplace(st, 'wren', 'aside2');
  assert.throws(() => en.print(st, {}), /several outlets/);
  const reps = en.resolve(st);
  assert.deepEqual(Object.keys(reps), ['bell', 'wren']);
  assert.ok(!reps.wren.printed.some((p) => p.slot === 'aside2'));
  assert.equal(reps.bell.metrics.seat, 'bell');
  assert.ok(reps.bell.metrics.sales.byRegion.saltings > 0);
  assert.equal(reps.wren.metrics.sales.byRegion.saltings, 0, 'the Wren is not heard in the Saltings');
  assert.ok(en.commandsOf(st, 'wren').every((c) => c.seat === 'wren'));
  en.nextDay(st);
  playOut(en, st);
  const again = en.replay(st.seed, clone(st.log));
  assert.deepEqual(again, st, 'the merged log replays both outlets exactly');
});

test('competition: a rival in the same streets takes readers', () => {
  const en = engine();
  const lowgate = (st) => st.desks.bell.reach.lowgate.guildsfolk;
  let a = 0; let b = 0;
  for (const seed of ['rivals', 'rivals-2', 'rivals-3', 'rivals-4']) {
    const alone = en.newGame({ seed, papers: ['bell'] });
    const both = en.newGame({ seed, papers: ['bell', 'wren'] });
    for (let d = 0; d < 3; d++) {
      en.print(alone, page(en, alone, 'bell'));
      en.submit(both, 'bell', page(en, both, 'bell'));
      en.submit(both, 'wren', page(en, both, 'wren'));
      en.resolve(both);
      en.nextDay(alone); en.nextDay(both);
    }
    a += lowgate(alone); b += lowgate(both);
  }
  assert.ok(b < a, `${b} < ${a}`);
});

test('the maps model: opinion is GlassBox maps per region, spreading to neighbours', () => {
  const en = engine();
  const st = en.newGame({ seed: 'maps' });
  st.markets.saltings.dockhands.pos = { purse: 1, rule: 0.1 };
  const before = st.markets.lowgate.dockhands.pos.purse;
  en.print(st, {});
  assert.ok(st.markets.lowgate.dockhands.pos.purse > before, 'the Saltings\' swing reaches the Lowgate');
  assert.ok(st.markets.saltings.dockhands.pos.purse < 1, 'and fades back home');
  const gossip = en.game.gb.map('Gossip');
  assert.ok(st.gb.maps[gossip].some((v) => v > 0), 'tellers make gossip (a unitRule)');
  assert.ok(st.desks.bell.report.metrics.metrics.Performances >= 1, 'GlassBox metrics reach the record');
});

test('a world event at a place: map conditions and effects in its region', async () => {
  const g = await loadWith({ 'night.col': (t) => t.replace('chance 0.15', 'chance 1') });
  const en = createEngine(g);
  const st = en.newGame({ seed: 'fog' });
  en.print(st, {});
  assert.ok(st.flags.fog > 0);
  assert.ok(st.desks.bell.report.events.some((e) => e.id === 'sea-fog' && e.world));
});

test('every edition yields a metrics record; the event log has every kind', () => {
  const en = engine();
  const types = new Set();
  en.on('*', (e) => types.add(e.type));
  const st = playOut(en, en.newGame({ seed: 'metrics' }));
  const m = en.metrics(st, 'bell');
  for (const k of ['day', 'sales', 'reach', 'cred', 'favour', 'pressure', 'edition', 'opinion', 'gov', 'votes', 'events', 'metrics']) assert.ok(k in m, k);
  assert.equal(Object.values(m.sales.byRegion).reduce((a, b) => a + b, 0) > 0, true);
  for (const t of ['start', 'edition', 'election', 'day', 'over']) assert.ok(types.has(t), t);
});

test('the simulator: built-in strategies, a custom one, two outlets, the same numbers each time', () => {
  const en = engine();
  assert.ok(['straight', 'owner', 'government', 'opposition', 'critic', 'balanced', 'random', 'toward-crown'].every((k) => k in builtinStrategies(en.world)));
  const a = simulate(en, { games: 3, strategies: ['straight', { name: 'loud', score: (c, s, k) => k.spin }] });
  const b = simulate(en, { games: 3, strategies: ['straight', { name: 'loud', score: (c, s, k) => k.spin }] });
  assert.deepEqual(a, b);
  assert.equal(a.runs.length, 2);
  assert.ok(a.runs[0].seats.bell.cred.final > a.runs[1].seats.bell.cred.final, 'spin costs credibility');
  const two = playGame(en, { seed: 'pair', papers: ['bell', 'wren'], strategies: ['straight', 'opposition'] });
  assert.deepEqual(Object.keys(two.seats), ['bell', 'wren']);
  assert.equal(two.seats.wren.strategy, 'opposition');
});

test('the summary and an ending, from the game\'s own causes', () => {
  const en = engine();
  const st = en.newGame({ seed: 'end' });
  st.desks.bell.over = { cause: 'silenced', day: 2 };
  const e = en.ending(st);
  assert.equal(e.title, 'Silenced');
  assert.equal(e.summary.cause, 'silenced');
  assert.ok(['none', 'commons', 'guilds', 'freedom', 'crown'].includes(e.summary.shift));
});
