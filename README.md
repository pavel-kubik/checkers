# Checkers P2P

Serverless checkers: moves travel browser-to-browser over a WebRTC data channel, and a tiny Cloudflare Worker signs player profiles so online records can't be edited in localStorage.

- **Play:** 2 players on one device, vs computer (3 levels), or online peer-to-peer
- **Online:** host and guest swap two codes (or an invite link) - no signalling server
- **Profiles:** name, colour and local stats in the browser; on the hosted version also a server-signed online record
- **Offline:** `public/index.html` works straight from `file://` (no server features)

## How signed profiles work

1. Each browser generates an ECDSA P-256 **device key** (WebCrypto, private key non-extractable, kept in IndexedDB).
2. `POST /api/register` - the device proves it holds the key; the server returns a **cert**: `{id, pub, name, stats, seq}` signed with the server key. Player id = hash of the device public key.
3. Peers exchange certs in the WebRTC `hello` and verify them against `GET /api/key`, so each sees the other's verified record.
4. At game end both peers build the same **result** `{gid, red:{id,seq}, white:{id,seq}, winner, plies, moves-hash}`, sign it with their device keys and swap signatures.
5. Each submits `POST /api/result` with its cert, the opponent's cert and both signatures. The server checks everything and returns the next cert (`seq + 1`).

A result names each player's exact `seq`, so it can advance a profile by one step only. With the optional `PROFILES` KV binding the server also rejects older certs (no rolling back to hide losses). Without KV the server is fully stateless.

**Not covered yet:** sybil accounts (playing yourself from a second browser), and rage-quits (a loser who closes the tab never signs). See the plan doc.

## Run locally

```sh
node scripts/dev-server.mjs     # http://localhost:8788 - serves public/ + /api with an in-memory KV
node --test                     # engine, crypto and API tests
```

No dependencies are needed for either. `npx wrangler dev` also works if you prefer the real runtime (put the key in `.dev.vars`).

## Deploy to Cloudflare Workers

The app is one Worker with static assets (`wrangler.toml`): `/api/*` runs `src/worker.js`, everything else is served from `public/`. The KV namespaces `CHECKERS_PROFILES` (production) and `CHECKERS_PROFILES_preview` already exist and are bound as `PROFILES`.

**Option A - Workers Builds (Git integration, no tokens):**

1. Cloudflare dashboard -> Workers & Pages -> Create -> *Import a repository* -> pick this repo. Deploy command: `npx wrangler deploy`, no build command.
2. Worker -> Settings -> Variables and Secrets -> add secret `PROFILE_SIGNING_JWK` with the output of `node scripts/gen-key.mjs --raw`.
3. Optional: Settings -> Domains & Routes -> custom domain, e.g. `checkers.kubiklabs.eu`.

**Option B - GitHub Actions (`.github/workflows/deploy.yml`):**

1. Repo secrets: `CLOUDFLARE_API_TOKEN` (template *Edit Cloudflare Workers*), `CLOUDFLARE_ACCOUNT_ID`.
2. Repo variable: `CF_DEPLOY_ENABLED=true` (deploy is skipped until it's set; tests always run).
3. Set the signing key once: `node scripts/gen-key.mjs --raw | npx wrangler secret put PROFILE_SIGNING_JWK`.

Use one option, not both.

## Layout

```
public/index.html          the whole game (engine, UI, WebRTC, client crypto)
public/_headers            security headers for static assets
src/worker.js              Worker entry - /api/* to the signing service, rest to assets
shared/server.js           profile signing service (register, rename, result)
shared/crypto.js           canonical JSON + ECDSA helpers (inline copy in index.html)
scripts/dev-server.mjs     zero-dependency local server
scripts/gen-key.mjs        server key generator
test/                      node --test suites
```

## Limits

- No TURN server: players behind symmetric NAT can't connect. Add TURN credentials (e.g. Cloudflare Realtime TURN) to `ICE` in `index.html`.
- Codes are pasted by hand; a QR code or a Durable Object signalling room would remove that step.
- Server key rotation: bump `PROFILE_KID` and re-issue certs (not automated yet).
