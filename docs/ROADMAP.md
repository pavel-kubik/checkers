# Checkers roadmap

Source of truth for the hourly agent (`checkers-hourly-pr`). Pavel edits this file to change direction; the agent never needs to ask.

## Product direction (decided 2026-12-02)
| Topic | Decision |
|---|---|
| Goal | A store app product for a **worldwide** audience |
| Platforms | Web first (installable PWA); App Store / Google Play wrappers in a later milestone |
| Language and rules | English UI and English checkers stay the default; add rule variants with the countries that play them |
| Monetization | Undecided - research task M2.1 prepares options with expected results and acquisition costs |
| Already live | https://checkers.kubiklabs.eu - every merge to `main` deploys (Workers Builds) |

## How the agent uses this file
- Tasks are worked **in the order listed** (milestone order = business priority). Take the first task that is not merged, has no open PR, and whose `Depends` tasks are all merged. A task waiting on an unmerged dependency is skipped, so later independent tasks can proceed while Pavel reviews.
- Status is not written here. A task is **in review** when an open PR's branch is `agent/<task-id>-<slug>` (e.g. `agent/t1.3-invite-qr`), **done** when such a PR is merged, **rejected** when closed unmerged (skip it and mention it in every report until Pavel edits this file).
- A task too big for one PR may be split: finish a coherent first part, list the rest under "Follow-ups" in the PR body.
- When every task is done or blocked, open one planning PR that adds the next milestone to this file, based on this file's direction and the follow-ups in merged PRs.

---

## M1 - Easy online play and a clean app flow (Pavel's priority)
Business value: the first-run experience and inviting a friend decide whether anyone plays a second game.

### T1.1 Home -> setup -> game flow
Depends: -
- Home screen with three large choices: *2 players on this device*, *Play the computer*, *Play online*, plus the profile chip. No tab strip.
- Setup per type (computer: difficulty and colour; online: Host / Join with the existing WebRTC code), then the game screen.
- Hash routes (`#home`, `#setup-ai`, `#setup-online`, `#game`) so the phone back button works; `#join=...` links still open the join screen. Leaving a running game asks for confirmation in an in-page dialog.

### T1.2 Clean game screen and game-over dialog
Depends: T1.1
- Board as large as the viewport allows; slim player bars (name, verified badge, pieces, turn); one menu button (Undo, Resign, New game, Home); move list behind a toggle.
- Portrait: bars above and below the board; landscape: side by side. Short move animation (respects `prefers-reduced-motion`).
- Game over: overlay with the result, the signed-result status for online games, *Rematch* and *Home*.

### T1.3 Invite as a QR code
Depends: T1.1
- Host screen shows a QR code of the invite link (`<origin>/#join=<code>`); scanning with a stock phone camera opens the join screen with the code filled in.
- Small QR encoder implemented or vendored in `public/vendor/` (byte mode, auto version, EC level L or M), with unit tests against known vectors. Keep *Copy link*, add *Share* via `navigator.share`.

### T1.4 Answer back by QR and in-app scanner
Depends: T1.3
- Guest's answer shown as a QR; host taps *Scan answer*: camera via `getUserMedia`, decode with `BarcodeDetector` or a vendored decoder (e.g. jsQR, Apache-2.0). Paste stays as fallback; camera stops when leaving.

### T1.5 Online lobby states
Depends: T1.1
- Visible steps *Invite -> Waiting for answer -> Connecting -> Connected*, Cancel at every step, timeouts with Retry, a plain-language NAT failure message, opponent name and verified record shown before the game starts.

### T1.6 Instant profile on first run (decided 2026-12-08)
Depends: -
- No profile dialog on first launch: the app opens straight on the home screen with a generated profile - a random friendly name (adjective + animal + 2 digits, e.g. *Swift Otter 42*, English word lists in the page), a random colour from the existing palette, and a country.
- Country: on the hosted page from Cloudflare's IP lookup (`request.cf.country`, e.g. via `GET /api/whoami` returning only the 2-letter code, no IP); no browser location permission. From `file://` or when the call fails, fall back to the region of `navigator.language`, else none. Never stored on the server beyond what the profile already holds.
- Country shown as a flag (regional-indicator emoji, no image assets) next to the name in the profile chip, the lobby opponent line and the player bars; included in `hello` and the signed cert like the name.
- The profile chip still opens the editor: name, colour and country (searchable list plus *No flag* so players can hide it). Existing profiles keep their name and colour; they get a country only if they have none.
- Tests for the name generator, the country fallback chain and the flag conversion.

### T1.7 Quick match and room codes (decided 2026-12-08)
Depends: T1.5, T1.6
- *Play online* offers *Play a random opponent* first, then *Play a friend*; the current manual code / QR exchange stays as the fallback (and the only way from `file://`).
- One Durable Object (SQLite-backed) in the existing Worker: a matchmaking queue over WebSocket (`/api/match`). Two waiting players are paired, colours assigned by the server, and the WebRTC offer / answer relayed through the socket; then the game runs peer-to-peer as today (profiles, signed results and reconnect unchanged). Socket closes after connecting.
- *Play a friend*: the same Durable Object hands out a 5-letter room code and link (`<origin>/#r=CODE`, upper case, no ambiguous letters, expires after 10 minutes); opening the link joins the room and connects with no answer to send back. The invite QR shows this short link.
- Empty queue: after about 20 s say "No one is online right now" with *Keep waiting*, *Invite a friend* and *Play the computer meanwhile*. Never present a bot as a human. Cancel at every step.
- Per-IP rate limit on queue joins and room creation (KV, like `/api/turn`).
- This task may add the Durable Object binding and its migration to `wrangler.toml` (the only Cloudflare change allowed); the PR states the Free plan limits that apply, any Worker Preview limitation, and anything Pavel must do. Tests: pairing, room codes, expiry, rate limit, with a fake socket in `node --test`.
- Follow-up (not in this task): relay moves through the server when peer-to-peer fails, as groundwork for T5.1.

### T1.8 Language switch on every screen (decided 2026-12-08)
Depends: -
- Problem: the language can only be changed in the profile editor, next to the country flag, and the profile chip is hidden during a game - so there is no way to switch mid-game, and language looks like a profile setting tied to the flag.
- One language button in the header, in the same place on every screen (home, setup, online lobby, game): right side, just left of the profile chip (or of the game menu button in a game). It shows a globe icon plus the current language code in capitals (`EN`, `ES`, `PT`...), never a flag: flags mean a player's country only. 44 px touch target; its `aria-label` is the word *Language* in the current language plus the language name (e.g. "Idioma: Español").
- Tapping it opens a *Language* sheet styled like the game menu sheet: every language under its own name (`LANGS`, with `lang` attributes), the current one ticked, a *Close* button. Picking one applies at once on the current screen (title, board status, player bars, open lobby, game-over dialog) without a reload, keeps the running game, timers and connection untouched, and is remembered on this device (`checkers.lang`, as today).
- Remove the *Language* select from the profile editor, so the profile is only name, colour and country (flag). The editor keeps no language setting; first-run detection from the browser language stays.
- Header fit at 360 px: back arrow + title + globe + chip or menu must not overlap; the title truncates with an ellipsis first, the generated name in the chip second. Check every screen at 360x640 in all 12 languages and at 1280x800.
- Tests: the sheet lists every language in `LANGS` once; picking a language during a running local, computer and online game keeps the position, turn and move list; the header button label follows the language; the profile form has no language field. No new UI strings needed: the sheet title and button label reuse `prof.lang` (rename the key to `lang.ttl` if that reads better; every language keeps it).

## M2 - Business decision and worldwide reach
Business value: know how the app can earn before investing in stores; make connections work for players everywhere.

### T2.1 Monetization options report
Depends: -
- Deliverable: `docs/monetization.md` (no code). 3-5 options suited to a worldwide casual board game (e.g. ads between games, one-time premium unlock, cosmetic packs, subscription for online features, donations).
- For each: how it works in this app, expected revenue per 1,000 monthly active players with stated assumptions and public benchmark sources (eCPM by region, conversion rates), implementation and store-fee costs (note the Apple Small Business Program 15% rate: https://developer.apple.com/app-store/small-business-program/), effect on retention and reviews.
- Acquisition: cost to bring new players per channel (app store ads, social ads by region, ASO/SEO, word of mouth via invites) with ranges and sources; a break-even table per option.
- End with a recommendation and the experiments to run first. Cite every number.

### T2.2 Relay (TURN) credentials from the Worker
Depends: -
- `GET /api/turn` mints short-lived Cloudflare Realtime TURN credentials from `TURN_KEY_ID` / `TURN_KEY_API_TOKEN`; without those secrets it returns 404 and the client stays STUN-only. Simple per-IP rate limit in KV. PR lists the secrets Pavel must add.

### T2.3 Reconnect and resume
Depends: T1.5
- If the data channel drops mid-game, both sides keep the position; offer *Reconnect* (new code exchange) and resume from the agreed move list instead of starting over.

## M3 - Installable, measurable web app
Business value: home-screen install is the step before store wrappers; metrics tell which milestone pays off.

### T3.1 PWA: install and offline
Depends: T1.1
- Manifest, icons generated in the repo, service worker caching the app shell with a versioned cache; local and computer games work offline; online mode says it needs a connection.

### T3.2 Privacy-friendly analytics
Depends: -
- Cloudflare Web Analytics beacon loaded only on the hosted origin (never on `file://`), plus a few custom counters through the Worker (games started per mode, online connections succeeded / failed). No cookies, no personal data; documented in README.

### T3.3 Localisation framework
Depends: T1.1
- All UI strings in one table with English as default; browser-language detection with a manual switch. Ship English plus one more language to prove it (choose the largest market from T2.1 if merged, otherwise Spanish).

### More languages where checkers is played (decided 2026-12-08)
Each task adds one language to the T3.3 string table, in the order below (largest market first, matching the M4 variant countries). Per task: every key translated with the same placeholders (`test/i18n.test.mjs` must pass), browser-language detection for its locales, the language in the profile switch, a 360 px check of every screen for overflow, and a note in the PR asking for a native speaker review. No rule changes: the variants come in M4.

### T3.4 Portuguese (Brazil) - Brazil, Portugal, Angola, Mozambique
Depends: T3.3
- Brazilian wording (`pt-BR`), also used for `pt-PT`.

### T3.5 Russian - Russia, CIS
Depends: T3.3
- Plural forms (1 / 2-4 / 5+) for move and piece counts: extend `t()` with a plural helper and test it.

### T3.6 French - France, Belgium, West Africa, Canada
Depends: T3.3

### T3.7 Turkish - Turkey
Depends: T3.3

### T3.8 Ukrainian - Ukraine
Depends: T3.5
- Reuses the plural helper from T3.5.

### T3.9 Italian - Italy
Depends: T3.3

### T3.10 Dutch - Netherlands, Belgium, Suriname
Depends: T3.3

### T3.11 Polish - Poland
Depends: T3.5

### T3.12 Czech - Czechia, Slovakia
Depends: T3.5

### T3.13 Filipino (Tagalog) - Philippines
Depends: T3.3
- English stays a full option there (it is an official language); detect `fil` and `tl`.

## M4 - Rule variants by country
Business value: players worldwide expect their local rules; each variant opens a market. English checkers stays the default; setup offers the variant with the countries that play it, pre-selected from the browser locale.

### T4.1 Variant engine
Depends: -
- Engine configured by a variant definition (board size, flying kings, men capturing backwards, mandatory maximum capture, promotion during a capture, first move colour). Move the engine to `shared/engine.js` with an inline copy and a parity test like `shared/crypto.js`. English checkers behaviour unchanged (existing tests pass). Online peers agree on the variant in `start`; signed results record it.

### T4.2 Russian draughts (shashki) - Russia, CIS
Depends: T4.1

### T4.3 Brazilian draughts - Brazil, Portugal
Depends: T4.1

### T4.4 International draughts 10x10 - Netherlands, France, Belgium, West Africa
Depends: T4.1
- Needs a 10x10 board in the UI and AI tuned for the larger board.

### T4.5 Pool checkers - USA (Southern states)
Depends: T4.1

### T4.6 Italian draughts - Italy
Depends: T4.1

### T4.7 Spanish draughts - Spain, Latin America
Depends: T4.1

### T4.8 Czech draughts (dáma) - Czechia, Slovakia
Depends: T4.1

### T4.9 Turkish draughts (dama) - Turkey, Middle East
Depends: T4.1
- Orthogonal movement; needs its own board rendering of pieces on all squares.

### T4.10 Filipino dama - Philippines
Depends: T4.1

Each variant task: rules from an authoritative federation source cited in the PR, engine tests for its distinctive captures and promotion, a variant card in setup (name, countries, 2-line rules summary).

## M5 - Fair competitive play
Business value: rankings drive retention for online players.

### T5.1 Signed moves and server replay
Depends: T4.1
- Each move signed by its mover; at game end either player can submit the move list and the server replays it with `shared/engine.js` (so a quitter's loss still counts). The two-signature path keeps working.

### T5.2 Elo rating per variant
Depends: T5.1
- Rating (start 1200, K=32) in the signed cert, per variant; damped gains against the same opponent after 3 games in 24 h (KV).

### T5.3 Profile transfer to a new device
Depends: -
- Old device shows a QR with a signed transfer request; the server issues a cert for the new key with the same id and stats and retires the old key.

### T5.4 Signing key rotation with grace period
Depends: -
- `PROFILE_PREV_JWK` / `PROFILE_PREV_KID` accepted and certs re-signed on next use; rotation steps in README.

### T5.5 Relay-only privacy mode
Depends: T2.2
- Optional setting forcing `iceTransportPolicy: 'relay'` so opponents don't see each other's IP.

## M6 - Store release
Business value: store presence for discovery and installs. Starts after M3; monetization model from T2.1 must be decided by Pavel first (he edits this file).

### T6.1 Android app (Trusted Web Activity)
Depends: T3.1
- Bubblewrap/TWA project in `android/`, app id `eu.kubiklabs.checkers`, Digital Asset Links file served by the Worker, build instructions; no signing keys in the repo.

### T6.2 iOS app (Capacitor wrapper)
Depends: T3.1
- Capacitor project in `ios/` with the same app id, offline bundle of `public/`, build instructions. Note in the PR: enrol in the Apple Small Business Program before the first paid feature.

### T6.3 Store listing kit
Depends: T6.1
- Privacy policy page, store descriptions in English (and the T3.3 language), screenshot generator script (Playwright) for phone and tablet sizes, feature graphic.

## Later (moved 2026-12-08)
Tasks Pavel moved out of the current order. The agent takes them only after every task above is done (they still keep their ids).

### T3.14 Arabic - Middle East, North Africa
Depends: T3.3
- Right-to-left layout (`dir="rtl"`, mirrored bars and back arrow; the board itself is not mirrored), checked at 360 px.
