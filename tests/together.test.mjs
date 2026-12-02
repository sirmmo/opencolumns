// Playing together: reporters and their exclusives (and trips shared), what an outlet knows of a
// region and how old it is, a source's leaks, computer outlets, scores, mixed logs replayed, and
// a whole online game through a fake lockstep room and a fake story store, two browsers agreeing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { engine, page, loadWith } from './helpers.mjs';
import { createEngine } from '../src/index.js';
import { createTable, tableFrom, follow } from '../src/table.js';
import { computerLayout, computerRegion, computerStrategy, playGame } from '../src/simulate.js';

const clone = (x) => JSON.parse(JSON.stringify(x));
const straight = (s, ok) => ok.reduce((a, b) => (b.spin < a.spin ? b : a));

test('a reporter brings back the region\'s story, an exclusive, and refreshes what the outlet knows', () => {
  const en = engine();
  const st = en.newGame({ seed: 'trip', papers: ['bell', 'wren'] });
  const k0 = en.knowledge(st, 'bell');
  assert.equal(k0.lowgate.current, true, 'home is always current');
  assert.equal(k0.lowgate.home, true);
  assert.equal(k0.saltings.age, null, 'never seen');
  const n = st.desks.bell.wire.length;
  const r = en.send(st, 'bell', 'saltings');
  assert.ok(r.story && r.story.when.regions.includes('saltings'));
  assert.equal(r.shared, false);
  assert.equal(st.desks.bell.wire.length, n + 1);
  assert.equal(st.desks.bell.scoops[r.story.id].region, 'saltings');
  assert.ok(!st.desks.bell.scoops[r.story.id].shared);
  assert.throws(() => en.send(st, 'bell', 'spires'), /no reporter left/);
  const k1 = en.knowledge(st, 'bell');
  assert.equal(k1.saltings.age, 0);
  assert.equal(k1.saltings.current, true);
  assert.ok(k1.saltings.groups.dockhands.pop > 0, 'who lives there');
  assert.ok('bell' in k1.saltings.papers, 'the papers sold there');
  assert.ok(!('wren' in k1.saltings.papers), 'the Wren is not sold in the Saltings');
  // Days later the knowledge is old, and shown as such; home stays current.
  for (let d = 0; d < 3; d++) { for (const s of st.seats) en.submit(st, s, page(en, st, s)); en.resolve(st); en.nextDay(st, { defer: true }); }
  const k2 = en.knowledge(st, 'bell');
  assert.equal(k2.saltings.age, 3);
  assert.equal(k2.saltings.current, false);
  assert.equal(k2.lowgate.age, 0);
  assert.equal(k2.lowgate.current, true);
  assert.ok(k2.lowgate.papers.wren.lead, 'the rival\'s lead, as printed');
});

test('two reporters in one region share its story, which then sells less', () => {
  const en = engine();
  const base = en.newGame({ seed: 'share', papers: ['bell', 'wren'] });
  const run = (both) => {
    const st = clone(base);
    const a = en.send(st, 'bell', 'tannery');
    if (both) {
      const b = en.send(st, 'wren', 'tannery');
      assert.equal(b.story.id, a.story.id, 'the same story');
      assert.equal(b.shared, true);
    }
    const layout = { tale: { story: a.story.id, slant: a.story.slants[0].id } };
    en.submit(st, 'bell', layout);
    en.resolve(st);
    return st;
  };
  const alone = run(false);
  const shared = run(true);
  const none = clone(base);
  const s = clone(base); en.send(s, 'bell', 'tannery');
  const story = s.desks.bell.wire[s.desks.bell.wire.length - 1];
  // The same story with no reporter: put it on the plain wire.
  none.desks.bell.wire.push(clone(story));
  en.submit(none, 'bell', { tale: { story: story.id, slant: story.slants[0].id } });
  en.resolve(none);
  const reach = (st) => Object.values(st.desks.bell.reach.tannery).reduce((x, y) => x + y, 0);
  assert.ok(reach(alone) > reach(shared), `exclusive ${reach(alone)} > shared ${reach(shared)}`);
  assert.ok(reach(shared) > reach(none), `shared ${reach(shared)} > none ${reach(none)}`);
  assert.equal(alone.desks.bell.front.items[0].scoop, 'exclusive');
  assert.equal(shared.desks.bell.front.items[0].scoop, 'shared');
});

test('a trip\'s story does not depend on the game\'s generator; a live story can be the trip\'s', () => {
  const en = engine();
  const a = en.newGame({ seed: 'rng', papers: ['bell'] });
  const b = clone(a);
  b.rng = 12345;
  assert.equal(en.send(b, 'bell', 'spires').story.id, en.send(clone(a), 'bell', 'spires').story.id);
  const live = { ...clone(en.bank.stories.find((s) => !s.when)), id: 'local-1-spires' };
  const c = clone(a);
  const r = en.send(c, 'bell', 'spires', { story: live });
  assert.equal(r.story.id, 'local-1-spires');
  assert.deepEqual(c.log[c.log.length - 1].live.id, 'local-1-spires', 'the log keeps the live story');
  assert.throws(() => en.send(clone(a), 'bell', 'atlantis'), /no region/);
});

test('a source\'s leak: a choice with a price, a story nobody else has, and a risk if it is false', async () => {
  const sure = await loadWith({ 'night.col': (t) => t.replace('chance 0.3\n    do leak', 'chance 1\n    do leak').replace('do leak apprentice-whisper 0.34', 'do leak apprentice-whisper 1') });
  const en = createEngine(sure);
  const st = en.newGame({ seed: 'leak', papers: ['bell'] });
  const r = en.send(st, 'bell', 'spires');
  assert.ok(r.leak, 'a source comes forward');
  assert.equal(r.leak.kind, 'leak');
  assert.match(r.leak.title, /the Spires/);
  assert.deepEqual(r.leak.choices.map((c) => c.id), ['buy-whisper', 'refuse-whisper']);
  assert.notEqual(r.leak.story.id, r.story.id);
  const savings = st.desks.bell.you.savings;
  const cred = st.desks.bell.cred;
  en.decide(st, 'bell', 'buy-whisper');
  assert.equal(st.desks.bell.you.savings, savings - 5);
  assert.equal(st.desks.bell.pending, null);
  const leaked = st.desks.bell.wire.find((s) => s.id === r.leak.story.id);
  assert.ok(leaked, 'on the wire');
  assert.equal(st.desks.bell.scoops[leaked.id].leak, true);
  en.print(st, { tale: { story: leaked.id, slant: straight(leaked, leaked.slants).id } });
  const rep = st.desks.bell.report;
  assert.ok(rep.events.some((e) => e.id === 'whisper-false'), 'found out tonight');
  assert.ok(st.desks.bell.cred < cred, 'and believed less');
  assert.equal(st.desks.bell.front.items[0].exposed, true);
  // Refused, or left unanswered, the leak goes.
  const st2 = en.newGame({ seed: 'leak', papers: ['bell'] });
  en.send(st2, 'bell', 'spires');
  en.print(st2, {});
  assert.equal(st2.desks.bell.pending, null);
  assert.throws(() => en.decide(st2, 'bell', 'buy-whisper'), /choices are answered in the day|nothing to decide/);
  // A solo game with trips and leaks replays exactly.
  en.nextDay(st);
  en.send(st, 'bell', 'saltings');
  if (st.desks.bell.pending) en.decide(st, 'bell', 'refuse-whisper');
  en.print(st, page(en, st, 'bell'));
  assert.deepEqual(en.replay(st.seed, clone(st.log)), st);
});

test('computer outlets: the same pages and trips from the same state, a strategy by the seed', () => {
  const en = engine();
  const st = en.newGame({ seed: 'cpu', papers: ['bell', 'wren'] });
  assert.deepEqual(computerLayout(en, st, 'wren'), computerLayout(en, clone(st), 'wren'));
  assert.equal(computerStrategy(st, 'wren'), computerStrategy(clone(st), 'wren'));
  const region = computerRegion(en, st, 'wren');
  assert.ok(['tannery', 'lowgate'].includes(region), `where it sells, not home: ${region}`);
  const g = playGame(en, { seed: 'cpu-game', papers: ['bell', 'wren'], strategies: ['balanced', 'owner'], reporters: true });
  assert.ok(g.standings.mix.length === 2);
  assert.ok(g.state === undefined || g.state.log.some((a) => a.t === 'send'));
});

test('scores: readers, credibility, the owner\'s line, a mix; ranks and ties', () => {
  const en = engine();
  const t = createTable(en, { seed: 'score', papers: ['bell', 'wren'], humans: [] });
  while (!t.over) t.step();
  for (const k of ['readers', 'cred', 'line', 'mix']) {
    const rows = en.standings(t.st, k);
    assert.equal(rows.length, 2);
    assert.ok(rows[0].score >= rows[1].score, k);
    assert.equal(rows[0].rank, 1);
    for (const x of rows) {
      assert.ok(x.readers > 0 && x.cred >= 0 && x.cred <= 1 && x.line >= 0 && x.line <= 1, JSON.stringify(x));
    }
  }
  assert.throws(() => en.standings(t.st, 'loudest'), /no scoring/);
});

test('a table: people and computer outlets, offers answered in the day, a mixed log replayed exactly', () => {
  const en = engine();
  const t = createTable(en, { seed: 'mixed', papers: ['bell', 'wren'], humans: ['bell'] });
  assert.equal(t.st.desks.wren.sent.length, 1, 'the computer sent its reporter in the morning');
  assert.equal(t.command({ op: 'place', faction: 1, slot: 'tale', story: 'x', slant: 'y' }).ok, false, 'nobody edits the computer\'s outlet');
  for (let d = 0; d < 4 && !t.over; d++) {
    assert.ok(t.command({ op: 'send', faction: 0, region: ['saltings', 'tannery', 'spires', 'lowgate'][d] }).ok);
    if (t.st.desks.bell.pending) t.command({ op: 'choose', faction: 0, decision: t.st.desks.bell.pending.kind === 'leak' ? 'buy-whisper' : 'accept' });
    for (const [slot, p] of Object.entries(page(en, t.st, 'bell'))) assert.ok(t.command({ op: 'place', faction: 0, slot, ...p }).ok);
    if (d === 1) assert.ok(t.command({ op: 'unplace', faction: 0, slot: 'aside2' }).ok);
    assert.equal(t.command({ op: 'place', faction: 0, slot: 'tale', story: 'nope', slant: 'x' }).ok, false);
    t.step();
  }
  assert.ok(t.st.log.some((a) => a.t === 'send' && a.seat === 'wren'));
  assert.deepEqual(en.replay(t.st.seed, clone(t.st.log)), t.st, 'people\'s and computer\'s commands replay exactly');
  // A saved hot-seat game goes on the same.
  const u = tableFrom(en, clone(t.save()));
  t.step(); u.step();
  assert.equal(u.fingerprint(), t.fingerprint());
});

// ---------------------------------------------------------------------------------------------
// Online: a fake of Lilienstern's room (it keeps only each op's own fields, short strings or
// numbers, adds the faction, and steps when every seated person is ready) and of the store.

const OPS = { place: ['slot', 'story', 'slant'], unplace: ['slot'], choose: ['decision', 'option'], send: ['region'], wire: ['day', 'key'] };

class FakeRoom {
  constructor(players) { this.players = players; this.log = []; this.ready = new Set(); this.peers = []; }
  join(peer) { this.peers.push(peer); peer.start({ settings: { players: this.players }, commands: [...this.log] }); }
  request(faction, cmd) {
    const keys = OPS[cmd.op];
    if (!keys) return;
    const c = { op: cmd.op, faction };
    for (const k of keys) { const v = cmd[k]; if (typeof v === 'number' || (typeof v === 'string' && v.length <= 64)) c[k] = v; }
    this.log.push(c);
    for (const p of this.peers) p.cmd(c);
  }
  endDay(faction) {
    this.ready.add(faction);
    if (this.players.every((f) => this.ready.has(f))) this.step();
  }
  step() { this.ready.clear(); this.log.push({ op: 'step' }); for (const p of this.peers) p.cmd({ op: 'step' }); }
}

class FakeStore {
  constructor() { this.docs = new Map(); this.down = false; }
  put(doc) { const text = JSON.stringify(doc); const key = createHash('sha256').update(text).digest('hex'); this.docs.set(key, text); return key; }
  async get(key) { if (this.down) throw new Error('unreachable'); return JSON.parse(this.docs.get(key)); }
}

class Browser {
  constructor(en, store, settings) { Object.assign(this, { en, store, settings, inbox: Promise.resolve(), fps: [] }); }
  start({ settings, commands }) {
    const humans = settings.players.map((f) => this.settings.papers[f]);
    this.t = createTable(this.en, { seed: this.settings.seed, papers: this.settings.papers, humans });
    for (const c of commands) this.cmd(c);
  }
  cmd(c) {
    this.inbox = this.inbox.then(async () => {
      await follow(this.t, c, (key) => this.store.get(key));
      if (c.op === 'step') this.fps.push(this.t.fingerprint());
    });
    return this.inbox;
  }
}

test('online: a room\'s log, the host\'s live wire through the store, every browser the same', async () => {
  const en = engine();
  const settings = { seed: 'online-1', papers: ['bell', 'wren'] };
  const room = new FakeRoom([0]);       // the Wren is the computer's
  const store = new FakeStore();
  const host = new Browser(en, store, settings);
  const guest = new Browser(engine(), store, settings);
  room.join(host);
  room.join(guest);
  const liveDay = (st) => {
    const day = st.day + 1;
    const stories = en.bank.stories.filter((s) => !s.when).slice(day, day + 5).map((s, i) => ({ ...clone(s), id: `live-${day}-${i + 1}` }));
    const local = { ...clone(en.bank.stories.find((s) => !s.when)), id: `local-${day}-saltings` };
    return { v: 1, world: 'carrowmere', day, wires: { bell: stories, wren: stories }, local: { saltings: local } };
  };
  for (let d = 1; d <= 4; d++) {
    await host.inbox;
    const st = host.t.st;
    if (st.phase === 'over') break;
    // The host's browser writes tomorrow's wire and shares its key (not on day 2: the archive).
    if (d !== 2) room.request(0, { op: 'wire', day: st.day + 1, key: store.put(liveDay(st)) });
    room.request(0, { op: 'send', region: d === 3 ? 'saltings' : 'tannery', junk: 'x' });
    await host.inbox;
    if (host.t.st.desks.bell.pending) room.request(0, { op: 'choose', decision: 'refuse-whisper' });
    for (const [slot, p] of Object.entries(page(en, host.t.st, 'bell'))) room.request(0, { op: 'place', slot, ...p });
    // A late wire for a day already begun, and one for the wrong day, are ignored by everyone.
    room.request(0, { op: 'wire', day: st.day, key: 'f'.repeat(64) });
    room.endDay(0);
    await host.inbox; await guest.inbox;
  }
  assert.ok(host.fps.length >= 3);
  assert.deepEqual(guest.fps, host.fps, 'every day the same fingerprint');
  const desk = host.t.st.desks.bell;
  assert.equal(host.t.st.log.filter((a) => a.t === 'next' && a.live && a.live.bell).length >= 2, true, 'live wires came through the store');
  const day3 = host.t.st.log.find((a) => a.t === 'next' && a.day === 3);
  assert.deepEqual(day3.live, {}, 'day 3: no wire command for it, so the archive');
  assert.ok(host.t.st.log.some((a) => a.t === 'send' && a.region === 'saltings' && a.day === 4) || desk.history.length >= 4);
  // A browser that reloads rebuilds the same game from the room's log.
  const late = new Browser(engine(), store, settings);
  room.join(late);
  await late.inbox;
  assert.equal(late.t.fingerprint(), host.t.fingerprint());
  // The trip on the live-wire day used the live local story.
  const sent = host.t.st.log.find((a) => a.t === 'send' && a.region === 'saltings');
  if (sent) {
    const next = host.t.st.log.find((a) => a.t === 'next' && a.day === sent.day);
    if (next && next.local) assert.ok(host.t.st.trips.day !== sent.day || host.t.st.trips.regions.saltings.story.id.startsWith('local-'));
  }
});

test('online: a wire the store cannot give holds the day back, never splits the browsers', async () => {
  const en = engine();
  const settings = { seed: 'online-2', papers: ['bell', 'wren'] };
  const room = new FakeRoom([0, 1]);
  const store = new FakeStore();
  const a = new Browser(en, store, settings);
  const b = new Browser(engine(), store, settings);
  room.join(a); room.join(b);
  const st = a.t.st;
  const stories = en.bank.stories.filter((s) => !s.when).slice(0, 5).map((s, i) => ({ ...clone(s), id: `live-2-${i + 1}` }));
  room.request(0, { op: 'wire', day: 2, key: store.put({ v: 1, day: 2, wires: { bell: stories }, local: {} }) });
  store.down = true;
  room.endDay(0); room.endDay(1);
  await assert.rejects(b.inbox, /unreachable/);
  await assert.rejects(a.inbox, /unreachable/);
  assert.equal(st.day, 1, 'no day without its wire');
});
