// OpenColumns' own blocks, in the family of Lilienstern's .lil scripts: `event` (what happens at
// night) and `decision` (a choice an outlet makes in the morning, by a person or the computer).
// GlassBox's own blocks (unitRule, mapRule, agentRule) may sit in the same files; src/glassbox.js
// compiles those and hands these back. See docs/pages/configuring.md for the language.
//
//   event owner-warning           # a name: also the event's text in the content, by default
//       phase owner               # when in the night it runs (game.toml's `night` lists them)
//       scope outlet              # outlet (each outlet), country (once), place (each region)
//       group owner               # in a group, only the first event that fires (per outlet)
//       if warnings is 0          # conditions, in order; `chance p` draws only when reached
//       if favour less $owner_warn
//       do warnings set 1         # effects, in order
//       do mark warning
//       do raise owner-warning    # its text goes in the morning report
//       log Warnings              # a metric
//   end
import { GlassBoxError, isCmp, parseNumber } from './glassbox.js';

export const CMP_WORDS = ['atLeast', 'atMost', 'greater', 'less', 'is'];

/** Quantities a condition can compare, and whether they need an outlet. */
export const QUANTITIES = {
  day: { outlet: false, doc: 'the day (1 on the first)' },
  daysLeft: { outlet: false, doc: 'editions left after this one' },
  daysToElection: { outlet: false, doc: 'days until the next election' },
  nextElection: { outlet: false, doc: 'the day of the next election' },
  govAge: { outlet: false, doc: 'days since the government took office' },
  apart: { outlet: false, doc: 'how far apart a coalition\'s two parties stand (0 for one party)' },
  favour: { outlet: true, doc: 'the owner\'s favour (0-100)' },
  favourDelta: { outlet: true, doc: 'what tonight\'s edition did to it, before limits' },
  warnings: { outlet: true, doc: 'the owner\'s warnings (a counter scripts set)' },
  sinceWarning: { outlet: true, doc: 'days since the last `do mark warning`' },
  sinceBonus: { outlet: true, doc: 'editions since the last `do mark bonus` (9999 if never)' },
  cred: { outlet: true, doc: 'credibility (0-1)' },
  pressure: { outlet: true, doc: 'the government\'s pressure on the outlet (0-100)' },
  stage: { outlet: true, doc: 'the government\'s step with the outlet (0 = quiet)' },
  cap: { outlet: true, doc: 'the highest step this government goes to' },
  savings: { outlet: true, doc: 'the editor\'s money' },
  costs: { outlet: true, doc: 'the editor\'s extra daily costs' },
  conscience: { outlet: true, doc: 'the editor\'s conscience (0-100)' },
  circulation: { outlet: true, doc: 'copies sold (or the audience)' },
  sales: { outlet: true, doc: 'times the outlet has been sold this game' },
  offers: { outlet: true, doc: 'rival jobs the editor has had (offers and hires)' },
  rivals: { outlet: true, doc: 'outlets the editor could move to (not their own, nor one another player edits)' },
};

const AXIS_QUANTITIES = { govLine: false, ownerLine: true, mean: false };
/** Events that run when something happens to an outlet in the day, not at night: `on reporter`
 * (its reporter reaches a region: the place is that region) and `on exposed` (a leak it printed
 * turned out false: at the start of the night, the place is the leak's region). */
export const TRIGGERS = ['reporter', 'exposed'];
const STATS = ['favour', 'warnings', 'savings', 'costs', 'conscience', 'cred', 'pressure', 'stage'];
const OPS = ['add', 'set', 'mul'];

export class ScriptError extends GlassBoxError {}

/**
 * Compiles event and decision blocks. `world` is what the game declares (axes, groups, flags,
 * regions, events with texts...), for checks; `rules` the GlassBox rules (maps and resources).
 */
export function compileBlocks(blocks, file, world, gbRules) {
  const events = [];
  const decisions = [];
  for (const b of blocks) {
    const err = (l, m) => new ScriptError(file, l ? l.no : b.no, m);
    const block = { kind: b.kind, name: b.name, file, no: b.no, label: b.name.replace(/[-_]/g, ' '), conds: [], effects: [], weights: [], logs: [] };
    if (b.kind === 'event') Object.assign(block, { phase: null, scope: 'country', group: null, once: false, onExpire: null, on: null, every: 1, text: b.name });
    else Object.assign(block, { for: 'offer', default: false });
    for (const l of b.lines) {
      const w = l.words;
      const num = (i) => {
        const v = parseNumber(w[i]);
        if (v === null || !Number.isFinite(v)) throw err(l, `expected a number after ${JSON.stringify(w.slice(0, i).join(' '))}`);
        return v;
      };
      const word = (i, what) => { if (w[i] === undefined) throw err(l, `${w.slice(0, i).join(' ')}: expected ${what}`); return w[i]; };
      switch (w[0]) {
        case 'label': block.label = w.slice(1).join(' '); break;
        case 'phase': if (b.kind === 'event') block.phase = word(1, 'a phase'); else throw err(l, 'a decision has no phase'); break;
        case 'scope': {
          const s = { world: 'country', faction: 'outlet', paper: 'outlet' }[word(1, 'a scope')] || w[1];
          if (!['country', 'outlet', 'place'].includes(s)) throw err(l, `scope: expected country, outlet or place, found ${JSON.stringify(w[1])}`);
          block.scope = s;
          break;
        }
        case 'group': block.group = word(1, 'a group name'); break;
        case 'once': block.once = true; break;
        case 'every': block.every = Math.max(1, Math.round(num(1))); break;
        case 'text': block.text = word(1, 'an event id'); break;
        case 'on':
          if (b.kind !== 'event') throw err(l, 'only events have `on`');
          if (TRIGGERS.includes(w[1])) { block.on = w[1]; block.scope = 'outlet'; break; }
          if (word(1, 'expire') !== 'expire') throw err(l, `on: expected "on expire <flag>", "on reporter" or "on exposed", found ${JSON.stringify(w.join(' '))}`);
          block.onExpire = flagId(world, word(2, 'a flag'), () => err(l, `on expire: there is no flag ${JSON.stringify(w[2])}`));
          break;
        case 'for': block.for = word(1, 'what the decision answers'); break;
        case 'default': block.default = true; break;
        case 'if': block.conds.push(cond(w.slice(1), l, world, gbRules, err)); break;
        case 'chance': block.conds.push({ t: 'chance', p: Math.min(1, Math.max(0, num(1))) }); break;
        case 'do': block.effects.push(effect(w.slice(1), l, world, gbRules, err)); break;
        case 'log': {
          if (w[1] === undefined) throw err(l, 'log needs a metric');
          block.effects.push({ t: 'log', metric: w[1], n: w[2] === undefined ? 1 : num(2) });
          break;
        }
        case 'weight':
          if (b.kind !== 'decision') throw err(l, 'only decisions have weights');
          block.weights.push(w.length === 2 ? { k: num(1) } : { what: weightQuantity(w, l, world, err), k: num(w.length - 1) });
          break;
        default: throw err(l, `${b.kind} ${b.name}: unknown statement ${JSON.stringify(w[0])}`);
      }
    }
    if (b.kind === 'event') {
      if (!block.phase && !block.onExpire && !block.on) throw new ScriptError(file, b.no, `event ${b.name} needs a \`phase\` (one of game.toml's night), \`on expire <flag>\`, \`on reporter\` or \`on exposed\``);
      if ([block.phase, block.onExpire, block.on].filter(Boolean).length > 1) throw new ScriptError(file, b.no, `event ${b.name}: a phase or an \`on\`, not both`);
      if (block.on && block.scope !== 'outlet') throw new ScriptError(file, b.no, `event ${b.name}: \`on ${block.on}\` is for an outlet (its reporter's region is the place)`);
      if (block.onExpire) block.scope = world.flags[block.onExpire].scope === 'outlet' ? 'outlet' : block.scope;
      const needsOutlet = [...block.conds, ...block.effects].find((x) => x.outlet);
      if (needsOutlet && block.scope === 'country') throw new ScriptError(file, b.no, `event ${b.name} has scope country, but ${needsOutlet.src} needs an outlet: add \`scope outlet\``);
      const needsPlace = [...block.conds, ...block.effects].find((x) => x.place);
      if (needsPlace && block.scope === 'country') throw new ScriptError(file, b.no, `event ${b.name} has scope country, but ${needsPlace.src} needs a place: add \`scope place\` (or outlet: its home region)`);
      events.push(block);
    } else decisions.push(block);
  }
  return { events, decisions };
}

function flagId(world, f, fail) {
  if (!world.flags[f]) throw fail();
  return f;
}

function axis(world, a, l, err) {
  if (!world.axisIds.includes(a)) throw err(l, `there is no axis ${JSON.stringify(a)} (the world has ${world.axisIds.join(', ')})`);
  return a;
}

function groupsAndRegions(rest, l, world, err) {
  const out = { groups: null, regions: null };
  let key = null;
  for (const x of rest) {
    if (x === 'groups' || x === 'regions') { key = x; out[key] = []; continue; }
    if (!key) throw err(l, `unexpected ${JSON.stringify(x)}`);
    if (key === 'groups' && !world.groupIds.includes(x)) throw err(l, `there is no reader group ${JSON.stringify(x)}`);
    if (key === 'regions' && !world.regionIds.includes(x)) throw err(l, `there is no region ${JSON.stringify(x)}`);
    out[key].push(x);
  }
  return out;
}

function cmpNum(w, i, l, err) {
  if (!isCmp(w[i])) throw err(l, `${w.slice(0, i).join(' ')}: expected ${CMP_WORDS.join(', ')}, found ${JSON.stringify(w[i])}`);
  const v = parseNumber(w[i + 1]);
  if (v === null || !Number.isFinite(v)) throw err(l, `expected a number after ${JSON.stringify(w.slice(0, i + 1).join(' '))}`);
  return { cmp: w[i], value: v };
}

/** One condition (the words after `if`). */
function cond(w, l, world, gb, err) {
  const src = `if ${w.join(' ')}`;
  const q = w[0];
  if (q === 'chance') {
    const p = parseNumber(w[1]);
    if (p === null) throw err(l, 'chance needs a probability');
    return { t: 'chance', p: Math.min(1, Math.max(0, p)), src };
  }
  if (QUANTITIES[q]) return { t: 'q', q, ...cmpNum(w, 1, l, err), outlet: QUANTITIES[q].outlet, src };
  if (q in AXIS_QUANTITIES) return { t: 'axis', q, axis: axis(world, w[1], l, err), ...cmpNum(w, 2, l, err), outlet: AXIS_QUANTITIES[q], src };
  if (q === 'flag' || q === 'noFlag') return { t: q, flag: flagId(world, w[1], () => err(l, `there is no flag ${JSON.stringify(w[1])}`)), outlet: world.flags[w[1]].scope === 'outlet', src };
  if (q === 'anyFlag') {
    const flags = w.slice(1).map((f) => flagId(world, f, () => err(l, `there is no flag ${JSON.stringify(f)}`)));
    if (!flags.length) throw err(l, 'anyFlag needs flags');
    return { t: 'anyFlag', flags, outlet: flags.some((f) => world.flags[f].scope === 'outlet'), src };
  }
  if (q === 'gov') {
    if (!['is', 'not'].includes(w[1]) || !['single', 'coalition', 'junta'].includes(w[2])) throw err(l, 'expected `gov is|not single|coalition|junta`');
    return { t: 'gov', not: w[1] === 'not', kind: w[2], src };
  }
  if (q === 'pending') return { t: 'pending', kind: w[1] || null, outlet: true, src };
  if (q === 'noPending') return { t: 'noPending', outlet: true, src };
  if (q === 'stepUp' || q === 'stepDown' || q === 'overCap') return { t: q, outlet: true, src };
  if (q === 'outlet' || q === 'paper') {
    if (w[1] !== 'is' || !world.papers[w[2]]) throw err(l, `expected \`outlet is <id>\` with one of ${world.paperIds.join(', ')}`);
    return { t: 'outlet', id: w[2], outlet: true, src };
  }
  if (q === 'map') {
    if (w[1] === undefined) throw err(l, 'map needs a map');
    gb.declareMap(w[1]);
    return { t: 'map', map: w[1], ...cmpNum(w, 2, l, err), place: true, src };
  }
  if (q === 'global') {
    if (w[1] === undefined) throw err(l, 'global needs a resource');
    try { gb.declareResource(w[1], 'global'); } catch (e) { throw err(l, e.message); }
    return { t: 'global', resource: w[1], ...cmpNum(w, 2, l, err), outlet: true, src };
  }
  throw err(l, `unknown condition ${JSON.stringify(w.join(' '))}`);
}

function weightQuantity(w, l, world, err) {
  const q = w[1];
  if (QUANTITIES[q]) return { t: 'q', q };
  if (q === 'map') return { t: 'map', map: w[2] };
  if (q === 'global') return { t: 'global', resource: w[2] };
  throw err(l, `unknown weight ${JSON.stringify(w.slice(1, -1).join(' '))}`);
}

/** One effect (the words after `do`). */
function effect(w, l, world, gb, err) {
  const src = `do ${w.join(' ')}`;
  const n = (i) => {
    const v = parseNumber(w[i]);
    if (v === null || !Number.isFinite(v)) throw err(l, `expected a number after ${JSON.stringify(`do ${w.slice(0, i).join(' ')}`)}`);
    return v;
  };
  const v = w[0];
  if (v === 'flag') {
    const flag = flagId(world, w[1], () => err(l, `there is no flag ${JSON.stringify(w[1])} (declare it in game.toml's [flags])`));
    return { t: 'flag', flag, days: n(2), outlet: world.flags[flag].scope === 'outlet', src };
  }
  if (v === 'raise') {
    if (!w[1]) throw err(l, 'raise needs an event id');
    return { t: 'raise', id: w[1], src, no: l.no };
  }
  if (v === 'over') return { t: 'over', cause: w[1] || 'end', outlet: true, src };
  if (STATS.includes(v)) {
    if (v === 'stage' && w[1] === 'cap') return { t: 'stat', stat: v, op: 'cap', outlet: true, src };
    if (!OPS.includes(w[1])) throw err(l, `do ${v}: expected add, set or mul, found ${JSON.stringify(w[1])}`);
    return { t: 'stat', stat: v, op: w[1], value: n(2), outlet: true, src };
  }
  if (v === 'mark') {
    if (!['warning', 'bonus'].includes(w[1])) throw err(l, 'expected `do mark warning` or `do mark bonus`');
    return { t: 'mark', what: w[1], outlet: true, src };
  }
  if (v === 'reach') {
    if (w[1] !== 'mul') throw err(l, 'expected `do reach mul <n>`');
    return { t: 'reach', k: n(2), ...groupsAndRegions(w.slice(3), l, world, err), outlet: true, src };
  }
  if (v === 'interest' || v === 'push' || v === 'govLine') {
    if (v === 'govLine' && w[1] === 'jitter') return { t: 'govJitter', j: n(2), src };
    if (v === 'govLine' && w[1] === 'toward') {
      if (w[2] !== 'junior') throw err(l, 'expected `do govLine toward junior <share>`');
      return { t: 'govToward', k: n(3), src };
    }
    const d = {};
    let i = 1;
    while (i < w.length && world.axisIds.includes(w[i])) { d[w[i]] = n(i + 1); i += 2; }
    if (!Object.keys(d).length) throw err(l, `do ${v}: expected an axis and an amount (${world.axisIds.join(', ')})`);
    const gr = groupsAndRegions(w.slice(i), l, world, err);
    if (v !== 'push' && (gr.groups || gr.regions)) throw err(l, `do ${v} takes no groups or regions`);
    return { t: v, d, ...gr, outlet: v === 'interest', src };
  }
  if (v === 'mood') {
    if (!['add', 'set'].includes(w[1])) throw err(l, 'expected `do mood add|set <n>`');
    return { t: 'mood', op: w[1], value: n(2), ...groupsAndRegions(w.slice(3), l, world, err), src };
  }
  if (v === 'elect') {
    if (!w[1] || !w[2]) throw err(l, 'expected `do elect <event if the government changes> <event if it stays>`');
    return { t: 'elect', change: w[1], same: w[2], src, no: l.no };
  }
  if (v === 'snapElection') return { t: 'snapElection', days: n(1), src };
  if (v === 'coup') return { t: 'coup', scale: n(1), line: n(2), pressure: n(3), stage: n(4), src };
  if (v === 'hire') return { t: 'hire', favour: n(1), outlet: true, src };
  if (v === 'sell') return { t: 'sell', favour: n(1), outlet: true, src };
  if (v === 'join') return { t: 'join', favour: n(1), outlet: true, src };
  if (v === 'leak') {
    if (!w[1]) throw err(l, 'expected `do leak <event that tells of it> <chance it is false>`');
    return { t: 'leak', id: w[1], p: Math.min(1, Math.max(0, n(2))), outlet: true, place: true, src, no: l.no };
  }
  if (v === 'take') return { t: 'take', outlet: true, src };
  if (v === 'offer') {
    if (!w[1]) throw err(l, 'offer needs the event that tells of it');
    return { t: 'offer', id: w[1], outlet: true, src, no: l.no };
  }
  if (v === 'skip') {
    if (w.length < 2) throw err(l, 'skip needs phases');
    return { t: 'skip', phases: w.slice(1), src };
  }
  if (v === 'map') {
    if (!OPS.includes(w[2])) throw err(l, `do map ${w[1]}: expected add, mul or set`);
    gb.declareMap(w[1]);
    const ri = w.indexOf('radius');
    return { t: 'map', map: w[1], op: w[2], value: n(3), radius: ri < 0 ? 0 : Math.max(0, Math.trunc(n(ri + 1))), place: true, src };
  }
  if (v === 'global') {
    if (!OPS.includes(w[2])) throw err(l, `do global ${w[1]}: expected add, mul or set`);
    try { gb.declareResource(w[1], 'global'); } catch (e) { throw err(l, e.message); }
    return { t: 'global', resource: w[1], op: w[2], value: n(3), outlet: true, src };
  }
  if (v === 'log') return { t: 'log', metric: w[1], n: w[2] === undefined ? 1 : n(2), src };
  throw err(l, `unknown effect ${JSON.stringify(w.join(' '))}`);
}
