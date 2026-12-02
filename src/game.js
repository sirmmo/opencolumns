// Loading a game folder, the way Lilienstern loads one:
//
//   game.toml     the world: country, axes, reader groups, regions (GlassBox places), parties,
//                 owners, outlets, the edition's slots, flags, words; GlassBox [[map]],
//                 [[resource]], [[unit]]; the engine's rules ([circulation], [opinion]...)
//   params.toml   its numbers, used as $name in game.toml and the scripts
//   *.gbx, *.col  GlassBox rules, and OpenColumns' event and decision blocks (any mix)
//   content       the stories, the events' texts, the report lines, the endings (JSON)
//
// `loadGame(read, opts)` takes a function that reads a file of the folder by name (from disk in
// Node, by fetch in a browser) and gives back the game, checked: every error names its file and
// line. `opts.params` overrides parameters, as a run's --set does.
import { parseToml, TomlError } from './toml.js';
import { readParams, applyParams, substitute } from './params.js';
import { Rules, compile, GlassBoxError } from './glassbox.js';
import { compileBlocks } from './script.js';
import { RULE_TABLE, DEFAULT_RULES, DEFAULT_WORDS, SYSTEM_FLAGS, PLACEHOLDERS, REPORT_LINES, ENDING_PARTS, snake } from './defaults.js';
import { storyTools } from './story.js';

export class GameError extends Error {
  constructor(errors) {
    super(errors.length === 1 ? errors[0] : `${errors.length} problems:\n  ${errors.join('\n  ')}`);
    this.errors = errors;
  }
}

const ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);

/** Reads, merges and checks game.toml and its includes. Returns { doc, where, scripts, params }. */
async function readDoc(read, params) {
  const errors = [];
  const where = new Map();   // "group.2.home" -> "game.toml:41"
  const parse = async (file) => {
    const text = substitute(params, file, await read(file));
    const { value, lines } = parseToml(text, file);
    return { value, lines };
  };
  const main = await parse('game.toml');
  for (const [k, n] of main.lines) where.set(k, `game.toml:${n}`);
  const doc = main.value;
  const scripts = [...(doc.scripts || [])];
  for (const inc of [].concat(doc.include || [])) {
    if (!inc) continue;
    const part = await parse(inc);
    for (const [k, v] of Object.entries(part.value)) {
      if (k === 'scripts') { scripts.push(...v); continue; }
      if (Array.isArray(v) && Array.isArray(doc[k]) && v.every(isObj)) {
        const base = doc[k].length;
        doc[k].push(...v);
        for (const [p, n] of part.lines) if (p.startsWith(`${k}.`)) where.set(p.replace(/^([^.]+)\.(\d+)/, (m, a, i) => `${a}.${Number(i) + base}`), `${inc}:${n}`);
      } else if (isObj(v) && isObj(doc[k])) {
        for (const [kk, vv] of Object.entries(v)) {
          if (kk in doc[k]) errors.push(`${inc}:${part.lines.get(`${k}.${kk}`) || 0}: ${k}.${kk} is set in game.toml too`);
          doc[k][kk] = vv;
        }
        for (const [p, n] of part.lines) if (p.startsWith(`${k}.`)) where.set(p, `${inc}:${n}`);
      } else if (k in doc) {
        errors.push(`${inc}:${part.lines.get(k) || 0}: ${k} is set in game.toml too`);
      } else {
        doc[k] = v;
        for (const [p, n] of part.lines) if (p === k || p.startsWith(`${k}.`)) where.set(p, `${inc}:${n}`);
      }
    }
  }
  return { doc, where, scripts, errors };
}

/**
 * Loads a game. `read(name)` returns a file's text (or a promise of it). Returns
 * { world, gb, script, content, params, files }.
 */
export async function loadGame(read, opts = {}) {
  let params = {};
  try {
    params = readParams(await read('params.toml'), 'params.toml');
  } catch (e) {
    if (e instanceof TomlError) throw new GameError([e.message]);
    params = {};   // no params.toml: fine
  }
  try { params = applyParams(params, opts.params || {}); } catch (e) { throw new GameError([e.message]); }
  let docInfo;
  try { docInfo = await readDoc(read, params); } catch (e) { if (e instanceof TomlError) throw new GameError([e.message]); throw e; }
  const { doc, where, scripts } = docInfo;
  const errors = [...docInfo.errors];
  const at = (path) => where.get(path) || where.get(path.split('.').slice(0, -1).join('.')) || 'game.toml';
  const bad = (path, m) => errors.push(`${at(path)}: ${path}: ${m}`);

  const world = buildWorld(doc, bad);
  if (errors.length) throw new GameError(errors);

  // GlassBox declarations, then the scripts.
  const gb = new Rules();
  for (const u of world.units) gb.declareUnit(u.id, u.name);
  for (const [i, m] of (doc.map || []).entries()) {
    if (!m.id) { bad(`map.${i}`, 'needs an id'); continue; }
    const def = { decay: num(m.decay, 0), diffuse: num(m.diffuse, 0), min: num(m.min, 0), max: m.max === undefined ? Infinity : num(m.max, Infinity) };
    gb.maps.push({ id: m.id, ...def });
    world.mapInit[m.id] = { init: m.init ?? 0, scale: num(m.scale, 1) };
  }
  for (const [i, r] of (doc.resource || []).entries()) {
    if (!['local', 'global', 'agent'].includes(r.scope)) bad(`resource.${i}.scope`, 'must be local, global or agent');
    else gb.resources.push({ id: r.id, scope: r.scope, reach: num(r.reach, 6), private: !!r.private });
  }
  // The engine's own maps and resources: populations, and in the maps model opinion and mood.
  for (const g of world.groupIds) {
    const id = `Pop.${g}`;
    if (gb.map(id) === null) gb.maps.push({ id, decay: 0, diffuse: 0, min: 0, max: Infinity });
    world.mapInit[id] = { init: `population.${g}`, scale: 1 };
  }
  if (world.rules.opinion.model === 'maps') {
    const O = world.rules.opinion;
    for (const g of world.groupIds) {
      for (const a of world.axisIds) gb.declareMap(`Opinion.${g}.${a}`, { decay: O.mapDecay, diffuse: O.mapDiffuse, min: -2, max: 2 });
      gb.declareMap(`Mood.${g}`, { decay: O.moodMapDecay, diffuse: O.moodMapDiffuse, min: -1, max: 1 });
    }
  }
  for (const id of ['Copies', 'Credibility', 'Favour', 'Pressure', 'Savings']) gb.declareResource(id, 'global');
  if (errors.length) throw new GameError(errors);

  const script = { events: [], decisions: [], warnings: [] };
  const allScripts = [...scripts, ...(opts.scripts || [])];
  for (const file of allScripts) {
    try {
      const text = substitute(params, file, await read(file));
      const { warnings, rest } = compile(gb, file, text, ['event', 'decision']);
      script.warnings.push(...warnings);
      const c = compileBlocks(rest, file, world, gb);
      script.events.push(...c.events);
      script.decisions.push(...c.decisions);
    } catch (e) {
      if (e instanceof GlassBoxError || e instanceof TomlError) errors.push(e.message);
      else throw e;
    }
  }
  if (errors.length) throw new GameError(errors);
  for (const e of script.events) {
    if (e.phase && !world.night.includes(e.phase)) errors.push(`${e.file}:${e.no}: event ${e.name}: phase ${JSON.stringify(e.phase)} is not in game.toml's night (${world.night.join(', ')})`);
  }

  // The content.
  const content = { stories: [], events: { system: {}, world: [] }, lines: {}, endings: {} };
  const c = doc.content || {};
  const json = async (file) => {
    try { return JSON.parse(await read(file)); } catch (e) { errors.push(`${file}: ${e instanceof SyntaxError ? `not JSON: ${e.message}` : e.message}`); return null; }
  };
  for (const f of [].concat(c.stories || [])) {
    const list = await json(f);
    if (list && !Array.isArray(list)) errors.push(`${f}: must be a list of stories`);
    else if (list) for (const s of list) content.stories.push({ ...s, [FILE]: f });
  }
  if (c.events) content.events = (await json(c.events)) || content.events;
  if (c.lines) content.lines = (await json(c.lines)) || {};
  if (c.endings) content.endings = (await json(c.endings)) || {};
  if (errors.length) throw new GameError(errors);
  errors.push(...checkContent(world, script, content, c, opts.strict !== false));
  for (const s of content.stories) delete s[FILE];
  if (errors.length) throw new GameError(errors);
  return { world, gb, script, content, params, files: ['game.toml', 'params.toml', ...[].concat(doc.include || []).filter(Boolean), ...allScripts] };
}

const FILE = Symbol('file');
const num = (x, d) => (x === undefined ? d : Number(x));

/** The world from game.toml, with defaults; problems go to `bad(path, message)`. */
export function buildWorld(doc, bad) {
  const KNOWN = new Set(['name', 'id', 'description', 'scripts', 'include', 'days', 'night', 'phase', 'content', 'words',
    'country', 'axis', 'topics', 'group', 'region', 'party', 'junta', 'owner', 'paper', 'outlet', 'buyers', 'slot', 'flags',
    'placeholders', 'phrases', 'start', 'relay', 'real_names', 'map', 'resource', 'unit', ...Object.keys(RULE_TABLE).map(snake)]);
  for (const k of Object.keys(doc)) if (!KNOWN.has(k)) bad(k, 'unknown key');
  const W = { mapInit: {} };
  W.id = doc.id || 'world';
  if (!ID.test(W.id)) bad('id', 'lowercase letters, digits and dashes');
  W.name = doc.name || W.id;
  W.description = doc.description || '';
  W.words = { ...DEFAULT_WORDS, ...(doc.words || {}) };
  W.days = doc.days === undefined ? 30 : doc.days;
  if (!Number.isInteger(W.days) || W.days < 1) bad('days', 'must be a whole number of days, at least 1');
  W.country = { name: 'the country', people: 'its people', capital: 'the capital', currency: 'money', places: [], neighbours: [], institutions: [], ...(doc.country || {}) };

  // Axes.
  const axes = doc.axis || [
    { id: 'econ', name: 'Economy', low: { id: 'state', label: 'the state', short: 'STATE' }, high: { id: 'market', label: 'the market', short: 'MARKET' } },
    { id: 'soc', name: 'Society', low: { id: 'liberty', label: 'liberty', short: 'LIBERTY' }, high: { id: 'order', label: 'order', short: 'ORDER' } },
  ];
  W.axes = axes;
  axes.forEach((a, i) => {
    if (!a.id || !/^[a-z][a-zA-Z0-9]{0,15}$/.test(a.id)) bad(`axis.${i}.id`, 'a short id of letters ("econ")');
    for (const end of ['low', 'high']) if (!isObj(a[end]) || !a[end].id || !a[end].label) bad(`axis.${i}.${end}`, 'needs { id, label } (and a short label for maps)');
  });
  W.axisIds = axes.map((a) => a.id);
  if (!axes.length || axes.length > 4) bad('axis', 'one to four axes');
  const point = (p, path) => {
    if (!isObj(p)) { bad(path, `must be a position { ${W.axisIds.map((a) => `${a} = …`).join(', ')} }`); return null; }
    for (const k of Object.keys(p)) if (!W.axisIds.includes(k)) bad(`${path}.${k}`, `there is no axis ${k} (the world has ${W.axisIds.join(', ')})`);
    const out = {};
    for (const a of W.axisIds) {
      if (!isNum(p[a]) || Math.abs(p[a]) > 1) bad(`${path}.${a}`, 'must be a number from -1 to 1');
      out[a] = p[a];
    }
    return out;
  };

  W.topics = doc.topics || {};
  W.topicIds = Object.keys(W.topics);
  if (!W.topicIds.length) bad('topics', 'needs at least one topic');
  for (const t of W.topicIds) if (!ID.test(t)) bad(`topics.${t}`, 'ids are lowercase letters, digits and dashes');

  // Reader groups.
  W.groups = {};
  for (const [i, g] of (doc.group || []).entries()) {
    const p = `group.${i}`;
    if (!g.id || !ID.test(g.id)) { bad(`${p}.id`, 'needs an id'); continue; }
    if (W.groups[g.id]) bad(`${p}.id`, `${g.id} is declared twice`);
    for (const t of g.interests || []) if (!W.topics[t]) bad(`${p}.interests`, `there is no topic ${JSON.stringify(t)}`);
    if (!Array.isArray(g.interests) || !g.interests.length) bad(`${p}.interests`, 'needs the topics the group follows');
    W.groups[g.id] = { name: g.name || g.id, short: g.short || (g.name || g.id).slice(0, 4), home: point(g.home, `${p}.home`), size: g.size, interests: g.interests || [], place: g.place || null };
  }
  W.groupIds = Object.keys(W.groups);
  if (!W.groupIds.length) bad('group', 'needs at least one reader group ([[group]])');

  // Regions: GlassBox places on a graph.
  W.regions = [];
  const regionIds = (doc.region || []).map((r) => r.id);
  for (const [i, r] of (doc.region || []).entries()) {
    const p = `region.${i}`;
    if (!r.id || !ID.test(r.id)) { bad(`${p}.id`, 'needs an id'); continue; }
    for (const n of r.neighbours || []) if (!regionIds.includes(n)) bad(`${p}.neighbours`, `there is no region ${JSON.stringify(n)}`);
    for (const [g, v] of Object.entries(r.population || {})) {
      if (!W.groups[g]) bad(`${p}.population.${g}`, `there is no reader group ${g}`);
      if (!isNum(v) || v < 0) bad(`${p}.population.${g}`, 'must be a number of households (thousands), 0 or more');
    }
    if (!Array.isArray(r.at) || r.at.length !== 2 || !r.at.every(isNum)) bad(`${p}.at`, 'must be [x, y] on the map (0-100)');
    const points = (x) => Array.isArray(x) && x.length >= 3 && x.every((q) => Array.isArray(q) && q.length === 2 && q.every(isNum));
    if (r.outline !== undefined && !(typeof r.outline === 'string' || points(r.outline) || (isObj(r.outline) && r.outline.type === 'Polygon' && Array.isArray(r.outline.coordinates) && points(r.outline.coordinates[0])))) {
      bad(`${p}.outline`, 'must be [x, y] points (at least three), an SVG path, or a GeoJSON Polygon, on the map (0-100)');
    }
    W.regions.push({ id: r.id, name: r.name || r.id, at: r.at, outline: r.outline || null, neighbours: r.neighbours || [], population: r.population || {}, places: r.places || [] });
  }
  W.regionIds = W.regions.map((r) => r.id);
  // Neighbours both ways, in the order given (GlassBox visits them in this order).
  W.graph = W.regions.map(() => []);
  W.regions.forEach((r, i) => {
    for (const n of r.neighbours) {
      const j = W.regionIds.indexOf(n);
      if (j < 0) continue;
      if (!W.graph[i].includes(j)) W.graph[i].push(j);
      if (!W.graph[j].includes(i)) W.graph[j].push(i);
    }
  });
  for (const g of W.groupIds) {
    const inRegions = W.regions.reduce((a, r) => a + (r.population[g] || 0), 0);
    if (W.groups[g].size === undefined) {
      if (!W.regions.length) bad(`group.${W.groupIds.indexOf(g)}.size`, 'needs a size (households, thousands) when there are no regions');
      W.groups[g].size = inRegions;
    } else if (W.regions.some((r) => g in r.population) && Math.abs(inRegions - W.groups[g].size) > 1e-6) {
      bad(`group.${W.groupIds.indexOf(g)}.size`, `is ${W.groups[g].size}, but the regions' populations of ${g} add up to ${inRegions}`);
    }
  }

  // Parties, the junta, owners, outlets.
  W.parties = {};
  for (const [i, p] of (doc.party || []).entries()) {
    if (!p.id || !ID.test(p.id)) { bad(`party.${i}.id`, 'needs an id'); continue; }
    W.parties[p.id] = { name: p.name || p.id, full: p.full || `the ${p.name || p.id} Party`, pos: point(p.pos, `party.${i}.pos`), leader: p.leader || '', pm: p.pm || p.name || p.id, colour: p.colour || '#666666' };
  }
  W.partyIds = Object.keys(W.parties);
  if (W.partyIds.length < 2) bad('party', 'needs at least two parties ([[party]])');
  W.junta = { name: 'the military council', leader: 'the General', pm: 'the General', ...(doc.junta || {}) };
  W.owners = {};
  for (const [i, o] of (doc.owner || []).entries()) {
    if (!o.id || !ID.test(o.id)) { bad(`owner.${i}.id`, 'needs an id'); continue; }
    const line = point(o.line, `owner.${i}.line`);
    W.owners[o.id] = { name: o.name || o.id, desc: o.desc || '', line, interest: o.interest ? point(o.interest, `owner.${i}.interest`) : line };
  }
  W.papers = {};
  for (const [i, o] of (doc.paper || doc.outlet || []).entries()) {
    const p = `${doc.paper ? 'paper' : 'outlet'}.${i}`;
    if (!o.id || !ID.test(o.id)) { bad(`${p}.id`, 'needs an id'); continue; }
    if (!W.owners[o.owner]) bad(`${p}.owner`, `there is no owner ${JSON.stringify(o.owner)}`);
    if (o.home !== undefined && !W.regionIds.includes(o.home)) bad(`${p}.home`, `there is no region ${JSON.stringify(o.home)}`);
    const regions = o.regions || ['*'];
    for (const r of regions) if (r !== '*' && !W.regionIds.includes(r)) bad(`${p}.regions`, `there is no region ${JSON.stringify(r)}`);
    W.papers[o.id] = { name: o.name || o.id, owner: o.owner, motto: o.motto || '', home: o.home || W.regionIds[0] || null, regions };
  }
  W.paperIds = Object.keys(W.papers);
  if (!W.paperIds.length) bad('paper', 'needs at least one outlet ([[paper]])');
  const owned = new Set(Object.values(W.papers).map((p) => p.owner));
  W.buyers = doc.buyers || Object.keys(W.owners).filter((o) => !owned.has(o));
  for (const b of W.buyers) if (!W.owners[b]) bad('buyers', `there is no owner ${JSON.stringify(b)}`);

  // The edition: slots.
  W.slots = (doc.slot || []).map((s, i) => {
    if (!s.id || !ID.test(s.id)) bad(`slot.${i}.id`, 'needs an id');
    if (!isNum(s.w) || s.w < 0) bad(`slot.${i}.w`, 'needs a weight (the lead about 1)');
    return { id: s.id, name: s.name || s.id, w: s.w, lead: !!s.lead };
  });
  if (!W.slots.length) bad('slot', 'needs the edition\'s slots ([[slot]])');
  W.leadSlot = (W.slots.find((s) => s.lead) || W.slots[0] || {}).id;

  // Flags.
  W.flags = {};
  for (const [k, v] of Object.entries(SYSTEM_FLAGS)) W.flags[k] = { ...v };
  for (const [k, v] of Object.entries(doc.flags || {})) {
    if (!ID.test(k)) bad(`flags.${k}`, 'ids are lowercase letters, digits and dashes');
    const f = typeof v === 'string' ? { text: v } : v;
    if (!isObj(f) || typeof f.text !== 'string') { bad(`flags.${k}`, 'a text, or { text, scope }'); continue; }
    const scope = { paper: 'outlet' }[f.scope] || f.scope || (W.flags[k] && W.flags[k].scope) || 'country';
    if (!['country', 'outlet'].includes(scope)) bad(`flags.${k}.scope`, 'country or outlet');
    W.flags[k] = { text: f.text, scope };
  }
  W.flagIds = Object.keys(W.flags);
  W.placeholders = { ...PLACEHOLDERS, ...(doc.placeholders || {}) };
  W.phrases = { government: 'the {party} government', coalition: 'the {parties} coalition', joiner: '–', pmTitle: 'Prime Minister', juntaTitle: 'General', opposition: 'the opposition', ...(doc.phrases || {}) };
  W.start = { papers: [W.paperIds[0]], ...(doc.start || {}) };
  for (const p of W.start.papers) if (!W.papers[p]) bad('start.papers', `there is no outlet ${JSON.stringify(p)}`);
  // The outlets people may play together, and how many at once (at least one is left over for
  // offers and hires, when the world has a spare one).
  W.start.playable = W.start.playable || [...W.paperIds];
  for (const p of W.start.playable) if (!W.papers[p]) bad('start.playable', `there is no outlet ${JSON.stringify(p)}`);
  W.start.most = W.start.most || W.start.playable.length;
  if (!Number.isInteger(W.start.most) || W.start.most < 1) bad('start.most', 'a whole number of outlets, at least 1');
  W.relay = doc.relay || {};
  W.realNames = doc.real_names || [];
  W.units = (doc.unit || [{ id: 'paper', name: 'Newspaper' }]).map((u) => ({ id: u.id, name: u.name || u.id }));
  W.outletUnit = (doc.unit || []).length ? doc.unit[0].id : 'paper';

  // The night: built-in phases and the scripts' phases, in order.
  W.night = doc.night || ['flags', 'owner', 'ministry', 'politics', 'market', 'world', 'drift', 'glassbox', 'ends', 'end'];
  W.phases = {};
  for (const [i, p] of (doc.phase || []).entries()) {
    if (!W.night.includes(p.id)) bad(`phase.${i}.id`, `${JSON.stringify(p.id)} is not in night`);
    W.phases[p.id] = { max: p.max === undefined ? Infinity : p.max, afterOver: !!p.after_over };
  }

  // The rules: defaults, overridden by game.toml's sections.
  W.rules = JSON.parse(JSON.stringify(DEFAULT_RULES));
  for (const [sec, table] of Object.entries(RULE_TABLE)) {
    const given = doc[snake(sec)];
    if (given === undefined) continue;
    if (!isObj(given)) { bad(snake(sec), 'must be a table'); continue; }
    const keys = Object.fromEntries(Object.keys(table).map((k) => [snake(k), k]));
    for (const [k, v] of Object.entries(given)) {
      const key = keys[k];
      if (!key) {
        const near = Object.keys(keys).find((x) => x.startsWith(k.slice(0, 4)));
        bad(`${snake(sec)}.${k}`, `unknown rule${near ? ` (did you mean ${near}?)` : ''}; [${snake(sec)}] has ${Object.keys(keys).join(', ')}`);
        continue;
      }
      const def = table[key].value;
      const ok = typeof def === 'string' ? typeof v === 'string'
        : Array.isArray(def) ? Array.isArray(v) && v.length === def.length && v.every((x, j) => (Array.isArray(def[j]) ? Array.isArray(x) && x.every(isNum) : typeof def[j] === typeof x))
          : isNum(v);
      if (!ok) bad(`${snake(sec)}.${k}`, `must be ${Array.isArray(def) ? `a list like ${JSON.stringify(def)}` : typeof def === 'string' ? 'text' : 'a number'}`);
      else W.rules[sec][key] = v;
    }
  }
  if (!(doc.government && doc.government.authority_axis) && !W.axisIds.includes('soc')) W.rules.government.authorityAxis = W.axisIds[W.axisIds.length - 1];
  if (!W.axisIds.includes(W.rules.government.authorityAxis)) bad('government.authority_axis', `there is no axis ${JSON.stringify(W.rules.government.authorityAxis)}`);
  if (!['national', 'regional'].includes(W.rules.market.mode)) bad('market.mode', 'national or regional');
  if (W.rules.market.mode === 'regional' && !W.regions.length) bad('market.mode', 'a regional market needs regions ([[region]])');
  if (!['groups', 'maps'].includes(W.rules.opinion.model)) bad('opinion.model', 'groups or maps');
  if (W.rules.opinion.model === 'maps' && W.rules.market.mode !== 'regional') bad('opinion.model', 'the maps model needs a regional market ([market] mode = "regional")');

  // Markets: the whole country, or each region.
  W.markets = W.rules.market.mode === 'regional'
    ? W.regions.map((r, i) => ({ id: r.id, place: i, pop: Object.fromEntries(W.groupIds.map((g) => [g, r.population[g] || 0])) }))
    : [{ id: '*', place: null, pop: Object.fromEntries(W.groupIds.map((g) => [g, W.groups[g].size])) }];
  W.content = doc.content || {};
  return W;
}

/** Checks the content against the world and the scripts. Returns error strings. */
export function checkContent(world, script, content, paths = {}, strict = true) {
  const errors = [];
  const tools = storyTools(world);
  const ids = new Map();
  for (const s of content.stories) {
    const f = s[FILE] || 'stories';
    const copy = { ...s };
    delete copy[FILE];
    for (const m of tools.checkStory(copy)) errors.push(`${f}: ${m}`);
    if (ids.has(s.id)) errors.push(`${f}: ${s.id}: the id is also used in ${ids.get(s.id)}`);
    ids.set(s.id, f);
  }
  const ev = content.events || {};
  const texts = { ...(ev.system || {}) };
  for (const e of ev.world || []) texts[e.id] = e;
  const evFile = paths.events || 'events';
  for (const [id, e] of Object.entries(texts)) {
    if (!e || !e.title || !e.text) errors.push(`${evFile}: ${id}: needs a title and a text`);
    else {
      for (const t of [].concat(e.title, e.text)) {
        const bad = tools.badPlaceholders(t, ['old', 'rival', 'buyer', 'desc', 'date', 'result', 'general', 'rivalOwner', 'rivalDesc', 'shift', 'governments', 'circulation', 'savings', 'headline', 'place', 'region']);
        if (bad.length) errors.push(`${evFile}: ${id}: unknown placeholder ${bad[0]}`);
      }
    }
  }
  // Every event a script raises, or a decision offers, has its text.
  for (const b of [...script.events, ...script.decisions]) {
    for (const x of b.effects) {
      for (const id of x.t === 'elect' ? [x.change, x.same] : x.t === 'raise' || x.t === 'offer' || x.t === 'leak' ? [x.id] : []) {
        if (!texts[id]) errors.push(`${b.file}:${x.no}: ${b.kind} ${b.name}: there is no event ${JSON.stringify(id)} in ${evFile} (system or world) to tell of it`);
      }
    }
  }
  if (strict) {
    const lines = content.lines || {};
    for (const [k, subs] of Object.entries(REPORT_LINES)) {
      if (subs) for (const s of subs) { if (!Array.isArray(lines[k] && lines[k][s]) || !lines[k][s].length) errors.push(`${paths.lines || 'report lines'}: ${k}.${s}: needs at least one line`); } else if (!Array.isArray(lines[k]) || !lines[k].length) errors.push(`${paths.lines || 'report lines'}: ${k}: needs at least one line`);
    }
    for (const part of ENDING_PARTS) {
      const list = (content.endings || {})[part];
      if (!Array.isArray(list) || !list.some((x) => !x.when || !Object.keys(x.when).length || part === 'title')) errors.push(`${paths.endings || 'endings'}: ${part}: needs a list of texts, one of them without conditions`);
    }
  }
  return errors;
}
