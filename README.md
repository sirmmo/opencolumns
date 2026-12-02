# OpenColumns

An engine for games about editing the news under pressure: a front page to lay out every night,
an owner with a line, a government with a temper, readers who mostly want the truth, and a
language model writing the wire. Everything in it is configured, and everything is measured.

Documentation: https://ingmmo.com/opencolumns/ · The flagship game: [Column Inches](https://ingmmo.com/columninches/)
([sirmmo/columninches](https://github.com/sirmmo/columninches))

Inspired by Lucas Pope's [*The Republia Times*](https://dukope.com/) (2012), in which you edit a
state newspaper under the government's eye. OpenColumns extends that idea with news written by a
language model for each day's state of the country, owners and governments whose politics move,
and a whole country of readers, region by region. Nothing is copied from it: play the original.

## What it is

- **Configured.** A game is a folder in the conventions of
  [Lilienstern](https://github.com/sirmmo/lilienstern/blob/main/docs/SCRIPTING.md):
  `game.toml` (the world: axes, reader groups, regions as GlassBox places, parties, owners,
  outlets, the edition's slots, what things are called), `params.toml` (every number, used as
  `$name`), [GlassBox](https://crates.io/crates/glassbox) rules (`unitRule`, `mapRule`,
  `agentRule`) and event and decision blocks (`if`, `chance`, `do`, `weight`) for the night, and
  the content (stories, events' texts, report lines, endings). Every error names its file and line.
- **Measured.** A metrics record for every edition (sales by region and group, credibility,
  favour, pressure, opinion shifts, spin, votes), an event log, GlassBox and script metrics, and
  a simulator that plays seeded games with strategies and summarises them.
- **Written by the wire.** Each day's stories from the player's own OpenRouter account (OAuth
  PKCE in a popup, the key kept in the tab's memory), else from a relay a game hosts with its own
  key, else from the archive; the same prompts, schema and checks on every path.
- **Pure and seeded.** The state is JSON, all randomness comes from a generator kept in it, and a
  game replays exactly from its seed and its log.
- **Played together.** Several outlets in one country, each printed in its home region and sold in
  its own, each a person's or the computer's, resolved together each day; on one device, or online
  through Lilienstern's lockstep room server, with the host's live wire shared through the relay's
  story store. Scores by readers, credibility, the owner's line or a mix.
- **A country to explore.** Each morning an outlet may send a reporter to a region: an exclusive
  local story, what the region looks like now (shown with its age later), and sometimes a source
  with a leak, at a price and a risk.
- **Setting-neutral.** Outlets, editions, owners and governments are what a world calls them: the
  example in `examples/carrowmere` is a bard and a town crier in a fantasy city.

## Layout

| | |
|---|---|
| `src/` | the engine: `index.js` (`createEngine`), `engine.js` (the rules), `table.js` (a game played together: hot seat or a lockstep room), `game.js` (loading a game folder), `script.js` (event and decision blocks), `glassbox.js` (GlassBox, ported), `story.js`, `text.js`, `rng.js`, `toml.js`, `params.js`, `defaults.js` (every built-in rule, with Column Inches' numbers as defaults), `simulate.js`, `generate.js` (prompts, schema, repair: shared by browser and relay), `prompts.js`, `wire.js` (the game's wire client), `openrouter.js` (the player's own key), `node.js` and `browser.js` (loaders) |
| `web/openrouter-callback.html` | the page OpenRouter sends the sign-in popup back to |
| `relay/` | the optional relay server (Node 22, `openai`): the wire with a game's key, and the story store for online games (it runs without a key, as a store only); its Dockerfile, its tests and the mock of OpenRouter |
| `tools/` | `simulate.mjs`, `check.mjs`, `glassbox-conformance/` (the crate itself, for the port's tests) |
| `examples/carrowmere/` | an example game: a town crier and a bard |
| `docs/` | the documentation site (`node build.mjs`), published by `.github/workflows/pages.yml` |

## Use

```js
import { engineFromUrl } from './vendor/opencolumns/src/browser.js';   // or engineFromDir, src/node.js
const engine = await engineFromUrl(new URL('game/', location.href));
const st = engine.newGame({ seed: 'ink-4242' });
const report = engine.print(st, { lead: { story: engine.view(st).wire[0].id, slant: 'straight' } });
engine.nextDay(st);
```

A game copies the engine in (Column Inches keeps it in `vendor/opencolumns/`, with
`tools/vendor-opencolumns.sh`, which notes the version).

## Develop

Node 22, no build step, no dependencies outside the relay and the docs.

```sh
npm test                                   # the engine, the example, the wire against a mock, GlassBox's port
node tools/check.mjs examples/carrowmere   # load a game folder
node tools/simulate.mjs examples/carrowmere --games 40
cd relay && npm ci && npm test             # the relay against the mock
cd tools/glassbox-conformance && cargo run --release -- ../../tests/glassbox/*.scn > ../../tests/glassbox/expected.json
cd docs && npm ci && node build.mjs        # the site, into _site/
```

`src/glassbox.js` is a line-for-line port of the `glassbox` crate (0.1.0). GlassBox uses only
+ − × ÷, min and max on doubles, so the port gives the crate's results bit for bit, which the
tests check against the crate on every number of every tick. The engine stays in JavaScript
because its own rules use `Math.exp`, `Math.hypot` and powers, whose last bits a Rust build would
not reproduce, and Column Inches must replay its released games exactly.

## Licence

GPL-3.0-or-later (see `LICENSE`), like GlassBox, Lilienstern and OpenInn. The documentation's
fonts are under the SIL Open Font License (`docs/fonts/`).
