# Configuring a world

A game is a folder: a world in `game.toml`, its numbers in `params.toml`, what happens at night in GlassBox rules and event scripts, and the content. The conventions are Lilienstern's (see its [SCRIPTING.md](https://github.com/sirmmo/lilienstern/blob/main/docs/SCRIPTING.md)); the rule language is GlassBox's own.

## The folder

```text
game/
├── game.toml      the world, the engine's rules, GlassBox declarations
├── params.toml    its numbers, used as $name everywhere
├── *.col          event and decision blocks (OpenColumns' own, in the family of Lilienstern's .lil)
├── *.gbx          GlassBox blocks: unitRule, mapRule, agentRule
├── classic.toml   more of game.toml, included by `include = ["$model.toml"]` (optional)
└── content        stories (JSON lists), events.json (titles and texts), report.json, endings.json
```

Script files may hold any mix of GlassBox and OpenColumns blocks; the extension is only a hint. `node tools/check.mjs <folder>` loads a game and lists what it declares; every error names its file and line:

```text
error: game.toml:118: group.0.home.econ: must be a number from -1 to 1
error: night.col:14: favour: expected atLeast, atMost, greater, less, is, found "fewer"
error: owner.col:57: event fired: there is no event "fird" in events.json (system or world) to tell of it
```

## Parameters

`params.toml` is a flat list of numbers, strings and booleans. `$name` is replaced by its value in `game.toml`, in included files and in the scripts before they are read, so a parameter can stand anywhere: a number, a file name, a whole model (`include = ["$model.toml"]`). `$$` is a dollar sign; an unknown `$name` is an error, except in a `#` comment. A run overrides them (`tools/simulate.mjs --set reach_rate=0.5`, or `loadGame(read, { params: { … } })`); a name the game does not declare is an error, to catch typos.

```toml
# params.toml
owner_warn = 35           # favour under this: a warning
reach_rate = 0.4
model = "classic"
```

## game.toml

Top-level keys: `id`, `name`, `description`, `days` (editions in a game), `scripts` (the script files), `include` (more game.toml: lists of tables are added, tables merged, a value set twice is an error; an empty name is skipped), `night` (the night's phases, below), `buyers` (owners who may buy a sold outlet).

### [words]: what the world calls things

The engine assumes no print, no money and no modern state; a world names its things. The defaults:

<!-- words -->

A bard's world says `outlet = "repertoire"`, `edition = "evening's set"`, `owner = "patron"`, `government = "council"`, `ministry = "the Chamberlain"`, `money = "silver"`.

### [country]

`name`, `people`, `capital` (where a story with no place happens), `currency`, `places`, `neighbours` (fictional), `institutions`: the world in brief, for the report and the model's prompts.

### [[axis]]: the political map

Two by default (`econ`: the state ↔ the market; `soc`: liberty ↔ order); one to four. Every position (a group's home, a party, an owner's line, a slant's lean) is keyed by the axis ids.

```toml
[[axis]]
id = "econ"
name = "Economy"
low = { id = "state", label = "the state", short = "STATE" }
high = { id = "market", label = "the market", short = "MARKET" }
```

`[government] authority_axis` names the axis whose high end is order (default `soc`, or the last axis).

### [topics] and [[group]]: the readers

```toml
[topics]
labour = "Labour"

[[group]]
id = "dockworkers"
name = "Dockworkers"
short = "Dock"                       # for maps
home = { econ = -0.5, soc = 0.05 }   # where they stand, and drift back to
size = 15                            # households, thousands (or the sum of the regions' populations)
interests = ["labour", "economy", "sport", "crime"]
place = "Port Selden"                # where their stories happen
```

### [[region]]: GlassBox places

Regions are the places of a GlassBox graph: `neighbours` are its edges (both ways, in the order given), `population` the households of each reader group living there, which the engine also gives GlassBox as maps `Pop.<group>`. `at` is the region's position on a 0-100 map (x east, y south) and `outline` its shape (an SVG path in the same space, or a GeoJSON Polygon), for viewers.

```toml
[[region]]
id = "port-selden"
name = "Port Selden"
at = [50, 55]
neighbours = ["saltreach", "fennick", "kessick", "oldwater"]
population = { dockworkers = 8, students = 2, shopkeepers = 3, pensioners = 3, officials = 6, brokers = 7, carers = 3 }
```

`[market] mode` says what regions do. `"national"` (the default) is one market for the whole country: regions only say where readers live (sales by region are apportioned by population). `"regional"` makes each region a market: its readers have their own opinions and moods, and an outlet sells only where it is distributed.

A map of the country, for an interface: each region's `outline` (as `[x, y]` points, an SVG path, or a GeoJSON Polygon, in the 0-100 space of `at`), and, if the regions' outlines do not make the coast by themselves, `[country] coast = [[x, y], ...]` (Column Inches' map of Ardesca draws its coast from it and clips the regions to it).

### [[party]], [junta], [[owner]], [[paper]]

```toml
[[party]]
id = "commonweal"
name = "Commonweal"
pos = { econ = -0.6, soc = -0.45 }
leader = "Mira Castellane"
pm = "Castellane"                    # what its prime minister is called
colour = "#2f6f62"

[junta]                              # who governs after a coup
name = "the National Directorate"
leader = "General Aurel Stane"
pm = "Stane"

[[owner]]
id = "pell"
name = "Cornelius Pell"
desc = "a shipping and property magnate"
line = { econ = 0.35, soc = 0.15 }   # where they want the paper
interest = { econ = 0.55, soc = 0.2 }  # where their money pulls the line

[[paper]]                            # or [[outlet]]: a newspaper, a crier, a bard
id = "lantern"
name = "The Lantern"
owner = "pell"
motto = "A light on Port Selden since 1871"
home = "port-selden"                 # where it is printed: its GlassBox unit stands here
regions = ["port-selden", "saltreach", "hallow-vale", "oldwater", "the-marrows"]   # where it is sold
```

An outlet is printed in its `home` region and sold in its `regions` (`["*"]`: everywhere). In a regional market it finds readers only there, and where several outlets are sold the readers who would take them all are shared out (`[market] saturation`). Its home region is the one it always knows (see reporters, below), and its local stories may come on its wire (`[wire] local = "home"`).

### [[slot]]: the edition's format

The front page, a crier's round or a bard's evening: as many slots as the world likes, each with a weight (the lead about 1). `lead = true` marks the lead (default: the first).

```toml
[[slot]]
id = "lead"
name = "Lead"
w = 1.0
lead = true
```

### [flags], [phrases], [placeholders], [start], [relay], [content]

- `[flags]`: flags events set for a number of days, which stories may need; a text, or `{ text, scope = "outlet" }` for one that belongs to an outlet (like `sold`). The engine's own: <!-- flags -->
- `[phrases]`: how the government is named (`government = "the {party} government"`, `coalition = "the {parties} coalition"`, `joiner`, `pmTitle = "Prime Minister"`, `juntaTitle = "General"`).
- `[placeholders]`: what `{pm}`, `{gov}`, `{opp}`, `{paper}`, `{owner}` mean, for the model.
- `[start] papers = ["lantern"]`: the outlets with an editor at the start of a one-outlet game. `playable = [...]` the outlets people may play together (default: all), `most = 4` how many at once (keep one spare if offers and hires should have somewhere to go: an editor is never hired by, or offered, an outlet someone else plays, and an outlet is never sold to an owner of another outlet in play).
- `[relay]`: the model's prompts in the game's voice (see [The LLM wire](llm-wire.html)).
- `[content]`: `stories = [files]`, `events`, `lines`, `endings`.

### Reporters, local stories and leaks

Every morning, before the edition, an editor may send a reporter to a region (`engine.send(st, seat, region)`, a command). The trip comes back at once with that region's story of the day, on the outlet's wire as an **exclusive**: the same story for every reporter who went there that day (then it is **shared**, and sells less), drawn from the archive's local stories (stories with `when.regions`) by a draw of its own, so a trip never moves the game's generator; or a live one (`send(..., { story })`, which the log keeps). The trip also refreshes what the outlet knows of the region (`engine.knowledge(st, seat)`): each reader group living there with its position and mood, GlassBox's `Unrest` and `Interest.<topic>` there, and the outlets sold there with their sales in it and their last lead. Knowledge is dated; the home region is always current.

```toml
[reporters]
per_day = 1          # reporters a morning (0: none)
exclusive = 0.4      # an exclusive's interest x (1 + this) wherever the outlet is read...
local = 1            # ...and x (1 + this) more in its region
shared = 0.4         # two reporters, one region: this share of those bonuses
fresh = 1            # knowledge this many days old is current; older is shown with its age

[wire]
local = "reporter"   # local stories on the daily wire: "sold" (default), "home" or "reporter"
```

A world's own stories decide what a reporter can bring back from each region: give each region a few local stories (`"when": { "regions": ["kessick"] }`). Column Inches has five a region; Carrowmere one or two a district.

**Sources.** When a reporter arrives, the world's `on reporter` events run for that outlet, with the region as their place (so `if map Unrest greater 2` tests it there). One may `do leak <event> <chance it is false>`: a source offers another of the region's stories, nobody else's, as a choice for the morning (`for leak` decisions, answered with `engine.decide(st, seat, decision)`; unanswered, it walks away when the page goes to press). A decision's `do take` puts the leak on the wire; its other effects are its price (`do savings add -15`, `do conscience add -5`). A leak printed that was false is found out that night: the world's `on exposed` events run for the outlet (`do cred add -0.07`, `do raise leak-exposed`), and its front page shows it.

```text
event source-leak
    on reporter
    if noPending
    chance $leak_chance
    do leak source-leak $leak_false
end

decision pay-source
    for leak
    label Pay the source $leak_price crowns
    do savings add -$leak_price
    do take
    weight 1
end

decision refuse-source
    for leak
    label Leave it
    default
end

event leak-exposed
    on exposed
    do cred add -$leak_false_cred
    do raise leak-exposed
end
```

The texts of `on reporter` and `on exposed` events may use `{region}` (and `{headline}`, the false leak's).

### Scores: [scoring]

Playing together, `engine.standings(st, scoring)` ranks the outlets by `"readers"` (copies sold over the whole game: survival counts), `"cred"` (mean credibility, times the share of the game survived), `"line"` (how far the country's mean opinion came toward the owner's line: 0.5 for not at all, 1 for `line_range` nearer, 0 for as much further; times the same share) or `"mix"`:

```toml
[scoring]
mix = [1, 1, 1]      # readers (against the best outlet's), credibility, the line
line_range = 0.25
```

### GlassBox: [[map]], [[resource]], [[unit]]

As in Lilienstern: a `[[map]]` has `id`, `init` (a number, or a field of the region such as `"population.students"`), `scale`, `decay` (share lost every day), `diffuse` (share spread evenly to the neighbours every day), `min`, `max`. A `[[resource]]` has `id`, `scope` (`local`, `global` or `agent`), `reach` and `private`. A `[[unit]]` has `id` and `name`; the first is what an outlet is.

The engine adds its own: maps `Pop.<group>`; in the maps model, `Opinion.<group>.<axis>` (the distance from home, -2 to 2) and `Mood.<group>` (-1 to 1); global resources `Copies`, `Credibility`, `Favour`, `Pressure` and `Savings` in each outlet's account (account 1, 2… in seat order), mirrored from the game before each night's tick and read back after, so rules can test and change them.

## The engine's rules

What an edition does is built in, with every number configurable in a `game.toml` section (usually from `params.toml`). The defaults are Column Inches' own balance.

```toml
[circulation]
rate = $reach_rate
cred = [$reach_cred_base, $reach_cred_slope]
```

<!-- rules -->

## The night

After the editions, the night runs `night`'s phases in order. Four are built in: `flags` (every flag counts down a day; `on expire` blocks run when one runs out), `drift` (each owner's line moves toward their interests), `glassbox` (one GlassBox tick on the regions) and `end` (the last day ends every game). Every other name is a phase of the game's scripts, and `[[phase]]` tables can set `max` (events a night, at most) and `after_over` (run for an outlet whose game ended earlier that night).

```toml
night = ["flags", "owner", "ministry", "politics", "market", "world", "drift", "glassbox", "ends", "end"]

[[phase]]
id = "world"
max = $events_per_night
```

### Event blocks

```text
event owner-final                  # its name; also its text in events.json, by default
    phase owner                    # or: on expire <flag>, on reporter, on exposed
    scope outlet                   # outlet (each one), country (once), place (each region)
    group owner                    # in a group, only the first event that fires (per outlet)
    once                           # at most once a game
    if warnings is 1               # conditions, in order
    if favour less $owner_final
    if sinceWarning atLeast $owner_warn_gap
    chance 0.5                     # draws the seeded generator only when reached
    do warnings set 2              # effects, in order
    do mark warning
    do savings add -$owner_final_fine
    do raise owner-final           # its title and text go in the morning report
    log FinalWarnings              # a metric
end
```

Conditions are tested in the order written and stop at the first that fails, so a `chance` draws a random number only when the conditions before it hold: the game's randomness follows the script. That is how Column Inches' night, written as scripts, replays its released games exactly.

### Conditions (`if …`)

`<cmp>` is `atLeast`, `atMost`, `greater`, `less` or `is`. Quantities (`if <quantity> <cmp> n`):

<!-- quantities -->

And: `govLine <axis> <cmp> n` (the government's line), `ownerLine <axis> <cmp> n`, `mean <axis> <cmp> n` (the country's mean opinion), `flag F`, `noFlag F`, `anyFlag F G …`, `gov is|not single|coalition|junta`, `pending [kind]`, `noPending`, `stepUp` (pressure has crossed the government's next step, and it goes that far), `stepDown`, `overCap`, `outlet is <id>`, `map M <cmp> n` (at the place: a region, the reporter's region for `on reporter`, or the outlet's home region), `global R <cmp> n` (in the outlet's account), `chance p`.

### Effects (`do …`)

| Effect | |
|---|---|
| `flag F n` | sets a flag for n days (at least what it has); 0 removes it |
| `raise <event>` | the event's title and text (from `events.json`) go in the report: the outlet's, or every outlet's for a country event |
| `over <cause>` | the outlet's game ends; the cause chooses the ending |
| `favour\|warnings\|savings\|costs\|conscience\|cred\|pressure\|stage add\|set\|mul n` | the outlet's numbers, within their bounds |
| `stage cap` | the step, no higher than this government goes |
| `mark warning\|bonus` | remembers today, for `sinceWarning` and `sinceBonus` |
| `reach mul k [groups …] [regions …]` | the outlet's readership |
| `interest <axis> n …` | moves the owner's interests |
| `push <axis> n … [groups …] [regions …]` | moves reader groups' opinions |
| `mood add\|set n [groups …] [regions …]` | their mood toward the government |
| `govLine <axis> n …`, `govLine jitter j`, `govLine toward junior k` | the government's line |
| `elect <event if it changes> <event if it stays>` | an election now: votes from the groups, a government, its report |
| `snapElection n` | an early election in n days (if sooner than the next) |
| `coup <scale> <line> <pressure> <step>` | the junta takes over |
| `hire <favour>` | a rival outlet takes the editor on |
| `sell <favour>` | the outlet is sold to one of `buyers` |
| `offer <event>` | a rival offers a job: the event, with the decisions `for offer` as choices |
| `join <favour>` | (in a decision) the editor moves to the offering outlet (if nobody else edits it by then) |
| `leak <event> <p>` | (`on reporter`) a source in the region offers one of its stories, false with chance p: the event, with the decisions `for leak` as choices |
| `take` | (in a `for leak` decision) the leaked story goes on today's wire |
| `skip <phase …>` | the rest of these phases are skipped tonight |
| `map M add\|mul\|set n [radius r]` | a GlassBox map at the place: `add` spreads as n / (1 + steps) |
| `global R add\|mul\|set n` | a resource in the outlet's account |
| `log M [n]` | adds to a metric |

### Decision blocks

A choice an outlet makes in the morning: by the player, or by the computer (the highest `weight` among those whose conditions hold). The event that offers it lists the decisions `for` its kind as choices.

```text
decision accept
    for offer
    label Join {rival}
    do join $offer_favour
    do savings add $offer_bonus
    weight 1
    weight cred 1                  # the computer weighs it by its credibility
end
```

## GlassBox blocks

The language is GlassBox's, exactly (see [SCRIPTING.md](https://github.com/sirmmo/lilienstern/blob/main/docs/SCRIPTING.md#glassbox-blocks)): `unitRule` (on every outlet: resources in and out, maps emitted around it, tests that gate it), `mapRule` (on every region), `agentRule`. Outlets are units in their home region; their account holds the game's numbers.

```text
unitRule perform                   # a teller's evening makes gossip around them
    appliesTo teller
    map Gossip out 0.5 radius 1
    log Performances 1
end

mapRule dockworkers-restless       # where a group sours on the government, unrest builds
    map Mood.dockworkers less -0.2
    map Unrest out 0.8 radius 1
end
```

`src/glassbox.js` is a line-for-line port of the `glassbox` crate (0.1.0), checked against the crate on every number (`tests/glassbox.test.mjs`, `tools/glassbox-conformance`). It includes the per-rule ledger (`flows`) of Lilienstern's development copy, which changes no result.

## Content

- **Stories** (JSON lists): `{ id, topic, importance 1-5, facts, actors, groups, slants, when? }`; each slant `{ id, label, headline, lede, spin 0-1, lean: { <axis>: -1..1 } or "gov", gov -1..1 }`, one of them straight (spin ≤ 0.1). `when` may need the government's or the owner's line in a range (`govEcon: [lo, hi]`, for each axis), days, flags on or off, or `regions` (a local story, only for outlets sold there). The limits are `[story]`'s rules.
- **events.json**: `{ system: { id: { title, text } }, world: [{ id, title, text }] }`, a text or a list (one is picked); placeholders `{pm}` `{gov}` `{opp}` `{paper}` `{owner}`, and what the effect gives (`{old}`, `{rival}`, `{buyer}`, `{result}`, `{date}`…).
- **report.json**: lines for `sales` (up, flat, down), `nolead`, `dull`, `missed`, `cred` (rose, steady, fell, low), `owner` (pleased, content, cool, angry), `ministry` (annoyed, quiet), `conscience` (uneasy, clear).
- **endings.json**: `title`, `country`, `paper`, `you`: lists of `{ when?, text }`, the most specific match wins (`when`: `cause`, `govKind`, `govParty`, `shift`, `credMin`…).

## Column Inches, two ways

Column Inches' `game.toml` says `include = ["$model.toml"]`. With `model = "classic"` (the default) it is the game as released, one national market, groups that drift home on their own, and it replays the released game's results exactly. With `model = "regional"` the same world plays as eight regional markets, opinion and mood as GlassBox maps that decay home and spread between neighbouring regions, unrest that builds where moods sour, and local interest in the weather or in work that sells papers there. The regional model is a proposal, not the released balance: [Measuring](measuring.html) compares the two.
