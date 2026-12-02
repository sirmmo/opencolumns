# Multiplayer

Several outlets in the same country, each edited by a person or by the computer, printed in their home regions and sold in their own, competing for the same readers and moving the same elections; and a country to explore, one reporter's trip at a time. On one device, or online through Lilienstern's room server. Column Inches plays it with four papers in Ardesca.

## The idea

Two editors in Ardesca: one at the Lantern in Port Selden, one at the Clarion in Kessick. The same strike is on the wire for both. One leads with it straight, the other blames the government for it. Both papers are sold in Port Selden, where the dockworkers can only read so much: whoever they believe takes their custom. In the morning each sends a reporter out; both go to Kessick, and the mill story they bring back is no longer anyone's exclusive. On election night the country votes, moved a little by each paper, and the government both of them face is the one they made together.

Or a bard and a town crier in a walled city, shaping its gossip district by district between their patrons and the Duke's council, each sending an apprentice into the Saltings in the morning: the same rules, other words.

## A day

Everyone plays the same day at once, then the day resolves for all:

1. **Morning.** Each outlet has its wire: the stories the country is making (shared events and flags bring the same strike to everyone), and, as the world says (`[wire] local`), local stories from where it is printed. Each editor reads their own morning-after report and the other papers' front pages, answers any open choice (a rival's offer), and sends a reporter.
2. **The reporter** comes back at once with the region's story, an exclusive, and what the region looks like now (see below). A source may offer a leak.
3. **Layout.** Each editor lays out their edition, privately, slot by slot (`place`, `unplace`). Nobody sees the others' pages before they are printed.
4. **Resolve.** When every editor is done, or the clock runs out (a page goes out as it stands), the engine works out every edition at once, deterministically: readership in every region where each outlet is sold (with the competition), then credibility, then how each page moves the readers who read it, outlet after outlet in seat order, then each owner's and the government's reaction to each paper.
5. **Night.** One night for the country: flags run down, each owner reacts to their own paper, the government steps up or down with each, then the country's politics (elections, crises, decrees, coups) and world events happen once, for everyone. GlassBox ticks: opinion spreads between neighbouring regions. A false leak somebody printed is found out.
6. **The morning after.** Each editor gets their own report (their sales, credibility, owner, the ministry's view of them, and the country's events, which everyone shares), and everyone gets everyone's front page.

## What is shared and what is one's own

| Shared: the country | Each outlet's own: its desk |
|---|---|
| the readers' opinions and moods, per region | its paper (which can change, by a hire or an offer) |
| the government, the votes, the next election | its owner, their line, their favour and warnings |
| the country's flags (a strike, a decree, a junta) | its credibility and readership |
| world events, elections, coups | the government's pressure on it, its censor |
| GlassBox's maps | its editor's money and conscience |
| every outlet's printed front page (`engine.frontPages(st)`), the morning after | its wire, its report, its knowledge of the regions, its ending |

**Elections are decided together.** The vote is the readers' (`elect`), moved by every page they read, weighted by how much each paper is read and believed.

**Owners and rivals.** A sacked editor is hired only by an outlet nobody else edits, a job is offered only from one, and an accepted offer whose outlet someone else took meanwhile falls through; an outlet is sold only to an owner who owns no other outlet in play (`rivals`, a quantity, lets scripts check there is somewhere to go). Playing together, an offer made at night waits through the next day for its editor's answer (`decide`); unanswered by the next night, it is declined.

## Location

Each outlet is printed in its home region (its GlassBox unit stands there) and sold in its `regions`.

- **Readers.** In a regional market each region has its own readers, with their own opinions and moods; a paper finds readers only where it is sold. Where several papers are sold, the readers who would take them all are capped (`[market] saturation`): each paper keeps its share in proportion to how much it appeals.
- **Opinion.** A paper moves the readers of the regions it is sold in. With opinion as GlassBox maps, the movement spreads: a mood that sours in Kessick reaches Oldwater next, and unrest that builds where moods sour turns into protests.
- **Stories.** A story can be local (`when.regions`). `[wire] local` says who gets it on the daily wire: every outlet sold there (`"sold"`), only the outlet printed there (`"home"`), or only a reporter who goes there (`"reporter"`).

## Reporters: the country, explored

Each morning an editor may send one reporter (`[reporters] per_day`) to any region: `send {region}`.

- **The trip** comes back the same morning with that region's story: an **exclusive**, which sells better wherever the paper is read (interest × (1 + `exclusive`)) and most of all in its own region (× (1 + `exclusive` + `local`); in a national market, for each group by the share of it living there). It comes from the live wire if the game has one (a local story written for that region), else from the archive's local stories, by a draw of its own (a trip never moves the game's generator).
- **Two reporters in the same region** the same day bring back the same story, **shared**: this share (`shared`) of the bonuses is left.
- **What one knows.** The trip refreshes the outlet's knowledge of the region: each reader group living there with its position and mood toward the government, unrest and local interest (GlassBox's `Unrest` and `Interest.<topic>`, when the world has them), and the papers sold there, with their sales in that region and their last lead. Regions not visited for a while keep their last known numbers with their age (current while `fresh` days old or less); the home region is always current. `engine.knowledge(st, seat)`.
- **Leaks.** Sometimes a source in the region offers more: the world's `on reporter` events may `do leak`, a choice with a price (money, conscience: the decisions' effects) and a risk: false with the chance the script gives, and a false leak printed is found out that night (`on exposed`). See [Configuring](configuring.html#reporters-local-stories-and-leaks).

A one-outlet game has reporters too; a saved game from before them, which has no `send`, replays exactly as before.

## Computer outlets

A seat nobody plays is the computer's: every browser lays out its page with one of the simulator's strategies (`partisan`, `balanced` or `straight`, chosen by the seed and the seat), answers its choices by the decisions' weights, and sends its reporter where it sells and has looked least lately. All of it is worked out from the state and the seed, so every browser makes the same page (`computerLayout`, `computerMorning` in `src/simulate.js`).

## Scores

A game together is won by one of: **most readers** (copies sold over the whole game), **most believed** (mean credibility, kept to the end), **the country nearest the owner's line** (how far the country's mean opinion came toward it), or **a mix** (`[scoring] mix`'s weights). `engine.standings(st, scoring)` ranks the outlets; see [Configuring](configuring.html#scores-scoring).

## The table

`src/table.js` runs a game together on one device or online: the people's commands as they come, the computer outlets' mornings and pages, and at each step the resolve and the next morning.

```js
import { createTable } from './vendor/opencolumns/src/table.js';
const t = createTable(engine, { seed: 'ink-1', papers: ['lantern', 'clarion', 'courier'], humans: ['lantern', 'clarion'], scoring: 'mix' });
t.command({ op: 'send', faction: 0, region: 'kessick' });
t.command({ op: 'place', faction: 0, slot: 'lead', story: 'ks-mill-orders', slant: 'straight' });
t.command({ op: 'choose', faction: 0, decision: 'refuse-source' });
t.step(doc);          // every page as it stands, the night, the next morning (doc: a live wire, or null)
t.fingerprint();      // 16 hex digits of the whole state
t.standings();
```

A command the rules refuse is refused by every browser alike. The engine's own log of a table's game (`st.log`) replays it exactly (`engine.replay`), people's and computer's commands alike.

## Online, on Lilienstern's room server

Lilienstern's lockstep room server (`lilienstern-server`) keeps an ordered log of commands and sends each to everyone; every browser runs the game itself, with the same engine on the same files and seed; the room ends a day when everyone has (or by the pace's clock) and checks fingerprints of the state, replaying a browser that differs.

| The room | OpenColumns |
|---|---|
| `create` | the game's settings (`params`: seed, length, scoring, the outlets in play, the seats for the computer) and the outlets as its families |
| `pick` | a person takes an outlet |
| `req` with a command | `place {slot, story, slant}`, `unplace {slot}`, `send {region}`, `choose {decision}`, `wire {day, key}`: each a few short fields, as the room keeps them (numbers, or strings of at most 64 characters); the room adds the `faction` |
| `claim`, `release` | a person takes a computer outlet over, or the host hands one back |
| `ready` | an editor is done with the day |
| `step` | `table.step()`: every page, the night, the morning |
| `fp` | `table.fingerprint()` after each step |
| a seat with nobody | a computer outlet |

The room's paces for a newspaper's day: no time limit, or 3, 5 or 10 minutes (`limit-180`, `limit-300`, `limit-600`).

**Reconnecting.** A browser that reloads or loses its line says hello again and gets the log (all of it, or what it missed), and rebuilds the game from it, its own half-made page included. A person who is away does not hold the day up: their page goes out as it stands.

### The live wire online

A day's stories are too big for a command, and every browser must use the same ones. The host's browser writes tomorrow's wire during today (with the host's own OpenRouter key, or a relay that has a key): one request per outlet still playing, and one for a local story from every region (for the reporters). It puts the lot in the relay's **story store** (`POST /store`), which checks it against the world's story rules and keeps it by the SHA-256 of its text, and sends `wire {day, key}`. Every browser fetches it by the key (`GET /wire/<key>`) and checks the hash.

**The rule that keeps every browser the same:** the archive is used for a day unless a `wire` command for that day arrived in the log before the `step` that starts it (the first one counts). A browser that sees such a command must have that wire to run the step: it fetches it, tries again, and if the store will not give it, asks the room for the whole game again; it never runs the day without it. The host holds its own `ready` up to 25 seconds while tomorrow's wire is still coming, so it usually makes it; a wire that comes after the step is ignored by everyone. Day 1 always comes from the archive. Without a key, or without a store (`?relay=off`), an online game plays from the archive, which the engine deals identically everywhere.

## What is left to build

- **The government as a player**: a seat that edits nothing but answers the papers, choosing its pressure, its decrees and its campaign, with the ministry's steps as its moves.
- **The shared newsroom**: several people at one paper (an editor-in-chief and section editors, each with slots), with the room's commands per person rather than per outlet.
- A trip's live story when the host has no key for the whole country's local wire but a player has their own key (now: the host's local wire, or the archive).
- The host leaving for good: the next host's browser takes over writing the wire only from the next day.
