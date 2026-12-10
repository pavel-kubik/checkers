# Checkers P2P

Serverless checkers: moves travel browser-to-browser over a WebRTC data channel, and a tiny Cloudflare Worker signs player profiles so online records can't be edited in localStorage.

- **Play:** 2 players on one device, vs computer (3 levels), or online peer-to-peer
- **Online:** *Play a random opponent* or *Play a friend* (5-letter room link) through a small matchmaking Durable Object; the game itself runs peer-to-peer. Swapping two codes by hand still works without any server (and is the only way from `file://`)
- **Profiles:** name, colour and local stats in the browser; on the hosted version also a server-signed online record
- **Offline:** `public/index.html` works straight from `file://` (no server features)
- **Install:** on the hosted page it is an installable web app (PWA) that keeps working offline

## How signed profiles work

First run needs no setup: the page generates a friendly name (e.g. *Swift Otter 42*), a colour and a country flag. The country comes from `GET /api/whoami` (Cloudflare's IP lookup, returns only the 2-letter code, nothing stored), else from the browser language region (`en-GB` -> GB), else no flag. Players change all three in the profile editor (*No flag* hides it).

1. Each browser generates an ECDSA P-256 **device key** (WebCrypto, private key non-extractable, kept in IndexedDB).
2. `POST /api/register` - the device proves it holds the key; the server returns a **cert**: `{id, pub, name, country?, stats, seq}` signed with the server key. Player id = hash of the first device public key (it stays the same when the profile moves to a new device). `POST /api/rename` changes the name and country together.
3. Peers exchange certs in the WebRTC `hello` and verify them against `GET /api/key`, so each sees the other's verified record.
4. At game end both peers build the same **result** `{gid, red:{id,seq}, white:{id,seq}, winner, plies, moves-hash}`, sign it with their device keys and swap signatures.
5. Each submits `POST /api/result` with its cert, the opponent's cert and both signatures. The server checks everything and returns the next cert (`seq + 1`).

A result names each player's exact `seq`, so it can advance a profile by one step only. With the optional `PROFILES` KV binding the server also rejects older certs (no rolling back to hide losses). Without KV the server is fully stateless.

### Signed moves and server replay (T5.1)
A loser who just leaves never signs step 4, so online games between two verified profiles are also signed move by move:
- At `start` both pages derive the same **game header** `{v:1, op:'game', gid, red:{id,seq}, white:{id,seq}, variant?}` from the two certs (`gameHeader` in `shared/replay.js`, inline copy in the `/*SIGNED*/` block of `index.html`). `hid` = SHA-256 of its canonical JSON.
- Every move goes out as `{t:'move', path, n, sig}`, `sig` = the mover's device signature over `{op:'move', game:hid, n, path}` (`n` = 0 for the first move). A resignation (also leaving a running game) carries `{n, sig}` over `{op:'resign', game:hid, n, side}`. The receiver verifies each signature with the opponent's cert key and keeps the signed list with the saved game (`checkers.resume.v1`, field `sg`).
- If the two-signature result does not complete within 20 s (or the opponent is already gone), the **winner** (red for a draw) sends `POST /api/replay` `{cert, opp, game, moves:[{path, sig}], resign?}`. The server checks every signature, replays the moves with `shared/engine.js` and accepts the result only when the game ended on the board (no legal move, or 40 moves each without progress) or by the signed resignation. The submitter's cert must be at the header's `seq` (one step per game, as with `/api/result`). With KV the opponent's stored cert gets the result as well (`seq + 1`), but only if it is still at the header's `seq` - so a game already counted through `/api/result` is never counted twice; the opponent's page picks the new cert up from `GET /api/profile` on its next start. Without KV only the submitter is updated.
- Older pages send unsigned moves; such games keep the two-signature path only. Moves received during a reconnect are not signed yet, so a resumed game can only be reported by replay if no move was missed.

### Elo rating per variant (T5.2)
- Every cert carries `rating: {<variant id>: <integer>}` next to `stats`; a variant not listed counts as 1200 and new profiles carry no `rating` (older pages ignore the field). Only results the server signs move a rating: `/api/result` and `/api/replay` add the Elo change (K = 32, `shared/elo.js`) for the game's variant (`english` when the result names none). Rename keeps the ratings.
- Both players' changes come from the same pre-game numbers: the opponent cert sent with a result must be at the `seq` the result or game header names (409 otherwise), and the replay path rates the opponent from its stored cert at that `seq`.
- Farming guard: with KV, `pair:<id>:<id>:<variant>` remembers each game of a pair for 24 h (2 day TTL, one KV write per new game). The 4th and later games of the same pair and variant within 24 h get half the gain, then a quarter, and so on; losses are never damped. Both submissions of one game see the same game number (the game id is stored). Without KV there is no damping.
- The page shows the Elo of the current variant next to each verified player in the game, the change in the "Result signed by server" line (e.g. `Elo 1216 (+16)`) and every rated variant in the profile.

### Profile transfer to a new device (T5.3)
- Profile editor -> *Move to another device* (hosted page with KV only). The old device signs `{op:'transfer', id, seq, exp}` (valid 10 minutes) with its device key and shows it as a QR of `<origin>/#xfer=<base64url JSON {req, sig}>`, plus *Copy link*.
- The new device opens the link (stock camera app), sees the profile's name and record and taps *Move here*. It sends `POST /api/transfer` `{req, sig, pub, ts, proof}`, `proof` = its own device signature over `{op:'claim', id, seq, pub, ts}`. The server checks the request against the **stored** cert (same `seq`, signed by its key, not expired) and issues a cert with the same id, name, country, stats and ratings for the new key (`seq + 1`, field `moved` = time of the move).
- The old key is retired: the request is bound to the stored `seq`, so it works once and not after a game was counted; `register` with the old key, `rename`, `result` and `replay` refuse any cert of that id whose key is not the stored one (an opponent can't count a game against the old key either). The old device notices it within a few seconds (or on its next start), drops its cert and device key and starts a new generated profile; its *This device* stats stay.
- The code is a bearer token until it expires or is used: whoever opens the link first gets the profile. Without KV the endpoint is 404.

## Reconnect and resume

Each device saves the running online game in `localStorage` (`checkers.resume.v1`: game id, its colour, host or guest, opponent name, move list; kept 6 hours). If the data channel drops mid-game, the game screen offers *Reconnect*: the original host makes a new invite, the guest answers as usual (also after a page reload, from the card on the *Play online* screen). Once connected the host sends `resume {gid, side, moves}`; the guest checks the game id and colours, agrees on the move list (the longer list wins when one extends the other, because a move sent but never received was still played) and replies `resumed {gid, moves}`, or `resumeNo` if it does not have that game. Both rebuild the position by replaying the list with the engine; the game id stays the same, so result signing works as before. Games paired by the server (*Play a random opponent* or a room link) reconnect through the server too: the saved game remembers `via`, and *Reconnect* opens `/api/match?a=rejoin&gid=<game id>&side=<1|-1>&host=<1|0>`. The first player back waits (up to 10 minutes, *Cancel* at any time); when the other player of the same game id and opposite colour arrives, the server pairs them with their old roles, relays the new offer and answer, and the resume exchange above runs unchanged. No codes to swap. From `file://` or without the server, *Reconnect* falls back to the code swap.

**Not covered yet:** sybil accounts (playing yourself from a second browser), and rage-quits (a loser who closes the tab never signs). See the plan doc.

## Quick match and room codes

`GET /api/match` is a WebSocket handled by one Durable Object instance (`MatchLobby` in `src/worker.js`, logic in `shared/match.js`). `?a=queue` joins the random-opponent queue, `?a=room` creates a room (5 letters from `ABCDEFGHJKMNPQRSTUVWXYZ`, single use, expires after 10 minutes), `?a=join&code=ABCDE` joins one (link `<origin>/#r=ABCDE`, any case). When two players are paired the server picks the colours at random and tells one of them to make the WebRTC offer; the socket relays the packed offer and answer (the same codes as the manual swap) and both clients close it once the data channel opens. Profiles, signed results and reconnect then work exactly as with the manual swap. Nothing is stored: queue and rooms live in the object's memory while sockets are open. Queue joins and room creations are limited to 30 per IP per 10 minutes (hashed key in `PROFILES` KV); joining a room is not limited. After 20 s in an empty queue the lobby says nobody is online and offers *Keep waiting*, *Invite a friend* or *Play the computer instead* - it never pretends a bot is a person. Without the `MATCH` binding (or from `file://`) the endpoint is 404 and the lobby points to the manual code swap. The local dev server runs the same `Matchmaker` over a minimal WebSocket implementation.

**Debug mode:** open the page with `?debug=1` (remembered on that device, `?debug=0` turns it off). Lobby failures then show the technical cause under the message - socket close code, server error, and for quick match the same request repeated as plain HTTP so the Worker's status shows (404 = no `MATCH` binding, 429 = rate limited) - and the lobby logs to the console with a `[checkers]` prefix. `checkersDebug.lobby()`, `.peer()`, `.saved()` and `.drop()` (closes the data channel to test Reconnect) are then available in the console.

## Install and offline (PWA)

On the hosted page `index.html` adds `manifest.webmanifest` (only on http/https, so `file://` stays clean) and registers `sw.js`. The service worker caches the app shell (the page, `vendor/*.js`, the manifest and icons) in a versioned cache `checkers-shell-v<N>` and answers same-origin GETs network-first, falling back to the cache when offline or when a page load takes over 3.5 s. A deploy therefore shows up on the next online load; `/api/*` is never cached. Bump `VERSION` in `sw.js` when the shell file list changes - activate deletes older caches. Auto update: an installed app can stay open or resume from the background on an old version, so the page fingerprints its own inline code (style and inline scripts), fetches the page with `cache: 'no-store'` about 4 s after start, when it comes back to the foreground, when it goes online and every 30 minutes (at most once a minute), and on a mismatch calls `registration.update()` and reloads at a safe moment - not in a game, an online lobby or an open dialog; it waits for the home or setup screen or for the app going to the background, then shows *Updated to the latest version*. Nothing to bump: any change to the page is a new version. The first 7 hex digits of that fingerprint are shown at the bottom of every screen except the game (*Version 6ec1871*; *local file* from `file://`), so you can see which version a phone runs. `_headers` sends `Cache-Control: no-cache` for `/`, `/index.html` and `sw.js`. The home screen offers *Install app* where the browser supports it (Chrome, Edge, Android) and Add to Home Screen steps on iPhone and iPad; *Not now* hides it for good on that device. Offline, games on one device and against the computer work; *Play* and *Play a friend* on the home screen say they need a connection and the online screen's buttons are disabled.

Icons in `public/icons/` are drawn by `node scripts/gen-icons.mjs` (no dependencies); edit the script and re-run it to change them.

## Analytics (privacy-friendly)

Only on the hosted page - from `file://` the page makes no analytics requests at all. No cookies, no profile ids, no IPs stored.

- **Cloudflare Web Analytics** (page views, countries, devices; cookieless). After boot the page calls `GET /api/config`; if the Worker has a beacon token it adds Cloudflare's `beacon.min.js` with that token, otherwise nothing is loaded. The token comes from the Worker secret `CF_BEACON_TOKEN` (dashboard -> Analytics and Logs -> Web Analytics -> Add a site -> `checkers.kubiklabs.eu` -> copy the token from the JS snippet), added with `npx wrangler secret put CF_BEACON_TOKEN` or in the dashboard. A secret, not a plain variable, because Workers Builds deploys replace plain variables; the token itself is public.
- **Game counters**: the page sends `POST /api/count?e=<event>` (`navigator.sendBeacon`, skipped offline) and the server adds 1 to that event's counter for the current UTC day. Events: `game_local`, `game_ai` (each new game on one device or against the computer, including New game and Rematch), `game_online` (each online game, counted once by the host), `online_ok` (a data channel opened from the lobby, counted on each device), `online_fail` (the lobby gave up: devices could not reach each other, no reply after connecting, no WebRTC, or matchmaking unavailable - not "nobody answered" or Cancel). Unknown events are ignored.
- **Reading them**: `GET /api/stats?days=30` (1-90) returns `{days:[{date, counts}], totals}`, newest day first. For example `curl https://checkers.kubiklabs.eu/api/stats?days=7`.
- **Storage**: the `MatchLobby` Durable Object class runs a second instance named `stats` (logic in `shared/stats.js`) that keeps one row per day in its SQLite storage and drops days older than 90. Durable Objects rather than KV because KV allows only 1,000 writes a day on the Free plan; Durable Objects allow 100,000 rows written a day. A per-IP limit (60 events per 10 minutes) is kept in memory only. Without the `MATCH` binding `/api/count` and `/api/stats` answer 404 and the page carries on.

## Rule variants
The engine lives in `shared/engine.js` (the `/*ENGINE*/` block; `public/index.html` carries a byte-identical inline copy so `file://` works, checked by `test/engine.test.mjs`). Every engine function takes a variant definition, English checkers by default:

| Field | English | Meaning |
|---|---|---|
| `size` | 8 | board width (8 or 10) |
| `rows` | 3 | rows of men per side |
| `flyingKings` | false | kings move and capture along a whole diagonal (and must land where they can capture again) |
| `menBack` | false | men may also capture backwards |
| `maxCapture` | false | a capture must take the most pieces possible (`'italian'` and `'spanish'` add their tie-breaks) |
| `crown` | `stop` | a man reaching the far row mid-capture: `stop` ends the move, `continue` crowns it and it keeps capturing as a king, `pass` keeps capturing as a man (crowned only if it ends there) |
| `first` | 1 | side that moves first (1 = red / bottom, -1 = white) |
| `mirror` | - | optional: the board is turned so the bottom-right square is dark (pieces, numbering and rendering follow) |
| `kingSafe` | - | optional: men may not capture kings |
| `kingFirst` | - | optional: when a king can capture, the capture must be made with a king |
| `orth` | - | optional: Turkish board - every square is played, men move and capture forwards or sideways, kings like rooks, captured pieces leave at once, kings may not reverse between captures, squares named a1-h8 |

`VARIANTS` holds `english`, `russian` (Russian draughts: white first, men capture backwards, flying kings, free choice of capture, crowned mid-capture keeps capturing as a king), `brazilian` (Brazilian draughts: the international rules on 8x8 - white first, men capture backwards, flying kings, the capture taking the most pieces is mandatory with kings counting as one, a man that only passes the far row mid-capture stays a man), `international` (International draughts, FMJD: the same rules on a 10x10 board with 20 men each) and `pool` (Pool checkers, APCA: red first, men capture backwards, flying kings, any capture sequence may be chosen, a man that only passes the far row mid-capture stays a man; never pre-selected from the locale because US players mostly play English checkers), `italian` (Italian draughts, FID: the board turned so the bottom-right square is dark, white first, men capture forwards only and never take kings, kings move one square, the most pieces must be taken, then with a king, then the most kings, then the king met first - `maxCapture: 'italian'`; a man crowned mid-capture stops), `spanish` (Spanish draughts: the same turned board, white first, men move and capture forwards only, flying kings, the most pieces must be taken, then the most kings - `maxCapture: 'spanish'`; a man crowned mid-capture stops) and `czech` (Czech draughts / česká dáma: white first, men move and capture forwards only, flying kings, free choice of capture except that a king must capture when it can - `kingFirst`; a man crowned mid-capture stops) and `turkish` (Turkish draughts / dama: 16 men each on the second and third rows of all 64 squares, white first, orthogonal moves - `orth`, maximum capture, a man only passing the far row mid-capture is not crowned) and `filipino` (Filipino dama: the Brazilian rules on the turned board - `mirror`, double corner on the left - white first, men capture backwards, flying kings, maximum capture with equal lines a free choice, a man crowned mid-capture goes on as a king - `crown: 'continue'`; `fil`, `tl`, `ceb` or `-PH` pick it). On boards larger than 8x8 and on the orthogonal Turkish board the computer deepens its search step by step within a node budget (`AI_NODES`), so it answers in about a second on a phone. Players pick the rules from the *Rules* card (home offline box, computer setup, online screen); the choice is saved as `checkers.variant`, and with nothing saved it is pre-selected from the browser locale (`VAR_LOCALES` in the `/*VARPICK*/` block, e.g. `ru`, `uk`, `kk` or a region like `-BY` pick Russian draughts, `pt` or `-BR` / `-PT` pick Brazilian draughts, `nl`, `fr` or a region like `-BE` / `-SN` pick International draughts, `it` or `-IT` / `-SM` pick Italian draughts, `es`, `ca`, `gl`, `eu` or a Spanish-speaking region like `-ES` / `-MX` / `-AR` pick Spanish draughts). Quick match sends the variant (`/api/match?a=queue&v=russian`, missing = English) and only pairs players with the same rules; in rooms and code swaps the host's rules apply. A game that is not English shows *Rules: <name>* under the board. Online the host picks the variant and sends it in `start` (`{t:'start', side, gid, variant}`); a guest that does not know the id stops with "reload to update". Reconnect and resume agree on the variant as well. Signed results carry `variant` for every variant except English, so English results stay identical to older pages; `/api/result` rejects unknown ids.

## Languages
All UI text lives in one table, `STR` in the `/*I18N*/` block of `public/index.html` (English first, then Spanish). The page picks the language saved on this device, else the first browser language it knows (`es-MX` -> Spanish), else English; the globe button in the header (every screen, also mid-game) opens the *Language* sheet; the choice applies at once and is saved as `checkers.lang`. Flags only ever show a player's country. Static markup carries `data-i18n` / `data-i18n-aria` / `data-i18n-ph` keys, script text goes through `t('key', {placeholders})`.

To add a language: copy the `en` table under a new code, translate every value (keep the `{placeholders}`), add the code to `LANGS`. `node --test` (test/i18n.test.mjs) fails on missing keys or placeholders. Game-end reasons and history entries are written in the language active at that moment.

## Run locally

```sh
node scripts/dev-server.mjs     # http://localhost:8788 - serves public/ + /api with an in-memory KV
node --test                     # engine, crypto and API tests
node scripts/e2e-online.mjs     # two real browsers play online (needs Playwright, see below)
```

No dependencies are needed for the first two. `scripts/e2e-online.mjs` starts the dev server on port 8790 and drives two Chromium browsers through quick match over real WebRTC. One browser delays every data channel send by 600 ms, because on loopback messages always arrive before a connection closes. It checks that a resign or leave reaches the opponent and that the resigner's status line is right. It needs Playwright with Chromium (`npm i --no-save playwright && npx playwright install chromium`); CI runs it in the `e2e` job. `npx wrangler dev` also works if you prefer the real runtime (put the key in `.dev.vars`).

## Deployment

Live at **https://checkers.kubiklabs.eu** (also `checkers.kup-584.workers.dev`).

Deploys run only through **Cloudflare Workers Builds**: every push to `main` builds and deploys the `checkers` Worker with `npx wrangler deploy`, using `wrangler.toml`. Pushes to other branches run `npx wrangler preview`, which creates a Worker Preview per branch with its own workers.dev URL (posted on the PR) and the preview KV namespace from the `previews` block in `wrangler.toml`; production is untouched. Previews get secrets from the Previews base config, not from production. GitHub Actions only runs the tests.

- `/api/*` runs `src/worker.js`; everything else is served from `public/`
- Android app (T6.1): `/.well-known/assetlinks.json` is answered by the Worker (`shared/assetlinks.js`) from the secret `ANDROID_CERT_SHA256` (SHA-256 certificate fingerprints, comma separated: the upload key and the Play App Signing key); 404 until it is set. Build steps in [android/README.md](android/README.md)
- iOS app (T6.2): Capacitor wrapper with an offline copy of `public/` (no Worker changes); it needs a new App Store release for every update. Build steps in [ios/README.md](ios/README.md)
- KV `CHECKERS_PROFILES` is bound as `PROFILES`
- Durable Object `MatchLobby` (SQLite-backed class, migration `v1`) is bound as `MATCH` for quick match and rooms (instance `lobby`) and the usage counters (instance `stats`)
- Optional Web Analytics: the secret `CF_BEACON_TOKEN` turns on the Cloudflare Web Analytics beacon (see Analytics)
- Optional relay: with the secrets `TURN_KEY_ID` and `TURN_KEY_API_TOKEN` (a Cloudflare Realtime TURN key, dashboard -> Realtime -> TURN) `GET /api/turn` returns short-lived TURN credentials (6 h) and the page adds them to its ICE servers. Rate limit: 20 requests per IP per 10 minutes, counted in `PROFILES` KV under a hashed key. Without the secrets the endpoint is 404 and clients stay STUN-only. **Relay-only privacy mode** (T5.5): *Hide my IP address* on the *Play online* screen (saved per device as `checkers.relayOnly`) builds every peer connection with `iceTransportPolicy: 'relay'` and only the TURN servers, so the opponent sees the relay's address, never the player's. If no relay is available (no TURN secrets, `/api/turn` failing, or `file://`) the lobby stops with an explanation instead of connecting directly. Add them with `npx wrangler secret put TURN_KEY_ID` and `npx wrangler secret put TURN_KEY_API_TOKEN`, or in the dashboard (Worker -> Settings -> Variables and Secrets)
- The secret `PROFILE_SIGNING_JWK` was generated inside Cloudflare and is kept across deploys; its key id is `PROFILE_KID` (default `k1`). To change it see *Rotating the server key* below - never just replace the secret, that invalidates every existing profile.

### Rotating the server key (T5.4)
The Worker accepts one **previous key** next to the signing key: `PROFILE_PREV_JWK` (its JWK; the public part `{kty, crv, x, y}` is enough, so a key generated inside Cloudflare can be rotated too) and `PROFILE_PREV_KID` (its key id; ignored when equal to `PROFILE_KID`). During that grace period:
- `GET /api/key` returns `{kid, pub, kv, prev: {kid, pub}}`, and pages and the server accept certs signed with either key. Only the current key signs.
- Every cert the server issues is signed with the current key. On start a page whose cert has another key id posts it to `POST /api/refresh {cert}` and stores the re-signed copy (same record and `seq`, new `kid` and `iat`). With KV the server returns the stored cert, re-signed if needed (also from `register` with the same device key), so a profile keeps its record even when it was not opened during the grace period. Without KV the cert must still verify, so old-key certs not refreshed in time start over.
- Older pages (before T5.4) verify only the current key, so an opponent's not-yet-refreshed cert shows as unverified to them until it is refreshed.

Steps (production; the Previews base config has its own key and can be rotated the same way with `npx wrangler preview base-config secret ...`):
1. `node scripts/rotate-key.mjs https://checkers.kubiklabs.eu > rotate.json` - reads the current key id and public key from `/api/key` and writes the four secrets: a new `PROFILE_SIGNING_JWK`, `PROFILE_KID` = next id (`k1` -> `k2`), `PROFILE_PREV_JWK` = the current public key, `PROFILE_PREV_KID` = the current id. It refuses while a previous key is still set.
2. `npx wrangler secret bulk rotate.json && rm rotate.json` - one upload, so the Worker switches to all four at once (setting them one by one would briefly sign with a mismatched key id).
3. Check: `curl https://checkers.kubiklabs.eu/api/key` shows the new `kid` and `prev.kid` = the old one; open the app - the profile chip keeps its record.
4. Grace period: at least 30 days (players who return later still keep their record with KV). Then end it: `npx wrangler secret delete PROFILE_PREV_JWK` and `npx wrangler secret delete PROFILE_PREV_KID`.

If the old key leaked, skip the grace period (delete the previous key right after step 2): forged old-key certs are then refused, and with KV every real profile is still restored from its stored cert.

## Roadmap

See [docs/ROADMAP.md](docs/ROADMAP.md). An hourly agent works through it and opens PRs for review.

## Layout

```
public/index.html          the whole game (engine, UI, WebRTC, client crypto)
public/_headers            security headers for static assets (sw.js and the manifest are no-cache)
public/manifest.webmanifest  PWA manifest
public/sw.js               service worker: versioned app-shell cache, network-first
public/icons/              app icons (generated by scripts/gen-icons.mjs)
public/vendor/qr.js        QR code encoder (byte mode, versions 1-40) for the invite link
public/vendor/qr-scan.js   QR code decoder for the in-app answer scanner (fallback when BarcodeDetector is missing)
src/worker.js              Worker entry - /api/match to the matchmaking Durable Object, /api/* to the signing service, rest to assets
shared/assetlinks.js       Digital Asset Links for the Android app (T6.1)
android/                   Trusted Web Activity config (twa-manifest.json) and build steps, Bubblewrap (T6.1)
ios/                       Capacitor config and build steps for the iOS app, offline bundle of public/ (T6.2)
scripts/ios-bundle.mjs     copies public/ to ios/www, writes the App Store icon, patches Info.plist (T6.2)
shared/stats.js            daily usage counters and /api/count, /api/stats, /api/config (T3.2)
shared/match.js            matchmaking queue, room codes and rate limit (Durable Object logic)
shared/server.js           profile signing service (register, rename, result, replay, transfer, refresh) + TURN credentials
shared/replay.js           signed moves: game header, move and resignation objects, engine replay (T5.1)
shared/elo.js              Elo per variant and the per-pair farming guard (T5.2)
shared/crypto.js           canonical JSON + ECDSA helpers (inline copy in index.html)
shared/engine.js           move generation, rules per variant and the computer player (inline copy in index.html)
scripts/dev-server.mjs     zero-dependency local server
scripts/gen-key.mjs        server key generator
scripts/rotate-key.mjs     server key rotation: prints the four secrets for `wrangler secret bulk` (T5.4)
scripts/gen-icons.mjs      app icon generator (PNG, zero dependencies)
scripts/e2e-online.mjs     two-browser online test (resign / leave over a slow channel, signed-move replay), needs Playwright
test/                      node --test suites
```

## Limits

- Without the TURN secrets (below) players behind symmetric NAT can't connect; from `file://` the game is always STUN-only.
- The host's invite is a QR code of the invite link (`public/vendor/qr.js`, a small dependency-free encoder), a link to share or copy, or a code to paste. With quick match or a room link no answer has to go back; with the manual swap the guest's answer goes back by QR scan or copy and paste.
- Server key rotation keeps one previous key at a time; rotate again only after the grace period ended.

## Store listing kit

`store/` holds the store texts (`listing.json`, English and Spanish), the feature graphic source and the suggested console answers; `node scripts/store-screenshots.mjs` renders phone and tablet screenshots for Google Play and the App Store with Playwright (see `store/README.md`). The privacy policy is `public/privacy.html`, linked at the bottom of every screen.
