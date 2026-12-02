#!/usr/bin/env node
// Plays many seeded games of a game folder with strategies, prints a summary and writes it as
// JSON: the simulator's command line (src/simulate.js is the API).
//
//   node tools/simulate.mjs <game folder> [--games 40] [--strategies straight,owner,...]
//        [--papers lantern,clarion] [--match straight:owner] [--set name=value ...]
//        [--custom strategies.mjs] [--seed prefix] [--out summary.json] [--list] [--reporters]
//
// --papers plays several outlets in the same country (hot seat: one strategy per outlet, from
// --match, e.g. --match straight:owner --match owner:straight). --custom loads strategies from a
// module whose default export is a list of { name, score(ctx, story, slant) } or { name, layout(ctx) }.
// --reporters: every outlet sends its reporter each morning, as a computer outlet does.
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { engineFromDir } from '../src/node.js';
import { simulate, formatSummary, builtinStrategies } from '../src/simulate.js';

const args = process.argv.slice(2);
const dir = args.find((a, i) => !a.startsWith('--') && !(args[i - 1] || '').startsWith('--'));
const opt = (k) => { const i = args.indexOf(`--${k}`); return i < 0 ? null : args[i + 1]; };
const all = (k) => args.flatMap((a, i) => (a === `--${k}` ? [args[i + 1]] : []));
if (!dir) {
  console.error('usage: node tools/simulate.mjs <game folder> [--games 40] [--strategies a,b] [--papers p,q] [--match a:b] [--set k=v] [--custom file.mjs] [--out file.json]');
  process.exit(2);
}
const params = Object.fromEntries(all('set').map((kv) => { const [k, ...v] = kv.split('='); return [k, v.join('=')]; }));
const engine = await engineFromDir(dir, { params });
if (args.includes('--list')) {
  for (const [k, v] of Object.entries(builtinStrategies(engine.world))) console.log(`${k.padEnd(16)} ${v.doc}`);
  process.exit(0);
}
let custom = [];
if (opt('custom')) custom = (await import(pathToFileURL(resolve(opt('custom'))).href)).default;
const byName = (n) => custom.find((c) => c.name === n) || n;
const papers = opt('papers') ? opt('papers').split(',') : undefined;
let strategies = (opt('strategies') ? opt('strategies').split(',') : [...(custom.length ? [] : ['straight', 'owner', 'government', 'opposition', 'balanced', 'random']), ...custom.map((c) => c.name)]).map(byName);
if (all('match').length) strategies = all('match').map((m) => m.split(':').map(byName));
else if (papers && papers.length > 1) strategies = strategies.map((s) => papers.map(() => s));
const t0 = Date.now();
const out = simulate(engine, { games: Number(opt('games') || 40), strategies, papers, seed: opt('seed') || 'sim', reporters: args.includes('--reporters') });
console.log(formatSummary(out));
console.log(`\n(${((Date.now() - t0) / 1000).toFixed(1)} s)`);
if (opt('out')) { writeFileSync(opt('out'), `${JSON.stringify(out, null, 1)}\n`); console.log(`written: ${opt('out')}`); }
