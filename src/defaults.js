// The engine's built-in rules: what an edition does (circulation, credibility, opinion, the
// owner's and the government's reactions to the page, the editor's pay and conscience), the wire,
// elections and the shape of a story. A game sets them in game.toml sections, usually with
// $parameters from params.toml:
//
//   [circulation]
//   rate = $reach_rate
//
// Every key has a default: Column Inches' own balance. What happens at night (the owner's
// warnings, the ministry's steps, elections, crises, coups, sales, offers, world events) is not
// here: it is the game's scripts (event and decision blocks), with their numbers in params.toml.
// This table also builds the reference in the documentation.

const r = (value, doc) => ({ value, doc });

export const RULE_TABLE = {
  calendar: {
    electionEvery: r(10, 'Days between elections; the first is on this day.'),
  },
  wire: {
    count: r([8, 11], 'Stories drawn from the archive each day: at least the first number, at most the second.'),
    topicCap: r(2, 'At most this many stories of one topic on a day\'s wire.'),
    recentDays: r(2, 'Topics led with in this many recent days are drawn less often.'),
    weightBase: r(1, 'A story\'s draw weight, before the terms below.'),
    weightImportance: r(0.4, 'Draw weight added per point of importance.'),
    weightFlagged: r(5, 'Draw weight multiplier for a story that needs a flag (an event\'s own stories come first).'),
    weightConditional: r(1.5, 'Draw weight multiplier for a story with other conditions.'),
    weightRecent: r(0.6, 'Draw weight multiplier for a topic used lately.'),
    lowPool: r(1.5, 'When fewer than this many times the day\'s count are left, stories never printed come back.'),
    reuse: r(2, 'How many times the day\'s count of them may come back.'),
    leadImportance: r(4, 'Every wire has a story at least this important, if the archive has one.'),
    local: r('sold', 'Local stories (with `when.regions`) on the daily wire: "sold" to every outlet sold in one of their regions, "home" only to outlets printed there, "reporter" to nobody (they come only with a reporter sent there).'),
  },
  reporters: {
    perDay: r(1, 'Reporters an editor may send to a region each morning (0: no reporters).'),
    exclusive: r(0.25, 'A reporter\'s exclusive sells better: its interest is multiplied by 1 + this wherever the outlet is read…'),
    local: r(0.6, '…and by 1 + this more in the region it comes from (in a national market, for each group by the share of it that lives there).'),
    shared: r(0.4, 'Two or more reporters in the same region on the same day share its story: this share of the bonuses above is left.'),
    fresh: r(1, 'What an outlet knows of a region seen this many days ago or less is current; older knowledge is shown with its age. The home region is always current.'),
  },
  scoring: {
    mix: r([1, 1, 1], 'A mixed score\'s weights: readers (each outlet\'s copies over the game, against the best), credibility, and how far the country came toward the owner\'s line.'),
    lineRange: r(0.25, 'The line score: 0.5 if the country\'s mean opinion ends as far from the owner\'s line as it began, 1 if this much nearer (or more), 0 if this much further.'),
  },
  market: {
    mode: r('national', '"national": one market for the whole country (regions only say where readers live); "regional": each region is a market of its own, and an outlet sells only where it is distributed.'),
    saturation: r(0.9, 'Where several outlets are sold, a group\'s readership of all of them together is scaled down to this.'),
  },
  circulation: {
    startReach: r(0.32, 'Share of each reader group that takes the outlet on day one.'),
    rate: r(0.4, 'How far each group\'s readership moves toward its target each day.'),
    base: r(0.12, 'Target readership before the edition is read.'),
    interest: r(0.55, 'Target readership per unit of interest (slot weight × importance ÷ 5, scaled).'),
    agree: r(0.15, 'Target readership per unit of agreement with the edition\'s slants.'),
    cred: r([0.45, 0.55], 'The target is multiplied by (a + b × credibility).'),
    offTopic: r(0.35, 'Interest from a story on a topic the group does not follow and that does not name it.'),
    both: r(1.3, 'Interest multiplier for a story on a followed topic that also names the group.'),
    interestScale: r(3.2, 'Interest is divided by this (about a full edition\'s worth).'),
    agreeRadius: r(0.7, 'Agreement is (this − distance from the slant to the group), times the slant\'s strength.'),
    range: r([0.02, 0.8], 'Bounds on a group\'s target readership of one outlet.'),
    noLead: r(0.15, 'Dullness of an edition without a lead.'),
    sameLead: r(0.05, 'Dullness of a lead on the same topic as the day before.'),
    repeatOver: r(2, 'Stories of one topic beyond this many are dull…'),
    repeat: r(0.04, '…each costing this much readership.'),
    emptySlot: r(0.03, 'Dullness of each empty slot.'),
    triviaMax: r(2, 'An edition whose stories are all at most this important is trivia…'),
    trivia: r(0.06, '…and costs this much readership.'),
    bigStory: r(5, 'Stories this important are big: leaving one out is noticed.'),
    missed: r(0.04, 'Readership lost, per big story left out, with the groups that care about it.'),
    localInterest: r(1, 'Regional market: interest is multiplied by (1 + this × the map Interest.<topic> at the region), when the game has such maps.'),
  },
  credibility: {
    start: r(0.7, 'Credibility on day one (0-1).'),
    spinCost: r(0.1, 'Credibility lost per unit of slot weight × (spin − spin_free)^spin_power.'),
    spinFree: r(0.1, 'Spin up to this costs nothing.'),
    spinPower: r(1.5, 'The exponent on spin: framing is cheap, fiction dear.'),
    straight: r(0.1, 'A slant with at most this much spin is straight reporting.'),
    straightGain: r(0.02, 'Credibility earned per unit of slot weight of straight stories × (ceiling − credibility).'),
    ceiling: r(1.1, 'See straight_gain.'),
    missedBig: r(0.01, 'Credibility lost per big story left out.'),
  },
  opinion: {
    model: r('groups', '"groups": each reader group\'s position and mood per market, drifting home by home_pull and mood_decay; "maps": they are GlassBox maps per region (Opinion.<group>.<axis>, the distance from home, and Mood.<group>), which decay home and diffuse to neighbouring regions every night.'),
    push: r(0.1, 'How far a slant pulls a reader group toward it: × slot weight × credibility × exposure × strength.'),
    moodPush: r(0.08, 'How far a slant for or against the government moves a group\'s mood.'),
    moodDecay: r(0.92, 'Groups model: moods keep this share each night.'),
    homePull: r(0.01, 'Groups model: groups drift this share of the way back home each night.'),
    noise: r(0.008, 'Groups wander up to this much on each axis each night.'),
    exposure: r(2.5, 'Exposure is readership × this, at most 1.'),
    offTopicExposure: r(0.5, 'Exposure multiplier for a story the group does not care about.'),
    startMood: r(0.1, 'Each group\'s mood toward the government on day one.'),
    startJitter: r(0.1, 'Groups start up to this far from home on each axis.'),
    govLeanShare: r(0.7, 'A slant that sits "with the government" sits at this share of the government\'s line.'),
    mapDecay: r(0.01, 'Maps model: the opinion maps\' decay (back home).'),
    mapDiffuse: r(0.04, 'Maps model: the opinion maps\' diffusion to neighbouring regions.'),
    moodMapDecay: r(0.08, 'Maps model: the mood maps\' decay.'),
    moodMapDiffuse: r(0.02, 'Maps model: the mood maps\' diffusion.'),
  },
  favour: {
    startFavor: r(60, 'The owner\'s favour on day one (0-100).'),
    weight: r(14, 'Favour per unit of the edition\'s mean closeness to the owner\'s line (close − distance).'),
    close: r(0.4, 'Slants nearer than this to the line please the owner.'),
    sales: r(60, 'Favour per unit of relative change in circulation…'),
    salesCap: r(4, '…at most this much either way.'),
    emptyPage: r(-6, 'Favour change for an empty edition (instead of the line term).'),
    noLead: r(5, 'Favour lost for an edition without a lead.'),
    drift: r(0.06, 'The owner\'s line moves this share of the way toward their interests each night.'),
    driftNoise: r(0.015, 'And wanders up to this much on each axis.'),
    switchKeep: r(0.5, 'After an editor moves to another outlet, readership is this share of what it was…'),
    switchAdd: r(0.1, '…plus this.'),
  },
  government: {
    authorityAxis: r('soc', 'The axis whose high end is order (authority): it sets how much criticism a government tolerates. Default: soc, or the last axis.'),
    crit: r(6, 'Pressure per unit of criticism: slot weight × how hard the slant attacks × (crit_base + importance ÷ crit_scale) × tolerance.'),
    critBase: r(0.6, 'See crit.'),
    critScale: r(10, 'See crit.'),
    praise: r(2, 'Pressure eased per unit of praise (slot weight × how much the slant flatters).'),
    decay: r(2, 'Pressure eased each night.'),
    tolerance: r([0.5, 0.7, 0.5, 1.5], 'Criticism is scaled by a + b × clamp(authority + c, 0, d): a government of order minds it more.'),
    junta: r(1.5, 'Criticism multiplier under a military government.'),
    decree: r(1.3, 'Criticism multiplier while the flag `decree` is on.'),
    stages: r([20, 40, 55, 70, 90], 'Pressure at which the government takes each step (scripts test `stepUp` and `stepDown`).'),
    stageDown: r(12, 'Pressure this far below a step takes the government back down one.'),
    caps: r([[-0.2, 3], [0.2, 4]], 'A government whose authority is below the first number goes at most to the second step (else to the last; a junta or a decree, to the last).'),
    keepPressure: r(0.4, 'After an election, pressure is this share of what it was.'),
    changedMaxStage: r(2, 'A new government starts at most at this step, and sends the censor home.'),
    censorBlocks: r(-0.4, 'While the flag `censor` is on, slants this critical of the government (gov ≤) are struck out.'),
    forecastPraise: r(0.3, 'In the forecast only: how much praise offsets criticism.'),
  },
  elections: {
    spread: r(0.22, 'A group\'s vote for a party falls as exp(−distance² ÷ spread).'),
    mood: r(0.9, 'The government\'s parties\' share is weighted by exp(mood × this).'),
    noise: r(0.02, 'Each party\'s share moves up to this much at random.'),
    startNoise: r(0.05, 'The same, for the vote that makes the first government.'),
    single: r(0.45, 'A party with this share governs alone.'),
    majority: r(0.5, 'Otherwise with the nearest party that makes this much together.'),
    minShare: r(0.01, 'No party falls below this share.'),
    postDays: r(3, 'Days the `postelection` flag stays on.'),
    newMood: r(0.15, 'Every group\'s mood toward a new government.'),
  },
  you: {
    savings: r(120, 'The editor\'s money on day one.'),
    salary: r(30, 'Pay per edition…'),
    living: r(26, '…less the cost of living.'),
    conscience: r(70, 'The editor\'s conscience on day one (0-100).'),
    spinFree: r(0.15, 'Spin up to this costs no conscience…'),
    spinCost: r(8, '…beyond it, slot weight × (spin − spin_free) × this.'),
    straightBig: r(1.5, 'Conscience earned per unit of slot weight of a straight, important story.'),
    bigImportance: r(4, 'Important, for the line above.'),
    honestPage: r(1.5, 'Conscience earned for an edition with no slant spun more than…'),
    honestMax: r(0.3, '…this.'),
    censorCost: r(1, 'Conscience lost each day while the flag `censor` is on.'),
  },
  report: {
    recentTopics: r(5, 'Days of lead topics remembered (for dullness and the wire).'),
    salesMove: r(0.04, 'A change in sales beyond this share is news in the report.'),
    credFell: r(-0.04, 'Credibility falling this much is news.'),
    credRose: r(0.005, 'Credibility rising this much is news.'),
    credLow: r(0.3, 'Credibility under this is remarked on.'),
    ownerPleased: r(4, 'Favour changes that please or anger the owner, as reported.'),
    ownerAngry: r(-6, 'See owner_pleased.'),
    ministryAnnoyed: r(6, 'A rise in pressure the report mentions.'),
    ministryQuiet: r(-3, 'A fall in pressure the report mentions…'),
    ministryQuietBelow: r(15, '…when pressure is under this.'),
    conscienceUneasy: r(-3, 'Conscience changes the report mentions.'),
    conscienceClear: r(2, 'See conscience_uneasy.'),
    dull: r(0.05, 'Dullness the report remarks on.'),
    moves: r(0.015, 'A group moving this far in a night is listed.'),
    shift: r(0.06, 'Opinion moving less than this over the game is no shift at all (for the ending).'),
  },
  story: {
    slants: r([3, 5], 'Slants per story.'),
    headlineWords: r([4, 10], 'Words in a headline.'),
    headlineChars: r(90, 'Characters in a headline, at most.'),
    ledeChars: r([20, 280], 'Characters in a lede.'),
    factsChars: r([20, 500], 'Characters in a story\'s facts.'),
    labelChars: r([3, 32], 'Characters in a slant\'s label.'),
    actors: r([1, 6], 'Actors per story.'),
    groups: r([1, 5], 'Reader groups per story.'),
    live: r([8, 12], 'Stories in a live wire from the relay (with fewer good ones, the wire is refused).'),
    repairWords: r(12, 'A live headline longer than the limit but at most this long is cut; longer, the slant goes.'),
    repairStraight: r(0.3, 'A live story with no straight slant has its least spun one made straight, if it is spun at most this much.'),
  },
};

export const snake = (k) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

const leaves = (node, fn) => Object.fromEntries(Object.entries(node).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).map(([kk, vv]) => [kk, fn(vv)]))]));

/** The default rules, as plain values: { circulation: { rate: 0.4, … }, … }. */
export const DEFAULT_RULES = leaves(RULE_TABLE, (v) => JSON.parse(JSON.stringify(v.value)));

/** What a world calls things, so the same engine can run a newspaper, a town crier or a bard. */
export const DEFAULT_WORDS = {
  outlet: 'paper', outlets: 'papers', edition: 'edition', editions: 'editions', page: 'front page', story: 'story',
  stories: 'stories', headline: 'headline', lede: 'lede', slant: 'slant', wire: 'wire', circulation: 'copies sold',
  readers: 'readers', editor: 'editor', owner: 'owner', government: 'government', ministry: 'ministry',
  credibility: 'credibility', favour: 'favour', pressure: 'pressure', money: 'money', savings: 'savings',
  conscience: 'conscience', print: 'print', day: 'day',
  reporter: 'reporter', reporters: 'reporters', exclusive: 'exclusive', leak: 'leak',
};

/** Flags the engine itself sets or reads; a world gives them their wording. */
export const SYSTEM_FLAGS = {
  election: { text: 'an election campaign is on', scope: 'country' },
  postelection: { text: 'an election has just been held', scope: 'country' },
  coalition: { text: 'a coalition governs', scope: 'country' },
  crisis: { text: 'the coalition is in crisis', scope: 'country' },
  decree: { text: 'an emergency decree is in force', scope: 'country' },
  junta: { text: 'the military governs', scope: 'country' },
  censor: { text: 'a censor sits in the newsroom', scope: 'outlet' },
};

/** Report lines the engine picks from: key -> its sub-keys (or null for a plain list). */
export const REPORT_LINES = {
  sales: ['up', 'flat', 'down'],
  nolead: null,
  dull: null,
  missed: null,
  cred: ['rose', 'steady', 'fell', 'low'],
  owner: ['pleased', 'content', 'cool', 'angry'],
  ministry: ['annoyed', 'quiet'],
  conscience: ['uneasy', 'clear'],
};

/** The parts of an ending, and what an ending's `when` may test. */
export const ENDING_PARTS = ['title', 'country', 'paper', 'you'];

/** The placeholders the engine fills in a story's text. */
export const PLACEHOLDERS = {
  pm: 'the prime minister\'s surname',
  gov: 'the government ("the X government", "the X–Y coalition")',
  opp: 'the largest opposition party',
  paper: 'the outlet\'s name',
  owner: 'the outlet\'s owner',
};

/** Real places and bodies a fictional story must not name (whole words); a world may add more. */
export const REAL_NAMES = ['Afghanistan', 'Albania', 'Algeria', 'America', 'American', 'Argentina', 'Australia', 'Austria',
  'Belgium', 'Brazil', 'Britain', 'British', 'Bulgaria', 'Canada', 'Chile', 'China', 'Chinese', 'Colombia',
  'Croatia', 'Cuba', 'Denmark', 'Egypt', 'England', 'English', 'Ethiopia', 'Europe', 'European', 'Finland',
  'France', 'French', 'Germany', 'German', 'Greece', 'Hungary', 'India', 'Indonesia', 'Iran', 'Iraq',
  'Ireland', 'Israel', 'Italy', 'Italian', 'Japan', 'Kenya', 'Korea', 'Mexico', 'Moscow', 'Netherlands',
  'Nigeria', 'Norway', 'Pakistan', 'Palestine', 'Poland', 'Portugal', 'Romania', 'Russia', 'Russian',
  'Saudi', 'Scotland', 'Serbia', 'Spain', 'Spanish', 'Sweden', 'Switzerland', 'Syria', 'Taiwan', 'Turkey',
  'Ukraine', 'Ukrainian', 'USA', 'Venezuela', 'Vietnam', 'Washington', 'London', 'Paris', 'Berlin',
  'Beijing', 'Brussels', 'NATO', 'UN', 'United Nations', 'United States', 'Kremlin', 'Congress',
  'Democrat', 'Democrats', 'Republican', 'Republicans', 'Tory', 'Tories', 'Labour Party', 'Biden', 'Trump',
  'Putin', 'Xi', 'Macron', 'Obama', 'Christian', 'Muslim', 'Jewish', 'Hindu', 'Islam', 'Covid', 'COVID'];
