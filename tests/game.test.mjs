// Loading a game folder: parameters, includes, the world's checks and their errors, the scripts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { example, loadWith } from './helpers.mjs';
import { parseToml } from '../src/toml.js';
import { substitute, applyParams } from '../src/params.js';
import { GameError } from '../src/game.js';

const fails = async (changes, re, opts) => {
  await assert.rejects(loadWith(changes, opts), (e) => { assert.ok(e instanceof GameError, e); assert.match(e.message, re); return true; });
};

test('the example loads: its world, words, regions as places, scripts and content', () => {
  const W = example.world;
  assert.equal(W.name, 'The Bells of Carrowmere');
  assert.deepEqual(W.axisIds, ['purse', 'rule']);
  assert.equal(W.words.outlet, 'repertoire');
  assert.equal(W.rules.government.authorityAxis, 'rule', 'no `soc`: the last axis');
  assert.equal(W.markets.length, 4, 'a regional market');
  assert.deepEqual(W.graph[W.regionIds.indexOf('saltings')], [W.regionIds.indexOf('lowgate')]);
  assert.equal(W.groups.dockhands.size, 9, 'sizes from the regions');
  assert.equal(W.days, 5, 'from params.toml');
  assert.ok(example.script.events.length >= 10);
  assert.ok(example.gb.map('Opinion.dockhands.purse') !== null, 'the maps model declares opinion maps');
  assert.ok(example.gb.map('Pop.scholars') !== null);
  assert.equal(example.content.stories.length, 24);
  assert.equal(example.content.stories.filter((s) => s.when && s.when.regions).length, 6, 'local tales, at least one in each district');
});

test('TOML: tables, arrays of tables, inline tables, strings, numbers, line numbers', () => {
  const { value, lines } = parseToml('a = 1\n[t]\nx = "s#" # c\n[[u]]\ny = { p = 1.5, q = [1, 2,] }\n[[u]]\ny = """two\nlines"""\n');
  assert.deepEqual(value, { a: 1, t: { x: 's#' }, u: [{ y: { p: 1.5, q: [1, 2] } }, { y: 'two\nlines' }] });
  assert.equal(lines.get('u.1.y'), 7);
  assert.throws(() => parseToml('a = 1\na = 2'), /:2: a is set twice/);
  assert.throws(() => parseToml('a = nope'), /:1: "nope" is not a value/);
});

test('parameters: $name anywhere, $$, comments, overrides and unknown names', () => {
  assert.equal(substitute({ n: '3' }, 'f', 'a = $n # $n and $zzz\nb = "$$5"'), 'a = 3 # 3 and $zzz\nb = "$5"');
  assert.throws(() => substitute({}, 'f.col', '\n do x $nope'), /f\.col:2: unknown parameter \$nope/);
  assert.throws(() => applyParams({ a: '1' }, { b: 2 }), /unknown parameter "b"/);
});

test('a run can override parameters', async () => {
  const g = await loadWith({}, { params: { days: 3 } });
  assert.equal(g.world.days, 3);
  await assert.rejects(loadWith({}, { params: { dayz: 3 } }), /unknown parameter "dayz"/);
});

test('errors name the file and line, and say what is wrong', async () => {
  await fails({ 'game.toml': (t) => t.replace('home = { purse = -0.5, rule = 0.1 }', 'home = { purse = -1.5, rule = 0.1 }') }, /game\.toml:\d+: group\.0\.home\.purse: must be a number from -1 to 1/);
  await fails({ 'game.toml': (t) => t.replace('owner = "widow-ashe"', 'owner = "nobody"') }, /paper\.0\.owner: there is no owner "nobody"/);
  await fails({ 'game.toml': (t) => t.replace('neighbours = ["lowgate"]', 'neighbours = ["atlantis"]') }, /region\.3\.neighbours: there is no region "atlantis"/);
  await fails({ 'game.toml': (t) => t.replace('topic_cap = 2', 'topic_cap = 2\ntopic_kap = 3') }, /wire\.topic_kap: unknown rule \(did you mean topic_cap\?\)/);
  await fails({ 'game.toml': (t) => t.replace('[market]\nmode = "regional"', '[market]\nmode = "global"') }, /market\.mode: national or regional/);
  await fails({ 'night.col': (t) => t.replace('if favour less $warn', 'if favour fewer $warn') }, /night\.col:\d+: favour: expected atLeast, atMost, greater, less, is, found "fewer"/);
  await fails({ 'night.col': (t) => t.replace('do flag fair 3', 'do flag fayre 3') }, /there is no flag "fayre"/);
  await fails({ 'night.col': (t) => t.replace('do raise midsummer', 'do raise midwinter') }, /night\.col:\d+: event midsummer: there is no event "midwinter"/);
  await fails({ 'night.col': (t) => t.replace('    phase patron\n    scope outlet\n    group patron\n    if warnings is 0', '    phase patron\n    group patron\n    if warnings is 0') }, /has scope country, but if warnings is 0 needs an outlet/);
  await fails({ 'night.col': (t) => `${t}\nevent stray\n    phase dawn\nend\n` }, /phase "dawn" is not in game\.toml's night/);
  await fails({ 'city.gbx': (t) => t.replace('appliesTo teller', 'appliesTo jester') }, /city\.gbx:\d+: unitRule perform: there is no unit "jester"/);
  await fails({ 'tales.json': (t) => t.replace('"importance": 4', '"importance": 9') }, /tales\.json: tolls-vote: importance must be 1-5/);
});
