// The OpenColumns engine: pure functions over a JSON game state. All randomness comes from the
// seeded generator kept in the state (src/rng.js), so a game replays exactly from its seed and
// its log of commands (live stories included, which the log keeps).
//
// A day:  the wire is drawn for every outlet  ->  each outlet lays out its edition (its own
// command stream: `submit`, or `place`/`unplace` slot by slot)  ->  `resolve` works out every
// edition's effects at once, then the night (the game's script phases, GlassBox, built-ins)
// ->  the morning-after reports  ->  `nextDay`.
//
// Each outlet has a desk: the editor's seat at it (its paper, owner, credibility, readers,
// pressure, money, conscience, wire, report). The country is shared: the readers' opinions and
// moods (per market), the government, the flags, the elections, GlassBox's maps.
import { seedFrom, rand, randInt, pick, jitter, weighted } from './rng.js';
// (seedFrom also gives the reporters' trips their own draws, apart from the game's generator.)
import { fill as fillText, govName } from './text.js';
import { storyTools, cap } from './story.js';
import { cmpTest, newState as gbNewState, addUnit as gbAddUnit, step as gbStep, emit as gbEmit, around as gbAround } from './glassbox.js';

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const r3 = (x) => Math.round(x * 1000) / 1000;
const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

/** The engine's context for a loaded game: { W, R, gb, script, bank, tools, emit }. */
export function context(game, emit = () => {}) {
  const W = game.world;
  const tools = storyTools(W);
  const stories = game.content.stories;
  const events = game.content.events || { system: {}, world: [] };
  const texts = { ...(events.system || {}) };
  const worldIds = new Set();
  for (const e of events.world || []) { texts[e.id] = e; worldIds.add(e.id); }
  const C = {
    W, R: W.rules, gb: game.gb, script: game.script, tools, emit,
    bank: { stories, byId: new Map(stories.map((s) => [s.id, s])), texts, worldIds, lines: game.content.lines || {}, endings: game.content.endings || {} },
    axes: W.axisIds,
    eventsByPhase: {},
    expire: {},
  };
  C.on = { reporter: [], exposed: [] };
  for (const e of game.script.events) {
    if (e.on) C.on[e.on].push(e);
    else if (e.onExpire) (C.expire[e.onExpire] = C.expire[e.onExpire] || []).push(e);
    else (C.eventsByPhase[e.phase] = C.eventsByPhase[e.phase] || []).push(e);
  }
  // Pre-compute map indexes for speed.
  C.mapIndex = (id) => C.gb.map(id);
  return C;
}

// ---------------------------------------------------------------------------------------------
// Points on the political map

const dist = (C, a, b) => Math.hypot(...C.axes.map((x) => a[x] - b[x]));
const norm = (C, a) => Math.hypot(...C.axes.map((x) => a[x]));
function pt(C, vals) {
  const out = {};
  C.axes.forEach((a, i) => { out[a] = r3(clamp(vals[i], -1, 1)); });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Desks and markets

export const desksOf = (st) => st.seats.map((s) => st.desks[s]);
const alive = (st) => desksOf(st).filter((d) => !d.over);
export const deskOf = (st, seat) => {
  const d = st.desks[seat === undefined ? st.seats[0] : seat];
  if (!d) throw new Error(`no outlet ${seat} in this game (it has ${st.seats.join(', ')})`);
  return d;
};

/** Does the desk's outlet sell in this market? */
function sells(C, desk, m) {
  if (m.id === '*') return true;
  const regions = C.W.papers[desk.paper].regions;
  return regions.includes('*') || regions.includes(m.id);
}
const soldMarkets = (C, desk) => C.W.markets.filter((m) => sells(C, desk, m));

function circulationOf(C, desk) {
  let n = 0;
  for (const m of soldMarkets(C, desk)) for (const id of C.W.groupIds) n += m.pop[id] * desk.reach[m.id][id] * 1000;
  return Math.round(n);
}

/** Each group's position across the country (its market's, or the population-weighted mean). */
export function groupPositions(C, st) {
  const out = {};
  const W = C.W;
  for (const id of W.groupIds) {
    if (W.markets.length === 1) { out[id] = { ...st.markets[W.markets[0].id][id].pos }; continue; }
    let n = 0;
    const s = C.axes.map(() => 0);
    for (const m of W.markets) {
      const w = m.pop[id];
      C.axes.forEach((a, i) => { s[i] += st.markets[m.id][id].pos[a] * w; });
      n += w;
    }
    out[id] = n ? pt(C, s.map((x) => x / n)) : { ...W.groups[id].home };
  }
  return out;
}

function groupMoods(C, st) {
  const out = {};
  for (const id of C.W.groupIds) {
    let n = 0; let s = 0;
    for (const m of C.W.markets) { s += st.markets[m.id][id].mood * m.pop[id]; n += m.pop[id]; }
    out[id] = C.W.markets.length === 1 ? st.markets[C.W.markets[0].id][id].mood : n ? r3(s / n) : 0;
  }
  return out;
}

/** The population-weighted mean of the groups' positions. */
export function meanOpinion(C, st) {
  const s = C.axes.map(() => 0);
  let n = 0;
  for (const m of C.W.markets) {
    for (const id of C.W.groupIds) {
      const w = m.pop[id];
      C.axes.forEach((a, i) => { s[i] += st.markets[m.id][id].pos[a] * w; });
      n += w;
    }
  }
  return pt(C, s.map((x) => x / n));
}

/** A desk's overall readership of a group (its share of the group's households, everywhere). */
function deskReach(C, desk, id) {
  const ms = soldMarkets(C, desk);
  if (C.W.markets.length === 1) return desk.reach[C.W.markets[0].id][id];
  let n = 0; let s = 0;
  for (const m of C.W.markets) { const w = m.pop[id]; n += w; if (ms.includes(m)) s += desk.reach[m.id][id] * w; }
  return n ? r3(s / n) : 0;
}

// ---------------------------------------------------------------------------------------------
// Starting

function newDesk(C, st, seat, paper) {
  const W = C.W; const R = C.R;
  const o = W.owners[W.papers[paper].owner];
  const desk = {
    seat, paper,
    owner: { id: W.papers[paper].owner, line: { ...o.line }, interest: { ...o.interest }, favor: R.favour.startFavor, warnings: 0, lastWarn: 0 },
    cred: R.credibility.start,
    reach: {},
    circulation: 0,
    pressure: 0,
    stage: 0,
    you: { savings: R.you.savings, conscience: R.you.conscience, costs: 0 },
    flags: {},
    used: [],
    recentTopics: [],
    sales: 0,
    offers: 0,
    wire: [],
    wireSource: 'bank',
    page: null,
    pending: null,
    report: null,
    over: null,
    history: [],
    seenEvents: [],
    sent: [],          // regions its reporters went to today
    scoops: {},        // today's exclusives and leaks: story id -> { region, leak, false }
    known: {},         // what it knows of each region: region id -> a survey (see survey())
    front: null,       // its last printed front page (public, unlike its report)
  };
  for (const m of soldMarkets(C, desk)) desk.reach[m.id] = Object.fromEntries(W.groupIds.map((g) => [g, R.circulation.startReach]));
  return desk;
}

/** A new game: the country, the outlets in play, the first day's wires (live stories if given). */
export function newGame(C, { seed = C.W.id, papers = C.W.start.papers, live = null } = {}) {
  const W = C.W; const R = C.R;
  if (!papers.length || new Set(papers).size !== papers.length) throw new Error('a game needs one or more different outlets');
  for (const p of papers) if (!W.papers[p]) throw new Error(`there is no outlet ${p}`);
  const st = {
    v: 2,
    engine: 'opencolumns',
    world: W.id,
    seed: String(seed),
    rng: seedFrom(seed),
    day: 1,
    phase: 'layout',
    gov: null,
    votes: {},
    markets: {},
    flags: {},
    nextElection: R.calendar.electionEvery,
    seenEvents: [],
    seats: [...papers],
    desks: {},
    gb: null,
    over: null,
    log: [],
  };
  for (const m of W.markets) {
    st.markets[m.id] = {};
    for (const id of W.groupIds) {
      const h = W.groups[id].home;
      st.markets[m.id][id] = { pos: pt(C, C.axes.map((a) => h[a] + jitter(st, R.opinion.startJitter))), mood: R.opinion.startMood };
    }
  }
  for (const p of papers) st.desks[p] = newDesk(C, st, p, p);
  for (const d of desksOf(st)) d.circulation = circulationOf(C, d);
  setGovernment(C, st, elect(C, st, R.elections.startNoise));
  for (const d of desksOf(st)) d.history.push(snapshot(C, st, d));
  initGlassBox(C, st);
  const lives = liveBySeat(st, live);
  for (const d of desksOf(st)) drawWire(C, st, d, lives[d.seat]);
  st.trips = { day: st.day, regions: {}, local: null };
  for (const d of desksOf(st)) surveyHome(C, st, d);
  if (st.seats.length === 1) st.log.push({ t: 'start', live: st.desks[st.seats[0]].wireSource === 'live' ? st.desks[st.seats[0]].wire : null });
  else st.log.push({ t: 'start', papers: [...papers], live: Object.fromEntries(desksOf(st).filter((d) => d.wireSource === 'live').map((d) => [d.seat, d.wire])) });
  C.emit('start', { seed: st.seed, papers: [...papers] });
  return st;
}

function liveBySeat(st, live) {
  if (!live) return {};
  if (Array.isArray(live)) return { [st.seats[0]]: live };
  return live;
}

function snapshot(C, st, desk) {
  return {
    day: st.day, circulation: desk.circulation, cred: r3(desk.cred), favor: Math.round(desk.owner.favor),
    pressure: Math.round(desk.pressure), gov: { ...st.gov.line }, owner: { ...desk.owner.line }, groups: groupPositions(C, st),
    paper: desk.paper, govName: govName(C.W, st), lean: null,
  };
}

// ---------------------------------------------------------------------------------------------
// GlassBox: regions are places, outlets are units, their numbers mirrored as global resources.

const MIRROR = {
  Copies: { get: (d) => d.circulation, set: (d, v) => { d.circulation = Math.round(v); } },
  Credibility: { get: (d) => d.cred, set: (d, v) => { d.cred = r3(clamp(v, 0, 1)); } },
  Favour: { get: (d) => d.owner.favor, set: (d, v) => { d.owner.favor = clamp(v, 0, 100); } },
  Pressure: { get: (d) => d.pressure, set: (d, v) => { d.pressure = clamp(v, 0, 100); } },
  Savings: { get: (d) => d.you.savings, set: (d, v) => { d.you.savings = v; } },
};
const places = (C) => Math.max(1, C.W.regions.length);
const graphOf = (C) => (C.W.regions.length ? C.W.graph : [[]]);
const homePlace = (C, desk) => Math.max(0, C.W.regionIds.indexOf(C.W.papers[desk.paper].home));

function initGlassBox(C, st) {
  const s = gbNewState(C.gb, places(C), st.seats.length + 1);
  C.gb.maps.forEach((m, i) => {
    const init = C.W.mapInit[m.id];
    if (!init) return;
    for (let p = 0; p < places(C); p++) {
      const r = C.W.regions[p];
      let v = typeof init.init === 'number' ? init.init : 0;
      if (typeof init.init === 'string' && r) v = Number(init.init.split('.').reduce((o, k) => (o == null ? undefined : o[k]), r)) || 0;
      s.maps[i][p] = clamp(v * init.scale, m.min, m.max);
    }
  });
  const unit = C.gb.unit(C.W.outletUnit);
  desksOf(st).forEach((d, i) => { d.unit = gbAddUnit(C.gb, s, unit === null ? 0 : unit, homePlace(C, d), i + 1); });
  st.gb = s;
}

function glassboxNight(C, st, N) {
  const s = st.gb;
  const W = C.W;
  const written = [];
  desksOf(st).forEach((d, i) => {
    s.units[d.unit].alive = !d.over;
    s.units[d.unit].place = homePlace(C, d);
    const acc = s.accounts[i + 1];
    const w = {};
    for (const [id, m] of Object.entries(MIRROR)) {
      const r = C.gb.resource(id);
      if (r === null) continue;
      while (acc.length <= r) acc.push(0);
      acc[r] = m.get(d);
      w[id] = acc[r];
    }
    written.push(w);
  });
  const maps = W.rules.opinion.model === 'maps';
  if (maps) {
    for (const m of W.markets) {
      for (const id of W.groupIds) {
        const g = st.markets[m.id][id];
        for (const a of C.axes) s.maps[C.gb.map(`Opinion.${id}.${a}`)][m.place] = g.pos[a] - W.groups[id].home[a];
        s.maps[C.gb.map(`Mood.${id}`)][m.place] = g.mood;
      }
    }
  }
  gbStep(C.gb, graphOf(C), s);
  if (maps) {
    for (const m of W.markets) {
      for (const id of W.groupIds) {
        const g = st.markets[m.id][id];
        g.pos = pt(C, C.axes.map((a) => W.groups[id].home[a] + s.maps[C.gb.map(`Opinion.${id}.${a}`)][m.place]));
        g.mood = r3(clamp(s.maps[C.gb.map(`Mood.${id}`)][m.place], -1, 1));
      }
    }
  }
  desksOf(st).forEach((d, i) => {
    for (const [id, m] of Object.entries(MIRROR)) {
      const r = C.gb.resource(id);
      if (r !== null && s.accounts[i + 1][r] !== written[i][id]) m.set(d, s.accounts[i + 1][r]);
    }
  });
  C.gb.metrics.forEach((k, i) => { if (s.metrics[i]) N.metrics[k] = (N.metrics[k] || 0) + s.metrics[i]; });
}

// ---------------------------------------------------------------------------------------------
// Elections and governments

/** Votes from the groups' opinions (and their mood toward the government): shares and the result. */
export function elect(C, st, noise = C.R.elections.noise) {
  const W = C.W; const E = C.R.elections;
  const votes = {};
  for (const p of W.partyIds) votes[p] = 0;
  let total = 0;
  for (const m of W.markets) {
    for (const id of W.groupIds) {
      const g = st.markets[m.id][id];
      const w = W.partyIds.map((p) => {
        const d = dist(C, g.pos, W.parties[p].pos);
        const inGov = st.gov && st.gov.kind !== 'junta' && st.gov.parties.includes(p);
        return Math.exp(-(d * d) / E.spread) * (inGov ? Math.exp(E.mood * g.mood) : 1);
      });
      const sum = w.reduce((a, b) => a + b, 0) || 1;
      W.partyIds.forEach((p, i) => { votes[p] += m.pop[id] * (w[i] / sum); });
      total += m.pop[id];
    }
  }
  for (const p of W.partyIds) votes[p] = Math.max(E.minShare, votes[p] / total + (noise ? jitter(st, noise) : 0));
  const sum = W.partyIds.reduce((a, p) => a + votes[p], 0);
  for (const p of W.partyIds) votes[p] = r3(votes[p] / sum);
  const order = [...W.partyIds].sort((a, b) => votes[b] - votes[a]);
  const top = order[0];
  if (votes[top] >= E.single) return { votes, kind: 'single', parties: [top], line: { ...W.parties[top].pos } };
  const others = order.slice(1).sort((a, b) => dist(C, W.parties[a].pos, W.parties[top].pos) - dist(C, W.parties[b].pos, W.parties[top].pos));
  const partner = others.find((p) => votes[top] + votes[p] > E.majority) || order[1];
  const a = votes[top]; const b = votes[partner];
  const line = pt(C, C.axes.map((x) => (W.parties[top].pos[x] * a + W.parties[partner].pos[x] * b) / (a + b)));
  return { votes, kind: 'coalition', parties: [top, partner], line };
}

function setGovernment(C, st, res) {
  const old = st.gov;
  st.votes = res.votes;
  st.gov = { kind: res.kind, parties: res.parties, line: { ...res.line }, since: st.day };
  for (const d of desksOf(st)) {
    d.pressure = old ? r3(d.pressure * C.R.government.keepPressure) : 0;
    if (!old) d.stage = 0;
  }
  if (res.kind === 'coalition') st.flags.coalition = 99; else delete st.flags.coalition;
  delete st.flags.crisis;
}

const govChanged = (a, b) => a.kind !== b.kind || a.parties.join() !== b.parties.join();

/** Has the government changed between two states (so a wire asked for under the old one is stale)? */
export const sameGovernment = (a, b) => !govChanged(a.gov, b.gov);

/** The highest step this government goes to. */
export function stageCap(C, st) {
  const G = C.R.government;
  const top = G.stages.length;
  if (st.gov.kind === 'junta' || st.flags.decree) return top;
  const auth = st.gov.line[G.authorityAxis];
  for (const [below, cap2] of G.caps) if (auth < below) return cap2;
  return top;
}

// ---------------------------------------------------------------------------------------------
// Flags and conditions

const flagOn = (C, st, desk, f) => ((C.W.flags[f] && C.W.flags[f].scope === 'outlet') ? (desk ? desk.flags[f] : 0) : st.flags[f]) > 0;

/** Does the state meet a story's conditions, for this outlet? */
export function meets(C, st, desk, when) {
  if (!when) return true;
  const inR = (x, r) => !r || (x >= r[0] && x <= r[1]);
  for (const a of C.axes) if (!inR(st.gov.line[a], when[`gov${cap(a)}`])) return false;
  for (const a of C.axes) if (!inR(desk.owner.line[a], when[`owner${cap(a)}`])) return false;
  if (!inR(st.day, when.day)) return false;
  if (when.flags && !when.flags.every((f) => flagOn(C, st, desk, f))) return false;
  if (when.noFlags && when.noFlags.some((f) => flagOn(C, st, desk, f))) return false;
  if (when.regions) {
    const regions = C.W.papers[desk.paper].regions;
    if (!regions.includes('*') && !when.regions.some((r) => regions.includes(r))) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------------------------
// The wire

/** Is a story drawn on an outlet's daily wire? Local stories only as `[wire] local` says. */
function onWire(C, desk, s) {
  if (!s.when || !s.when.regions) return true;
  const mode = C.R.wire.local;
  if (mode === 'reporter') return false;
  if (mode === 'home') return s.when.regions.includes(C.W.papers[desk.paper].home);
  return true;
}

function drawWire(C, st, desk, live) {
  const Wr = C.R.wire;
  if (Array.isArray(live) && live.length) {
    desk.wire = live.map((s) => clone(s));
    desk.wireSource = 'live';
    for (const s of desk.wire) desk.used.push(s.id);
    return;
  }
  desk.wireSource = 'bank';
  const used = new Set(desk.used);
  const recent = new Map();
  desk.recentTopics.slice(-Wr.recentDays).flat().forEach((t) => recent.set(t, (recent.get(t) || 0) + 1));
  let pool = C.bank.stories.filter((s) => !used.has(s.id) && onWire(C, desk, s) && meets(C, st, desk, s.when));
  const n = Wr.count[0] + randInt(st, Wr.count[1] - Wr.count[0] + 1);
  if (pool.length < n * Wr.lowPool) {
    const printed = new Set(desk.history.flatMap((h) => h.printed || []));
    const again = desk.used.filter((id) => !printed.has(id)).map((id) => C.bank.byId.get(id)).filter((s) => s && onWire(C, desk, s) && meets(C, st, desk, s.when));
    pool = pool.concat(again.slice(0, n * Wr.reuse));
  }
  const picked = [];
  const perTopic = {};
  const weight = (s) => {
    let w = Wr.weightBase + s.importance * Wr.weightImportance;
    if (s.when && s.when.flags) w *= Wr.weightFlagged;
    else if (s.when) w *= Wr.weightConditional;
    w *= recent.has(s.topic) ? Wr.weightRecent : 1;
    return (perTopic[s.topic] || 0) >= Wr.topicCap ? 0 : w;
  };
  while (picked.length < n && pool.length) {
    let ws = pool.map(weight);
    if (!ws.some((w) => w > 0)) ws = pool.map(() => 1);
    const i = weighted(st, ws);
    const s = pool[i];
    pool.splice(i, 1);
    if (picked.some((p) => p.id === s.id)) continue;
    picked.push(s);
    perTopic[s.topic] = (perTopic[s.topic] || 0) + 1;
  }
  if (!picked.some((s) => s.importance >= Wr.leadImportance)) {
    const big = pool.filter((s) => s.importance >= Wr.leadImportance);
    if (big.length && picked.length) picked[picked.length - 1] = pick(st, big);
  }
  desk.wire = picked.map((s) => clone(s));
  for (const s of desk.wire) if (!desk.used.includes(s.id)) desk.used.push(s.id);
}

// ---------------------------------------------------------------------------------------------
// The edition

/** Where a slant sits on the map: its lean, or (for "gov") with the government. */
export function leanOf(C, st, slant) {
  if (slant.lean === 'gov') return pt(C, C.axes.map((a) => st.gov.line[a] * C.R.opinion.govLeanShare));
  return slant.lean;
}

/** Does the censor stop this slant, for this outlet? */
export function blocked(C, st, desk, slant) {
  return flagOn(C, st, desk, 'censor') && slant.gov <= C.R.government.censorBlocks;
}

/** The placed stories of a layout ({ slotId: { story, slant } }), checked. Throws on a bad layout. */
export function placed(C, st, desk, layout) {
  const out = [];
  const seen = new Set();
  for (const slot of C.W.slots) {
    const p = layout && layout[slot.id];
    if (!p) continue;
    const story = desk.wire.find((s) => s.id === p.story);
    if (!story) throw new Error(`${slot.id}: ${p.story} is not on today's wire`);
    if (seen.has(story.id)) throw new Error(`${story.id} is placed twice`);
    seen.add(story.id);
    const slant = story.slants.find((k) => k.id === p.slant);
    if (!slant) throw new Error(`${story.id}: no slant ${p.slant}`);
    if (blocked(C, st, desk, slant)) throw new Error(`${story.id}: the censor blocks ${p.slant}`);
    out.push({ slot, story, slant, w: slot.w, lean: leanOf(C, st, slant) });
  }
  for (const k of Object.keys(layout || {})) if (!C.W.slots.some((s) => s.id === k)) throw new Error(`there is no slot ${k}`);
  return out;
}

const closeness = (C, lean, line) => C.R.favour.close - dist(C, lean, line);

/** What an edition as laid out so far would do: its lean, and hints for the owner, ministry, credibility. */
export function preview(C, st, desk, layout) {
  const G = C.R.government;
  const list = placed(C, st, desk, layout);
  const W = list.reduce((a, p) => a + p.w, 0);
  if (!W) return { lean: null, owner: 0, ministry: 0, spin: 0, count: 0 };
  const s = C.axes.map(() => 0);
  let own = 0; let crit = 0; let spin = 0;
  for (const p of list) {
    C.axes.forEach((a, i) => { s[i] += p.lean[a] * p.w; });
    own += closeness(C, p.lean, desk.owner.line) * p.w;
    crit += p.w * (Math.max(0, -p.slant.gov) * (G.critBase + p.story.importance / G.critScale)) - p.w * Math.max(0, p.slant.gov) * G.forecastPraise;
    spin += p.w * p.slant.spin;
  }
  return { lean: pt(C, s.map((x) => x / W)), owner: r3(own / W), ministry: r3(crit), spin: r3(spin / W), count: list.length };
}

/** An outlet's layout for today (its command): checked now, used when the day resolves. */
export function submit(C, st, seat, layout, log = true) {
  if (st.phase !== 'layout') throw new Error('not laying out an edition');
  const desk = deskOf(st, seat);
  if (desk.over) throw new Error(`${seat}'s game is over`);
  placed(C, st, desk, layout || {});
  desk.page = clone(layout || {});
  if (log) st.log.push({ t: 'submit', seat: desk.seat, day: st.day, layout: clone(layout || {}) });
  C.emit('submit', { seat: desk.seat, day: st.day });
}

/** One slot of an outlet's edition (a command small enough for a lockstep room). */
export function place(C, st, seat, slot, story, slant) {
  const desk = deskOf(st, seat);
  const page = { ...(desk.page || {}) };
  for (const [k, v] of Object.entries(page)) if (v.story === story) delete page[k];
  page[slot] = { story, slant };
  submit(C, st, seat, page, false);
  st.log.push({ t: 'place', seat: desk.seat, day: st.day, slot, story, slant });
}

export function unplace(C, st, seat, slot) {
  const desk = deskOf(st, seat);
  const page = { ...(desk.page || {}) };
  delete page[slot];
  submit(C, st, seat, page, false);
  st.log.push({ t: 'unplace', seat: desk.seat, day: st.day, slot });
}

/** A one-outlet game: lays out and prints the edition, and works out the night. Returns the report. */
export function print(C, st, layout, seat) {
  if (st.phase !== 'layout') throw new Error('not laying out an edition');
  if (st.seats.length !== 1) throw new Error('several outlets play: submit each edition, then resolve the day');
  const desk = deskOf(st, seat);
  placed(C, st, desk, layout);
  st.log.push({ t: 'print', day: st.day, layout: clone(layout) });
  desk.page = clone(layout);
  return resolveDay(C, st)[desk.seat];
}

/** Resolves the day: every outlet's edition (as submitted; none is an empty one), then the night. */
export function resolve(C, st) {
  if (st.phase !== 'layout') throw new Error('not laying out an edition');
  st.log.push({ t: 'resolve', day: st.day });
  return resolveDay(C, st);
}

function resolveDay(C, st) {
  const W = C.W; const R = C.R;
  const Rc = R.circulation; const Rk = R.credibility; const Ro = R.opinion; const Rw = R.favour; const G = R.government; const Y = R.you;
  const live = alive(st);
  const prevPos = groupPositions(C, st);
  const ed = new Map();
  for (const desk of live) {
    // A source's offer not taken by the time the page goes to press walks away.
    if (desk.pending && desk.pending.kind === 'leak') desk.pending = null;
    for (const sc of Object.values(desk.scoops || {})) {
      if (!sc.leak) sc.shared = ((st.trips && st.trips.regions[sc.region]) ? st.trips.regions[sc.region].seats.length : 0) > 1;
    }
    const layout = desk.page || {};
    const list = placed(C, st, desk, layout);
    const rep = { day: st.day, lines: [], events: [], moves: [], election: null };
    const before = { circulation: desk.circulation, cred: desk.cred, favor: desk.owner.favor, pressure: desk.pressure, savings: desk.you.savings, conscience: desk.you.conscience };
    ed.set(desk, { layout, list, rep, before, W: list.reduce((a, p) => a + p.w, 0) });
  }

  // Circulation: each outlet's target readership of each group, in each market it sells in.
  const targets = new Map();
  for (const desk of live) {
    const e = ed.get(desk);
    const { list } = e;
    const lastLead = desk.recentTopics.length ? desk.recentTopics[desk.recentTopics.length - 1][0] : null;
    const topicCount = {};
    for (const p of list) topicCount[p.story.topic] = (topicCount[p.story.topic] || 0) + 1;
    let dull = 0;
    const lead = list.find((p) => p.slot.id === W.leadSlot);
    if (!lead) dull += Rc.noLead;
    else if (lead.story.topic === lastLead) dull += Rc.sameLead;
    for (const n of Object.values(topicCount)) if (n > Rc.repeatOver) dull += Rc.repeat * (n - Rc.repeatOver);
    dull += Rc.emptySlot * (W.slots.length - list.length);
    if (list.length && list.every((p) => p.story.importance <= Rc.triviaMax)) dull += Rc.trivia;
    const missed = desk.wire.filter((s) => s.importance >= Rc.bigStory && !list.some((p) => p.story.id === s.id));
    Object.assign(e, { dull, lead, missed });
    const t = {};
    for (const m of soldMarkets(C, desk)) {
      t[m.id] = {};
      const local = (topic) => {
        if (m.place === null) return 1;
        const k = C.gb.map(`Interest.${topic}`);
        return k === null ? 1 : 1 + Rc.localInterest * st.gb.maps[k][m.place];
      };
      for (const id of W.groupIds) {
        const g = st.markets[m.id][id];
        const info = W.groups[id];
        let interest = 0; let agree = 0;
        for (const p of list) {
          const follows = info.interests.includes(p.story.topic);
          const named = p.story.groups.includes(id);
          const f = follows && named ? Rc.both : follows || named ? 1 : Rc.offTopic;
          const sc = desk.scoops && desk.scoops[p.story.id];
          if (sc) interest += p.w * (p.story.importance / 5) * f * (m.place === null ? 1 : local(p.story.topic)) * scoopFactor(C, sc, m, id);
          else if (m.place === null) interest += p.w * (p.story.importance / 5) * f;
          else interest += p.w * (p.story.importance / 5) * f * local(p.story.topic);
          const mm = Math.min(1, norm(C, p.lean));
          agree += p.w * mm * (Rc.agreeRadius - dist(C, p.lean, g.pos));
        }
        interest /= Rc.interestScale;
        agree = e.W ? agree / e.W : 0;
        let miss = 0;
        for (const s of missed) if (s.groups.includes(id) || info.interests.includes(s.topic)) miss += Rc.missed;
        t[m.id][id] = clamp((Rc.base + Rc.interest * interest + Rc.agree * agree - dull - miss)
          * (Rc.cred[0] + Rc.cred[1] * desk.cred), Rc.range[0], Rc.range[1]);
      }
    }
    targets.set(desk, t);
  }
  // Competition: where several outlets sell, readers who take all of them are capped.
  if (live.length > 1) {
    for (const m of W.markets) {
      for (const id of W.groupIds) {
        const here = live.filter((d) => targets.get(d)[m.id]);
        const sum = here.reduce((a, d) => a + targets.get(d)[m.id][id], 0);
        if (sum > R.market.saturation) for (const d of here) targets.get(d)[m.id][id] *= R.market.saturation / sum;
      }
    }
  }
  for (const desk of live) {
    const t = targets.get(desk);
    for (const mid of Object.keys(t)) for (const id of W.groupIds) {
      desk.reach[mid][id] = r3(desk.reach[mid][id] + (t[mid][id] - desk.reach[mid][id]) * Rc.rate);
    }
    desk.circulation = circulationOf(C, desk);
  }

  // Credibility.
  for (const desk of live) {
    const e = ed.get(desk);
    let spinCost = 0; let gain = 0;
    for (const p of e.list) {
      spinCost += p.w * Math.max(0, p.slant.spin - Rk.spinFree) ** Rk.spinPower * Rk.spinCost;
      if (p.slant.spin <= Rk.straight) gain += p.w * Rk.straightGain * (Rk.ceiling - desk.cred);
    }
    e.cred0 = desk.cred;
    e.spinCost = spinCost;
    desk.cred = r3(clamp(desk.cred - spinCost + gain - e.missed.length * Rk.missedBig, 0, 1));
  }

  // Opinion and mood toward the government, where each outlet is read.
  for (const desk of live) {
    const e = ed.get(desk);
    for (const p of e.list) {
      const mm = Math.min(1, norm(C, p.lean));
      for (const m of soldMarkets(C, desk)) {
        for (const id of W.groupIds) {
          const g = st.markets[m.id][id];
          const cares = p.story.groups.includes(id) || W.groups[id].interests.includes(p.story.topic);
          const ex = Math.min(1, desk.reach[m.id][id] * Ro.exposure) * (cares ? 1 : Ro.offTopicExposure);
          const k = Ro.push * p.w * e.cred0 * ex * mm;
          g.pos = pt(C, C.axes.map((a) => g.pos[a] + k * (p.lean[a] - g.pos[a])));
          g.mood = r3(clamp(g.mood + Ro.moodPush * p.w * e.cred0 * ex * p.slant.gov, -1, 1));
        }
      }
    }
  }
  for (const m of W.markets) {
    for (const id of W.groupIds) {
      const g = st.markets[m.id][id];
      const h = W.groups[id].home;
      if (Ro.model === 'groups') {
        g.pos = pt(C, C.axes.map((a) => g.pos[a] + (h[a] - g.pos[a]) * Ro.homePull + jitter(st, Ro.noise)));
        g.mood = r3(g.mood * Ro.moodDecay);
      } else {
        g.pos = pt(C, C.axes.map((a) => g.pos[a] + jitter(st, Ro.noise)));
      }
    }
  }

  // The owner, the government, the editor.
  for (const desk of live) {
    const e = ed.get(desk);
    const pv = preview(C, st, desk, e.layout);
    e.pv = pv;
    const salesChange = e.before.circulation ? (desk.circulation - e.before.circulation) / e.before.circulation : 0;
    let dFavor = e.W ? Rw.weight * pv.owner : Rw.emptyPage;
    dFavor += clamp(Rw.sales * salesChange, -Rw.salesCap, Rw.salesCap);
    if (!e.lead) dFavor -= Rw.noLead;
    e.dFavor = dFavor;
    desk.owner.favor = r3(clamp(desk.owner.favor + dFavor, 0, 100));

    let crit = 0; let praise = 0;
    for (const p of e.list) {
      crit += p.w * Math.max(0, -p.slant.gov) * (G.critBase + p.story.importance / G.critScale);
      praise += p.w * Math.max(0, p.slant.gov);
    }
    let f = G.tolerance[0] + G.tolerance[1] * clamp(st.gov.line[G.authorityAxis] + G.tolerance[2], 0, G.tolerance[3]);
    if (st.gov.kind === 'junta') f *= G.junta;
    if (st.flags.decree) f *= G.decree;
    desk.pressure = r3(clamp(desk.pressure + G.crit * crit * f - G.praise * praise - G.decay, 0, 100));

    let dCon = 0;
    for (const p of e.list) {
      dCon -= p.w * Math.max(0, p.slant.spin - Y.spinFree) * Y.spinCost;
      if (p.slant.spin <= Rk.straight && p.story.importance >= Y.bigImportance) dCon += p.w * Y.straightBig;
    }
    if (e.list.length && e.list.every((p) => p.slant.spin <= Y.honestMax)) dCon += Y.honestPage;
    if (desk.flags.censor) dCon -= Y.censorCost;
    desk.you.conscience = r3(clamp(desk.you.conscience + dCon, 0, 100));
    desk.you.savings += Y.salary - Y.living - desk.you.costs;

    desk.recentTopics.push(e.list.slice().sort((a, b) => b.w - a.w).map((p) => p.story.topic));
    if (desk.recentTopics.length > R.report.recentTopics) desk.recentTopics.shift();
  }

  // The night.
  const N = { ed, skip: new Set(), metrics: {}, aliveAtStart: new Set(live) };
  // A leak printed that turns out false: found out tonight (the game's `on exposed` events).
  for (const desk of live) {
    for (const p of ed.get(desk).list) {
      const sc = desk.scoops && desk.scoops[p.story.id];
      if (!sc || !sc.leak || !sc.false) continue;
      sc.exposed = true;
      const place = C.W.regionIds.indexOf(sc.region);
      const extra = { region: regionName(C, sc.region), headline: fill(C, st, desk, p.slant.headline) };
      for (const e of C.on.exposed) runEvent(C, st, N, e, desk, place < 0 ? null : place, new Set(), extra);
      N.metrics.Exposed = (N.metrics.Exposed || 0) + 1;
    }
  }
  night(C, st, N);

  // The reports.
  const out = {};
  const posNow = groupPositions(C, st);
  for (const desk of live) {
    const e = ed.get(desk);
    const rep = e.rep;
    rep.circulation = desk.circulation; rep.dCirc = desk.circulation - e.before.circulation;
    rep.cred = desk.cred; rep.dCred = r3(desk.cred - e.before.cred);
    rep.favor = Math.round(desk.owner.favor); rep.dFavor = Math.round(desk.owner.favor - e.before.favor);
    rep.pressure = Math.round(desk.pressure); rep.dPressure = Math.round(desk.pressure - e.before.pressure);
    rep.stage = desk.stage;
    rep.savings = desk.you.savings; rep.dSavings = desk.you.savings - e.before.savings;
    rep.conscience = Math.round(desk.you.conscience); rep.dConscience = Math.round(desk.you.conscience - e.before.conscience);
    for (const id of W.groupIds) {
      const d = {};
      for (const a of C.axes) d[a] = r3(posNow[id][a] - prevPos[id][a]);
      if (norm(C, d) >= R.report.moves) rep.moves.push({ group: id, d });
    }
    rep.moves.sort((a, b) => norm(C, b.d) - norm(C, a.d));
    rep.lines = reportLines(C, st, desk, e);
    rep.printed = e.list.map((p) => ({ slot: p.slot.id, story: p.story.id, slant: p.slant.id, headline: fill(C, st, desk, p.slant.headline), topic: p.story.topic }));
    const snap = snapshot(C, st, desk);
    snap.day = st.day;
    snap.lean = e.pv.lean;
    snap.printed = e.list.map((p) => p.story.id);
    snap.headline = e.lead ? fill(C, st, desk, e.lead.slant.headline) : null;
    desk.history.push(snap);
    rep.metrics = editionMetrics(C, st, desk, e, N);
    desk.front = frontOf(C, st, desk, e.list);
    desk.report = rep;
    desk.page = null;
    out[desk.seat] = rep;
    C.emit('edition', rep.metrics);
    if (desk.over) C.emit('over', { seat: desk.seat, day: st.day, cause: desk.over.cause });
  }
  if (!alive(st).length) st.over = { day: st.day };
  st.phase = st.over ? 'over' : 'report';
  return out;
}

export function fill(C, st, desk, text, extra) { return fillText(C.W, st, desk, text, extra); }

// ---------------------------------------------------------------------------------------------
// The night: built-in phases and the game's scripts

function night(C, st, N) {
  for (const phase of C.W.night) {
    if (N.skip.has(phase)) continue;
    if (phase === 'flags') countdown(C, st, N);
    else if (phase === 'drift') { for (const d of alive(st)) ownerDrift(C, st, d); }
    else if (phase === 'glassbox') glassboxNight(C, st, N);
    else if (phase === 'end') { for (const d of alive(st)) if (st.day >= C.W.days) d.over = { cause: 'end', day: st.day }; }
    else runPhase(C, st, N, phase);
  }
}

function countdown(C, st, N) {
  const tick = (flags, desk) => {
    for (const k of Object.keys(flags)) {
      if (flags[k] < 90) flags[k] -= 1;
      if (flags[k] <= 0) {
        delete flags[k];
        const groups = new Map();
        const g = (key) => { if (!groups.has(key)) groups.set(key, new Set()); return groups.get(key); };
        for (const e of C.expire[k] || []) {
          if (desk) runEvent(C, st, N, e, desk, null, g(desk.seat));
          else if (e.scope === 'outlet') for (const d of alive(st)) runEvent(C, st, N, e, d, null, g(d.seat));
          else runEvent(C, st, N, e, null, null, g('*'));
        }
      }
    }
  };
  tick(st.flags, null);
  for (const d of desksOf(st)) if (N.aliveAtStart.has(d)) tick(d.flags, d);
}

function ownerDrift(C, st, desk) {
  const o = desk.owner; const Rw = C.R.favour;
  o.line = pt(C, C.axes.map((a) => o.line[a] + (o.interest[a] - o.line[a]) * Rw.drift + jitter(st, Rw.driftNoise)));
}

function runPhase(C, st, N, phase) {
  const opts = C.W.phases[phase] || { max: Infinity, afterOver: false };
  const fired = new Map();   // subject -> groups fired
  let count = 0;
  for (const e of C.eventsByPhase[phase] || []) {
    if (count >= opts.max || N.skip.has(phase)) break;
    let subjects;
    if (e.scope === 'country') subjects = (opts.afterOver || alive(st).length) ? [[null, null]] : [];
    else if (e.scope === 'outlet') subjects = desksOf(st).filter((d) => (opts.afterOver ? N.aliveAtStart.has(d) : !d.over)).map((d) => [d, null]);
    else subjects = (opts.afterOver || alive(st).length) ? C.W.regions.map((r, i) => [null, i]) : [];
    for (const [desk, placeIx] of subjects) {
      if (count >= opts.max || N.skip.has(phase)) break;
      const key = desk ? desk.seat : placeIx === null ? '*' : `@${placeIx}`;
      if (!fired.has(key)) fired.set(key, new Set());
      if (runEvent(C, st, N, e, desk, placeIx, fired.get(key))) count += 1;
    }
  }
}

/** Tries an event for one subject: its conditions, in order, then its effects. True if it fired. */
function runEvent(C, st, N, e, desk, placeIx, groups, extra = {}) {
  if (e.group && groups.has(e.group)) return false;
  const seen = desk ? desk.seenEvents : st.seenEvents;
  const onceKey = placeIx === null ? e.name : `${e.name}@${placeIx}`;
  if (e.once && seen.includes(onceKey)) return false;
  if (e.every > 1 && st.day % e.every !== 0) return false;
  const S = { desk, place: placeIx === null && desk ? homePlace(C, desk) : placeIx, extra: { ...extra }, N, e };
  for (const c of e.conds) if (!test(C, st, S, c)) return false;
  if (e.group) groups.add(e.group);
  if (e.once) seen.push(onceKey);
  for (const x of e.effects) apply(C, st, S, x);
  return true;
}

function quantity(C, st, S, q) {
  const d = S.desk;
  switch (q) {
    case 'day': return st.day;
    case 'daysLeft': return C.W.days - st.day;
    case 'daysToElection': return st.nextElection - st.day;
    case 'nextElection': return st.nextElection;
    case 'govAge': return st.day - st.gov.since;
    case 'apart': return st.gov.kind === 'coalition' ? dist(C, C.W.parties[st.gov.parties[0]].pos, C.W.parties[st.gov.parties[1]].pos) : 0;
    case 'favour': return d.owner.favor;
    case 'favourDelta': { const e = S.N.ed.get(d); return e ? e.dFavor : 0; }
    case 'warnings': return d.owner.warnings;
    case 'sinceWarning': return st.day - d.owner.lastWarn;
    case 'sinceBonus': {
      let n = 0;
      for (let i = d.history.length - 1; i >= 0; i--) { if (d.history[i].bonus) return n; n++; }
      return 9999;
    }
    case 'cred': return d.cred;
    case 'pressure': return d.pressure;
    case 'stage': return d.stage;
    case 'cap': return stageCap(C, st);
    case 'savings': return d.you.savings;
    case 'costs': return d.you.costs;
    case 'conscience': return d.you.conscience;
    case 'circulation': return d.circulation;
    case 'sales': return d.sales;
    case 'offers': return d.offers;
    case 'rivals': return rivals(C, st, d).length;
    default: throw new Error(`unknown quantity ${q}`);
  }
}

function accountValue(C, st, desk, resource) {
  if (MIRROR[resource]) return MIRROR[resource].get(desk);
  const r = C.gb.resource(resource);
  const acc = st.gb.accounts[st.seats.indexOf(desk.seat) + 1];
  return r === null || acc[r] === undefined ? 0 : acc[r];
}

function test(C, st, S, c) {
  const d = S.desk;
  switch (c.t) {
    case 'chance': return rand(st) < c.p;
    case 'q': return cmpTest(c.cmp, quantity(C, st, S, c.q), c.value);
    case 'axis': {
      const line = c.q === 'govLine' ? st.gov.line : c.q === 'ownerLine' ? d.owner.line : meanOpinion(C, st);
      return cmpTest(c.cmp, line[c.axis], c.value);
    }
    case 'flag': return flagOn(C, st, d, c.flag);
    case 'noFlag': return !flagOn(C, st, d, c.flag);
    case 'anyFlag': return c.flags.some((f) => flagOn(C, st, d, f));
    case 'gov': return (st.gov.kind === c.kind) !== c.not;
    case 'pending': return !!d.pending && (!c.kind || d.pending.kind === c.kind);
    case 'noPending': return !d.pending;
    case 'stepUp': return d.stage < stageCap(C, st) && d.pressure >= C.R.government.stages[d.stage];
    case 'stepDown': return d.stage > 0 && d.pressure < C.R.government.stages[d.stage - 1] - C.R.government.stageDown;
    case 'overCap': return d.stage > stageCap(C, st);
    case 'outlet': return d.paper === c.id;
    case 'map': {
      const k = C.gb.map(c.map);
      return cmpTest(c.cmp, k === null ? 0 : st.gb.maps[k][S.place], c.value);
    }
    case 'global': return cmpTest(c.cmp, accountValue(C, st, d, c.resource), c.value);
    default: throw new Error(`unknown condition ${c.t}`);
  }
}

/** The reports an event goes to: its outlet's, or (for the country) every outlet's still playing. */
function reportsFor(st, S) {
  const desks = S.desk ? [S.desk] : desksOf(st).filter((d) => S.N.aliveAtStart.has(d) && (!d.over || d.over.day === st.day));
  return desks.map((d) => [d, S.N.ed.get(d)]).filter(([, e]) => e);
}

function raise(C, st, S, id, more = {}) {
  const t = C.bank.texts[id];
  const text = t ? (Array.isArray(t.text) ? pick(st, t.text) : t.text) : id;
  const extra = { date: `${C.W.words.day} ${st.nextElection}`, ...S.extra };
  for (const [d, e] of reportsFor(st, S)) {
    const ev = { id, title: fill(C, st, d, t ? t.title : id, extra), text: fill(C, st, d, text, extra) };
    if (C.bank.worldIds.has(id)) ev.world = true;
    if (more.choices) ev.choices = more.choices.map((x) => ({ id: x.name, label: fill(C, st, d, x.label, extra) }));
    e.rep.events.push(ev);
    C.emit('event', { seat: d.seat, day: st.day, ...ev });
  }
}

function setFlag(C, st, desk, f, days) {
  const flags = C.W.flags[f].scope === 'outlet' ? desk.flags : st.flags;
  if (days > 0) flags[f] = Math.max(flags[f] || 0, days); else delete flags[f];
}

function marketsFor(C, x) {
  return x.regions ? C.W.markets.filter((m) => m.id === '*' || x.regions.includes(m.id)) : C.W.markets;
}

function switchPaper(C, st, desk, paper, favor) {
  const W = C.W; const Rw = C.R.favour;
  desk.paper = paper;
  const id = W.papers[paper].owner;
  desk.owner = { id, line: { ...W.owners[id].line }, interest: { ...W.owners[id].interest }, favor, warnings: 0, lastWarn: st.day };
  const reach = {};
  for (const m of soldMarkets(C, desk)) {
    reach[m.id] = {};
    for (const g of W.groupIds) reach[m.id][g] = r3((desk.reach[m.id] ? desk.reach[m.id][g] : 0) * Rw.switchKeep + Rw.switchAdd);
  }
  desk.reach = reach;
  desk.circulation = circulationOf(C, desk);
}

/** Outlets an editor could move to: not their own, nor one another player edits. */
function rivals(C, st, desk) {
  const held = new Set(desksOf(st).filter((d) => d !== desk && !d.over).map((d) => d.paper));
  return C.W.paperIds.filter((p) => p !== desk.paper && !held.has(p));
}

function stat(d, s, op, v, st, C) {
  const get = { favour: () => d.owner.favor, warnings: () => d.owner.warnings, savings: () => d.you.savings, costs: () => d.you.costs, conscience: () => d.you.conscience, cred: () => d.cred, pressure: () => d.pressure, stage: () => d.stage }[s];
  const x = op === 'cap' ? stageCap(C, st) : op === 'set' ? v : op === 'mul' ? get() * v : get() + v;
  switch (s) {
    case 'favour': d.owner.favor = clamp(x, 0, 100); break;
    case 'warnings': d.owner.warnings = x; break;
    case 'savings': d.you.savings = x; break;
    case 'costs': d.you.costs = x; break;
    case 'conscience': d.you.conscience = clamp(x, 0, 100); break;
    case 'cred': d.cred = r3(clamp(x, 0, 1)); break;
    case 'pressure': d.pressure = clamp(x, 0, 100); break;
    case 'stage': d.stage = x; break;
    default: break;
  }
}

function apply(C, st, S, x) {
  const W = C.W; const d = S.desk;
  switch (x.t) {
    case 'flag': setFlag(C, st, d, x.flag, x.days); break;
    case 'raise': raise(C, st, S, x.id); break;
    case 'over': d.over = { cause: x.cause, day: st.day }; break;
    case 'stat': stat(d, x.stat, x.op, x.value, st, C); break;
    case 'mark':
      if (x.what === 'warning') d.owner.lastWarn = st.day;
      else d.history[d.history.length - 1].bonus = true;
      break;
    case 'reach': {
      const groups = x.groups || W.groupIds;
      for (const m of marketsFor(C, x)) if (d.reach[m.id]) for (const id of groups) d.reach[m.id][id] = r3(clamp(d.reach[m.id][id] * x.k, C.R.circulation.range[0], C.R.circulation.range[1]));
      break;
    }
    case 'interest': d.owner.interest = pt(C, C.axes.map((a) => d.owner.interest[a] + (x.d[a] || 0))); break;
    case 'push': {
      const groups = x.groups || W.groupIds;
      for (const m of marketsFor(C, x)) for (const id of groups) {
        const g = st.markets[m.id][id];
        g.pos = pt(C, C.axes.map((a) => g.pos[a] + (x.d[a] || 0)));
      }
      break;
    }
    case 'mood': {
      const groups = x.groups || W.groupIds;
      for (const m of marketsFor(C, x)) for (const id of groups) {
        const g = st.markets[m.id][id];
        g.mood = x.op === 'set' ? x.value : r3(clamp(g.mood + x.value, -1, 1));
      }
      break;
    }
    case 'govLine': st.gov.line = pt(C, C.axes.map((a) => st.gov.line[a] + (x.d[a] || 0))); break;
    case 'govJitter': st.gov.line = pt(C, C.axes.map((a) => st.gov.line[a] + jitter(st, x.j))); break;
    case 'govToward': {
      if (st.gov.kind !== 'coalition') break;
      const junior = W.parties[st.gov.parties[1]].pos;
      st.gov.line = pt(C, C.axes.map((a) => st.gov.line[a] + (junior[a] - st.gov.line[a]) * x.k));
      break;
    }
    case 'elect': electNow(C, st, S, x); break;
    case 'snapElection': {
      const snap = st.day + x.days;
      if (snap < st.nextElection && snap <= W.days) { st.nextElection = snap; st.flags.election = x.days; }
      break;
    }
    case 'coup': {
      S.extra.old = govName(W, st);
      S.extra.general = W.junta.leader;
      const auth = C.R.government.authorityAxis;
      st.gov = { kind: 'junta', parties: [], line: pt(C, C.axes.map((a) => (a === auth ? x.line : st.gov.line[a] * x.scale))), since: st.day };
      for (const dd of desksOf(st)) { dd.pressure = Math.max(dd.pressure, x.pressure); dd.stage = Math.max(dd.stage, x.stage); }
      C.emit('government', { day: st.day, gov: clone(st.gov), coup: true });
      break;
    }
    case 'hire': {
      const free = rivals(C, st, d);
      if (!free.length) break;      // nobody left to hire them (the script checks `rivals` first)
      const to = pick(st, free);
      S.extra.old = W.papers[d.paper].name;
      switchPaper(C, st, d, to, x.favour);
      d.offers += 1;
      S.extra.rival = W.papers[to].name;
      break;
    }
    case 'sell': {
      const taken = new Set(desksOf(st).map((dd) => dd.owner.id));
      const buyers = W.buyers.filter((b) => b !== d.owner.id && (st.seats.length === 1 || !taken.has(b)));
      if (!buyers.length) break;
      const b = pick(st, buyers);
      S.extra.old = W.owners[d.owner.id].name;
      d.owner = { id: b, line: { ...W.owners[b].line }, interest: { ...W.owners[b].interest }, favor: x.favour, warnings: 0, lastWarn: st.day };
      d.sales += 1;
      S.extra.buyer = W.owners[b].name;
      S.extra.desc = W.owners[b].desc;
      break;
    }
    case 'offer': {
      const free = rivals(C, st, d);
      if (!free.length) break;
      const to = pick(st, free);
      d.offers += 1;
      const owner = W.owners[W.papers[to].owner];
      d.pending = st.seats.length === 1 ? { kind: 'offer', paper: to } : { kind: 'offer', paper: to, day: st.day };
      Object.assign(S.extra, { rival: W.papers[to].name, rivalOwner: owner.name, rivalDesc: owner.desc });
      raise(C, st, S, x.id, { choices: C.script.decisions.filter((k) => k.for === 'offer') });
      break;
    }
    case 'join': if (d.pending && d.pending.paper && rivals(C, st, d).includes(d.pending.paper)) switchPaper(C, st, d, d.pending.paper, x.favour); break;
    case 'leak': leak(C, st, S, x); break;
    case 'take': take(C, st, d); break;
    case 'skip': for (const p of x.phases) S.N.skip.add(p); break;
    case 'map': {
      const k = C.gb.map(x.map);
      const graph = graphOf(C);
      if (x.op === 'add') gbEmit(graph, st.gb.maps[k], S.place, x.value, x.radius);
      else for (const [p] of gbAround(graph, S.place, x.radius)) st.gb.maps[k][p] = x.op === 'mul' ? st.gb.maps[k][p] * x.value : x.value;
      break;
    }
    case 'global': {
      const cur = accountValue(C, st, d, x.resource);
      const v = x.op === 'set' ? x.value : x.op === 'mul' ? cur * x.value : cur + x.value;
      if (MIRROR[x.resource]) MIRROR[x.resource].set(d, v);
      else st.gb.accounts[st.seats.indexOf(d.seat) + 1][C.gb.resource(x.resource)] = v;
      break;
    }
    case 'log': S.N.metrics[x.metric] = (S.N.metrics[x.metric] || 0) + x.n; break;
    default: throw new Error(`unknown effect ${x.t}`);
  }
}

function electNow(C, st, S, x) {
  const W = C.W; const G = C.R.government; const E = C.R.elections;
  const old = { kind: st.gov.kind, parties: [...st.gov.parties] };
  S.extra.old = govName(W, st);
  const res = elect(C, st);
  setGovernment(C, st, res);
  st.flags.postelection = E.postDays;
  delete st.flags.election;
  const changed = govChanged(old, st.gov);
  if (changed) {
    for (const d of desksOf(st)) {
      d.stage = Math.min(d.stage, G.changedMaxStage);
      if (d.flags.censor) delete d.flags.censor;
    }
    for (const m of W.markets) for (const id of W.groupIds) st.markets[m.id][id].mood = E.newMood;
  }
  st.nextElection = st.day + C.R.calendar.electionEvery;
  const election = { votes: res.votes, gov: { kind: res.kind, parties: res.parties }, changed };
  for (const [, e] of reportsFor(st, S)) e.rep.election = election;
  S.extra.result = W.partyIds.slice().sort((a, b) => res.votes[b] - res.votes[a]).map((p) => `${W.parties[p].name} ${Math.round(res.votes[p] * 100)}%`).join(', ');
  C.emit('election', { day: st.day, ...clone(election) });
  if (changed) C.emit('government', { day: st.day, gov: clone(st.gov) });
  raise(C, st, S, changed ? x.change : x.same);
}

function reportLines(C, st, desk, e) {
  const L = C.bank.lines || {};
  const Rp = C.R.report;
  const out = [];
  const rep = e.rep;
  const say = (k, sub, extra) => {
    const v = L[k] && (sub ? L[k][sub] : L[k]);
    if (Array.isArray(v) && v.length) out.push({ k, text: fill(C, st, desk, pick(st, v), extra) });
  };
  const lead = e.lead;
  const place = (lead && C.W.groups[lead.story.groups[0]].place) || C.W.country.capital;
  const headline = lead ? fill(C, st, desk, lead.slant.headline) : '';
  const pct = rep.dCirc / Math.max(1, desk.circulation - rep.dCirc);
  say('sales', pct > Rp.salesMove ? 'up' : pct < -Rp.salesMove ? 'down' : 'flat', { headline, place });
  if (!lead) say('nolead');
  else if (e.dull >= Rp.dull) say('dull');
  if (e.missed.length) say('missed', null, { headline: fill(C, st, desk, e.missed[0].slants[0].headline) });
  say('cred', rep.dCred <= Rp.credFell ? 'fell' : rep.dCred > Rp.credRose ? 'rose' : 'steady');
  if (desk.cred < Rp.credLow) say('cred', 'low');
  const d = rep.dFavor;
  say('owner', d >= Rp.ownerPleased ? 'pleased' : d <= Rp.ownerAngry ? 'angry' : d < 0 ? 'cool' : 'content');
  if (rep.dPressure >= Rp.ministryAnnoyed && !rep.events.some((x) => x.id.startsWith('ministry') || x.id === 'censor-arrives')) say('ministry', 'annoyed');
  else if (rep.dPressure <= Rp.ministryQuiet && desk.pressure < Rp.ministryQuietBelow) say('ministry', 'quiet');
  if (rep.dConscience <= Rp.conscienceUneasy) say('conscience', 'uneasy');
  else if (rep.dConscience >= Rp.conscienceClear) say('conscience', 'clear');
  return out;
}

// ---------------------------------------------------------------------------------------------
// Measuring: a record for every edition

function editionMetrics(C, st, desk, e, N) {
  const W = C.W;
  const byGroup = {};
  const byRegion = {};
  const ms = soldMarkets(C, desk);
  for (const id of W.groupIds) {
    let n = 0;
    for (const m of ms) n += m.pop[id] * desk.reach[m.id][id] * 1000;
    byGroup[id] = Math.round(n);
  }
  if (W.regions.length) {
    for (const r of W.regions) byRegion[r.id] = 0;
    for (const id of W.groupIds) {
      if (W.markets.length === 1) {
        const total = W.regions.reduce((a, r) => a + (r.population[id] || 0), 0);
        for (const r of W.regions) byRegion[r.id] += total ? byGroup[id] * (r.population[id] || 0) / total : 0;
      } else for (const m of ms) byRegion[m.id] += m.pop[id] * desk.reach[m.id][id] * 1000;
    }
    for (const r of W.regions) byRegion[r.id] = Math.round(byRegion[r.id]);
  } else byRegion['*'] = desk.circulation;
  const list = e.list;
  const Wt = e.W;
  const opinion = meanOpinion(C, st);
  const first = desk.history[0];
  return {
    day: st.day,
    seat: desk.seat,
    paper: desk.paper,
    owner: desk.owner.id,
    sales: { total: desk.circulation, change: desk.circulation - e.before.circulation, byRegion, byGroup },
    reach: Object.fromEntries(W.groupIds.map((id) => [id, deskReach(C, desk, id)])),
    cred: desk.cred,
    favour: r3(desk.owner.favor),
    pressure: r3(desk.pressure),
    stage: desk.stage,
    savings: desk.you.savings,
    conscience: desk.you.conscience,
    edition: {
      stories: list.length,
      spin: Wt ? r3(list.reduce((a, p) => a + p.w * p.slant.spin, 0) / Wt) : 0,
      lean: e.pv.lean,
      gov: Wt ? r3(list.reduce((a, p) => a + p.w * p.slant.gov, 0) / Wt) : 0,
      straight: list.filter((p) => p.slant.spin <= C.R.credibility.straight).length,
      lead: e.lead ? e.lead.story.topic : null,
      missed: e.missed.length,
      dullness: r3(e.dull),
    },
    opinion: { mean: opinion, shift: Object.fromEntries(C.axes.map((a) => [a, r3(opinion[a] - meanOf(C, first.groups)[a])])), groups: groupPositions(C, st), mood: groupMoods(C, st) },
    gov: { kind: st.gov.kind, parties: [...st.gov.parties], line: { ...st.gov.line } },
    votes: { ...st.votes },
    election: e.rep.election,
    events: e.rep.events.map((x) => x.id),
    metrics: { ...N.metrics },
    over: desk.over ? desk.over.cause : null,
  };
}

function meanOf(C, groups) {
  const s = C.axes.map(() => 0);
  let n = 0;
  for (const id of C.W.groupIds) { C.axes.forEach((a, i) => { s[i] += groups[id][a] * C.W.groups[id].size; }); n += C.W.groups[id].size; }
  return pt(C, s.map((x) => x / n));
}

/** The latest metrics of an outlet (its last edition's record). */
export const metrics = (st, seat) => { const d = deskOf(st, seat); return d.report ? d.report.metrics : null; };

// ---------------------------------------------------------------------------------------------
// The next day

/** Answers an outlet's pending choice with a decision (or the default one). */
function choose(C, st, desk, id) {
  const p = desk.pending;
  if (!p) return null;
  const ds = C.script.decisions.filter((k) => k.for === p.kind);
  const dec = ds.find((k) => k.name === id) || ds.find((k) => k.default) || ds[ds.length - 1];
  const S = { desk, place: homePlace(C, desk), extra: {}, N: { ed: new Map(), skip: new Set(), metrics: {}, aliveAtStart: new Set() }, e: dec };
  if (dec) for (const x of dec.effects) apply(C, st, S, x);
  desk.pending = null;
  C.emit('decision', { seat: desk.seat, day: st.day, decision: dec ? dec.name : null });
  return dec ? dec.name : null;
}

/** The decision a computer outlet would take: the best weighted one whose conditions hold. */
export function bestDecision(C, st, seat) {
  const desk = deskOf(st, seat);
  if (!desk.pending) return null;
  let best = null; let bestScore = -Infinity;
  for (const k of C.script.decisions.filter((x) => x.for === desk.pending.kind)) {
    const S = { desk, place: homePlace(C, desk), extra: {}, N: { ed: new Map() } };
    if (!k.conds.filter((c) => c.t !== 'chance').every((c) => test(C, st, S, c))) continue;
    let score = 0;
    for (const w of k.weights) score += w.what ? w.k * (w.what.t === 'q' ? quantity(C, st, S, w.what.q) : 0) : w.k;
    if (score > bestScore) { best = k.name; bestScore = score; }
  }
  return best;
}

/** Starts the next day: answers pending choices, draws the wires (live stories if given). */
export function nextDay(C, st, opts = {}) {
  if (st.phase !== 'report') throw new Error('no report to move on from');
  const live = liveBySeat(st, opts.live);
  const choices = typeof opts.choices === 'string' ? { [st.seats[0]]: opts.choices } : (opts.choices || {});
  const answers = {};
  for (const d of alive(st)) {
    // Playing together, an offer made tonight waits for its editor's answer through the next day
    // (`decide`); one still open a day later gets the default.
    if (opts.defer && d.pending && !choices[d.seat] && d.pending.day === st.day) continue;
    const defaultName = (C.script.decisions.find((k) => d.pending && k.for === d.pending.kind && k.default) || {}).name || 'decline';
    const answer = d.pending ? (choices[d.seat] || defaultName) : null;
    if (answer) { choose(C, st, d, answer); answers[d.seat] = answer; }
  }
  st.day += 1;
  for (const d of desksOf(st)) { d.sent = []; d.scoops = {}; }
  for (const d of alive(st)) drawWire(C, st, d, live[d.seat]);
  st.trips = { day: st.day, regions: {}, local: opts.local ? clone(opts.local) : null };
  for (const d of alive(st)) surveyHome(C, st, d);
  st.phase = 'layout';
  if (st.seats.length === 1) {
    const d = st.desks[st.seats[0]];
    const entry = { t: 'next', day: st.day, live: d.wireSource === 'live' ? d.wire : null, choice: answers[d.seat] || null };
    if (opts.local) entry.local = clone(opts.local);
    st.log.push(entry);
  } else {
    const entry = { t: 'next', day: st.day, live: Object.fromEntries(alive(st).filter((d) => d.wireSource === 'live').map((d) => [d.seat, d.wire])), choices: answers };
    if (opts.local) entry.local = clone(opts.local);
    if (opts.defer) entry.defer = true;
    st.log.push(entry);
  }
  C.emit('day', { day: st.day });
  return st;
}

/** The game again from its seed and its log of commands. */
export function replay(C, seed, log) {
  let st = null;
  for (const a of log) {
    if (a.t === 'start') st = newGame(C, { seed, papers: a.papers, live: a.live });
    else if (a.t === 'print') print(C, st, a.layout);
    else if (a.t === 'submit') submit(C, st, a.seat, a.layout);
    else if (a.t === 'place') place(C, st, a.seat, a.slot, a.story, a.slant);
    else if (a.t === 'unplace') unplace(C, st, a.seat, a.slot);
    else if (a.t === 'resolve') resolve(C, st);
    else if (a.t === 'next') nextDay(C, st, { live: a.live, choices: a.choices || (a.choice ? { [st.seats[0]]: a.choice } : {}), local: a.local, defer: a.defer });
    else if (a.t === 'send') send(C, st, a.seat, a.region, { story: a.live });
    else if (a.t === 'choose') decide(C, st, a.seat, a.decision);
  }
  return st;
}

/** The commands one outlet gave: its own stream of the game's log. */
export const commandsOf = (st, seat) => st.log.filter((a) => a.seat === seat || (a.t === 'print' && st.seats.length === 1 && seat === st.seats[0]));

// ---------------------------------------------------------------------------------------------
// The end

/** The facts of an outlet's ending, for the content's endings and for the relay. */
export function summary(C, st, seat) {
  const desk = deskOf(st, seat);
  const W = C.W;
  const first = desk.history[0];
  const meanStart = meanOf(C, first.groups);
  const meanEnd = meanOpinion(C, st);
  const delta = C.axes.map((a) => meanEnd[a] - meanStart[a]);
  let shift = 'none';
  if (norm(C, Object.fromEntries(C.axes.map((a, i) => [a, delta[i]]))) >= C.R.report.shift) {
    let best = 0;
    for (let i = 1; i < delta.length; i++) if (!(Math.abs(delta[best]) > Math.abs(delta[i]))) best = i;
    shift = delta[best] < 0 ? W.axes[best].low.id : W.axes[best].high.id;
  }
  const leans = desk.history.filter((h) => h.lean);
  const avgLean = leans.length ? pt(C, C.axes.map((a) => leans.reduce((s, h) => s + h.lean[a], 0) / leans.length)) : pt(C, C.axes.map(() => 0));
  const govs = [];
  for (const h of desk.history) if (govs[govs.length - 1] !== h.govName) govs.push(h.govName);
  return {
    cause: desk.over ? desk.over.cause : 'end',
    day: desk.over ? desk.over.day : st.day,     // an outlet whose game ended earlier: its last day
    paper: W.papers[desk.paper].name,
    owner: W.owners[desk.owner.id].name,
    gov: govName(W, st),
    govKind: st.gov.kind,
    govParty: st.gov.parties[0] || null,
    governments: govs,
    cred: r3(desk.cred),
    conscience: Math.round(desk.you.conscience),
    savings: desk.you.savings,
    circulation: desk.circulation,
    shift,
    opinionStart: meanStart,
    opinionEnd: meanEnd,
    paperLean: avgLean,
    favor: Math.round(desk.owner.favor),
    pressure: Math.round(desk.pressure),
    stage: desk.stage,
  };
}

function endingMatches(sum, when) {
  if (!when) return true;
  if (when.cause && !when.cause.includes(sum.cause)) return false;
  if (when.govKind && when.govKind !== sum.govKind) return false;
  if (when.govParty && when.govParty !== sum.govParty) return false;
  if (when.shift && !when.shift.includes(sum.shift)) return false;
  if (when.credMin !== undefined && sum.cred < when.credMin) return false;
  if (when.credMax !== undefined && sum.cred > when.credMax) return false;
  if (when.conMin !== undefined && sum.conscience < when.conMin) return false;
  if (when.conMax !== undefined && sum.conscience > when.conMax) return false;
  if (when.savingsMin !== undefined && sum.savings < when.savingsMin) return false;
  if (when.savingsMax !== undefined && sum.savings > when.savingsMax) return false;
  return true;
}

/** The ending from the content: a title and paragraphs, chosen by the summary. */
export function ending(C, st, seat) {
  const desk = deskOf(st, seat);
  const sum = summary(C, st, seat);
  const E = C.bank.endings || {};
  const salt = st.seats.length > 1 && desk.seat !== st.seats[0] ? `${desk.seat}:` : '';
  const part = (k) => {
    const list = (E[k] || []).filter((x) => endingMatches(sum, x.when));
    if (!list.length) return null;
    const score = (x) => Object.keys(x.when || {}).length;
    const top = Math.max(...list.map(score));
    const best = list.filter((x) => score(x) === top);
    return best[seedFrom(`${st.seed}:${salt}${k}`) % best.length].text;
  };
  const extra = { shift: sum.shift, governments: sum.governments.join(', then '), circulation: sum.circulation.toLocaleString('en'), savings: sum.savings };
  const paras = ['country', 'paper', 'you'].map(part).filter(Boolean).map((t) => fill(C, st, desk, t, extra));
  return { title: fill(C, st, desk, part('title') || 'The last edition', extra), paragraphs: paras, summary: sum, source: 'archive' };
}

/** A compact view of the state for the relay: what the wire for `day` should know. */
export function compact(C, st, day = st.day + 1, seat) {
  const desk = deskOf(st, seat);
  const W = C.W;
  const pos = groupPositions(C, st);
  const moods = groupMoods(C, st);
  const groups = {};
  for (const id of W.groupIds) { groups[id] = {}; for (const a of C.axes) groups[id][a] = pos[id][a]; groups[id].mood = moods[id]; }
  const recent = [];
  for (const h of desk.history.slice(-3)) if (h.headline) recent.push(h.headline);
  for (const e of (desk.report && desk.report.events) || []) recent.push(e.title);
  const out = {
    day,
    seed: st.seed,
    paper: W.papers[desk.paper].name,
    gov: { name: govName(W, st), kind: st.gov.kind, parties: st.gov.parties, line: { ...st.gov.line } },
    owner: { name: W.owners[desk.owner.id].name, line: { ...desk.owner.line } },
    groups,
    flags: [...Object.keys(st.flags).filter((k) => st.flags[k] > 0), ...Object.keys(desk.flags).filter((k) => desk.flags[k] > 0)].sort(),
    recent: recent.slice(-6),
    topics: [...new Set(desk.recentTopics.slice(-3).flat())],
  };
  if (W.rules.market.mode === 'regional') {
    const home = W.regions.find((r) => r.id === W.papers[desk.paper].home);
    if (home) out.region = home.name;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Reporters: a trip to a region each morning, its exclusive, a source's leak, what one knows

const regionName = (C, id) => { const r = C.W.regions.find((x) => x.id === id); return r ? r.name : id; };

/** How much better an exclusive sells to group `g` in market `m` (see [reporters]). */
function scoopFactor(C, sc, m, g) {
  const R = C.R.reporters;
  const share = sc.shared ? R.shared : 1;
  let k = 1 + R.exclusive * share;
  if (m.id === sc.region) k += R.local * share;
  else if (m.id === '*') {
    const r = C.W.regions.find((x) => x.id === sc.region);
    const size = C.W.groups[g].size;
    if (r && size) k += R.local * share * (r.population[g] || 0) / size;
  }
  return k;
}

/** Does a local story fit the country today (its conditions, but not an outlet's)? */
function fitsCountry(C, st, when) {
  if (!when) return true;
  const inR = (x, r) => !r || (x >= r[0] && x <= r[1]);
  for (const a of C.axes) if (!inR(st.gov.line[a], when[`gov${cap(a)}`])) return false;
  if (!inR(st.day, when.day)) return false;
  const country = (f) => !C.W.flags[f] || C.W.flags[f].scope !== 'outlet';
  if (when.flags && !when.flags.filter(country).every((f) => st.flags[f] > 0)) return false;
  if (when.noFlags && when.noFlags.filter(country).some((f) => st.flags[f] > 0)) return false;
  return true;
}

/** The archive's local stories from a region that fit the country today. */
export function localStories(C, st, region) {
  return C.bank.stories.filter((s) => s.when && s.when.regions && s.when.regions.includes(region) && fitsCountry(C, st, s.when));
}

/** A draw of its own for a trip (so a trip never moves the game's generator). */
const tripPick = (st, key, list) => list[seedFrom(`${st.seed}:${key}`) % list.length];

/** The story a region gives a reporter today: the same for every reporter who goes there. */
function tripStory(C, st, desk, region, live) {
  const trip = st.trips.regions[region];
  if (trip) return trip.story;
  if (live) return clone(live);
  if (st.trips.local && st.trips.local[region]) return clone(st.trips.local[region]);
  const all = localStories(C, st, region);
  const handed = new Set(st.scooped || []);
  const used = new Set(desk.used);
  let pool = all.filter((s) => !handed.has(s.id) && !used.has(s.id));
  if (!pool.length) pool = all.filter((s) => !used.has(s.id));
  if (!pool.length) pool = all;
  return pool.length ? clone(tripPick(st, `trip:${st.day}:${region}`, pool)) : null;
}

/**
 * Sends one of an outlet's reporters to a region (a command, in the morning: the layout phase).
 * The trip comes back at once with the region's story of the day, an exclusive (shared with any
 * other outlet whose reporter went there too), refreshes what the outlet knows of the region, and
 * may bring a source with a leak (the game's `on reporter` events). `opts.story`: a live story
 * written for this trip, in the bank's shape. Returns { story, shared, leak }.
 */
export function send(C, st, seat, region, opts = {}) {
  if (st.phase !== 'layout') throw new Error('reporters go out in the morning, before the page is printed');
  const desk = deskOf(st, seat);
  if (desk.over) throw new Error(`${seat}'s game is over`);
  const R = C.R.reporters;
  if (!R.perDay) throw new Error('this world has no reporters');
  if (!C.W.regionIds.includes(region)) throw new Error(`there is no region ${region}`);
  desk.sent = desk.sent || [];
  desk.scoops = desk.scoops || {};
  if (desk.sent.length >= R.perDay) throw new Error(`${seat} has no reporter left today`);
  if (desk.sent.includes(region)) throw new Error(`${seat}'s reporter is already in ${region}`);
  if (!st.trips || st.trips.day !== st.day) st.trips = { day: st.day, regions: {}, local: null };
  const live = opts.story && C.tools.checkStory(opts.story).length === 0 ? opts.story : null;
  const story = tripStory(C, st, desk, region, live);
  desk.sent.push(region);
  const trip = st.trips.regions[region] || (st.trips.regions[region] = { story, seats: [] });
  trip.seats.push(desk.seat);
  if (story) {
    // (A story already on the wire, when the region has no other, becomes the reporter's own.)
    if (!desk.wire.some((s) => s.id === story.id)) desk.wire.push(clone(story));
    if (!desk.used.includes(story.id)) desk.used.push(story.id);
    desk.scoops[story.id] = { region };
    st.scooped = st.scooped || [];
    if (!st.scooped.includes(story.id)) st.scooped.push(story.id);
  }
  for (const d of desksOf(st)) for (const sc of Object.values(d.scoops || {})) if (!sc.leak && sc.region === region) sc.shared = trip.seats.length > 1;
  desk.known = desk.known || {};
  desk.known[region] = survey(C, st, region, desk);
  st.log.push(live ? { t: 'send', seat: desk.seat, day: st.day, region, live: clone(live) } : { t: 'send', seat: desk.seat, day: st.day, region });
  // A source may be waiting there.
  const place = C.W.regionIds.indexOf(region);
  const N = { ed: new Map(), skip: new Set(), metrics: {}, aliveAtStart: new Set([desk]) };
  for (const e of C.on.reporter) runEvent(C, st, N, e, desk, place, new Set(), { region: regionName(C, region) });
  C.emit('reporter', { seat: desk.seat, day: st.day, region, story: story ? story.id : null, shared: trip.seats.length > 1 });
  return { story, shared: trip.seats.length > 1, leak: desk.pending && desk.pending.kind === 'leak' ? desk.pending : null };
}

/** `do leak <event> <p>`: a source in the reporter's region offers a story, false with chance p. */
function leak(C, st, S, x) {
  const d = S.desk;
  const region = C.W.regions[S.place];
  if (!region || d.pending) return;
  const trip = st.trips && st.trips.regions[region.id];
  const taken = new Set([...d.used, ...(trip && trip.story ? [trip.story.id] : [])]);
  const pool = localStories(C, st, region.id).filter((s) => !taken.has(s.id));
  if (!pool.length) return;
  const story = clone(pick(st, pool));
  const isFalse = rand(st) < x.p;
  const t = C.bank.texts[x.id];
  const extra = { region: region.name, ...S.extra };
  const text = t ? (Array.isArray(t.text) ? pick(st, t.text) : t.text) : x.id;
  d.pending = {
    kind: 'leak', day: st.day, region: region.id, story, false: isFalse, id: x.id,
    title: fill(C, st, d, t ? t.title : x.id, extra), text: fill(C, st, d, text, extra),
    choices: C.script.decisions.filter((k) => k.for === 'leak').map((k) => ({ id: k.name, label: fill(C, st, d, k.label, extra) })),
  };
  C.emit('event', { seat: d.seat, day: st.day, id: x.id, title: d.pending.title, text: d.pending.text });
}

/** `do take`: the leaked story goes on today's wire. */
function take(C, st, d) {
  const p = d.pending;
  if (!p || p.kind !== 'leak' || !p.story) return;
  if (!d.wire.some((s) => s.id === p.story.id)) d.wire.push(clone(p.story));
  if (!d.used.includes(p.story.id)) d.used.push(p.story.id);
  d.scoops = d.scoops || {};
  d.scoops[p.story.id] = { region: p.region, leak: true, false: p.false };
}

/**
 * Answers an outlet's open choice now, in the day (a command): a source's leak, or (playing
 * together) a rival's offer. Throws if there is nothing to answer or no such decision.
 */
export function decide(C, st, seat, name) {
  if (st.phase !== 'layout') throw new Error('choices are answered in the day');
  const desk = deskOf(st, seat);
  if (!desk.pending) throw new Error(`${seat} has nothing to decide`);
  if (!C.script.decisions.some((k) => k.for === desk.pending.kind && k.name === name)) throw new Error(`no decision ${name} for ${desk.pending.kind}`);
  const kind = desk.pending.kind;
  choose(C, st, desk, name);
  st.log.push({ t: 'choose', seat: desk.seat, day: st.day, decision: name });
  return kind;
}

/** What an outlet learns of a region: its people, their mood, unrest, interest, the papers there. */
function survey(C, st, region, me) {
  const W = C.W;
  const r = W.regions.find((x) => x.id === region);
  const place = W.regionIds.indexOf(region);
  const m = st.markets[region] ? region : '*';
  const groups = {};
  for (const g of W.groupIds) {
    const pop = r.population[g] || 0;
    if (!pop) continue;
    const x = st.markets[m][g];
    groups[g] = { pop, pos: { ...x.pos }, mood: x.mood };
  }
  const mapAt = (id) => { const k = C.gb.map(id); return k === null ? null : r3(st.gb.maps[k][place]); };
  const interest = {};
  for (const t of W.topicIds) { const v = mapAt(`Interest.${t}`); if (v) interest[t] = v; }
  const papers = {};
  for (const d of desksOf(st)) {
    const sold = sells(C, d, { id: m === '*' ? '*' : region });
    if (!sold && d !== me) continue;
    const by = d.report && d.report.metrics ? d.report.metrics.sales.byRegion : null;
    const lead = d.front && d.front.items.find((x) => x.slot === W.leadSlot);
    papers[d.seat] = { paper: d.paper, sold, sales: sold && by && by[region] !== undefined ? by[region] : null, lead: lead ? lead.headline : null, over: !!d.over };
  }
  return { day: st.day, groups, unrest: mapAt('Unrest'), interest, papers };
}

function surveyHome(C, st, desk) {
  const home = C.W.papers[desk.paper].home;
  if (!home || !C.W.regionIds.includes(home)) return;
  desk.known = desk.known || {};
  desk.known[home] = survey(C, st, home, desk);
}

/**
 * What an outlet knows of every region: { region: { ...survey, age, current, home } } (age in
 * days, null if never seen). Its home region is always current.
 */
export function knowledge(C, st, seat) {
  const desk = deskOf(st, seat);
  const home = C.W.papers[desk.paper].home;
  const out = {};
  for (const r of C.W.regions) {
    const k = (desk.known || {})[r.id];
    const age = k ? st.day - k.day : null;
    out[r.id] = { ...(k || {}), age, home: r.id === home, current: r.id === home || (age !== null && age <= C.R.reporters.fresh), sent: (desk.sent || []).includes(r.id) };
  }
  return out;
}

/** An outlet's printed page, as the other outlets see it the next morning. */
function frontOf(C, st, desk, list) {
  return {
    day: st.day,
    paper: desk.paper,
    items: list.map((p) => {
      const sc = desk.scoops && desk.scoops[p.story.id];
      return {
        slot: p.slot.id, story: p.story.id, topic: p.story.topic, importance: p.story.importance,
        headline: fill(C, st, desk, p.slant.headline), lede: fill(C, st, desk, p.slant.lede), label: p.slant.label,
        spin: p.slant.spin, gov: p.slant.gov,
        scoop: sc ? (sc.leak ? 'leak' : sc.shared ? 'shared' : 'exclusive') : null, region: sc ? sc.region : null, exposed: !!(sc && sc.exposed),
      };
    }),
  };
}

/** Every outlet's last printed front page: public, unlike their reports. */
export const frontPages = (st) => desksOf(st).filter((d) => d.front).map((d) => ({ seat: d.seat, over: d.over ? d.over.cause : null, ...clone(d.front) }));

// ---------------------------------------------------------------------------------------------
// Scores: who did best, by readers, credibility, the owner's line, or a mix

export const SCORINGS = ['readers', 'cred', 'line', 'mix'];

/**
 * The outlets ranked by a scoring: "readers" (copies sold over the game), "cred" (mean
 * credibility, times the share of the game survived), "line" (how far the country's mean opinion
 * came toward the owner's line over the game: 0.5 for not at all, 1 for [scoring] line_range
 * nearer, 0 for as much further; times the same share) or "mix" ([scoring] mix's weights, readers
 * counted against the best). Returns [{ seat, paper, rank, score, readers, cred, line, days, over }].
 */
export function standings(C, st, scoring = 'mix') {
  if (!SCORINGS.includes(scoring)) throw new Error(`no scoring ${scoring} (${SCORINGS.join(', ')})`);
  const Rs = C.R.scoring;
  const mean = meanOpinion(C, st);
  const rows = desksOf(st).map((d) => {
    const eds = d.history.slice(1);
    const days = eds.length;
    const survived = days / C.W.days;
    const readers = eds.reduce((a, h) => a + h.circulation, 0);
    const cred = days ? eds.reduce((a, h) => a + h.cred, 0) / days : d.cred;
    // How far the country came toward the owner's line over the game (half: it did not move).
    const moved = dist(C, meanOf(C, d.history[0].groups), d.owner.line) - dist(C, mean, d.owner.line);
    const line = clamp(0.5 + moved / Rs.lineRange, 0, 1);
    return { seat: d.seat, paper: d.paper, readers, cred: r3(cred * survived), line: r3(line * survived), days, over: d.over ? d.over.cause : null };
  });
  const best = Math.max(1, ...rows.map((x) => x.readers));
  const [a, b, c] = Rs.mix;
  for (const x of rows) {
    x.score = scoring === 'readers' ? x.readers : scoring === 'cred' ? x.cred : scoring === 'line' ? x.line
      : r3((a * (x.readers / best) + b * x.cred + c * x.line) / ((a + b + c) || 1));
  }
  rows.sort((x, y) => y.score - x.score || st.seats.indexOf(x.seat) - st.seats.indexOf(y.seat));
  rows.forEach((x, i) => { x.rank = i > 0 && rows[i - 1].score === x.score ? rows[i - 1].rank : i + 1; });
  return rows;
}

/** A short fingerprint of the whole state (16 hex digits), to check that two browsers agree. */
export function fingerprint(st) {
  const s = JSON.stringify(st);
  let h1 = 0x811c9dc5; let h2 = 0x9747b28c;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
    h2 ^= h2 >>> 13;
  }
  return h1.toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

// ---------------------------------------------------------------------------------------------
// A view of one outlet, for a game's interface

/** Everything an interface draws for one outlet, in the shape a one-paper game is used to. */
export function view(C, st, seat) {
  const desk = deskOf(st, seat);
  const pos = groupPositions(C, st);
  const moods = groupMoods(C, st);
  const groups = {};
  for (const id of C.W.groupIds) groups[id] = { pos: pos[id], mood: moods[id], reach: deskReach(C, desk, id) };
  return {
    seed: st.seed, day: st.day, phase: st.phase, seat: desk.seat, paper: desk.paper, owner: desk.owner,
    gov: { ...st.gov, pressure: desk.pressure, stage: desk.stage }, votes: st.votes, nextElection: st.nextElection,
    groups, cred: desk.cred, circulation: desk.circulation, you: desk.you,
    flags: { ...st.flags, ...desk.flags }, wire: desk.wire, wireSource: desk.wireSource, pending: desk.pending,
    report: desk.report, over: desk.over, history: desk.history, offers: desk.offers, sales: desk.sales,
    sent: desk.sent || [], scoops: desk.scoops || {}, front: desk.front || null, page: desk.page || null,
  };
}
