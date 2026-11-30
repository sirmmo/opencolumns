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
  const stories = [...view.wire].sort((a, b) => b.importance - a.importance);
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

/** Plays one game; `strategies` maps each seat to a strategy. Returns its record. */
export function playGame(engine, { seed, papers, strategies }) {
  const st = engine.newGame({ seed, papers });
  const rng = mulberry(seedFrom(`strategy:${seed}`) || 1);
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
  return { seed, papers: st.seats, elections, seats, governments: engine.summary(st, st.seats[0]).governments, state: st };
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
      const g = playGame(engine, { seed: `${prefix}-${label}-${i}`, papers, strategies: Array.isArray(run) ? run : [run] });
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
  return {
    label,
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
    const el = Object.entries(run.elections).map(([d, w]) => `day ${d}: ${Object.entries(w).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ')}`);
    if (el.length) L.push(`  elections (${run.changed} changes a game, ${run.juntas} juntas): ${el.join(' | ')}`);
  }
  return L.join('\n');
}
