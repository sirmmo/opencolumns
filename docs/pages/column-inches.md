# Column Inches

You are the night editor of a morning paper in Ardesca, a small, argumentative and entirely fictional country. Thirty editions; elections on days 10, 20 and 30; an owner with a line and a government with a temper; a reporter to send anywhere in the country each morning. Alone, or against rival papers in the same streets, on one device or online. Column Inches is the game OpenColumns was drawn out of, and its flagship.

<p><a class="button primary" href="https://ingmmo.com/columninches/">Play Column Inches</a><a class="button" href="https://github.com/sirmmo/columninches">sirmmo/columninches</a></p>

<figure><img src="img/ci-newsroom.png" alt="The newsroom: the wire on the left, the front page being laid out, the opinion map on the right" width="1360" height="900"><figcaption>The newsroom: the wire, the front page being laid out (a lead, two columns, four briefs, each story with its slant), the opinion map with the reader groups, the owner's line and the government's.</figcaption></figure>

<div class="figs">
<figure><img src="img/ci-report.png" alt="The morning-after report" width="1360" height="900"><figcaption>The morning after: copies, credibility, the owner's favour, the ministry, the night's events.</figcaption></figure>
<figure><img src="img/ci-phone.png" alt="Column Inches on a phone: the opinion map" width="390" height="844"><figcaption>On a phone.</figcaption></figure>
</div>

## The reporter and the map of Ardesca

Each morning the editor may send a reporter to one of Ardesca's eight regions, from the map of Ardesca beside the page. The trip brings back that region's story as an exclusive (forty local stories, five a region, or one written live for it), refreshes what the paper knows of the region (who lives there and how they lean, their mood, unrest, what the papers sell there and what they led with), and sometimes a source with a leak: documents for 15 crowns or a favour owed, false three times in ten, and found out if printed.

<div class="figs">
<figure><img src="img/ci-map.png" alt="The map of Ardesca and a region's page" width="1360" height="900"><figcaption>The map of Ardesca: regions seen today, and those seen days ago, greyed with their age; a region's page.</figcaption></figure>
<figure><img src="img/ci-rivals.png" alt="The other papers' front pages, the morning after" width="1360" height="900"><figcaption>Playing together: the other papers' front pages, the morning after.</figcaption></figure>
</div>

## Playing together

*Play together* on the title screen: the Lantern (Port Selden), the Clarion (Kessick, a readers' mutual), the Courier (Lisle, a charitable trust) and the Ledger (Fennick, an investment house), each with its own masthead, owner, line and regions, each a person's or the computer's; ten, twenty or thirty days; won by readers, credibility, the owner's line, or a mix. On one device the editors take turns behind a curtain; online, through Lilienstern's room server, everyone lays out at once, with a clock of 3, 5 or 10 minutes a day if the host likes, and the host's own OpenRouter key writing the live wire for everyone through the relay's story store. See [Multiplayer](multiplayer.html).

## How its world is configured

Column Inches is an OpenColumns game folder, [`game/`](https://github.com/sirmmo/columninches/tree/main/game), with the engine copied into `vendor/opencolumns/` (its version noted in `vendor/opencolumns/VERSION`):

- **`game.toml`**: Ardesca (its places, neighbours and institutions), two axes (the state ↔ the market, liberty ↔ order), twelve topics, eight reader groups (dockworkers, students, shopkeepers, farmers and fishers, pensioners, officials, clerks and brokers, nurses and teachers), eight regions (Port Selden, Kessick, Hallow Vale, Lisle, Saltreach, the Marrows, Fennick, Oldwater) with their neighbours and who lives where, four parties (Commonweal, Hearth, Free Exchange, Steadfast), the National Directorate, ten owners, five papers (The Lantern, where you start, and the Courier, the Tidings, the Clarion and the Ledger, each printed in its own town), a front page of seven slots, and the voice of its prompts.
- **`params.toml`**: 112 numbers, from the reader groups' readership targets to the chance of a coup.
- **`reporters.col`**: a source's leak, where a reporter goes, and what a false one costs.
- **`owner.col`, `government.col`, `world.col`**: the night. The owner's warnings, the sack and a rival's hire; a sale of the paper and a rival's offer (a choice for the morning); the ministry's five steps up to a censor and the presses stopped; elections and campaigns; coalition crises; reshuffles; decrees; coups; 33 world events from a dock strike to the Harbour Cup final.
- **`country.gbx`**: the papers as GlassBox units, counting editions and trusted papers.
- **the archive**: 264 hand-written stories, 22 in each topic, with 1,109 slants, and 40 local stories, five from each region, for the reporters; the events' texts; the morning-after lines; the endings.

`include = ["$model.toml"]` chooses between two models of the same world. `classic.toml` (the default) is the game as released, played alone; local stories reach its wire only with a reporter, so a game without trips is the released game exactly. `regional.toml` makes each region a market of its own, with opinion and moods as GlassBox maps spreading between neighbouring regions, unrest that builds where moods sour and turns into protests, and local interest in a storm or a strike that sells papers there ([Measuring](measuring.html) compares them). Playing together uses the regional model, where the papers' regions matter.

## The same game, exactly

Before its rules moved into OpenColumns, Column Inches recorded sixteen full games with them: every day's wire, page, morning-after report, snapshot and relay request, then the summary, the ending and the save. They cover the ways a game goes (thirty editions, the sack, a rival's hire, a sale, a decree, a censor, a coup, the presses stopped, an editor gone broke). Its tests now play the same pages from the same seeds on the engine, and every day must come out the same; so must the old saves, and the relay's prompts and schemas, word for word. They do.

## Live news

On the title screen and in the menu, *Live news: connect OpenRouter* lets the player bring their own key (see [The LLM wire](llm-wire.html)); without it, Column Inches' relay at `columninches.fantasymaps.org` writes the wire with the game's key, within its daily allowance; and when neither answers, the archive does, silently.

## Credits

Design, code and the archive's stories by Marco Montanari, with Claude (Anthropic). Inspired by Lucas Pope's *The Republia Times*. Fonts under the SIL Open Font License: Newsreader by Production Type, UnifrakturMaguntia by j. 'mach' wust, Courier Prime by Alan Dague-Greene. GPL-3.0-or-later.
