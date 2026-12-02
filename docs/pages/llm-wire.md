# The LLM wire

Each day's stories can be written for that day's state of the country by a language model: the strike that is on, the coalition in crisis, the general who took over, the readers' moods. They come from the best source that answers:

1. **the player's own OpenRouter account**, if they connected it;
2. **the relay**, if the game has one and it answers (a server holding the game's own key);
3. **the archive**, the game's hand-written stories, drawn by the engine.

The game asks for tomorrow's wire in the background while today's edition is laid out (and again if an election or a coup changed the government overnight). When the player moves on it waits at most three seconds, then uses the archive, silently. The wire's stamp says where the day's stories came from: *live · your OpenRouter*, *live · relay*, or *archive* (`stamp(source)` in `src/wire.js`). Live stories are recorded in the save, so a game with live stories still replays exactly.

## Bring your own key: OpenRouter

The player signs in to [OpenRouter](https://openrouter.ai) and the game gets a key of their own, by OpenRouter's [OAuth PKCE flow](https://openrouter.ai/docs/use-cases/oauth-pkce). They pay OpenRouter directly, for their own play; the game's author pays nothing and runs no server.

### The sign-in

1. On the player's click (*Live news: connect OpenRouter*), the game makes a random `code_verifier` and its challenge, base64url(SHA-256(verifier)), and a random `state`, and opens OpenRouter's sign-in page in a **popup**: `https://openrouter.ai/auth?callback_url=…&code_challenge=…&code_challenge_method=S256&state=…&key_label=…&limit=…&expiration=…`. The key's label (the game's name), a credit limit (1 dollar by default) and an expiry (`30-days` by default) are filled in; the player can change both there.
2. OpenRouter sends the popup back to the callback page, [`web/openrouter-callback.html`](https://github.com/sirmmo/opencolumns/blob/main/web/openrouter-callback.html), on the game's own origin. It hands the `code` and `state` to the game, by `postMessage` to its opener (checked by origin) and by a `BroadcastChannel`, and closes. The game checks the `state`.
3. The game exchanges the code: `POST https://openrouter.ai/api/v1/auth/keys` with `{ code, code_verifier, code_challenge_method: "S256" }` gives `{ key }`. Codes are single-use and last ten minutes.

The popup keeps the game page and its state, and works inside Wavedash's and itch.io's frames. If the browser blocks the popup, the game saves and goes to OpenRouter itself, and finishes the sign-in when it comes back (`completeRedirect()`); only then does the verifier wait in `sessionStorage`, and never in a URL.

### Where the key lives

In the tab's memory, and nowhere else: never in `localStorage`, `sessionStorage`, IndexedDB or cookies, as OpenRouter asks. After a reload the player sees *Reconnect OpenRouter*, one click, since OpenRouter remembers their sign-in. *Disconnect* forgets the key; to cancel it for good, the player revokes it at [openrouter.ai/settings/keys](https://openrouter.ai/settings/keys). A key OpenRouter refuses (401) is dropped at once.

### Costs

The default model is `anthropic/claude-haiku-5.5`; a game lists others for a picker (`[relay] models`), and the player's choice is remembered (the model, not the key). Next to each the game shows about what a day of play costs, from OpenRouter's public price list (`GET /api/v1/models`, no key needed, cached for a day): a wire is about 3,000 tokens in and 7,000 out. Only models OpenRouter lists with structured output are offered.

### When it fails

Out of credit (402), rate limited (429), a bad key (401), a model that answers badly or too late: the player gets a short line ("Your OpenRouter key is out of credit: today's wire comes from the archive."), and the day's wire comes from the relay or the archive. The game never stops for the wire.

### In code

```js
import { createOpenRouter, PROBLEMS } from './vendor/opencolumns/src/openrouter.js';
import { createWire } from './vendor/opencolumns/src/wire.js';

const openrouter = createOpenRouter({ label: 'Column Inches', limit: 1, expiration: '30-days', title: 'Column Inches',
  callbackUrl: new URL('vendor/opencolumns/web/openrouter-callback.html', document.baseURI).href });
const wire = createWire({ engine, openrouter, relay: 'https://columninches.fantasymaps.org', onProblem: (p) => toast(PROBLEMS[p]) });

button.onclick = () => openrouter.connect({ beforeRedirect: save });   // on the player's click
wire.prefetch(st, seat);                                              // while the edition is laid out
const { stories, source } = await wire.liveFor(st, st.day + 1, seat);  // at most 3 s late
engine.nextDay(st, { live: stories });
```

The calls go straight from the browser to OpenRouter (it allows them from any origin): `POST /api/v1/chat/completions` with a strict `json_schema` response format, `provider: { require_parameters: true }` (only providers that honour it), and the headers `HTTP-Referer` (the page's origin) and `X-OpenRouter-Title` (the game's name). The tests play the whole flow against a mock of OpenRouter ([`relay/test/mock-upstream.mjs`](https://github.com/sirmmo/opencolumns/blob/main/relay/test/mock-upstream.mjs): the sign-in page, the key exchange, the models, the errors); a game can be pointed at it with `?openrouter=http://127.0.0.1:<port>`.

## What the model is asked

The same on every path (`src/generate.js`, shared by the browser and the relay):

- **The prompts** are built from the world: its country, axes, parties, reader groups, topics and placeholders, in the game's voice (`game.toml`'s `[relay]`: `intro`, `rules`, `endingIntro`, `endingRules`, `topicNotes`, `slantLabels`, `endingNotes`). The user prompt carries a compact state of the country (the government and its line, the owner and theirs, each group's position and mood, what is happening, recent headlines and events, topics used lately; in a regional game, the region the outlet is printed in). Column Inches' prompts are word for word those of its relay before the split.
- **The schema** is the game's story shape, as a strict JSON schema (types, enums, required fields, no extra properties); ranges are checked after. A model that refuses structured output is asked for JSON in the prompt instead.
- **Every answer is parsed and repaired** with the game's own rules: numbers clamped, text trimmed, unknown groups, parties, placeholders and real-world names (a list of real countries, cities, parties and leaders, which a world can extend) dropped, bad slants and stories removed. A wire with too few good stories is refused, never passed on.

Everything stays fictional, even-handed, non-defamatory and suitable for a general audience: the prompts say so, and the checks enforce what can be checked.

**Local stories.** A reporter's trip can bring back a story written live for its region: the same writer asks for "one local news story from each of these places" (one place for a one-outlet game's trip, every region for a game played online), with each story's place as a field of the schema; each is repaired like a wire story and gets the id `local-<day>-<region>` (`wire.scoop(st, seat, region)`, `wire.fetchLocal(state, regions)`, the relay's `POST /local`).

## The relay

Optional: a small Node 22 service (`relay/server.mjs`, the `openai` package) that holds the game's own key and writes the wire for players who have not connected theirs. It loads a game folder (`GAME_DIR`) for the world, the voice and the story rules.

- `POST /wire` takes the compact state and returns `{ stories: [...] }` in the game's story shape.
- `POST /local` takes the compact state and `regions` (names or ids) and returns `{ stories: [...] }`, one from each, with its `region`.
- `POST /ending` takes the game's summary and returns `{ title, paragraphs }`.
- `POST /store` and `GET /wire/<key>`: the story store (below).
- `GET /healthz`: the game, the model (none without a key), whether it has a key, the store, today's count of model calls, what it stored and served.

**Without a key** the relay runs as a store only: `/wire`, `/local` and `/ending` answer 503 (or from the cache of answers a key once filled), and the game uses the player's own key or the archive.

### The story store

For games played online (see [Multiplayer](multiplayer.html#the-live-wire-online)): a day's wires are too big for a room's command, so the host's browser puts them in the store and shares their key.

- `POST /store` takes `{ v: 1, world, day, wires: { <outlet>: [8-12 stories] }, local: { <region>: story } }`. Every story is checked against the world's story rules, as the archive's are (no conditions; the ids the game gives live stories: `live-<day>-<n>`, `local-<day>-<region>`); the document is rebuilt in one fixed shape, so the same stories always make the same text, and kept under the SHA-256 of that text. It answers `{ key, day }`.
- `GET /wire/<key>` gives the text back as it was stored (immutable, cacheable); the browser checks that its hash is the key.
- The same origins as the rest; its own rate limits per IP (`STORE_PER_IP` stores and `FETCH_PER_IP` fetches per window); a size limit (`STORE_BODY`); kept in memory (`STORE_MAX`) and on a volume (`STORE_DIR`), so a game can be rebuilt from its room's log after a restart. It never calls the model, and needs no key.

**Trust.** Only the game's origins may call it (exact origins, `https://*.domain` for subdomains, `http://localhost` and `http://127.0.0.1` on any port for tests); CORS answers echo only those. Each IP and the whole service have rate limits; answers are cached by a hash of the request, so the same state and seed reuse the answer. It never logs the key or players' requests; the key is read from the Docker secret file `/run/secrets/openrouter_key` (or `OPENROUTER_API_KEY`).

| Variable | Default | |
|---|---|---|
| `GAME_DIR` | `../game` | the game folder |
| `MODEL` | `anthropic/claude-haiku-5.5` | any OpenRouter model id |
| `OPENAI_BASE_URL` | `https://openrouter.ai/api/v1` | any OpenAI-compatible API |
| `RATE_PER_IP` / `RATE_WINDOW_MS` | 40 / 1 hour | requests per IP (a whole game is about 31) |
| `DAILY_CAP` | 400 | calls to the model per UTC day, for everyone |
| `UPSTREAM_TIMEOUT_MS` | 60000 | per call |
| `CACHE_DIR` / `CACHE_MAX` | none / 500 | answers cached by request hash, in memory and on a volume |
| `ALLOWED_ORIGINS` | `https://ingmmo.com`, Wavedash's and itch.io's subdomains, localhost | comma-separated |
| `STRUCTURED` | `auto` | `json_schema`, `prompt`, or `auto` (falls back if refused) |
| `MAX_BODY` | 16384 | bytes |
| `STORE_DIR` / `STORE_MAX` | none / 2000 | the story store: on a volume, and wires kept in memory |
| `STORE_BODY` | 393216 | bytes a stored wire may take |
| `STORE_PER_IP` / `FETCH_PER_IP` | 120 / 1200 | stores and fetches per IP per window |

A wire is about 3,000 tokens in and 6,000-8,000 out; multiply by the model's price to size `DAILY_CAP`.

**Deploying.** `relay/Dockerfile` builds from a folder that holds the engine as `opencolumns/` and the game as `game/`. A game can keep its own Dockerfile: Column Inches builds the engine's relay from `vendor/opencolumns` with its `game/`, and deploys it as a Docker Swarm stack behind Traefik (`deploy/stack.yml`, `tools/deploy-relay.sh`, host `columninches.fantasymaps.org`). As it ships it is a store only, with no secret; `deploy/stack.keyed.yml` on top adds the key (the secret `openrouter_key`).

```sh
sh tools/deploy-relay.sh                    # the store only
printf %s 'sk-or-v1-…' | docker secret create openrouter_key -
RELAY_KEYED=1 sh tools/deploy-relay.sh      # with the game's own key
curl https://columninches.fantasymaps.org/healthz
```
