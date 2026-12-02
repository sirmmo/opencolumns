// A table: several outlets in one country, played together, on one device (hot seat) or online
// through a lockstep room (Lilienstern's room server). It runs the day as the room's log says:
// the people's commands as they come, the computer outlets' mornings and pages, and at each step
// the resolve and the next morning. Every browser of an online game runs the same table on the
// same log, so they all reach the same state; `fingerprint()` lets them check it.
//
//   const t = createTable(engine, { seed: 'ink-1', papers: ['lantern', 'clarion'], humans: ['lantern'] });
//   t.command({ op: 'place', faction: 0, slot: 'lead', story: 'x', slant: 'straight' });
//   t.command({ op: 'send', faction: 0, region: 'kessick' });
//   t.step(doc);   // doc: the day's live wire from the store (or null: the archive)
//
// The room's commands (each a few short fields, with the faction the room adds):
//   place {slot, story, slant}  unplace {slot}  send {region}  choose {decision}
//   wire {day, key}             the next day's live wire, by its key in the story store
//   claim / release             a person takes a computer outlet over, or hands theirs back
// and `step`, which ends the day. A command the rules refuse is refused by every browser alike.
import { computerLayout, computerMorning, computerStrategy } from './simulate.js';

/**
 * A table for a game. Options: seed, papers (the outlets in play, in seat order: faction i plays
 * papers[i]), humans (the outlets people play; the rest are the computer's), scoring, state (an
 * engine state to go on from, for a saved hot-seat game).
 */
export function createTable(engine, { seed, papers, humans = papers, scoring = 'mix', state = null, keys = {} }) {
  const st = state || engine.newGame({ seed, papers });
  const t = {
    engine,
    st,
    scoring,
    humans: new Set(humans),
    /** The live wire's key for a day, from the first `wire` command for it (null: the archive). */
    keys: { ...keys },
    get seats() { return st.seats; },
    seatOf: (faction) => st.seats[faction],
    factionOf: (seat) => st.seats.indexOf(seat),
    isComputer: (seat) => !t.humans.has(seat),
    get computers() { return st.seats.filter((s) => !t.humans.has(s)); },
    strategy: (seat) => computerStrategy(st, seat),

    /** The computer outlets' mornings: their choices and reporters. */
    morning() {
      if (st.phase !== 'layout') return;
      for (const seat of t.computers) if (!st.desks[seat].over) computerMorning(engine, st, seat);
    },

    /** One of the room's commands. Returns { ok, error }. */
    command(c) {
      const seat = Number.isInteger(c.faction) ? st.seats[c.faction] : undefined;
      try {
        if (c.op === 'claim') { if (seat) t.humans.add(seat); return { ok: !!seat }; }
        if (c.op === 'release') { if (seat) { t.humans.delete(seat); t.morning(); } return { ok: !!seat }; }
        if (c.op === 'wire') {
          // Only for the next day, and only the first: every browser takes the same one.
          if (st.phase !== 'layout' || c.day !== st.day + 1 || t.keys[c.day] || typeof c.key !== 'string' || !/^[0-9a-f]{64}$/.test(c.key)) return { ok: false, error: 'not for the next day' };
          t.keys[c.day] = c.key;
          return { ok: true };
        }
        if (!seat) return { ok: false, error: 'no such outlet' };
        if (t.isComputer(seat)) return { ok: false, error: 'the computer edits that outlet' };
        if (c.op === 'place') engine.place(st, seat, String(c.slot), String(c.story), String(c.slant));
        else if (c.op === 'unplace') engine.unplace(st, seat, String(c.slot));
        else if (c.op === 'send') engine.send(st, seat, String(c.region), c.live ? { story: c.live } : {});
        else if (c.op === 'choose') engine.decide(st, seat, String(c.decision));
        else return { ok: false, error: `unknown command ${c.op}` };
        return { ok: true };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    },

    /** The key of the live wire the next step needs, if a `wire` command gave one. */
    get wireKey() { return st.phase === 'layout' ? t.keys[st.day + 1] || null : null; },

    /**
     * Ends the day: the computer outlets lay out their pages, every page (as it stands) is
     * printed, the night runs, and the next morning starts, with `doc`'s live wire if given
     * ({ wires: { seat: stories }, local: { region: story } }) and the computer outlets' mornings.
     * Returns the reports.
     */
    step(doc = null) {
      if (st.phase !== 'layout') return null;
      for (const seat of t.computers) if (!st.desks[seat].over) engine.submit(st, seat, computerLayout(engine, st, seat));
      const reports = engine.resolve(st);
      if (st.phase === 'over') return reports;
      engine.nextDay(st, { live: doc && doc.wires ? doc.wires : null, local: doc && doc.local ? doc.local : null, defer: true });
      t.morning();
      return reports;
    },

    fingerprint: () => engine.fingerprint(st),
    standings: () => engine.standings(st, t.scoring),
    get over() { return st.phase === 'over'; },
    /** What to keep to go on later (a hot-seat save). */
    save: () => ({ state: st, humans: [...t.humans], scoring: t.scoring, keys: t.keys }),
  };
  if (!state) t.morning();
  return t;
}

/** A table from a save (createTable's save()). */
export const tableFrom = (engine, saved) => createTable(engine, { state: saved.state, humans: saved.humans, scoring: saved.scoring, keys: saved.keys, papers: saved.state.seats });

/**
 * Follows one command of a room's log on a table: a person's command, or `step`, which first
 * fetches the day's live wire by its key when a `wire` command gave one (`fetchDoc(key)` must
 * resolve to it, or reject: a browser without the wire must not run the day; it waits, or asks
 * the room for the whole game again). Returns what the table returned.
 */
export async function follow(t, c, fetchDoc) {
  if (c.op === 'step') {
    const key = t.wireKey;
    const doc = key ? await fetchDoc(key) : null;
    if (key && (!doc || doc.v !== 1)) throw new Error('the day\'s wire is missing');
    return t.step(doc);
  }
  return t.command(c);
}
