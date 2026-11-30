# Multiplayer

Several outlets in the same country, each edited by a person or by the computer, located in its regions and competing for the same readers, in a country that can be explored region by region. The engine already supports it; the online rooms are the part still to build.

## The idea

Two editors in Ardesca: one at the Lantern in Port Selden, one at the Clarion in Kessick. The same strike is on the wire for both. One leads with it straight, the other blames the government for it. Both papers are sold in Port Selden, where the dockworkers can only read so much: whoever they believe takes their custom. On election night the country votes, moved a little by each paper, and the government both of them face is the one they made together.

Or a bard and a town crier in a walled city, shaping its gossip district by district between their patrons and the Duke's council: the same rules, other words.

## A day

Everyone plays the same day at once, then the day resolves for all:

1. **Morning.** Each outlet gets its wire: the stories the country is making (shared events and flags bring the same strike to everyone), and its own region's local stories. An outlet that has a pending choice (a rival's offer) answers it.
2. **Layout.** Each editor lays out their edition, privately, slot by slot. Nobody sees the others' pages before they are printed.
3. **Resolve.** When every editor is done (or the clock runs out; a missing page goes out as it stands), the engine works out every edition at once, deterministically: readership in every region where each outlet is sold, then credibility, then how each page moves the readers who read it, outlet after outlet in a fixed order, then each owner's and the government's reaction to each paper.
4. **Night.** One night for the country: flags run down, each owner reacts to their own paper, the government steps up or down with each, then the country's politics (elections, crises, decrees, coups) and world events happen once, for everyone. GlassBox ticks: opinion spreads between neighbouring regions.
5. **The morning after.** Each editor gets their own report: their sales, their credibility, their owner, the ministry's view of them, and the country's events, which everyone shares.

## What is shared and what is one's own

| Shared: the country | Each outlet's own: its desk |
|---|---|
| the readers' opinions and moods, per region | its paper (which can change, by a hire or an offer) |
| the government, the votes, the next election | its owner, their line, their favour and warnings |
| the country's flags (a strike, a decree, a junta) | its credibility and readership |
| world events, elections, coups | the government's pressure on it, its censor |
| GlassBox's maps | its editor's money and conscience |
| | its wire, its edition, its report, its ending |

**Elections are decided together.** The vote is the readers' (`elect`), moved by every paper they read, weighted by how much each paper is read and believed. A paper that whips up the dockworkers in Port Selden and one that calms the pensioners in Oldwater both move the result.

**Owners and rivals.** A sacked editor is hired by a rival paper only if no other player edits it; a paper is sold only to an owner who owns no other paper in play. Offers are made the same way.

## Location

Each outlet is printed in its home region (its GlassBox unit stands there) and sold in the regions it is distributed in.

- **Readers.** In a regional market each region has its own readers, with their own opinions and moods; a paper finds readers only where it is sold. Where two papers are sold, readers who would take both are capped (`[market] saturation`): each paper keeps its share in proportion to how much it appeals.
- **Opinion.** A paper moves the readers of the regions it is sold in. With opinion as GlassBox maps, the movement spreads: a mood that sours in Kessick reaches Oldwater next, and unrest that builds where moods sour turns into protests.
- **Stories.** A story can be local (`when.regions`): only papers sold there get it. The live wire, asked for a paper, is told where it is printed and gives it some stories from there. Events can happen at a place (`scope place`), raising local interest in a topic (a storm on the coast sells weather stories there).

## Exploring the country

The country is a map of regions to visit between editions. A region's page shows what the engine already measures:

- **local opinion and mood**: each reader group's position there and its mood toward the government (the regional market's own, or the maps');
- **who lives there**: the `Pop.<group>` maps;
- **what is going on**: unrest and local interest (GlassBox maps), the region's own events;
- **the local stories** on today's wire;
- **the rival papers** sold there, with their sales by region and their readers by group (every edition's metrics record), and what they led with yesterday (their printed headlines are public: the reports are not).

## The data model, already in the engine

Tested in [`tests/engine.test.mjs`](https://github.com/sirmmo/opencolumns/blob/main/tests/engine.test.mjs) (hot seat with two outlets, competition, a merged log replayed exactly) and in the simulator (`--papers lantern,clarion --match straight:opposition`):

- **Several outlets**: `newGame({ papers: ['lantern', 'clarion'] })`; the state has one desk per seat.
- **Regions**: places on a graph, regional markets, per-region opinion, sales by region in every record.
- **Per-outlet command streams**: `submit(st, seat, layout)`, `place(st, seat, slot, story, slant)` and `unplace(st, seat, slot)` (each a command with a few short fields), and the morning's choices, all with their seat; `commandsOf(st, seat)` is one outlet's stream.
- **A deterministic daily resolve**: `resolve(st)` works out every outlet's edition and the night, in a fixed order, from the state and the commands alone, so every browser that applies the same commands gets the same state; `replay(seed, log)` proves it.
- **Computer players**: the simulator's strategies lay out a computer outlet's page; `bestDecision(st, seat)` answers its choices by the decisions' weights.

## Online, on Lilienstern's room server

Lilienstern's lockstep room server (`lilienstern-server`) already does what this needs. A room keeps an ordered log of commands and sends each to everyone; every browser runs the game itself, with the same engine on the same files and seed; the room ends a day when everyone has (or by the pace's clock) and checks fingerprints of the state, replaying a browser that differs. For OpenColumns:

| The room | OpenColumns |
|---|---|
| `create` / `hello` / `pick` | a game folder, a seed; each person picks an outlet (a seat) |
| `families` | the outlets in play (`papers`) |
| `req` with a command | `place {slot, story, slant}`, `unplace {slot}`, `choose {decision}`: each is a few short strings, as the room's commands must be (it keeps only listed fields, numbers or strings of at most 64 characters) |
| `ready` | an editor is done with the day |
| `step` | `resolve(st)` and `nextDay(st)` in every browser |
| `fp` | a fingerprint of the engine's state after the day (a hash of its JSON) |
| a seat with nobody | a computer outlet: the browsers run its strategy, deterministically, from the seed |

What the server needs: the three ops in its list of commands (`OPS` in `room.rs`: `("place", &["slot", "story", "slant"])`, `("unplace", &["slot"])`, `("choose", &["decision"])`), and the game id among those it accepts.

**The live wire online.** A day's stories are too big for a command, and every browser must have the same ones. The host's browser (or the relay, for everyone) asks for the wire once; the relay already caches answers by a hash of the request, so a `wire {key}` command carrying that hash (64 hex characters, within the room's limit) lets every browser fetch the same stories by it from the relay (`GET /wire/<key>`, to be added). With players' own keys, the host's key writes the wire and the relay's cache shares it; without a relay, an online game plays from the archive, which the engine draws identically everywhere.

## What is left to build

- the room ops above, and `GET /wire/<key>` on the relay;
- the interface: choosing an outlet, the region pages, the other papers' front pages after each day;
- balance: two or more papers in one country need their own tuning (the simulator's hot seat is where to start).
