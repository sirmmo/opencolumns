# Measuring

Every edition is measured, every event is logged, and the simulator plays a world hundreds of times with strategies, so a designer can see what a change of one number does.

## Every edition: a record

Each outlet's morning report carries a metrics record (`report.metrics`, also `engine.metrics(st, seat)`, and the `edition` event). Here is the Lantern's on day 10 of a Column Inches game played straight:

<!-- example-metrics -->

| Field | |
|---|---|
| `sales` | copies sold, the change, and by region and by reader group (in a national market, regions by population) |
| `reach` | the share of each group that takes the outlet |
| `cred`, `favour`, `pressure`, `stage`, `savings`, `conscience` | the outlet's numbers after the night |
| `edition` | what was printed: stories, mean spin and lean, how kind to the government, straight stories, the lead's topic, big stories missed, dullness |
| `opinion` | the country's mean opinion, its shift since day one, each group's position and mood |
| `gov`, `votes`, `election` | the government, the last vote, tonight's election if there was one |
| `events` | the night's events, by id |
| `metrics` | the night's script `log` metrics and GlassBox metrics (unit and map rules' `log`) |
| `over` | the cause, if the outlet's game ended tonight |

## The event log

`engine.on(type, fn)` subscribes; `'*'` gets everything. Nothing in the log changes the game: it is for interfaces, recorders and analysis.

| Type | When |
|---|---|
| `start` | a new game: seed and outlets |
| `submit` | an outlet laid out its edition |
| `edition` | an edition was resolved: its metrics record |
| `event` | an event went in an outlet's report (id, title, text) |
| `election` | votes, the government, whether it changed |
| `government` | a new government (an election or a coup) |
| `decision` | an outlet answered a choice |
| `over` | an outlet's game ended, and why |
| `day` | a new day began |

The end of the same game, as logged:

<!-- example-events -->

## The simulator

`tools/simulate.mjs` (and `simulate()` in `src/simulate.js`) plays N seeded games per strategy and prints and writes a summary: how games end, how long they last (with a histogram by five days), credibility and circulation curves (a sparkline across the days, and the means), spin, conscience, savings, pressure, favour, sales and offers, how far opinion moved and which way, and every election's outcomes.

```sh
node tools/simulate.mjs game --games 40                       # the built-in strategies
node tools/simulate.mjs game --strategies straight,owner --set reach_rate=0.5
node tools/simulate.mjs game --papers lantern,clarion --match straight:opposition   # hot seat
node tools/simulate.mjs game --custom my-strategies.mjs --out summary.json
node tools/simulate.mjs game --list                            # what the strategies do
```

**Built-in strategies** (Column Inches' balance tool's, made generic): `straight` (the least spun slant of every story), `owner` (nearest the owner's line), `government` (flatter it), `opposition` (attack it), `critic` (attack it, near the owner's line), `balanced` (near the owner, little spin, careful when the ministry is angry), `random`, and `toward-<end>` for each end of each axis (`toward-order`, `toward-state`…). A custom strategy is a module whose default export is a list of `{ name, score(ctx, story, slant) }` or `{ name, layout(ctx) }`; `ctx` has the engine, the state, the outlet's view, a seeded `rng`, `lean(slant)` and `dist(a, b)`; `choose(ctx)` answers offers (default: the engine's best decision by weight).

```js
// my-strategies.mjs
export default [
  { name: 'cautious', score: (c, story, k) => -k.spin - Math.max(0, -k.gov) * (c.view.gov.pressure > 30 ? 2 : 0) },
];
```

### Column Inches, classic

The released balance, 40 games per strategy:

<!-- sim:columninches-classic -->

What it shows: straight reporting survives every game and ends fully believed; following the owner's line keeps the job but spends all the paper's credibility, and readers with it; attacking the government gets the editor sacked by day 15 on average. Elections mostly return a coalition of the two parties nearest the country's centre of gravity, and the paper's lean moves it (the owner's line pulls the country toward the market; the government's, toward order). In every strategy circulation falls over the last ten days: by then the archive is running low and the wire repeats itself (more stories, or live ones, fix it).

### Column Inches, regional

The same world with `--set model=regional`: eight markets, opinion as GlassBox maps spreading between neighbouring regions.

<!-- sim:columninches-regional -->

Endings, elections and how far opinion moves keep their shape: the world stays recognisably Column Inches. Circulation is about a third lower, though, with the same numbers in the formulas: the regional model would need its own tuning (with this simulator) before it could become the default.

### Two papers, one country

Hot seat in the regional model: the Lantern and the Clarion (sold in Kessick, Port Selden, Oldwater and Saltreach) compete for the same readers, each with a strategy.

<!-- sim:columninches-hotseat -->

## Exact replay

The state is plain JSON; all randomness comes from a seeded generator kept in it; every outlet's commands go in one ordered log. So a game replays exactly from its seed and its log (`engine.replay(seed, log)`), a save is a few kilobytes, and a test can play a recorded game again and compare every day. Column Inches does: sixteen full games recorded with its rules before they moved into OpenColumns are played again on the engine in its tests, and every day's wire, report, snapshot and relay request comes out the same.
