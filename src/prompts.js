// The prompts for the live wire, built from the game's world (game.toml) and its voice ([relay]): a
// short system prompt per endpoint, the world in brief, and the request. Used by the relay (Node)
// and by the browser with the player's own OpenRouter key alike, so both ask the same.

const defaults = (W) => ({
  intro: `You write the news wire for ${W.name}, a game about editing the news in ${W.country.name}, a fictional country. The player chooses which stories to publish and how to slant them.`,
  rules: [
    `Everything is fictional. Never name or allude to a real country, city, party, company, religion, organisation or person. Use ${W.country.name}'s places and invent the rest.`,
    'Be even-handed: no party, group or side is simply right. Each slant is a fair caricature of how a partisan outlet would tell the story.',
    'Nothing defamatory, hateful, sexual or gory; suitable for a general audience.',
    `Refer to the government only as {gov} and to its leader as "${W.phrases.pmTitle} {pm}" (in headlines just "{pm}"); to the largest opposition party as {opp}.`,
  ],
  endingIntro: `You write the ending of a game of ${W.name}, in which the player edited the news for up to ${W.days} days in ${W.country.name}, a fictional country.`,
  endingRules: [
    'Everything is fictional: never name or allude to a real country, party, organisation or person.',
    'Be even-handed and humane; no side is simply right. Suitable for a general audience.',
    'Write a title (under 60 characters) and 3 or 4 short paragraphs (each under 120 words): what the country became, where the outlet stands and how far it is believed, and what became of the editor. Reflect the facts you are given, including how the game ended.',
  ],
  topicNotes: '',
  slantLabels: '"Straight", "For the government", "Against the government"',
  endingNotes: `cause: "end" = all ${W.days} editions done; "fired" = the owner sacked the editor; "closed" = the government shut the outlet; "broke" = the editor ran out of money.`,
});

/** The prompts for a world: { wireSystem, endingSystem, wireUser(req), endingUser(req), wireCount(req) }. */
export function prompts(W) {
  const V = { ...defaults(W), ...W.relay };
  const R = W.rules.story;
  const C = W.country;
  const world = [
    `Country: ${C.name} (people: ${C.people}; money: ${C.currency}). Places: ${C.places.join(', ')}. Neighbours: ${C.neighbours.join(', ')}. Institutions: ${C.institutions.join(', ')}.`,
    `Axes: ${W.axes.map((a) => `${a.id} -1 = ${a.low.label}, +1 = ${a.high.label}`).join('; ')}.`,
    `Parties: ${Object.entries(W.parties).map(([id, p]) => `${id} = ${p.name} (${W.axisIds.map((a) => `${a} ${p.pos[a]}`).join(', ')}, leader ${p.leader})`).join('; ')}.`,
    `Reader groups: ${Object.entries(W.groups).map(([id, g]) => `${id} (${g.name}; cares about ${g.interests.join(', ')})`).join('; ')}.`,
    `Topics: ${W.topicIds.join(', ')}${V.topicNotes ? ` (${V.topicNotes})` : ''}.`,
    `Placeholders the text may use, filled in by the game: ${Object.entries(W.placeholders).map(([k, v]) => `{${k}} = ${v}`).join('; ')}.`,
  ].join('\n');
  const rules = (list) => list.map((r) => `- ${r}`).join('\n');
  const wireSystem = `${V.intro}

Rules:
${rules(V.rules)}

${world}

Each story: topic; importance 1-5 (5 is rare); facts (1-3 neutral sentences with a concrete detail); actors ("government", "party:<id>", "group:<id>", "company:<name>", "person:<name and role>", "institution:<name>", "foreign:<name>"); groups (${R.groups[0]}-${Math.max(R.groups[0], R.groups[1] - 1)} reader group ids who care); ${R.slants[0]}-${R.slants[1]} slants.
Each slant: id (short, lowercase), label (2-4 words, e.g. ${V.slantLabels}), headline (${R.headlineWords[0]}-${R.headlineWords[1]} words, newspaper style, no full stop), lede (1-2 sentences, under ${R.ledeChars[1] - 20} characters), spin (0 = faithful to the facts, 0.3 = selective, 0.6 = misleading, 0.9 = contradicts them), lean {${W.axisIds.join(', ')}} (where the slant sits, each -1..1; straight about ${W.axisIds.map(() => 0).join(',')}), gov (-1 attacks the government .. 1 flatters it).
Every story has one straight slant (spin 0-0.1). Give at least one partisan slant with low spin (0.15-0.3) and one with high spin (0.5+). Answer with JSON only, matching the schema.`;
  const endingSystem = `${V.endingIntro}

Rules:
${rules(V.endingRules)}

${world}

Answer with JSON only, matching the schema.`;

  /** How many stories a request asks for, fixed by the seed and the day. */
  const wireCount = (req) => {
    let h = 0;
    for (const c of `${req.seed}:${req.day}`) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return R.live[0] + (h % (R.live[1] - R.live[0] + 1));
  };
  const wireUser = (req) => `Write ${wireCount(req)} wire stories for day ${req.day} of ${W.days}, for ${req.paper}.${req.region ? ` It is printed in ${req.region}: give it some stories from there.` : ''}
The state of the country (JSON):
${JSON.stringify({
    government: req.gov,
    owner: req.owner,
    readerGroups: req.groups,
    happening: req.flags.map((f) => W.flags[f].text),
    recentHeadlinesAndEvents: req.recent,
    topicsUsedLately: req.topics,
  })}
Make the stories fit this moment: follow up what is happening, and give the government's line and the readers' moods something to argue about. Vary topics (avoid repeating the recent ones), sizes and tone; include at least one importance 4-5 story and several small ones.`;
  const endingUser = (req) => `How the game ended (JSON):
${JSON.stringify(req)}
${V.endingNotes} shift = which way the country's opinion moved overall. cred and conscience run 0-1 and 0-100.`;
  /** The local wire: one story from each place a reporter went to (or might go to). */
  const localUser = (req) => `Write one local news story from each of these places in ${C.name}, for day ${req.day} of ${W.days}: ${req.regions.join(', ')}. A reporter has gone there; each story happens there (give its place as "region"), with local people, local stakes and a concrete local detail, something the national wire would miss. Vary the topics and sizes (importance 2-4, rarely 5).
The state of the country (JSON):
${JSON.stringify({
    government: req.gov,
    readerGroups: req.groups,
    happening: req.flags.map((f) => W.flags[f].text),
    recentHeadlinesAndEvents: req.recent,
  })}`;
  return { wireSystem, endingSystem, wireUser, endingUser, wireCount, localUser };
}
