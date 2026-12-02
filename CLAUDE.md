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
The plan is `docs/ROADMAP.md` (product direction, milestones, tasks in priority order). GitHub issues are not used.
1. Count open PRs whose head branch starts with `agent/`. If 3 or more, start no new task.
2. Next task: the first task in ROADMAP.md order that has no merged or open `agent/<task-id>-*` PR and whose `Depends` tasks are merged. Closed-unmerged PRs mean rejected: skip and report.
3. Work on exactly one task per run, on branch `agent/<task-id>-<slug>` (e.g. `agent/t1.3-invite-qr`) from the latest `main`.
4. Implement, run `node --test`, and for UI work check the page in a headless browser at 360x640 and 1280x800.
5. Open a PR (REST API) titled `T<id>: <task title>`, body: what changed, how to test (phone steps first), tests, follow-ups, anything left for Pavel.
6. Leave it for Pavel's review: no merging, no auto-merge. Do not edit ROADMAP.md in task PRs; plan changes go in a separate planning PR.
