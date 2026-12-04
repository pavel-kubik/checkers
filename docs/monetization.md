# Monetization options for Checkers

Task T2.1 from [ROADMAP.md](ROADMAP.md). Research only, no code. Written 2026-12-02 by the hourly agent; every number links to the page it came from (section "Sources"). Numbers marked **(assumption)** are mine, not benchmarks - change them and the tables follow.

## TL;DR

- At typical casual-game numbers, **no option earns back a paid install** today. Lifetime revenue per install comes out between about $0.01 and $0.45, while paid installs cost $0.53 (Europe gaming median) to $4.63 (Apple Ads, US games). Growth has to come from free channels first: invite links, web search, store search.
- Recommended start: **free game + one-time "Supporter pack" (no ads, extra board and piece themes, ~$2.99) + light ads only between games against the computer**. Keep online games ad-free. Measure before spending on ads.
- First experiments: analytics baseline (T3.2), a "fake door" Supporter button to measure intent, then one small paid test after the store release (M6).

## Starting point

- Web first, installable PWA; store wrappers later (M6). Worldwide audience, English default.
- Online play is peer-to-peer. The only server cost is a small Worker plus, later, TURN relay (T2.2). So costs per player are close to zero and even small revenue is profit - but there is also no server-only feature to sell yet (rankings come in M5).
- Checkers is a board game. GameAnalytics names board, card, puzzle and casino games as "the best genres for medium and long-term retention" [S1], which helps every option below.

## Shared assumptions

| Input | Low | Mid | High | Basis |
|---|---|---|---|---|
| Interstitial eCPM, blended (USD) | 2 | 5 | 10 | Appodeal Q4 2024 regional averages, interstitial: Latin America ~1.3 (Android) - 2.2 (iOS); Europe ~3.6 - 5.3; North America ~9.6 - 10.4 [S2] |
| Rewarded eCPM, blended (USD) | 3 | 8 | 14 | Same table, rewarded: Latin America ~1.8 - 3.4; Europe ~5.1 - 8.9; North America ~9.0 - 13.6 [S2] |
| Days a new player plays in their lifetime | 3 | 5 | 15 | **(assumption)**, guided by D7 median just under 4%, top 25% 6-7%; D30 median 0.69-0.79%, top 25% 1.6-1.8% [S3] |
| Ad impressions per play day | 2 | 2 | 3 | **(assumption)**: one interstitial after every second game, ~4-6 games a day |

Web caveat: the eCPMs above are in-app mobile figures. A PWA cannot use AdMob/in-app SDKs; web ad networks for HTML5 games usually pay less, so treat the ad numbers as an upper bound until the store wrappers exist. No web-game eCPM benchmark was found in this run.

Store fees:
- Apple: Small Business Program, 15% commission for developers under $1M a year (link from the task, [S4]; the page itself could not be fetched in this run - Pavel please confirm).
- Google Play: in markets not yet on the new schedule, "15% for the first $1M (USD) revenue earned by the developer each year" and "15% for automatically renewing subscription products" [S5]. In the US, EEA and UK (from June 30, 2026) and Australia and Japan (from September 30, 2026) a new schedule applies: subscriptions 10% + 5% billing fee; other purchases on new installs 20% + 5% billing fee [S5]. The table is complex; check it before pricing.
- Web (PWA) sales avoid store fees but pay a card processor or merchant of record. Their pricing pages could not be fetched in this run, so no number is given here.

## The options

### 1. Ads between games

- **How it works here:** an interstitial after every second finished game against the computer or on one device; optional rewarded ad for a cosmetic (try a theme for a day) or an extra hint. Never during or right after an online game, never on the setup screens.
- **Revenue per 1,000 monthly players:** 1,000 x play days per month x impressions / 1,000 x eCPM. With 4 play days a month **(assumption)**: low 1,000 x 4 x 2 / 1,000 x $2 = **$16**, mid 4 x 2 x $5 = **$40**, high 4 x 3 x $10 = **$120** a month.
- **Revenue per install (lifetime):** low 3 x 2 x $2 / 1,000 = **$0.012**, mid 5 x 2 x $5 / 1,000 = **$0.05**, high 15 x 3 x $10 / 1,000 = **$0.45**. Playio's illustration of rewarded ads (3 views a day at $12 eCPM = $0.036 per daily user) is in the same range [S6].
- **Costs:** an ad SDK in the store wrappers, a consent banner (GDPR/CMP) in Europe, slower first load on the web. eCPMs are seasonal: about 20-40% higher in Q4 than Q1 [S6].
- **Retention and reviews:** the biggest risk of all options. Interstitials in a calm board game are a common reason for 1-star reviews; keep them rare and offer a paid removal.

### 2. One-time Supporter pack (premium unlock)

- **How it works here:** free game stays complete. A one-time purchase (~$2.99) removes ads and unlocks extra board and piece themes; signed profiles can show a small supporter badge.
- **Revenue per install:** conversion x price x (1 - fee). Conversion of 1% / 2% / 4% **(assumption)**, below the first-purchase rate of all apps in AppsFlyer's data (North America 11.14%, LATAM 6.51% within 30 days [S7]) because a single cosmetic product converts far less than full in-app economies. At 15% fee: low 0.01 x 2.99 x 0.85 = **$0.025**, mid **$0.051**, high **$0.10**.
- **Per 1,000 monthly players:** depends on how many are new; with 300 new players a month **(assumption)**: low **$8**, mid **$15**, high **$30**, plus nothing from returning players who already bought.
- **Costs:** in-app purchase setup in each store; on the web, a payment provider plus a server-signed entitlement (fits the existing signed cert in the Worker).
- **Retention and reviews:** neutral to positive; players see it as fair.

### 3. Cosmetic packs

- **How it works here:** several small packs (wood board, marble board, themed pieces) at $0.99 - $1.99 each.
- **Revenue per install:** payers of 1% - 2% with ~$3 lifetime spend each **(assumption)** gives **$0.03 - $0.06** before fees. GameAnalytics' daily payer conversion for the top 15% of games was 0.8 - 1.2% (2018-2019 data) [S8]; AppsFlyer's D90 in-app revenue per user for casual games is $1.34 [S7], but that is for games built around in-app spending, which checkers is not.
- **Costs:** art for every pack is the real cost; more products to maintain in two stores.
- **Retention and reviews:** neutral. Works best combined with option 2 (the Supporter pack includes them).

### 4. Subscription for online features

- **How it works here:** a "Club" subscription (~$1.99 a month) for ranked play and Elo history (T5.2), relay privacy mode (T5.5), and extra statistics. Casual online and local play stay free.
- **Revenue per install:** RevenueCat's median download-to-paid conversion after 35 days for gaming subscription apps is 1.3% on iOS and 0.4% on Google Play, the lowest of all categories; gaming trial-to-paid on iOS is 27.3% [S9]. At 0.4% - 1.3% and ~$11 net per payer in the first year (RevenueCat summary figure, not verbatim [S9]), revenue is **$0.04 - $0.14** per install.
- **Costs:** depends on M5 (signed moves, Elo) being built first; subscription management, receipts and the web price. Gaming churners rarely come back (6-8%) [S9].
- **Retention and reviews:** paywalling online play of a classic game would hurt reviews; only extra features should be paid.

### 5. Donations / tip jar

- **How it works here:** a "Support the developer" link on the home screen and after a won game; no unlocks.
- **Revenue:** no benchmark was found in this run. With 0.1% - 0.5% of players giving $3 once **(assumption)**: **$0.003 - $0.015** per install.
- **Costs:** almost none on the web (an external tip page). Apple and Google rules restrict external payment links inside store apps, so this is a web-only option.
- **Retention and reviews:** neutral.

## Acquisition cost by channel

| Channel | Cost per install (USD) | Source |
|---|---|---|
| Invites (link / QR) by existing players | ~0 | P2P design; every online game needs a second player, so each game is an invite |
| Web search (SEO) and store search (ASO) | ~0 cash, needs content and store listing work | - |
| All mobile games, global blended median, 2025 | 0.56 | Adjust via FoxData [S10] |
| Mobile games, Europe, 2025 | 0.53 | Adjust via FoxData [S10] |
| Mobile games, North America, 2025 | 1.68 | Adjust via FoxData [S10] |
| Casual games (puzzle, simulation), 2022-2023 | ~1 average; Android 0.63, iOS 2.23 | Liftoff via Udonis [S11] |
| Puzzle games, paid UA | iOS 3.00, Android 2.00 | Business of Apps via FoxData and Mapendo [S10] [S12] |
| Apple Ads, US, Games | 4.63 per install (cost per tap 2.03); discovery campaigns 1.34 | AppTweak 2026 (2025 data) [S13] |
| Apple Ads, all categories, across countries | 1.80 per install | AppTweak [S13] |

No reliable per-region numbers for social ads (Meta, TikTok) in India, Southeast Asia or Brazil were found in this run; Udonis only says Latin America "offers the most cost-effective installs" [S11].

## Break-even table

Lifetime revenue per install (from the option sections) against the cheapest and a typical paid channel. "Covers" = revenue per install / cost per install.

| Option | Revenue per install low / mid / high | Covers $0.56 global median | Covers $2.00 puzzle Android | New players a month for $100/month (mid case) |
|---|---|---|---|---|
| 1. Ads between games | $0.012 / $0.05 / $0.45 | 2% / 9% / 80% | 1% / 3% / 23% | ~2,000 new players a month |
| 2. Supporter pack $2.99 | $0.025 / $0.051 / $0.10 | 4% / 9% / 18% | 1% / 3% / 5% | ~2,000 |
| 3. Cosmetic packs | $0.03 / $0.045 / $0.06 | 5% / 8% / 11% | 2% / 2% / 3% | ~2,200 |
| 4. Subscription | $0.04 / $0.09 / $0.14 | 7% / 16% / 25% | 2% / 5% / 7% | ~1,100 (after M5) |
| 5. Donations | $0.003 / $0.009 / $0.015 | 1% / 2% / 3% | 0% / 0% / 1% | ~11,000 |
| 1 + 2 combined | ~$0.04 / $0.10 / $0.55 | 7% / 18% / 98% | 2% / 5% / 28% | ~1,000 |

Reading: even the best case of the best combination only just pays back the cheapest paid installs. Every option is profitable on free installs because the running cost is near zero.

## Recommendation

1. **Ship free, grow free.** Put effort into the invite loop (T1.3, T1.4), the PWA (T3.1), and store and web search pages. These are the only channels where cost per install is below revenue per install.
2. **First paid product: the Supporter pack** (option 2, includes the cosmetics of option 3). Fair, one-time, fits the signed profile (badge), and does not depend on M5.
3. **Ads only in the store wrappers, only vs computer and local games, at most one interstitial every second game**, removed by the Supporter pack. Skip ads on the web PWA at first (low web eCPM, consent banner cost).
4. **Subscription later**, only once ranked play and Elo (M5) exist, and only for extras.
5. **No paid acquisition** until measured revenue per install is at least half of the cheapest channel's cost.

## Experiments to run first

1. **Baseline (needs T3.2):** games per player per day, D1 / D7 / D30 retention, share of online games. Replaces the assumptions above with real numbers within 4 weeks.
2. **Fake door:** a "Supporter pack - coming soon" button that records taps (counter only, no personal data). Tap rate of active players above ~5% suggests a 1-2% purchase rate.
3. **Invite rate:** share of online games that bring a new player (first-time profile). This is the free acquisition channel; if it is above ~0.3 new players per online game, growth compounds.
4. **After the Android release (T6.1):** one small Google Play / Apple Ads test (e.g. $100 in one cheap and one expensive region) to measure the real cost per install for "checkers" searches.
5. **Ads A/B in the store build:** interstitial every second vs every fourth computer game, compare D7 retention and rating; keep the variant that loses less than ~5% D7.

Decision for Pavel: pick the model (or edit this file's recommendation) and record it in ROADMAP.md before M6, as the roadmap says.

## Sources

Fetched 2026-12-02. Where a page quotes another report, both are named.

- [S1] GameAnalytics benchmarks summary (2024 data), Game Dev Reports, 2025-02-17 - https://gamedevreports.substack.com/p/gameanalytics-mobile-gaming-benchmarks
- [S2] Appodeal Q4 2024 regional eCPM averages, as transcribed in Playio, "2026 Mobile Game eCPM Benchmarks by Format, Region, and OS" - https://blog.playio.co/mobile-game-ecpm-benchmarks-2026 (original: https://appodeal.com/wp-content/uploads/2025/03/Quarterly_Mobile_eCPM_Report_-_Q4_2024.pdf, not fetched)
- [S3] GameAnalytics Mobile and PC Game Benchmarks 2026 (16,262 games), Game Dev Reports, 2026-06-04 - https://gamedevreports.substack.com/p/gameanalytics-mobile-and-pc-game
- [S4] Apple, App Store Small Business Program - https://developer.apple.com/app-store/small-business-program/ (link given in ROADMAP.md; not reachable from this run)
- [S5] Google Play Console Help, "Service fees" - https://support.google.com/googleplay/android-developer/answer/112622?hl=en
- [S6] Playio, eCPM benchmarks 2026 (rewarded ARPDAU illustration; Q4 seasonality from AdReact) - https://blog.playio.co/mobile-game-ecpm-benchmarks-2026
- [S7] AppsFlyer, The State of App Monetization - 2026 Edition (Jan 2025 - Mar 2026) - https://www.appsflyer.com/resources/reports/app-marketing-monetization-report/
- [S8] Playio, "What Is ARPPU in Mobile Games?" (GameAnalytics, Swrve, AppsFlyer figures) - https://blog.playio.co/arppu-mobile-games
- [S9] RevenueCat, State of Subscription Apps 2026 (2025 data) - https://www.revenuecat.com/state-of-subscription-apps-2026-gaming
- [S10] FoxData, "2026 Mobile Game UA Cost Benchmarks: CPI by Genre and Region" (Adjust, Business of Apps) - https://foxdata.com/en/blogs/2026-mobile-game-user-acquisition-cost-benchmarks-how-much-should-you-spend/
- [S11] Udonis, "Casual Games Market in 2026" (Liftoff casual data 2022-2023) - https://www.blog.udonis.co/mobile-marketing/mobile-games/casual-games
- [S12] Mapendo, "Mobile Games CPI Rates" (Business of Apps) - https://mapendo.co/blog/mobile-games-cpi-2025
- [S13] AppTweak, "Apple Ads benchmarks 2026: CPT, CPI, CR & TTR by category" - https://www.apptweak.com/en/aso-blog/apple-ads-benchmarks

Limits of this run: most figures are secondary transcriptions of charts; no checkers-specific or web-game (HTML5) data was found; card-processor and Apple pages could not be fetched. Real numbers from experiment 1 should replace the assumptions.
