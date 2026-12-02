#!/usr/bin/env node
// Loads a game folder and lists what it declares, or every problem with its file and line (as
// `lilienstern check` does):   node tools/check.mjs <game folder> [--set name=value ...]
import { loadGameDir } from '../src/node.js';

const args = process.argv.slice(2);
const dir = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--set');
if (!dir) { console.error('usage: node tools/check.mjs <game folder> [--set name=value]'); process.exit(2); }
const params = Object.fromEntries(args.flatMap((a, i) => (a === '--set' ? [args[i + 1].split('=')] : [])));
try {
  const g = await loadGameDir(dir, { params });
  const W = g.world;
  const n = (o) => Object.keys(o).length;
  console.log(`${W.name} (${W.id}): ${W.days} ${W.words.editions}, ${W.words.outlets}: ${W.paperIds.join(', ')}`);
  console.log(`  axes ${W.axisIds.join(', ')}; ${W.topicIds.length} topics; ${W.groupIds.length} reader groups; ${W.regions.length} regions (${W.rules.market.mode} market, ${W.rules.opinion.model} opinion)`);
  console.log(`  ${n(W.parties)} parties, ${n(W.owners)} owners, ${W.slots.length} slots, ${W.flagIds.length} flags`);
  console.log(`  GlassBox: ${g.gb.maps.length} maps, ${g.gb.resources.length} resources, ${g.gb.units.length} units, ${g.gb.unitRules.length} unit rules, ${g.gb.mapRules.length} map rules, ${g.gb.agentRules.length} agent rules, metrics ${g.gb.metrics.join(', ') || 'none'}`);
  console.log(`  scripts: ${g.script.events.length} events in phases ${[...new Set(g.script.events.map((e) => e.phase || (e.on ? `on ${e.on}` : `on expire ${e.onExpire}`)))].join(', ')}; ${g.script.decisions.length} decisions`);
  console.log(`  content: ${g.content.stories.length} stories, ${n(g.content.events.system || {})} system events, ${(g.content.events.world || []).length} world events`);
  for (const w of g.script.warnings) console.log(`  warning: ${w}`);
  console.log(`  parameters: ${n(g.params)}`);
} catch (e) {
  console.error(e.errors ? e.errors.map((x) => `error: ${x}`).join('\n') : e.stack);
  process.exit(1);
}
