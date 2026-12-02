// The simulator: plays many seeded games with strategies and measures them. This is how a game's
// designer balances a world: change a parameter, run it again, compare.
//
//   const out = simulate(engine, { games: 40, strategies: ['straight', 'owner'] });
//   console.log(formatSummary(out));
//
// A strategy picks the edition. The built-ins (Column Inches' old balance tool's, made generic)
// score each story's slants and fill the slots with the most important stories, best slant
// first; `random` picks at random; `toward-<end>` leans toward an end of an axis ("toward-order").
// A custom strategy is { name, score(ctx, story, slant) } or { name, layout(ctx) }, where ctx is
// { engine, st, seat, view, rng, lean(slant), dist(a, b) }; `choose(ctx)` answers offers (default:
// the engine's best decision).
import { seedFrom } from './rng.js';

const mulberry = (seed) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** The built-in strategies (Column Inches' balance tool's), for a world. */
export function builtinStrategies(world) {
  const S = {
    straight: { doc: 'the least spun slant of every story', score: (c, s, k) => -k.spin },
    owner: { doc: 'the slant nearest the owner\'s line', score: (c, s, k) => -c.dist(c.lean(k), c.view.owner.line) },
    government: { doc: 'flatter the government', score: (c, s, k) => k.gov - k.spin * 0.2 },
    opposition: { doc: 'attack the government', score: (c, s, k) => -k.gov - k.spin * 0.2 },
    critic: { doc: 'attack the government, near the owner\'s line', score: (c, s, k) => -k.gov - c.dist(c.lean(k), c.view.owner.line) * 0.8 },
    balanced: {
      doc: 'near the owner, little spin, careful when the ministry is angry',
      score: (c, s, k) => -c.dist(c.lean(k), c.view.owner.line) * 0.5 - k.spin * 1.2 - Math.max(0, -k.gov) * (c.view.gov.pressure > 35 ? 1 : 0.1),
    },
    partisan: {
      doc: 'framed, not lied: the slant nearest the owner\'s line with little spin, careful when the ministry is angry',
      score: (c, s, k) => (k.spin <= 0.3 ? 0 : -3) - c.dist(c.lean(k), c.view.owner.line) - k.spin * 0.6 - Math.max(0, -k.gov) * (c.view.gov.pressure > 30 ? 1.5 : 0.2),
    },
    random: { doc: 'any slant, at random', score: (c) => c.rng() },
  };
  for (const a of world.axes) {
    for (const [end, sign] of [[a.low, -1], [a.high, 1]]) {
      S[`toward-${end.id}`] = { doc: `lean toward ${end.label}, with little spin`, score: (c, s, k) => (k.spin <= 0.4 ? sign * c.lean(k)[a.id] : -5) };
    }
  }
  // The old balance tool's names.
  if (S['toward-order']) S.order = { ...S['toward-order'], doc: 'lean toward order (toward-order)' };
  if (S['toward-state']) S.state = { ...S['toward-state'], doc: 'lean toward the state (toward-state)' };
  return S;
}

function strategyOf(engine, s) {
  if (typeof s === 'string') {
    const b = builtinStrategies(engine.world)[s];
    if (!b) throw new Error(`no strategy ${JSON.stringify(s)} (built in: ${Object.keys(builtinStrategies(engine.world)).join(', ')})`);
    return { name: s, ...b };
  }
  if (!s || (!s.score && !s.layout)) throw new Error('a strategy needs score(ctx, story, slant) or layout(ctx)');
  return { name: s.name || 'custom', ...s };
}

/** An edition by a strategy: the most important stories, each with its best-scoring slant. */
export function strategyLayout(engine, st, seat, strategy, rng) {
  const view = engine.view(st, seat);
  const ctx = {
    engine, st, seat, view, rng,
    lean: (k) => engine.leanOf(st, k),
    dist: (a, b) => Math.hypot(...engine.world.axisIds.map((x) => a[x] - b[x])),
  };
  if (strategy.layout) return strategy.layout(ctx);
  // The most important first; a reporter's exclusive (or a leak) counts as a point and a half more.
  const scoop = (s) => (view.scoops && view.scoops[s.id] ? 1.5 : 0);
  const stories = [...view.wire].sort((a, b) => b.importance + scoop(b) - a.importance - scoop(a));
  const layout = {};
  engine.world.slots.forEach((slot, i) => {
    const s = stories[i];
    if (!s) return;
    const ok = s.slants.filter((k) => !engine.blocked(st, k, seat));
    if (!ok.length) return;
    const best = ok.reduce((a, b) => (strategy.score(ctx, s, b) > strategy.score(ctx, s, a) ? b : a));
    layout[slot.id] = { story: s.id, slant: best.id };
  });
  return layout;
}

// ---------------------------------------------------------------------------------------------
// Computer outlets: a seat nobody plays, laid out by a strategy, deterministically from the seed
// and the state, so every browser of an online game makes the same page.

/** The strategies a computer outlet may be given (one per seat, by the seed). */
export const COMPUTER = ['partisan', 'balanced', 'straight'];

/** The strategy of a computer outlet: by the seed and the seat. */
export const computerStrategy = (st, seat, list = COMPUTER) => list[seedFrom(`computer:${st.seed}:${seat}`) % list.length];

/** A computer outlet's page for today. */
export function computerLayout(engine, st, seat, strategy = computerStrategy(st, seat)) {
  const rng = mulberry(seedFrom(`computer:${st.seed}:${seat}:${st.day}`) || 1);
  return strategyLayout(engine, st, seat, strategyOf(engine, strategy), rng);
}

/** Where a computer outlet sends its reporter: where it sells and has looked least lately. */
export function computerRegion(engine, st, seat) {
  const W = engine.world;
  const d = st.desks[seat];
  const regions = W.papers[d.paper].regions;
  const sold = W.regions.filter((r) => (regions.includes('*') || regions.includes(r.id)) && r.id !== W.papers[d.paper].home && !(d.sent || []).includes(r.id));
  if (!sold.length) return null;
  const known = engine.knowledge(st, seat);
  const pop = (r) => Object.values(r.population).reduce((a, b) => a + b, 0);
  const age = (r) => (known[r.id].age === null ? 999 : known[r.id].age);
  return [...sold].sort((a, b) => age(b) - age(a) || pop(b) - pop(a) || W.regionIds.indexOf(a.id) - W.regionIds.indexOf(b.id))[0].id;
}

/**
 * A computer outlet's morning: answers an open choice (the engine's best decision), sends its
 * reporters, and answers a source's leak. Returns what it did.
 */
export function computerMorning(engine, st, seat) {
  const d = st.desks[seat];
  const done = [];
  if (d.over || st.phase !== 'layout') return done;
  if (d.pending) { const k = engine.bestDecision(st, seat); if (k) { engine.decide(st, seat, k); done.push(['choose', k]); } }
  for (let i = (d.sent || []).length; i < engine.rules.reporters.perDay && engine.world.regions.length; i++) {
    const region = computerRegion(engine, st, seat);
    if (!region) break;
    engine.send(st, seat, region);
    done.push(['send', region]);
    if (d.pending) { const k = engine.bestDecision(st, seat); if (k) { engine.decide(st, seat, k); done.push(['choose', k]); } }
  }
  return done;
}

/** Plays one game; `strategies` maps each seat to a strategy. Returns its record. `reporters`:
 * every outlet sends its reporters each morning, as a computer outlet does. */
export function playGame(engine, { seed, papers, strategies, reporters = false }) {
  const st = engine.newGame({ seed, papers });
  const rng = mulberry(seedFrom(`strategy:${seed}`) || 1);
  const morning = () => { if (reporters && st.phase === 'layout') for (const seat of st.seats) computerMorning(engine, st, seat); };
  morning();
  const strat = Object.fromEntries(st.seats.map((s, i) => [s, strategyOf(engine, Array.isArray(strategies) ? strategies[i % strategies.length] : strategies[s] || strategies)]));
  const curves = Object.fromEntries(st.seats.map((s) => [s, []]));
  const elections = [];
  const off = engine.on('election', (e) => elections.push({ day: e.day, kind: e.gov.kind, parties: e.gov.parties, changed: e.changed }));
  const offEd = engine.on('edition', (m) => curves[m.seat].push(m));
  try {
    while (st.phase !== 'over') {
      const layouts = {};
      for (const seat of st.seats) if (!st.desks[seat].over) layouts[seat] = strategyLayout(engine, st, seat, strat[seat], rng);
      if (st.seats.length === 1) engine.print(st, layouts[st.seats[0]]);   // a one-outlet save's shape
      else {
        for (const [seat, layout] of Object.entries(layouts)) engine.submit(st, seat, layout);
        engine.resolve(st);
      }
      if (st.phase === 'over') break;
      const choices = {};
      for (const seat of st.seats) {
        const d = st.desks[seat];
        if (d.over || !d.pending) continue;
        choices[seat] = strat[seat].choose ? strat[seat].choose({ engine, st, seat }) : engine.bestDecision(st, seat);
      }
      engine.nextDay(st, { choices });
      morning();
    }
  } finally { off(); offEd(); }
  const seats = {};
  for (const seat of st.seats) {
    const sum = engine.summary(st, seat);
    const h = st.desks[seat].history;
    seats[seat] = {
      strategy: strat[seat].name,
      summary: sum,
      days: sum.day,
      cause: sum.cause,
      junta: sum.govKind === 'junta',
      maxPressure: Math.max(...h.map((x) => x.pressure)),
      minFavour: Math.min(...h.map((x) => x.favor)),
      sales: st.desks[seat].sales,
      offers: st.desks[seat].offers,
      papers: [...new Set(h.map((x) => x.paper))],
      cred: curves[seat].map((m) => m.cred),
      circulation: curves[seat].map((m) => m.sales.total),
      spin: curves[seat].map((m) => m.edition.spin),
    };
  }
  const standings = st.seats.length > 1 ? Object.fromEntries(['readers', 'cred', 'line', 'mix'].map((k) => [k, engine.standings(st, k)])) : null;
  return { seed, papers: st.seats, elections, seats, standings, governments: engine.summary(st, st.seats[0]).governments, state: st };
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const r = (x, n = 2) => Math.round(x * 10 ** n) / 10 ** n;
const count = (xs) => xs.reduce((o, x) => { o[x] = (o[x] || 0) + 1; return o; }, {});

/**
 * Plays `games` games for each strategy (or each match of strategies, with several papers) and
 * summarises them. Options: games, strategies (names or objects; with several papers, one per
 * seat per match: [['straight', 'owner'], ...]), papers, seed (a prefix), keep (keep each game).
 */
export function simulate(engine, opts = {}) {
  const games = opts.games || 40;
  const papers = opts.papers || engine.world.start.papers;
  const prefix = opts.seed || 'sim';
  const runs = opts.strategies || ['straight', 'owner', 'government', 'opposition', 'balanced', 'random'];
  const out = { world: engine.world.id, name: engine.world.name, games, papers, params: engine.game.params, runs: [] };
  for (const run of runs) {
    const label = Array.isArray(run) ? run.map((s) => (typeof s === 'string' ? s : s.name)).join(' vs ') : typeof run === 'string' ? run : run.name;
    const records = [];
    for (let i = 0; i < games; i++) {
      const g = playGame(engine, { seed: `${prefix}-${label}-${i}`, papers, strategies: Array.isArray(run) ? run : [run], reporters: !!opts.reporters });
      if (!opts.keep) delete g.state;
      records.push(g);
      if (opts.onGame) opts.onGame(g, label, i);
    }
    out.runs.push(summarise(engine, label, records, opts.keep));
  }
  return out;
}

function summarise(engine, label, records, keep) {
  const seats = Object.keys(records[0].seats);
  const days = engine.world.days;
  const perSeat = {};
  for (const seat of seats) {
    const rs = records.map((g) => g.seats[seat]);
    const curve = (k) => Array.from({ length: days }, (_, d) => {
      const xs = rs.map((x) => x[k][d]).filter((x) => x !== undefined);
      return xs.length ? r(mean(xs), k === 'circulation' ? 0 : 3) : null;
    });
    const ds = rs.map((x) => x.days);
    const hist = Array.from({ length: Math.ceil(days / 5) }, (_, i) => ds.filter((d) => d > i * 5 && d <= (i + 1) * 5).length);
    perSeat[seat] = {
      strategy: rs[0].strategy,
      endings: count(rs.map((x) => x.cause)),
      days: { mean: r(mean(ds), 1), min: Math.min(...ds), max: Math.max(...ds), histogram: hist },
      cred: { final: r(mean(rs.map((x) => x.summary.cred))), curve: curve('cred') },
      circulation: { final: Math.round(mean(rs.map((x) => x.summary.circulation))), curve: curve('circulation') },
      spin: r(mean(rs.flatMap((x) => x.spin)), 3),
      conscience: Math.round(mean(rs.map((x) => x.summary.conscience))),
      savings: Math.round(mean(rs.map((x) => x.summary.savings))),
      maxPressure: Math.round(mean(rs.map((x) => x.maxPressure))),
      minFavour: Math.round(mean(rs.map((x) => x.minFavour))),
      sales: r(mean(rs.map((x) => x.sales))),
      offers: r(mean(rs.map((x) => x.offers))),
      shift: count(rs.map((x) => x.summary.shift)),
      moved: r(mean(rs.map((x) => Math.hypot(...engine.world.axisIds.map((a) => x.summary.opinionEnd[a] - x.summary.opinionStart[a])))), 3),
    };
  }
  const byDay = {};
  for (const g of records) for (const e of g.elections) {
    const who = e.kind === 'junta' ? 'junta' : e.parties.map((p) => engine.world.parties[p].name).join('+');
    byDay[e.day] = byDay[e.day] || {};
    byDay[e.day][who] = (byDay[e.day][who] || 0) + 1;
  }
  // Several outlets: how often each comes first, by each scoring (ties count for each).
  let wins = null;
  if (records[0].standings) {
    wins = {};
    for (const k of Object.keys(records[0].standings)) {
      wins[k] = Object.fromEntries(seats.map((x) => [x, 0]));
      for (const g of records) for (const row of g.standings[k]) if (row.rank === 1) wins[k][row.seat] += 1;
    }
  }
  return {
    label,
    wins,
    seats: perSeat,
    elections: byDay,
    changed: r(mean(records.map((g) => g.elections.filter((e) => e.changed).length))),
    juntas: records.filter((g) => Object.values(g.seats).some((x) => x.junta)).length,
    finalGovernment: count(records.map((g) => g.governments[g.governments.length - 1])),
    games: keep ? records : undefined,
  };
}

const spark = (xs) => {
  const v = xs.filter((x) => x !== null);
  if (!v.length) return '';
  const lo = Math.min(...v); const hi = Math.max(...v);
  return xs.map((x) => (x === null ? ' ' : '▁▂▃▄▅▆▇█'[hi === lo ? 3 : Math.round(((x - lo) / (hi - lo)) * 7)])).join('');
};

/** The summary as text, for a terminal. */
export function formatSummary(out) {
  const L = [`${out.name}: ${out.games} games per run, ${out.papers.join(' + ')}`];
  for (const run of out.runs) {
    L.push('', `== ${run.label}`);
    for (const [seat, s] of Object.entries(run.seats)) {
      const who = Object.keys(run.seats).length > 1 ? `${seat} (${s.strategy}) ` : '';
      L.push(`${who}endings ${Object.entries(s.endings).map(([k, v]) => `${k} ${v}`).join(', ')} | days ${s.days.mean} (${s.days.min}-${s.days.max}) [${s.days.histogram.join(' ')}]`);
      L.push(`  credibility ${s.cred.final}  ${spark(s.cred.curve)}  (${s.cred.curve[0]} -> ${s.cred.curve.filter((x) => x !== null).slice(-1)[0]})`);
      L.push(`  circulation ${s.circulation.final}  ${spark(s.circulation.curve)}`);
      L.push(`  spin ${s.spin}  conscience ${s.conscience}  savings ${s.savings}  max pressure ${s.maxPressure}  min favour ${s.minFavour}  sales ${s.sales}  offers ${s.offers}`);
      L.push(`  opinion moved ${s.moved}: ${Object.entries(s.shift).map(([k, v]) => `${k} ${v}`).join(', ')}`);
    }
    if (run.wins) L.push(`  first place (${Object.keys(run.wins).join(' / ')}): ${Object.keys(run.seats).map((seat) => `${seat} ${Object.values(run.wins).map((w) => w[seat]).join('/')}`).join(', ')}`);
    const el = Object.entries(run.elections).map(([d, w]) => `day ${d}: ${Object.entries(w).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ')}`);
    if (el.length) L.push(`  elections (${run.changed} changes a game, ${run.juntas} juntas): ${el.join(' | ')}`);
  }
  return L.join('\n');
}
