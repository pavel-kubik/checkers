# Checkers P2P - agent notes

Serverless checkers: static page + one Cloudflare Worker (`src/worker.js`) that signs profiles. Read `README.md` for architecture.

## Rules for every change
- `public/index.html` must keep working from `file://` - no runtime CDN or network dependency. Vendor libraries into `public/vendor/` with their licence header.
- No npm runtime dependencies. `node --test` must pass; add tests for new logic.
- The inline crypto block in `index.html` must stay byte-compatible with `shared/crypto.js` (`test/client.test.mjs` checks parity). Same for any engine code moved to `shared/`.
- Never change the signing key, `wrangler.toml` bindings or the Cloudflare setup in a PR unless the issue asks for it. Deploys happen automatically on merge to `main` (Workers Builds) - never deploy by hand.
- Mobile-first UI: check 360 px width, 44 px touch targets, `prefers-reduced-motion`.
- Text style: short hyphens (-), never long dashes.
- Local check: `node scripts/dev-server.mjs` serves the site and `/api` on http://localhost:8788.

## Hourly agent workflow (scheduled task)
1. Count open PRs whose head branch starts with `agent/`. If 3 or more, stop without changes.
2. Candidate issues: open, label `agent-queue`, lowest number first. Skip an issue if an open `agent/` PR already references it, or if its body says `Depends on: #N` and #N is still open.
3. Work on exactly one issue per run, on branch `agent/<issue>-<slug>` from the latest `main`.
4. Implement, run `node --test`, and for UI work check the page in a headless browser at 360x640 and 1280x800.
5. Open a PR (REST API) titled like the issue, body: what changed, how it was tested, screenshots if UI, anything left for Pavel, and `Closes #<issue>`.
6. Leave it for Pavel's review: no merging, no auto-merge.
