# Edit the news, under pressure

OpenColumns is an engine for games about editing the news: a front page to lay out every night, an owner with a line, a government with a temper, readers who mostly want the truth, and a language model writing the wire. Everything in it is configured, and everything is measured.

<div class="credit">

**Inspired by Lucas Pope's [*The Republia Times*](https://dukope.com/) (2012)**, the short, sharp game in which you edit a state newspaper under the government's eye, choosing stories to keep your readers and your family safe. It put the whole moral weight of a newspaper into a few minutes of layout, and it is where this idea comes from. OpenColumns extends it with **news written by a language model** for each day's state of the country, **owners and governments whose politics move**, and **a whole country of readers**, region by region. Nothing here is copied from it: go and play the original.

</div>

## The idea

Every night the wire brings a handful of stories. Each can be told several ways: straight, or slanted for the government, against it, for the workers, for business, for order, for liberty. You choose which stories go on the front page, how big, and how each one is told. Then the edition goes out and the country reads it:

- **Readers** buy the paper when it interests them, agrees with them and is believed; they move, slowly, toward the slants they read.
- **Credibility** is what makes the moving possible, and every lie spends some of it.
- **The owner** wants the paper on their line, and can sack you; the paper can be sold to someone with another line.
- **The government** minds criticism: a call, a warning, a fine, a censor, and at last the presses stopped.
- **Elections** are decided by the readers your paper has been moving, and the new government brings its own temper.

With a language model on the wire, the stories are written for the day: they follow the strike you have been ignoring, the coalition you helped to break, the general who took over.

## Configured

A game is a folder, in the conventions of [Lilienstern](https://github.com/sirmmo/lilienstern/blob/main/docs/SCRIPTING.md) and [GlassBox](https://crates.io/crates/glassbox):

```text
game/
├── game.toml     the world: axes, reader groups, regions, parties, owners, outlets, the edition's slots
├── params.toml   every number, used as $name in game.toml and the scripts
├── night.col     what happens at night: event and decision blocks (if / chance / do / weight)
├── country.gbx   GlassBox rules: unit rules for the outlets, map rules on the regions
└── stories/…     the content: the archive's stories, the events' texts, the report's lines, the endings
```

Regions are GlassBox places on a graph; opinion, mood and interest can be maps that decay and spread between neighbouring regions; outlets are units in their home region. The owner's warnings, the ministry's steps, elections, coalition crises, coups, sales of the paper and world events are script blocks with their numbers in `params.toml`. See [Configuring a world](configuring.html).

## Measured

Every edition yields a record (sales by region and group, credibility, favour, pressure, opinion shifts, spin, votes); the engine has an event log a game can subscribe to; GlassBox rules and scripts `log` their own metrics. The simulator plays hundreds of seeded games with strategies and summarises how they end, which is how a designer balances a world. See [Measuring](measuring.html).

## Written by the wire

The live wire comes from the player's own [OpenRouter](https://openrouter.ai) account (they sign in, the key stays in their tab, they pay OpenRouter directly), or from a relay a game can host with its own key, or from the game's hand-written archive. The same prompts, built from the world, and the same strict checks apply on every path. See [The LLM wire](llm-wire.html).

## Not only newspapers

The engine knows nothing of print, money or a modern state: what things are called is in the world's `[words]`, the edition's format is its slots, and the owner and the government are roles. The example in [`examples/carrowmere`](examples/carrowmere/game.toml) is a bard and a town crier shaping a fantasy city's gossip, between their patrons and the Duke's council, on the same rules. The flagship is [Column Inches](column-inches.html), a morning paper in a small, argumentative, fictional republic. Several outlets play in one country, on one device or online, each sending a reporter out into its regions every morning (the bard sends an apprentice into the districts): see [Multiplayer](multiplayer.html).

## Using the engine

Plain ES modules, no build step, no dependencies (the relay alone uses the `openai` package). In a browser:

```js
import { engineFromUrl } from './vendor/opencolumns/src/browser.js';
const engine = await engineFromUrl(new URL('game/', location.href));   // loads and checks the folder
const st = engine.newGame({ seed: 'ink-4242' });                         // the state: plain JSON
const wire = engine.view(st).wire;                                       // today's stories
const report = engine.print(st, { lead: { story: wire[0].id, slant: 'straight' } });
engine.nextDay(st);
engine.on('election', (e) => console.log(e.day, e.gov.parties));        // the event log
```

In Node, `engineFromDir('game')` from `src/node.js`. Several outlets: `newGame({ papers: ['lantern', 'clarion'] })`, then `submit(st, seat, layout)` (or `place` and `unplace`, slot by slot) for each, and `resolve(st)`. A game replays exactly from its seed and its log: `engine.replay(seed, st.log)`.

```sh
node tools/check.mjs game                      # loads a game folder; errors give the file and the line
node tools/simulate.mjs game --games 40        # strategies, many times; --set name=value to try a change
npm test                                       # the engine, the example game, GlassBox against the crate
```

A game uses the engine by copying it in (Column Inches keeps it in `vendor/opencolumns/`, copied by a script that notes the version).

### Why JavaScript, and a port of GlassBox

GlassBox is a Rust crate; OpenColumns runs it as a line-for-line JavaScript port rather than compiled to WebAssembly, for three reasons. GlassBox uses only addition, subtraction, multiplication, division, minimum and maximum on doubles, so a JavaScript port gives the crate's results bit for bit, and the tests prove it: [`tools/glassbox-conformance`](https://github.com/sirmmo/opencolumns/tree/main/tools/glassbox-conformance) runs the published crate on the same scenarios, and every number of every tick must be the same double. The engine's own rules use `Math.exp`, `Math.hypot` and powers, whose last bits differ between JavaScript engines and Rust's libm, and Column Inches must replay its released games exactly. And the game, the relay and the simulator share one module tree with no toolchain.

## Licence

GPL-3.0-or-later, like the other engines it belongs with (GlassBox, Lilienstern, OpenInn). The fonts of this site and of Column Inches are under the SIL Open Font License.
