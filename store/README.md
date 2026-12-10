# Store listing kit (T6.3)

Everything needed to fill in the Google Play and App Store listings. Texts live in
`listing.json` (English and Spanish), images are generated, nothing binary is committed.

| File | What |
|---|---|
| `listing.json` | Store texts per language: `play` (title 30, short 80, full 4000 characters) and `ios` (name 30, subtitle 30, promotional text 170, keywords 100; `"@play.full"` = use the Play full description). `test/store.test.mjs` checks the limits. |
| `feature-graphic.svg` | Google Play feature graphic source (1024x500). |
| `../public/privacy.html` | Privacy policy, live at https://checkers.kubiklabs.eu/privacy.html and linked at the bottom of every screen. |
| `../scripts/store-screenshots.mjs` | Screenshot and feature graphic generator (Playwright). |
| `out/` | Generated PNGs (git-ignored). |

## Generate the images

```sh
npm i -g playwright && npx playwright install chromium   # once; a build tool, not a game dependency
node scripts/store-screenshots.mjs                        # all languages and sizes, about 5 minutes
node scripts/store-screenshots.mjs --lang en --size phone # just one set
```

Output: `store/out/feature-graphic.png` and `store/out/<lang>/<size>/<n>-<scene>.png`, 5 scenes
(home, vs computer, invite a friend by QR, rules picker, 2 players). Sizes:

| `--size` | Pixels | Upload to |
|---|---|---|
| `phone` | 1080x1920 | Google Play phone |
| `tablet7` | 1200x1920 | Google Play 7-inch tablet |
| `tablet10` | 1600x2560 | Google Play 10-inch tablet |
| `iphone69` | 1320x2868 | App Store iPhone 6.9-inch (required) |
| `iphone65` | 1284x2778 | App Store iPhone 6.5-inch |
| `ipad13` | 2064x2752 | App Store iPad 13-inch (required when the app runs on iPad) |

Profile names and room codes are random, so every run looks a little different.

## Console answers (suggested)

- **Category:** Games - Board. **Tags:** board, checkers, multiplayer, offline.
- **Contains ads:** no. **In-app purchases:** no (until a model from `docs/monetization.md` is decided).
- **Content rating (IARC):** no violence, no user-generated content shared publicly (only a generated or chosen nickname is shown to the opponent), no chat, no purchases, shares no location -> expected rating Everyone / PEGI 3 / 4+.
- **Target audience:** 13 and over is the safer choice (no Families policy review); the game itself is suitable for all ages.
- **Google Play Data safety:** data collected = *App activity: other actions* (game results for the online record) and *Device or other IDs* (the random player id), both "required for app functionality", not shared, encrypted in transit, deletion on request. Nickname is user-chosen display text, not a real name. IP-based country lookup is not stored. Diagnostics: none from the app; hosting logs are kept by Cloudflare for a few days.
- **App Store privacy labels:** *Identifiers - User ID* and *User Content - Gameplay Content*, used for App Functionality, not linked to identity, not used for tracking.
- **Privacy policy URL:** https://checkers.kubiklabs.eu/privacy.html
