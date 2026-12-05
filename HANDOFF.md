# Betspapa hand-off

Last updated **5 Dec 2026, about 07:10 GMT (NerdyTips S28–S34, see §5.4)** (Africa/Accra). Read this file first. It is written so a new person or agent can continue without reviewing the repo or the chat history. It names where secrets live. It never contains passwords, API keys, tokens, private keys, or keystore material.

**Owner:** Riddim Boss. Repo: [OriginalSolution/Betspapa](https://github.com/OriginalSolution/Betspapa), branch `main`. Ready pull requests are merged with a **merge commit**, without asking, once CI is green. Never squash. Keep this file updated in every change that alters behaviour, versions, workflows, or rules.

## 0. Current state (3 Dec 2026)

| Thing | State |
| --- | --- |
| `main` | Source version **0.4.60**, versionCode **83** (Play build without ads or billing). See `android/app/build.gradle` and `src/lib/appVersion.ts`. |
| Live web | [betspapa.com](https://betspapa.com) on GitHub Pages, built from `main` by `pages.yml`. Includes #245–#248 and #244. |
| Live API | [api.betspapa.com](https://api.betspapa.com) (Render `srv-dbr5crdckfvc73d8i51g`), auto-deploys `main`. `/api/health` returns `ok`, `mode: live`. After a deploy the first `/api/codes` can take close to a minute (about 1.1 MB). |
| Latest GitHub release | **v0.4.58** (2 Dec 2026, 19:57 GMT), asset `betspapa-0.4.58.apk` (about 30 MB). 0.4.59 and 0.4.60 have no GitHub tag or sideload release. |
| Play | **0.4.60** (versionCode 83) submitted for production review on 3 Dec 2026 at about 12:18 GMT. Internal testing is also on 0.4.60. See §11. |
| Open PRs | None. #137 and #160 were closed on 3 Dec 2026 as superseded (their useful parts are in #258). |
| Monitor | Scheduled workflow green on 3 Dec. Red runs on 28 Nov–1 Dec were guardian "attention" (MSport/Betika codes missing), not code faults. |

What changed on 3 Dec (PRs #245–#248, #244): the Download page resolves the latest APK from GitHub; deep links such as `/picks` return 200 on Pages; the Codes tab shows a loading skeleton and cards for strategies that have no code yet; crests are painted on tier slips by the API and leg crests are preferred on first paint; and S27 Handicap balance (0.4.59) is on `main`.

## 1. Product and repo layout

Betspapa is a football matchday app: live scores, trends, picks, booking codes, slips, and alerts. The Android package is `com.betspapa.scores`. The client is Vite, React, and TypeScript inside a Capacitor shell. A Node server owns the fixture feed, the tip engine, booking, admin, and FCM push. `package.json` version `3.1.0` is the server package, not the Android version.

| Path | What it is |
| --- | --- |
| `src/` | Web and PWA UI. Picks, Codes, Slips, Trends, Alerts, Settings. Play-store copy is chosen with `VITE_STORE_BUILD=play` (`src/lib/storeBuild.ts`, `src/lib/pickCodes.ts`). |
| `android/` | Capacitor Android app. Version is `android/app/build.gradle`. Package `com.betspapa.scores`. |
| `server/` | API and engine. Entry `server/index.mjs`. Odds bands `server/oddsRange.mjs`. Codes `server/banker*.mjs`, `server/outsideBox.mjs`. Desk booking `server/bookers.mjs`. |
| `server/index.mjs` routes | `/api/health`, `/api/engine`, `/api/codes`, `/api/book`, `/api/fixtures`, `/api/devices`, `/admin`. |
| `public/` | Static site assets and crest files. |
| `.github/workflows/` | CI, Pages, Play AAB, sideload APK, native QC, monitor, AI fixer. |

The phone talks to `https://api.betspapa.com`. On localhost, Vite proxies `/api` to `http://127.0.0.1:8787` (`vite.config.ts`). `npm run dev` starts the site and the API together. `npm start` is `node server/index.mjs`.

Admin is a password-protected PWA at [https://api.betspapa.com/admin](https://api.betspapa.com/admin). Login uses `ADMIN_EMAIL` and `ADMIN_PASSWORD_HASH` (or `ADMIN_PASSWORD`) from the Render environment. Sessions last 12 hours, or 30 days with "Keep me signed in". Promo flyers and picture pushes are approve-first.

## 2. Infra and deploys

| Surface | Where |
| --- | --- |
| API | Render service `srv-dbr5crdckfvc73d8i51g`, workspace "Original Solutions" `tea-dbr591uc6qcc73crvc2g`. Public URL [https://api.betspapa.com](https://api.betspapa.com). Default host `https://betspapa-u7dd.onrender.com`. Auto-deploys from `main`. Paid Starter, Virginia, does not sleep. Dashboard: https://dashboard.render.com/web/srv-dbr5crdckfvc73d8i51g |
| Website | GitHub Pages, [https://betspapa.com](https://betspapa.com) and `www.betspapa.com`. Workflow `.github/workflows/pages.yml` on push to `main`: `npm ci`, `npm run build`, copies `dist/index.html` to `dist/404.html` (dynamic routes such as `/codes/:id`, `/match/:id`), and into route folders for `picks codes slips trends more inbox settings live following record lists rankings pro slips/booked slips/teams record/picks record/codes` so deep links return HTTP 200 (GitHub Pages redirects `/picks` to `/picks/`). **A new top-level route in `src/App.tsx` must be added to that folder list.** |
| Data disk | 1 GB disk `dsk-dbsgb0ei0phs73d2b210`, mount `/var/data`, `ENGINE_DATA_DIR=/var/data`. Devices, the booked board, and promo state live there. |
| Old Render service | `srv-d9c2n3bbc2fs73b5eh80` (`https://betspapa.onrender.com`) is suspended. Do not unsuspend it. Delete only after an explicit yes. |
| Other Render workspaces | "betspapa.com" `tea-d9c299navr4c73a67vs0` and "My Workspace" `tea-d95t79laeets73bjrlb0` are not this API. Do not change the unrelated apps in those workspaces. |

Live build and start, as set on the service: `cd server && npm install`, then `cd server && npm start`. There is no `server/package.json`; npm uses the repo root, where `npm start` is `node server/index.mjs`. The committed `render.yaml` is behind the live service. Do not treat it as the source of truth until someone updates it.

Health: `GET https://api.betspapa.com/api/health`. Expect `ok`, `mode: live`, `push: true` when FCM is configured, and a `guardian` field. `GET /api/engine` is the board. `GET /api/engine?view=app` is the phone payload. `GET /api/codes` is the Codes tab.

**FCM.** Project `betspapa-app`, project number `777460169811`. Android app `1:777460169811:android:c946be50ec736310b95aa6`. Data-only high-priority messages. The phone draws the Red Ticker. The service account is `FCM_SERVICE_ACCOUNT_JSON` (or a file path in `FCM_SERVICE_ACCOUNT` / `GOOGLE_APPLICATION_CREDENTIALS`). See `docs/fcm.md`.

**Fixtures and stats.** Live fixtures come from the SportyBet Ghana facts centre. Last-10 form, tables, and shot coordinates come from Sportradar gismo on `stats.fn.sportradar.com` (`match_info`, `stats_team_lastx`, `stats_season_tables`, `match_timeline`, `match_detailsextended`). Never use SofaScore. Never scrape it. Never brand the app with it.

**Bookmaker share endpoints (no logins).**

| Desk | Endpoint | Max legs |
| --- | --- | --- |
| SportyBet | `https://www.sportybet.com/api/gh/orders/share` | 50 |
| Football.com | `https://www.football.com/api/gh/orders/share` | 50 |
| MSport | `https://www.msport.com/api/gh/orders/real-sports/order/share` | 30 |
| Betika | `https://api.betika.com.gh/v2/share/` | 20 |
| betPawa | `https://www.betpawa.com.gh/api/sportsbook/` | 20 |

Betway is skipped. It needs a logged-in account. Never invent a code. Never trigger Predict2u. Codes strategies book SportyBet and Football.com only. The engine's tier slips still use the five desks above.

**Download page.** `public/download/index.html` (https://betspapa.com/download/) calls `api.github.com/repos/OriginalSolution/Betspapa/releases/latest`, takes the first asset ending `.apk`, and points the button at it with the version and size. If the call fails or JS is off, the button opens the latest release page. So every release only needs an `.apk` asset attached; the name does not matter.

**Crests.** The server paints `homeCrest` / `awayCrest` on picks, trends, slips, and tier legs (`paintEngineCrests` in `server/engine.mjs`, also used by `/api/codes`). The client prefers those and keeps a fixture-join fallback (`src/lib/matchPicks.ts`, `src/lib/slipPacks.ts`). A first paint may show an initials stand-in for a moment while the badge image loads; that is the `Crest` component fading in, not missing data. `uA()` in the client drops any crest URL from sofascore or sportybet hosts.

### Workflows

| Workflow | File | When |
| --- | --- | --- |
| CI | `.github/workflows/ci.yml` | Pull requests and pushes to `main`. Tests and the web build. |
| Pages | `.github/workflows/pages.yml` | Push to `main`. Publishes `dist`. |
| Play bundle | `.github/workflows/play-aab.yml` | Pull request when `build.gradle` or the manifests change, or `workflow_dispatch`. Signed AAB artifact. Does not upload to Play, tag, or release. |
| Sideload APK | `.github/workflows/sideload-apk.yml` | Same path filter. Signed universal APK. Does not release or tag. |
| Native QC | `.github/workflows/native-qc.yml` | Pull request when that workflow, `scripts/native-qc.sh`, or `AgreeQcTest.java` changes. Emulator API 34, sideload and Play matrix, against `api.betspapa.com`. |
| Monitor | `.github/workflows/monitor.yml` | Every 3 hours. Public URL checks. |
| AI fixer | `.github/workflows/ai-fixer.yml` | Guardian dispatch, a failed CI run on `main`, or a manual run. Opens a PR and merges only when checks pass. It does not publish a release, push a tag, or touch keystores. |

## 3. Android and Play

Package `com.betspapa.scores`. Play internal testing and the production-review release are both **0.4.60**, versionCode **83**, uploaded 3 Dec 2026. That build has no AdMob and no Play Billing. The earlier internal artifacts (0.4.42 vc65, then 0.4.57 vc80) were replaced; see §11. A GitHub sideload release of 0.4.60 has not been cut.

Play Console app to use: `4974678700321192662`. Never touch `4976459280848511213`. Internal testers: https://play.google.com/apps/internaltest/4699626149544871882

Two flavours, selected with `STORE_BUILD` / `VITE_STORE_BUILD`:

| | Sideload | Play (`play`) |
| --- | --- | --- |
| Bookmakers | Names, logos, and a Load button that opens the share link | Copy only. No bookmaker names, no logos, no Load |
| Tiers | 100%, 90%+, 80%+ | 10/10, 9/10+, 8/10+ |
| Disclaimer | — | 18+ line on Picks |

The Play workflow builds with `STORE_BUILD=play`, checks `versionCode` and `versionName` against `src/lib/appVersion.ts`, checks `targetSdk` at least 35, and checks the upload-key SHA-256:

`D0:B4:D5:86:87:33:F9:3E:05:50:77:FB:47:27:E4:D5:28:D4:25:65:D9:8C:7C:13:A5:8E:F7:84:3B:3C:A5:E7`

It then prints `sha256sum` of `android/app/build/outputs/bundle/release/app-release.aab` and uploads the artifact `betspapa-${versionName}-vc${versionCode}-aab`. The 0.4.42 bundle from run [46106353783](https://github.com/OriginalSolution/Betspapa/actions/runs/46106353783) is artifact `betspapa-0.4.42-vc65-aab`. Its `app-release.aab` sha256 is `37cecb99cc524e09aef14a65ae9f91654172eeb9b47249d227e0bbb5a7ccd76c`. That workflow never uploads the file to Play.

Signing material is not in the repo. Sideload uses GitHub secrets `LEGACY_KEYSTORE_*`. Play uses `PLAY_UPLOAD_*`. The same names exist in the owner's secrets folder on the build box. Do not print them. Do not commit them.

Native QC (`.github/workflows/native-qc.yml`, `scripts/native-qc.sh`) installs a debug build on a GitHub-hosted emulator and photographs Picks and Last 10 at 360, 412, fold cover, fold inner, tablet, landscape, large font, and a cutout. The version pin inside the workflow must match `build.gradle` or the job fails. The 0.4.42 pin passed on run [46106353860](https://github.com/OriginalSolution/Betspapa/actions/runs/46106353860) for both flavours.

## 4. Engine standing rules

These apply to picks, trends, slips, and the both-teams board. Codes strategies in §5 keep their own price rules. A blacklist always excludes. A green light never adds a leg that did not already qualify, and it never overrides the odds band.

### Odds table

Source: `server/oddsRange.mjs`. Inclusive unless noted.

| Market | Price |
| --- | --- |
| Win (home / away) | 1.20–1.45 |
| Team to score 2+ | 1.20–1.42 |
| Draw no bet, and double chance 1X / X2 | 1.20–1.30 |
| Over/Under 1.5 | 1.20–1.30 |
| Over/Under 2.5 | 1.20–1.49 |
| Over 3.5 | 1.20–1.50 |
| Under 3.5 | 1.18–1.25 |
| Both teams to score (GG) | 1.18–1.45 |
| Both teams not to score | 1.20–1.49 |
| Team to score over 0.5 | 1.18–1.30 |
| First-half over 0.5 | 1.18–1.25 |
| First-half over 1.5 | 1.20–1.50 |
| Second-half over 0.5 | 1.18–1.25 |
| Double chance 12 | 1.18–1.25 |
| 2UP, 1UP, Draw or Under 2.5, Draw in either half | 1.18–1.50 |
| Exception | None. A 10/10 sample does not raise a published cap. |
| Hard cap | No market on any strategy or Master slip may exceed 1.50. Tighter caps stay. Unstarted slips are re-read against live SportyBet prices at least every 15 minutes and rebooked if a leg has left its band. |

Double chance 12 is never picked or recommended (PR #162). The Last 10 table may still show the 12 column as information.

Team to score, draw no bet, and double chance 1X / X2 always back the side higher on the current league table (the lower position number). If there is no table, that leg is skipped. A green light does not override this (PR #161, `server/strongerSide.mjs`).

Both-teams-agree sits on Picks under the 10/10, 9/10+, and 8/10+ rings (PR #159). It retries a failed load. Last 10 is expanded and kept clear of the tab bar (PR #163).

A published pick still has to clear the trend (last 10, at least 8 scored, at least 80%), the team check, and the league check in `server/research.mjs`. Reasons for a drop are on `GET /api/engine`.


**Owner bands as last quoted by the owner (3 Dec 2026).** Win / team 2+ 1.20–1.49; DNB and DC 1.20–1.33; O/U 1.5 1.20–1.30; O/U 2.5 1.20–1.49; O/U 3.5 1.20–1.60; GG / NG 1.20–1.49; team over 0.5 1.18–1.30; 1H over 0.5 1.18–1.25; 1H over 1.5 under 1.80; 2H over 0.5 1.18–1.25. These differ in places from the table above, which is what `server/oddsRange.mjs` enforces today (and a 1.50 hard cap). **When you touch odds, read `server/oddsRange.mjs` and ask the owner which wins before changing a band.** Codes strategies are exempt from this table and use their own rules, still under the 1.50 cap.

## 5. Codes strategies
Every booked slip is checked a last time by `guardPublishedLegs` in `server/slipValidator.mjs` before a share code is requested. The shared Codes booking path (`filterCodesLegs`) attaches league tables at book time and then applies every standing rule: no top-5 v top-5, no bottom-3 v bottom-3, and a missing table in a top league such as LaLiga is left off rather than allowed to pass. Double chance 1X or X2 is only booked when the backed team sits higher on an official league table; if there is no table, DC is not booked. Cup ties have no league table, so DC is not booked. A table reconstructed from match history is not used for DC or for the top-5 / bottom-3 clash rule; in a top league a reconstructed or missing official table is left off. Book-time table places (hpos, apos, tableN, tableSource) are stored on the legs and shown on the codes API. A team we back must not have lost 3 or more of its last 5 finished games. Team-backed markets are checked on that side. Match-level markets are only checked when the strategy has already named a stronger or favourite side. A side with fewer than 5 finished games, or with no history, is kept. A published slip has at least 5 picks and at most 50. If fewer than 5 games qualify, no slip is published. When packing, a last slip is rebalanced so it never has fewer than 5 picks.


The Codes tab reads `GET /api/codes`. Booking is inside the API process (`server/banker.mjs`), not a separate cron. Week codes are built Sunday 21:00 GMT. Dailies are built at 21:00 GMT the day before. A refresh only reads codes back. It does not book.

**Master slips** (Codes tab section, above the strategy boards). These pool today’s unstarted legs from every strategy, then publish grouped boards. A match never appears twice on one master slip. When the same match is booked on several markets across strategies, the market boards keep each market on its own slip, the ascending-odds slip keeps the shortest price, and the descending-odds slip keeps the longest price. Duplicate event+market picks across strategies keep the shortest price. All standing rules apply. Boards are packed at 5–50 picks and re-packed as earlier games kick off. Strategy ids are `master-` plus the board suffix (`master-asc`, `master-over25`, and so on). Empty market boards stay off the list. Records for each master board sit with the other record cards.

1. By market: one board per market family (Home win, Away win, Double chance, Draw no bet, Over 2.5, Under 2.5, Over 1.5, Under 1.5, Over 3.5, Under 3.5, GG, NG, Team 2+, Team to score, 2UP, Draw or under 2.5, Draw in either half, First-half over 0.5, Second-half over 0.5, First-half over 1.5, Second-half over 1.5). A market board is published only when at least 5 unique matches qualify.
2. Ascending odds: every pooled unique-match pick, lowest odds first, packed into 50-tip slips.
3. Descending odds: highest odds first, packed into 50-tip slips.
4. Special markets: market families with fewer than 5 unique matches, combined into one board. Still needs at least 5 unique matches to publish.
5. Serious leagues only: senior top flights only: England’s Premier League and Championship; Spain’s LaLiga; Italy’s Serie A; Germany’s Bundesliga; France’s Ligue 1; the Netherlands’ Eredivisie; Portugal’s Primeira Liga; the UEFA Champions League, Europa League and Conference League; and the other senior top flights already used in the standing rule (Scottish Premiership, Super Lig, Belgian Pro League, Liga MX, Liga Profesional, Primera División, Brasileirão, and MLS). Women’s, youth, reserve, friendly and lower-tier games are left off. A name such as “K-League 1 Championship Round” is not treated as the English Championship.

Master slips are dailies only. They are booked from already-published strategy legs (`server/masterSlips.mjs`, `ensureMasterSlips` in `server/banker.mjs`), not from a fresh scan. This Codes section is not the same as the 80%+ Master Slip on Picks.


SportyBet and Football.com only. Parts of at least 5 and at most 50, each with its own copy button. If fewer than 5 games qualify, the board shows no slip. Never invent a code. Never call Predict2u. Betway is not used. A blacklisted team, competition, or market is hidden on that phone. Youth, reserve, women, and simulated matches are skipped.

| Id | Name | Own rules |
| --- | --- | --- |
| `classic` | Banker Classic | Favourite on AH −1 at 2.00 or under. Under 1.80: 2UP. From 1.80 to 2.00: 1UP. No per-leg cap. Up to 50. |
| `gold` | Banker Gold | Same legs as Classic, and only when match Over 2.5 is under 1.40. Over 2.5 is a filter, not the leg. |
| `shield` | Banker Shield | Good defence (venue goals conceded at or below the league average, at least 6 games there): 2UP or 1UP as Classic. Leaky defence: Over 2.5 under 1.60. No defence table: skip. |
| `capped` | Banker Capped | Every leg at or under 1.45. AH −1 under 1.60 books Over 2.5. From 1.60 to under 2.00 books 2UP. If that is over the cap, team Over 1.5 if it is under the cap. |
| `ladder` | Banker Ladder | Dailies only. Weaker side scoring often: Over 2.5 from 1.20 to under 1.60. Rare scoring plus a favourite that scores 2+: team Over 1.5. Otherwise 2UP. |
| `under45` | Under 4.5 Goals | Under 4.5 above 1.25 is the filter. Expected goals from the last 10: average of home scored and away conceded, plus average of away scored and home conceded. Over 2.5 at 2.8 or more when both teams scored in at least 7 of 10. Otherwise Over 1.5 at 2.0 or more. No booked price above 1.50. Over 1.5 below 1.17 moves to Over 2.5 only when that bar is met and the price is 1.50 or under. |
| `under45plus` | Under 4.5 Goals 1.29+ | Same filter and goal averages. Every booked leg is 1.29–1.50. Over 2.5 below 1.29 is dropped. Over 1.5 below 1.29 moves to Over 2.5 only when that bar is met and Over 2.5 is 1.29–1.50. |
| `outsidebox` | Shots Outside Box | See below. Prices are whatever the market offers. Report the range. Do not force them through the general odds table. |

Both Under 4.5 strategies share one standings rule (PR #168). Skip the match when there is no live league table. Skip top-5 against top-5. Skip bottom-3 against bottom-3. A top-5 side against a bottom-3 side can still be booked.

**Shots Outside Box** (PR #169). Market `800054` ("Match Shots Outside Box") on SportyBet and Football.com. There is no named outside-box stat in the gismo feed. The count is derived from `match_timeline` shot X/Y (shots on target, off target, and blocked). A shot is outside the 18-yard box when it is more than 16.5m from the goal line or wider than the box. Home attacks high X. Away attacks low X. Both halves use that orientation on this feed.

Validation on 28 Nov 2026: Brentford 4–0 Everton (23 Nov) came out 4 and 2, matching the published split. Everton 3–1 Coventry (6 Nov) came out 3 and 5 against a published 3 and 7, because that timeline is missing shots. Treat the count as an estimate. A match with no positioned shots is left out of the sample. Each team needs at least 8 positioned games out of the last 10. Both must have reached the line in at least 8 of that sample. The tier is the lower rate. 100 means 10/10 only. Then 90+, then 80+. The highest line at the best tier is booked. Parts of 50 are separate per tier. On a Play build the tier reads 10/10, 9/10+, or 8/10+.

On the morning of 28 Nov 2026 the Under 4.5 week codes were `BT5S0T` (50) and `F5D5JW` (38), and the 1.29+ codes were `F8CVPR` (50) and `DA0SHC` (29). Shots Outside Box had 104 priced fixtures and no line both teams reached at 8/10, so no share code was posted. Those codes change at the next booking. Read `GET /api/codes` rather than this paragraph.

### All Codes strategies (generated from the live `/api/codes` on 3 Dec 2026)

The strategy-specific rules are in the table. Common to all: standing table rule (no top-5 v top-5, no bottom-3 v bottom-3; DC only for the side higher on an official table), form rule (the backed team has not lost 3 or more of its last 5), slips of 5 to 50 picks (fewer than 5 qualifying games means no slip is published), a match never twice on one slip, 1.50 hard cap. Codes are published in parts of at most 50 picks, each with its own Copy button. Desks are SportyBet and Football.com only. The live source of truth is the `rules` array of each strategy in `GET /api/codes`; the Codes tab also shows it.

| id | S | Name | Rules specific to the strategy |
| --- | --- | --- | --- |
| `classic` | S1 | Banker Classic | Favourite on AH −1 at 2.00 or under. Skip a favourite under 1.30 on 1X2, an away favourite without 3 wins in its last 5 away games, top-5 v top-5, bottom-3 v bottom-3 (a cup with no league table is kept), and youth, reserve, women and SRL. AH −1 under 1.80: favourite 2UP. AH −1 from 1.80 to 2.00: favourite 1UP, or drop the game if 1UP is not offered. No per-leg price cap. Packed into slips of at least 5 and at most 50 tips, lowest AH −1 first. SportyBet accepts up to 50 legs on one code. Every leg is 1.20 or more. … |
| `gold` | S2 | Banker Gold | Favourite on AH −1 at 2.00 or under. Skip a favourite under 1.30 on 1X2, an away favourite without 3 wins in its last 5 away games, top-5 v top-5, bottom-3 v bottom-3 (a cup with no league table is kept), and youth, reserve, women and SRL. Same legs as Classic, and only when match Over 2.5 is under 1.40. Over 2.5 is a filter, not the leg. Every leg is 1.20 or more. No padding. A match sits on at most this strategy’s week code and one of its dailies. |
| `shield` | S3 | Banker Shield | Favourite on AH −1 at 2.00 or under. Skip a favourite under 1.30 on 1X2, an away favourite without 3 wins in its last 5 away games, top-5 v top-5, bottom-3 v bottom-3 (a cup with no league table is kept), and youth, reserve, women and SRL. Good defence: at least 6 games at that venue this season, and goals conceded per game at or below the league average on the same split. Then 2UP if AH −1 is under 1.80, or 1UP from 1.80 to 2.00. Leaky defence: match Over 2.5 under 1.60. No usable defence table: drop the game. … |
| `capped` | S4 | Banker Capped | Favourite on AH −1 at 2.00 or under. Skip a favourite under 1.30 on 1X2, an away favourite without 3 wins in its last 5 away games, top-5 v top-5, bottom-3 v bottom-3 (a cup with no league table is kept), and youth, reserve, women and SRL. AH −1 under 1.60: match Over 2.5. From 1.60 to under 2.00: favourite 2UP. Every leg at or under 1.45. If the main pick is over the cap, use the favourite’s team Over 1.5 when that is at or under the cap. Otherwise drop the game. Every leg is 1.20 or more. No padding. A match … |
| `ladder` | S5 | Banker Ladder | Favourite on AH −1 at 2.00 or under. Skip a favourite under 1.30 on 1X2, an away favourite without 3 wins in its last 5 away games, top-5 v top-5, bottom-3 v bottom-3 (a cup with no league table is kept), and youth, reserve, women and SRL. Weaker side scored in 6 or more of its last 10: match Over 2.5 from 1.20 to under 1.60. If Over 2.5 is 1.60 or more, fall through to 2UP when that qualifies, otherwise drop the game. Weaker side scored in 3 or fewer, and the favourite scored 2 or more in 6 or more of its last … |
| `under45` | S6 | Under 4.5 Goals | Under 4.5 goals above 1.25 is the filter, not the leg. Youth, reserve, women and SRL matches are skipped. No live league table: skip the match. Top-5 v top-5 and bottom-3 v bottom-3 are skipped. A top-5 side against a bottom-3 side can still be booked. Last 10 competitive games, at least 8 for each team. Expected goals = average of home scored and away conceded, plus average of away scored and home conceded. Over 2.5 when expected goals are 2.8 or more and both teams scored in at least 7 of their last 10 (70% when … |
| `under45plus` | S7 | Under 4.5 Goals 1.29+ | Same games as Under 4.5 Goals: Under 4.5 above 1.25 is the filter, not the leg. Youth, reserve, women and SRL matches are skipped. No live league table: skip the match. Top-5 v top-5 and bottom-3 v bottom-3 are skipped. A top-5 side against a bottom-3 side can still be booked. Last 10 competitive games, at least 8 for each team. Expected goals = average of home scored and away conceded, plus average of away scored and home conceded. Over 2.5 when expected goals are 2.8 or more and both teams scored in at least 7 … |
| `outsidebox` | S8 | Shots Outside Box | Match Shots Outside Box. A shot is outside the 18-yard box when the timeline places it more than 16.5m from the goal line, or wider than the box. Home attacks the high X, away the low X. Each line is checked on both teams’ last 10 competitive games. A match with no shot positions is left out of the sample. A team needs at least 8 positioned games. Both teams must have reached the line in at least 8 of that sample. The tier is the lower of the two rates. 100 is 10/10 only. 90+ is at least 9 in 10, or every game of … |
| `bothagree` | S9 | Both teams agree | Both teams’ last 10 competitive games agree on the same line, at 80% or better from a sample of at least 8. Every tip on the board is booked. The lead market is used when SportyBet offers that selection; otherwise the next agreeing market on the card (for example Over 1.5, 2nd half over 0.5, or to score). There is no odds-band filter on this board. The current board is packed into slips of at least 5 and at most 50 tips, with no match repeated on a slip. |
| `leaguestats` | S10 | League Stats | League Stats first finds each league’s banker markets from settled results: 1X2, double chance, over/under 0.5–3.5, BTTS, home or away to score, and second-half over 0.5. A banker needs at least 30 matches and an 80% hit rate, counted only from games that had already finished. Some leagues have a favourite that often fails to win but rarely loses. In those leagues the booked market is double chance to the stronger side, from the league table or, if there is no table, from season-to-date form. Today’s fixtures are … |
| `fortress` | S11 | Fortress home | Fortress home: the home side has won at least 8 of its last 10 home games, and the visitor has won at most 2 of its last 10 away games. Both samples must be 10 games, counted only from matches that had already finished. The booked market is the home win when the home side has 9 or 10 home wins and the visitor has at most 1 away win; otherwise DC 1X. |
| `lategoals` | S12 | Late goals | Late goals uses second-half scores (full time minus half time), not minute 60+, because stored history carries half-time and full-time only. The league’s 2nd half over 0.5 must have hit at least 80% over 30 earlier games, and both teams at least 70% in their last 10. If 2nd half over 1.5 also hits 80% in the league and both teams fit, that is the booked market instead. |
| `youth` | S13 | Women’s & youth | Women’s & youth: only women’s, youth, reserve or academy fixtures that SportyBet Ghana prices, never virtual or SRL. The league’s over / BTTS / to-score market must have hit at least 80% over 16 earlier games, and both sides must fit. |
| `safety` | S14 | Safety slip | Safety slip: each day the top 10 legs from Fortress home, Late goals, or Women’s & youth at 90% or higher confidence, one match per slip, packed as one short code. |
| `bounce` | S15 | Bounce-back | Bounce-back: a side in the top half of the reconstructed table, coming off a loss, against a side at least 3 places below. The booked market is the win at home when the gap is 5 or more places; otherwise that side to score. On 36 days of past results this hit 69.5% (299 of 430). |
| `congestion` | S16 | Fixture congestion | Fixture congestion: a side on its third game in 7 days. If only the away side is congested, the fresher home side is booked as DC 1X. If the home side is congested, or both are, the booked market is under 3.5. On 36 days of past results this hit 61.7% (325 of 527). |
| `sleepers` | S17 | Defensive sleepers | Defensive sleepers: the league’s under 3.5 has hit at least 80% over 30 earlier games, both teams’ last 10 also fit, and both have conceded at most 1.1 goals a game. Under 2.5 is booked when that line also hits the same bars. On 36 days of past results this hit 86.7% (13 of 15). |
| `dnb` | S18 | Draw no bet | Draw no bet is used in leagues where a clear favourite often draws. The favourite is the higher team on the reconstructed table by 3 or more places, or, with no table, the side with at least 0.5 more points per game over its last 10. The league must show a favourite-draw rate of 28% or more, and the favourite’s DNB hit rate (excluding draws) must be at least 78% from 30 earlier favourite matches. On 36 days of past results this had 2 decided picks (1 won, 1 lost). |
| `h2h` | S19 | Head to head | Head to head: a market that has hit in at least 80% of 6 or more previous meetings between these two sides, counted only from matches that had already finished. Side markets are taken from the current home side’s point of view. The strongest qualifying market is booked. On 36 days of past results this hit 80.0% (12 of 15). |
| `movers` | S20 | Market movers | Market movers books the SportyBet Ghana market whose price has dropped 10% or more from the first snapshot of the day, and is still 1.18 or more. The first snapshot is kept in the morning when one exists, otherwise the first later snapshot that day. There was no historical series to score before this went live. |
| `nowin` | S21 | No win | No win: a side priced between 1.60 and 1.80 (inclusive) to score — team to score over 0.5 — is faded, and the opponent’s win is booked. If both sides sit in that band, the match is skipped for this leg. If over 2.5 is priced under 2.00 and the favourite’s 1X2 win is under 1.45, the favourite win is booked. If over 2.5 is under 2.00 and the favourite is 1.45 or longer, favourite draw no bet is booked. The favourite is the shorter 1X2 price. Equal prices are skipped. A match is booked only once, in that order (fade … |
| `totalgoals` | S22 | Total goals | Total goals books Over 2.5 when one team scored 3 or more in at least 3 of its last 5 games at this venue, and the other team conceded 3 or more in at least 3 of its last 5 games at this venue. Either pairing can qualify (home scores and away concedes, or away scores and home concedes). The booked market must be priced at 1.18 or more on SportyBet Ghana. On SportyBet prices from 28–30 Nov 2026 this hit 75.0% (3 of 4 decided), with 2 still open. The sample is small because the 3+ / 3-of-5 venue cut is tight. A … |
| `under25` | S23 | Under 2.5 filter | Under 2.5 filter uses an Under 2.5 price as a selector only. It never books Under 2.5. If a side’s team Under 2.5 is priced under 2.00 and the other side’s is not (or is longer), that side’s win is booked when the win sits in the shared win band (1.20–1.45). Otherwise, when the match Under 2.5 is under 2.00, match Over 2.5 is booked when that price is in the same band. On SportyBet prices from 28 Nov–1 Dec 2026 this hit 50.0% (28 of 56 decided), average odds 1.40: the team win 2 of 5, and Over 2.5 26 of 51 … |
| `perfect` | S24 | Perfect record | Perfect record looks at each side’s last 5 finished games, in all competitions. A side is unbeaten when those 5 games have no losses, so the sample must be a full 5. If exactly one team is unbeaten, that team is backed. Double chance (the unbeaten team or a draw) is booked when it sits in the shared 1.20–1.30 band and that team sits higher on the league table. If there is no table, or the unbeaten team is not higher, or double chance is outside that band, the unbeaten team’s win is booked when that price sits in … |
| `home2plus` | S25 | Home win or 2+ | Home win or 2+ looks at the home side’s team total Under 2.5 (SportyBet market 19, specifier total=2.5). That price must be 1.32 or more, so the home side is not strongly expected to score 3 or more. If the away side’s price to score (team-to-score Over 0.5) is over 1.70, the Home 2UP win is booked (market 60100). If 2UP is not offered or is priced under 1.18, the Home win is booked instead. If the away side’s price to score is under 1.30, match Over 2.5 is booked. Any other priced case books Home 2+ — the home … |
| `similar` | S26 | Similar opponents | Similar opponents rates each side on its results against teams of similar strength to today’s opponent: official or reconstructed league table position within 3 places, and/or last-5 form points within 2 points. Only the same competition is used, in the current season. If that sample is under 4 games, last season against similarly placed or similarly in-form sides is added. Each similar-opponent record has win/draw/loss rate, points per game, goals for and against per game, both-teams-to-score rate, and Over 2.5 … |
| `handicap` | S27 | Handicap balance | Handicap balance reads SportyBet’s European handicap (market 14): Home (1:0), specifier hcp=1:0, and Away (0:1), specifier hcp=0:1. Each side is given a one-goal start in turn. When both prices sit within 1.40–1.60, neither side is trusted to win on its own, and the game is read as open for goals. If market 14 is not offered, the same bets are read from double chance 1X and X2 plus 0.02, because SportyBet prices the handicap about 0.02 above them. GG or Over 1.5 is then chosen from each side’s last 10 finished … |
| `nerdytips` | S28 | NerdyTips 50 (Play: Expert 50) | NerdyTips’ own best tip per match, from the owner’s subscriber login, ranked by NerdyTips confidence, top 50 that pass every rule; no padding from any other source. Odds band per market under the 1.50 cap; never DC12; stronger team (higher on the table) for team to score / 2+ / DNB / 1X / X2, skipped with no table; no youth, reserve, II/B or women; nothing within 15 minutes of kick-off. Under 2.5 never booked. Over 2.5 only at 1.20–1.50 with the Sportradar shots-on-target gate (see §5.1). Login is set on Render (5 Dec 2026); the session cookie is persisted under `ENGINE_DATA_DIR`. |
| `nerdyladder` | S29 | NerdyTips Ladder (Play: Expert Ladder) | The same NerdyTips tips and the same rules as S28, ranked best first (1: 10/10 confidence priced 1.20–1.30; 2: Bankers, 9/10+; 3: the rest by confidence, then the lower price; ties by kick-off) and booked as **nested** codes: the top 10, 15, 20, … 50. With K qualifying tips: every step up to the largest step ≤ K, plus one code of K when K is not a multiple of 5 (5–9 tips: one code of K; under 5: none). No padding. One card in the Codes tab, one line and one copy button per code. See §5.2. |
| `nerdytreble` | S30 | NerdyTips Treble (Play: Bankers Treble) | Daily 3-leg accumulator (owner-approved 5 Dec 2026, the one Codes slip allowed under the 5-pick floor): the top 3 NerdyTips Bankers (9/10+) that pass every S28 rule, ranked by confidence, then the lower price, then kick-off. Fewer than 3 qualifying Bankers: nothing is published, nothing pads. See §5.3. |

**S26 Similar opponents** (`similar`, PR #243): books from how each side fared against opponents like today's opponent. See its `rules` in `/api/codes`.

**S27 Handicap balance** (`handicap`, PR #244, 0.4.59). Daily only, no week code. Reads SportyBet European handicap market 14: Home (1:0) and Away (0:1). When both prices sit in 1.40–1.60 neither side is trusted to win, and the game is read as open. GG or Over 1.5 is then chosen from each side's last 10 (at least 6 each): GG when both score in at least 60% of games and the BTTS rates average at least 50%; otherwise Over 1.5 when at least 70% of games had 2+ goals. A GG match whose GG price is outside 1.18–1.45 is booked as Over 1.5. Over 1.5 must be 1.20–1.30. 1.50 cap, 5 to 50 picks, no top-5 v top-5 or bottom-3 v bottom-3. If market 14 is missing it is read from double chance 1X/X2 plus 0.02. Its own back-test on 28 Nov–2 Dec: 78.1% (25 of 32 decided). On 3 Dec, right after the deploy, the board read "0 qualified, not enough qualifying games (minimum 5 picks)" for every day; the first booking at 21:00 GMT is the real test. **Check it the next evening.**

**Empty strategies in the app.** A strategy with no code is not hidden. It shows as a "Waiting for codes" card with its reason and the "next books …" line (`waitingCards()` in `src/lib/codes.ts`, `WaitingCard` in `src/pages/CodesPage.tsx`). Master boards stay hidden when empty. While `/api/codes` loads the tab shows a skeleton.

### 5.1 NerdyTips 50 (S28) — source, switch-on, debug

**Source and access.** `server/nerdyTips.mjs` logs in to https://nerdytips.com/login. The form is posted as XHR (`X-Requested-With`, `Accept: application/json`) with fields `username`, `password`, `_csrf`, and `remember=1`. The response is JSON: `{ok:true}` starts the session cookie `nt_sess`; `{ok:false,error}` is a rejected login; `{ok:false,device_blocked:true}` means the account is at its device limit. Cookie `tz_offset_v2=0` keeps kick-offs in UTC/GMT. The day’s list is `/all-matches?d=0` (today) or `?d=1` (tomorrow, used from 21:00 GMT) plus the lazy groups at `/all-matches/rows?d=N&g=…`. Each match’s screen-reader line is `… Best tip: X, odds Y, confidence Z/10.` Without a subscriber session only a handful of tips are unlocked (14 of 213 on 4 Dec 2026). No API exists; there is no captcha on the form.

**Secrets (names only).** Render env on `srv-dbr5crdckfvc73d8i51g`: `NERDYTIPS_USERNAME`, `NERDYTIPS_PASSWORD`. Set on Render as of 5 Dec 2026. Never in the repo, chat, logs or GitHub. The code never logs them; errors never include them. Do not log in to NerdyTips from the build box: that would use a device slot the server needs.

**Session and device limit.** After a successful login the cookie jar (including `nt_sess`) is written to `$ENGINE_DATA_DIR/nerdytips-session.json` (cookies and timestamps only, never the password). A restart or redeploy loads that file and reuses the session; a fresh login is attempted only if the saved session is missing or no longer unlocks at least a third of the tips, and then only once per pull. If the login JSON says `device_blocked`, the server logs `[codes] nerdytips device limit reached; not retrying and not resetting devices`, sets `nerdytips.note` to that effect, and does not log in again for 6 hours. It never calls a reset-devices endpoint.

**Switch-on.** The env vars were added on Render on 5 Dec 2026 and the API redeployed (`dep-dc9pedflk1mc7382hjt0`). The first pull at 04:49 GMT unlocked 622 of 622 tips (`configured: true`, public probe 200). A later Codes tick matches each tip to a SportyBet Ghana fixture (kick-off within 65 minutes and team names alike), applies the rules, and books up to 50 legs through the shared Codes path (`ensureExtraStrategies` → `bookPackedDaily` → `commitPacked`): SportyBet and Football.com no-login share endpoints only, read back, 50-pick parts with copy buttons, drift rebooks, codes persisted in `banker/state.json`, graded by the Results tracker like the other dailies. If fewer than 5 legs qualify, no slip is published (shared Codes minimum). If the env vars are removed, S28 does nothing again: no NerdyTips request apart from a public reachability GET of `/login` every 6 hours, no booking, and a `[codes] nerdytips login missing` log line at most once an hour.

**Over 2.5 gate (constants in `server/nerdyTips.mjs`).** `NT_O25_MIN_ODDS` 1.20, `NT_O25_MAX_ODDS` 1.50 (the published over25 band 1.20–1.49 still applies), `NT_O25_MIN_SOT` 8.9, `NT_O25_MIN_BTTS` 0.56, `NT_O25_MIN_LAST6` 2/3, `NT_MIN_VENUE_GAMES` 6. Data: Sportradar `stats_team_lastx/{uid}/30` for both teams, current league season = the most frequent non-cup season in each side’s last 30 (both must match), then `match_detailsextended/{matchId}` stat 125 (shots on target) for the home side’s home games and the away side’s away games. Expected SOT = (home SOT for at home + away SOT against away)/2 + (away SOT for away + home SOT against at home)/2. BTTS = mean of both sides’ season BTTS share; last 6 = mean of both sides’ Over 2.5 share in their last 6 season games. Missing data skips the Over leg. Under 2.5 is never booked: no Under rule beat break-even in the 4 Dec 2026 backtest (14,814 matches, 22 European leagues; Over rule 73.7% on 152 validation picks).

**Debug.** `GET https://api.betspapa.com/api/health` → `nerdytips`: `configured` (login present, never the values), `reachable` / `probeStatus` (public GET of nerdytips.com/login from Render), `lastPull`, `tips`, `unlocked` (should be most of `tips` once logged in), `note` (`nerdytips login missing`, `nerdytips device limit reached`, `nerdytips login did not unlock the tips`, or a pull error). `GET /api/codes` → strategy `nerdytips` legs, codes and `rules`. Render logs: search `[codes] nerdytips` (a successful pull logs `nerdytips pulled N unlocked tips of M`; a failed share book logs `nerdytips book: the share booking did not return a code` and `share booking failed (N legs): …`). **Share booking cause and drop logging (5 Dec 2026).** Every extra strategy S11–S28 returned “share booking did not return a code” because `placeAgree` (server/banker.mjs) matched the read-back to the booked legs on `eventId|marketId`, but pick legs from `pickShape` carry only a market name (`home`, `over15`…); the desk ids come from `toSelection`. Every leg looked “missing”, the kept list was empty, and the slip was dropped without a log line. Fixed: the match uses the real selection (`selectionKey` of `toSelection(leg)`). The read-back is also iterative now (up to 5 rounds per part): legs that are closed, suspended or whose read-back price leaves the band are removed one by one and the rest are rebooked until the slip is clean or falls under 5 legs; the football code is taken from the final read-back. New per-leg Render log lines, all prefixed `[codes]`: `nerdytips <day>: N rows, N with a tip, N matched to a fixture, N pass the rules`; `nerdytips skip <match>: <reason>`; `<strategy> <slot> <id>: N legs offered, M kept by the standing rules` followed by `rule drop (standings | last-5 form | odds band | guard) <match [market @odds]>: <reason>`; `share drop <match>: <reason>` (desk refusals); `read-back drop <match>: closed or suspended… | read-back price X left the band`; `share booking failed (N legs): <why>`. Regression tests: `server/placeAgree.test.mjs` (fails on the old code). Tests: `node --test server/nerdyTips.test.mjs server/placeAgree.test.mjs`. Blacklist: filtered per phone, as with the other codes (the server has no blacklist).

### 5.2 NerdyTips Ladder (S29) — nested 10…50 codes

**What it is.** Daily only, no week code. Built 5 Dec 2026 at the owner's request ("book me my 10, 15, 20 … 50 tips … everyday") from the NerdyTips history study (`/workspace/nt1204/nerdytips_data_map.md` on the build box: 10/10 tips priced 1.20–1.30 hit 80.7% on 586 picks in 2026, Bankers 75.5% on 1,334; no rule reached 90%). Nothing is claimed beyond those rates; the rules text in the app says so.

**Source and rules.** It reuses S28's feed and picker unchanged (`createNerdyFeed(...).prepare` → `pickStrategy('nerdytips', …)` in `ensureExtraStrategies`), so every leg passes the S28 rules: odds band per market under the 1.50 cap, never DC12, stronger team for team to score / DNB / 1X / X2, no top-5 v top-5 or bottom-3 v bottom-3, no youth / reserve / women, 15-minute kick-off margin, last-5 form rule, Over 2.5 gate (1.20–1.50, SOT ≥ 8.9, BTTS ≥ 56%, last-6 Over ≥ 2/3, 6+ venue games), Unders dropped, no handicaps. The ladder passes the same Codes filters as S28 (`filterCodesLegs` + `guardPublishedLegs`) **before** it ranks and cuts, so the top N is N tips that all passed. The server's NerdyTips session is used; never log in to NerdyTips from the build box and never call reset-devices (see §5.1).

**Code layout.** `server/nerdyLadder.mjs` (pure: `rankLadder`, `ladderTier`, `ladderRungs`, `ladderGroups`, `ladderPickKey`) and `commitLadder` in `server/banker.mjs`. Not a packed 50-part strategy: `repackOpenSlots` skips it (it would merge the nested codes), and `ensureExtraStrategies` skips it in the generic loop and books it right after S28's picks are computed. Each booked code is stored as an ordinary `state.codes` row with `strategy: 'nerdyladder'`, `slot: 'daily'`, `day`, `rung: N`, `targetSig` (the signature of the legs it was booked for) and the usual `legs`, `totalOdds`, `football`, `footballCode`. `/api/codes` parts carry `rung`.

**Booking.** One `placeAgree` per rung (SportyBet and Football.com no-login share endpoints, read back, every leg re-priced). A rung is rebooked only when its legs no longer match the current top N (leg drifted out of its band, withdrawn, or rule change) or `force`; a rung whose booking fails keeps its last good code (and is logged `[codes] nerdyladder rung N: the share booking did not return a code`). Once a code's first game has kicked off it is locked as booked, and no new rung at or below the size of a locked rung is added (the ranking has lost its early games by then). With fewer than 5 qualifying tips the card shows the usual "0 qualified" reason. Dailies book from 21:00 GMT the day before and refresh through the day like the others.

**Thin or empty passes keep what is booked.** On 5 Dec 2026 the SportyBet catalogue rate-limited the Render IP and the fixture board shrank from 85 matched tips to 19 (see item 16 in the open issues), which would have wiped a booked code. `commitLadder` (ladder and treble) therefore never removes an unstarted booked code on an empty pass, never replaces a code when the pass has fewer qualifying legs than the code was booked from (`poolSize` on the stored row), and adds no new smaller code on such a pass. A code is replaced only when one of its legs is now outside its odds band (`unstartedLegOutsideBand`), or when the pool is the same size or larger and the top N changed. S28's `commitPacked` still has the older behaviour (an empty pass removes an unstarted code); aligning it is an open follow-up.

**Record.** Nested codes hold the same tip many times. Weekly/daily tallies for `nerdyladder` count each tip once (`uniqueLadderLegs`), and the Results tracker key is shared across rungs (`banker:nerdyladder:<day>:<event>|<market>`), so a tip is graded and counted once however many codes hold it.

**UI.** `LadderCard` in `src/pages/CodesPage.tsx` reuses the existing `code-card` / `code-today` classes: one card, one line per code ("Top 10 · 10 legs · 9.3x") with its own copy button. The strategy page shows the latest day's codes and the legs once (from the biggest code). Naming: web and sideload "NerdyTips Ladder"; Play "Expert Ladder" (`withoutSourceBrand`, no bookmaker or NerdyTips names, copy-only like the rest of Play).

**Tests.** `server/nerdyLadder.test.mjs` (rungs, ranking, nested booking, no rebook when unchanged, under-5, failed rung, locked rung), `src/lib/storeBuild.test.ts`.

### 5.3 NerdyTips Treble (S30) — exactly 3 legs

**What it is.** Daily only. Approved by the owner on 5 Dec 2026 ("Yes, add the 3-leg Bankers accumulator"). History (NerdyTips public file, through our rules): about 2.1x total odds, won 49.4% of 174 days in 2026 (ROI +4.4%) and 44.9% of 325 days in 2024–25. It loses about half the time; the rules text in the app says so.

**Rules.** Same feed, picker and Codes filters as S28/S29 (the legs come from the same `pickStrategy('nerdytips')` pass, then `filterCodesLegs` + `guardPublishedLegs` in `commitLadder`). Bankers = confidence ≥ 9/10. `trebleGroups` in `server/nerdyLadder.mjs` takes the top 3 by confidence, then the lower price, then the earlier kick-off; with fewer than 3 it returns nothing (no code, card shows "0 qualified … fewer than 3 Bankers (9/10+) pass the rules").

**The 5-pick exception.** Every other Codes slip has 5–50 picks (`MIN_SLIP_LEGS`). The treble needs 3, so `guardPublishedLegs` / `inspectSlip` take a `minLegs` option (default 5), `placeAgree(group, { minLegs })` passes it to the guard and the read-back loop, and the stored row carries `minLegs: 3` so `slotView` shows it. The treble must stay at 3 legs: if the read-back drops a leg the code is not published (`exact`), and an already-booked unstarted code is kept as it is until a full 3 can be rebooked.

**Booking.** `commitLadder({ strategy: 'nerdytreble', groupsOf: trebleGroups, minLegs: 3, exact: true })` (the same function as the ladder, §5.2): one `placeAgree` (SportyBet and Football.com no-login share endpoints, read back), rebooked only when the top 3 changes, locked once its first game kicks off, skipped by `repackOpenSlots`. Plain strategy card in the Codes tab (no new design): code, 3 legs, total odds, copy button. Naming: web and sideload "NerdyTips Treble"; Play "Bankers Treble" (`withoutSourceBrand`).

**Tests.** `server/nerdyLadder.test.mjs` (trebleGroups, `minLegs` guard, booking and empty states).


### 5.4 NerdyTips family policy (6 Dec update: S28–S34, one standing rule)

**Policy (owner, 5 Dec 2026 06:48+).** NerdyTips codes (S28 `nerdytips`, S29 `nerdyladder`, S30 `nerdytreble`, S31 `nerdyasc`, S32 `nerdydesc`, S33 `nerdyconf`, S34 `nerdycombo`) carry **one** standing Betspapa rule: no top-5 v top-5 and no bottom-3 v bottom-3 when the table is known (no table: allowed). All other Betspapa filters (odds band, HARD_CAP, stronger team, form, SOT, Under drop, DC rules) are bypassed through a leg-level `free` flag (`freeCap` 1.45 for S31–S34). Practical limits stay: not kicked off, not within 15 minutes, bookable on SportyBet/Football.com no-login share endpoints, read back.

**Selection (S28–S30).** `server/ntScore.mjs` scores each tip from `server/models/ntScoreModel.json` (copy of `/workspace/nt1204/league_index/score_model.json`; built by `build_index.py` from 198k settled NT matches, train 2024–25, validate 2026). A tip qualifies at score ≥ `SCORE_MIN` 0.68 and price > 1.05. Ranking: score, history ROI prior, NT confidence, kick-off. S28 = top 50; S29 = nested 10..50; S30 treble = top 3. Rules write-up: `/workspace/nt1204/league_index/rules.md`. Note: `server/data/` is gitignored; the model lives in `server/models/`.

**S31–S33 (cap 1.45, 50 tips, one leg per match).** Ascending (odds lowest first), Descending (odds highest first), Confidence (NT confidence, tie lower odds). Play names: Expert Ascending / Descending / Confidence.

**S34 combos.** Replicates the NerdyTips All Matches filters from the public page: `parseNerdyColumns` (server/nerdyTips.mjs) reads each row's `tbm-pickscore | goals | btts | besttip` cells (`data-tt` = pick, trust, odd). `NT_COMBOS` in `server/extraStrategies.mjs` lists the combos; each books as an independent code (`commitLadder({ independent: true })`, `rung` = index, `label` stored). Duplicate leg sets and codes under 5 legs are skipped. The Over 2.5 Sportradar gate call was removed from `prepare()`.

**Honest notes.** Leg hit rates are ~72–77%; a 50-leg code essentially never wins (0 wins 2024–26 in the tested variants). Every market has negative ROI at listed prices. The 1.50/1.70/2.00 cap backtest (`/workspace/nt-ladder/backtest/results.json`) is superseded. No APK built.

## 6. Owner standing rules

- **Odds.** Use the odds table in §4. Codes use each strategy's own rules. 1.50 hard cap everywhere.
- **Stronger team.** Team to score, DNB, and DC back the side higher on the current league table. No table, no leg.
- **Never DC12.** Never pick or recommend double chance 12.
- **U4.5 table rule.** Both Under 4.5 strategies skip top-5 v top-5 and bottom-3 v bottom-3, and skip a match with no live table. The same top-5/bottom-3 exclusion applies to every Codes strategy.
- **Blacklist always excludes.** A green light never overrides the blacklist or the odds band.
- **No dummy data.** No SofaScore (never use, scrape, or brand with it). SportyBet is never the source of odds for Picks, Trends, or Slips beyond the existing priced read-backs used by Codes; do not add new SportyBet odds scraping for the picks board without asking.
- **Codes.** Parts of at most 50 picks, each with a Copy button. Desks SportyBet and Football.com only. Skip Betway. Never invent a code. Never trigger Predict2u.
- **Merge when green.** Merge ready PRs with a merge commit without asking.
- **Mockups before design changes.** Show a mockup and get approval before changing the look. Keep the existing card style.
- **APK only after QC.** QC with live data at 360, 412, and 768px (and, for native, Z Fold, tablet, landscape, large font). Do not ship an APK or AAB with a known gap. Releases need the owner's yes.
- **Play build is copy-only.** No bookmaker names, logos, or Load buttons in the Play flavour.
- **Never print or commit secrets.**
- **Charges need the owner's yes** in the same chat. **Production submission, store listing changes, and any release need the owner's yes.**
- **Keep this file updated** with every change.
- Real crests only; initials are only a brief stand-in.
- The AI fixer never publishes a release, never pushes a tag, never touches a keystore or env file.
- Pro prices GHS 15 / 45 / 399. `PRO_UI_ENABLED` stays false until Play products and real AdMob units exist.
- Developer name stays TraffiAlert GH. Do not accept the Play Terms of Service for the owner.
- Xiaomi HyperOS leaves Sound off for new apps; the goal cheer is silent until the owner turns it on.

## 7. Secrets (names and locations only)

| Location | Names |
| --- | --- |
| Render env on `srv-dbr5crdckfvc73d8i51g` | `NERDYTIPS_USERNAME`, `NERDYTIPS_PASSWORD` (NerdyTips 50, S28; set on Render as of 5 Dec 2026, see §5.1; values never recorded here), `PORT` (injected), `ENGINE_DATA_DIR`, `ADMIN_EMAIL`, `ADMIN_PASSWORD_HASH`, `ADMIN_PASSWORD` (prefer the hash), `FCM_SERVICE_ACCOUNT_JSON`, `FCM_SERVICE_ACCOUNT`, `GOOGLE_APPLICATION_CREDENTIALS`, `ENGINE_SNAPSHOT_TOKEN` or `GITHUB_TOKEN`, `GITHUB_DISPATCH_TOKEN`, `DATA_MODE` (leave unset or anything other than `demo`) |
| GitHub Actions secrets | `LEGACY_KEYSTORE_*` (sideload), `PLAY_UPLOAD_*` (Play AAB), `XAI_API_KEY` (AI fixer; the workflow exits cleanly when it is missing), `RENDER_DEPLOY_HOOK` (monitor redeploy; still not set) |
| `/home/box/secrets/betspapa-admin/` | `email.txt`, `password.txt`, `hash.txt` |
| `/home/box/secrets/betspapa-firebase/` | `service-account.json` |
| `/home/box/secrets/render-env-backup-2026-11-13/Betspapa.env` | A snapshot of Render env names from 13 Nov 2026. Do not copy it into the repo |
| Committed, not a secret | `android/app/google-services.json` is the Firebase Android client file for `betspapa-app`. It is not the service-account private key |

A 13 Nov 2026 env backup also listed names that current code does not read: `ADMIN_SYNC_SECRET`, `ALLOWED_ORIGINS`, `API_STATS_KEY`, `FOOTBALL_API_KEY`, `ODDS_API_KEY`, `PUSH_SUBJECT`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_URL`. Confirm before deleting them from Render.

The monitor workflow also looks for `GMAIL_APP_PASSWORD`. It is not required for the product.

## 8. Recent history (27 Nov – 3 Dec 2026)

There is no pull request 158.

| PR | What landed |
| --- | --- |
| [#149](https://github.com/OriginalSolution/Betspapa/pull/149) | Play form names, bundle 0.4.33 |
| [#150](https://github.com/OriginalSolution/Betspapa/pull/150) | Copy-only Play bundle 0.4.35 |
| [#151](https://github.com/OriginalSolution/Betspapa/pull/151), [#152](https://github.com/OriginalSolution/Betspapa/pull/152) | Several slips at once |
| [#153](https://github.com/OriginalSolution/Betspapa/pull/153) | Blacklist or greenlight a team from a slip leg |
| [#154](https://github.com/OriginalSolution/Betspapa/pull/154) | 0.4.37 slips, alerts, team lists |
| [#155](https://github.com/OriginalSolution/Betspapa/pull/155) | Settle and trend pushes carry the match, pick, odds, and slip |
| [#156](https://github.com/OriginalSolution/Betspapa/pull/156) | 0.4.38 |
| [#157](https://github.com/OriginalSolution/Betspapa/pull/157) | 0.4.39 neutral Play codes and a full settle score |
| [#159](https://github.com/OriginalSolution/Betspapa/pull/159) | Both teams agree under the Picks rings |
| [#160](https://github.com/OriginalSolution/Betspapa/pull/160) | Closed 3 Dec as superseded; carried over in #258 |
| [#161](https://github.com/OriginalSolution/Betspapa/pull/161) | Higher-placed side on team lines |
| [#162](https://github.com/OriginalSolution/Betspapa/pull/162) | Never recommend double chance 12 |
| [#163](https://github.com/OriginalSolution/Betspapa/pull/163) | Tab bar clearance and full Last 10 |
| [#164](https://github.com/OriginalSolution/Betspapa/pull/164) | Play bundle 0.4.41 (versionCode 64). Built before the layout fixes |
| [#165](https://github.com/OriginalSolution/Betspapa/pull/165) | Play bundle 0.4.42 (versionCode 65). This is the published internal build |
| [#166](https://github.com/OriginalSolution/Betspapa/pull/166) | Under 4.5 Goals |
| [#167](https://github.com/OriginalSolution/Betspapa/pull/167) | Under 4.5 Goals 1.29+, leaving the original strategy's prices alone |
| [#168](https://github.com/OriginalSolution/Betspapa/pull/168) | Table extremes on both Under 4.5 strategies |
| [#169](https://github.com/OriginalSolution/Betspapa/pull/169) | Shots Outside Box |
| [#165](https://github.com/OriginalSolution/Betspapa/pull/165)–[#169](https://github.com/OriginalSolution/Betspapa/pull/169) | 28 Nov: Play 0.4.42 (vc65), Under 4.5 Goals, Under 4.5 1.29+, table extremes, Shots Outside Box |
| #170–#243 | 28 Nov – 2 Dec (summarised from the git log, not itemised): more Codes strategies (S9–S26, incl. Similar opponents #243), live SportyBet read-backs on win/DNB (#242), keep current codes visible during a rebuild (#241), unstarted rebook retry (#240), sideload releases v0.4.56 – v0.4.58 (v0.4.58 on 2 Dec 19:57 GMT) |
| [#244](https://github.com/OriginalSolution/Betspapa/pull/244) | 3 Dec: S27 Handicap balance, 0.4.59 (source only, not released). Merge `36f59bb` |
| [#245](https://github.com/OriginalSolution/Betspapa/pull/245) | 3 Dec: Download page resolves the latest APK from GitHub. Merge `c434a8d` |
| [#246](https://github.com/OriginalSolution/Betspapa/pull/246) | 3 Dec: Pages deep links return 200 (route folders). Merge `598e22f` |
| [#247](https://github.com/OriginalSolution/Betspapa/pull/247) | 3 Dec: Codes loading skeleton and waiting cards. Merge `2430dd1` |
| #252–#257, #259 | 3 Dec: Picks/Slips/Trends skeleton (#252), Today date strip snap (#253, #259), hide under-5-leg parts (#254), API stale-while-revalidate and self warm-up (#255), data-deletion page (#256), render.yaml matches live (#257) |
| #265 | 3 Dec: Play 0.4.60 (vc83) removes AdMob and Play Billing from the Play flavour. Official AAB run 47097248488, QC run 47097254668. Merge `b208d9e` |
| — | 3 Dec, about 12:18 GMT: 0.4.60 (vc83) submitted to Google Play for production review. Internal testing moved from 0.4.57 vc80 to 0.4.60. See §11. |
| #258, #260, #262, #263 | 3 Dec: native QC for every tab with layout checks, longer Maven retry; Play wording fix |
| [#250](https://github.com/OriginalSolution/Betspapa/pull/250) | 3 Dec: fix for a #246 regression. Pages redirects `/picks` to `/picks/`, and the tab shell compares exact paths, so Picks/Slips/Trends rendered blank. `src/main.tsx` now strips the trailing slash before the router starts. Merge `2ea743b` |
| [#248](https://github.com/OriginalSolution/Betspapa/pull/248) | 3 Dec: crests painted on tiers by the API; leg crests preferred on first paint. Merge `6c91081` |

A 3 Dec read-only audit found: the live web and API were healthy; crest coverage on the API was 100% (the "22%" seen in early screenshots was the first-paint initials stand-in); the Download button linked to a non-existent asset; deep links 404'd; the Codes tab looked blank while loading and hid empty strategies. #245–#248 fix those. Post-deploy QC screenshots are in `/workspace/betspapa-audit/after/` on the build box (not in the repo).

## 9. Open items and known issues (ranked)

Do not start items marked "owner" without the owner's yes.

1. **S27 first real booking.** Confirm after 21:00 GMT that Handicap balance books (or honestly says 0 qualified), legs sit in the stated bands and under 1.50, and parts hold 5–50 picks.
2. **GitHub sideload release of 0.4.60.** Not made. Needs the owner's yes. When approved, run the Sideload APK workflow (`workflow_dispatch`) and attach the signed APK to a GitHub release (any `.apk` name works for the Download page). That workflow failed once on 2 Dec 08:02 and then passed.
3. **Play production review** of 0.4.60 is in flight (submitted 3 Dec 2026, about 12:18 GMT). Watch for Google's result (up to 7 days). Managed publishing is OFF, so an approval goes live by itself. See §11.
4. **Shots Outside Box** needs 8 of 10 on both teams. It books Thursday 21:00 GMT. Do not lower the bar.
5. **PR #137** (multi-slip tracking): closed 3 Dec 2026 as superseded by #151/#152.
6. **PR #160** (native QC): closed 3 Dec 2026; main already had the workflow, and the useful parts landed in #258.
7. **API is slow right after a deploy** (mitigated in #255 with stale-while-revalidate headers and a self warm-up 20 s after boot; re-measure on the next deploy) (health took 31 s, `/api/codes` about 45 s cold, `view=app` 9 s on 3 Dec shortly after deploys; normal is under 1 s). The skeleton covers Codes; Picks has no skeleton and looks blank while loading. Worth a look at cold start and `/api/codes` size (1.1 MB). The skeleton covers it. Consider compression or caching.
8. **Dynamic routes** (`/codes/:id`, `/match/:id`) still reach the app through `404.html`, so the status code is 404 for a direct hit.
9. **`render.yaml`** now mirrors the live service (#257); the README may still lag. **`RENDER_DEPLOY_HOOK`** is unset, so the monitor cannot redeploy by itself.
10. **Suspended Render service** `srv-d9c2n3bbc2fs73b5eh80`. Delete only on an explicit yes.
11. **Signing key in old git history.** A rewrite needs the owner's yes. Do not recommit it.
12. **Branches.** 161 fully merged branches were deleted on 3 Dec 2026 (about 25 remain: unmerged or open work; review before deleting).
13. **After Play approval (owner).** Developer name stays TraffiAlert GH until the owner has the approvals. Pro billing and ads stay off; putting them back follows §11 and needs the owner's yes. A reviewer promo code is not needed (no paid features, no login). Products `betspapa_pro_weekly/monthly/yearly` exist as names only.
14. **Xiaomi swiped-away goal cheer** still to confirm.
15. **Build box disk.** `/workspace` was 100% full on 3 Dec; `npm` fails with ENOSPC there. Use `npm_config_cache=/tmp/npmcache` and work under `/tmp`.
16. **NerdyTips 50 (S28).** The Render login is set. First live pull on 5 Dec 2026 at 04:49 GMT: `configured: true`, `reachable: true`, `probeStatus: 200`, **622 tips, 622 unlocked**. The first share booking that morning did not return a code for any extra strategy; cause and fix are in §5.1 (“Share booking cause and drop logging”): the read-back key used a `marketId` that pick legs do not carry. **Live result (5 Dec 2026, 05:38–06:01 GMT):** after PR #275 S28 booked a real code on SportyBet and Football.com (read back identically on both desks) and the code was replaced by a clean rebook as kick-offs passed. It is small today (6 legs, total odds about 4.4–4.9) because the board is thin: of 623 NerdyTips rows only 85 matched a SportyBet fixture at 05:38, falling to 62 (05:50) and 19 (06:01, 0 passing the rules). Cause of the shrinking board: SportyBet’s `pcUpcomingEvents` catalogue answers `bizCode 19411 Rate Limit Exceeded` to the Render IP (46 `[fixtures] Catalogue schema changed … Rate Limit Exceeded` lines in 25 minutes after the deploy), so the fixture cache is not refreshed; it serves stale data for up to 60 minutes and then the extras board is empty. Remaining skips are by rule (price outside the band, no league table for the stronger-team rule, Under 2.5 never booked, Over 2.5 needs shots-on-target data, kicks off within 15 minutes). Fix (second PR, 5 Dec 2026): `server/upcoming.mjs` now recognises the rate-limit payload (`isRateLimited`), retries a limited page after 1.5 s and 4 s, loads pages two at a time instead of four, starts a 90 s cool-down (the cache is served instead of re-hitting the endpoint), does not escalate to the heavier split-by-market load when rate limited, and — most important — a partial load (some pages failed) keeps the earlier catalogue’s not-yet-started fixtures instead of replacing the board with the pages that happened to load. New Render log lines: `[fixtures] N catalogue page(s) failed; kept earlier fixtures for them (M in all).`, `[codes] <strategy> <slot> <id>: retiring <code> (N legs left of M): … offered, … kept, minimum 5` (a booked code is retired only when its own legs fall under 5; this line names why) and `live <code> drop (standings | last-5 form | odds band) <match>: <reason>` for legs stripped from a booked slip. On 5 Dec 2026 the first S28 code (BTAA4S, 6 legs, 4.38) was replaced by FAUVQZ (6 legs, 4.87), both read back identically on SportyBet and Football.com, and was then retired around 06:00 GMT when the board thinned to 19 fixtures; the new retire logs will show the exact leg reasons if it recurs. **Actual cause of that retirement (third PR):** the share desk returns the same code for the same selections, so S28 and the S29 ladder rung both held `BTAA4S`; `state.codes` is keyed by code, so when the ladder’s old wipe-on-empty path marked that row `superseded`/`readOk=false`, S28’s code died with it. `retireRow` (server/banker.mjs) now marks a code dead only when no other strategy’s order still lists it, and a booked NerdyTips slip is no longer re-judged on table/form data (only a leg whose own price left the band is removed). Test: `server/placeAgree.test.mjs`. Session cookie persistence (so a restart does not consume a new device slot), JSON login handling, and a 6-hour latch on `device_blocked` (never call reset-devices) shipped in a follow-up PR after that first pull. After it deploys, confirm `/api/codes` shows a `nerdytips` code and that `$ENGINE_DATA_DIR/nerdytips-session.json` exists (cookies only).
16. **SportyBet prices vs the standing rule.** The owner's rule is no SportyBet as an odds source, yet the Codes desks are SportyBet and Football.com and S27 and #242 read SportyBet market prices. Confirm with the owner exactly where the line sits before adding more SportyBet price reads.
17. A historical Classic week part `D9RZ3B` has 4 legs (settled, lost). Not a bug to chase.

## Next steps

1. Watch the Google Play production review of 0.4.60 (up to 7 days). Managed publishing is OFF, so an approval goes live by itself. See §11.
2. After the owner has the approvals, change the Play developer name from TraffiAlert GH if he wants that. Do not do it first.
3. Pro billing (and ads) later, only with the owner's yes, following the restore steps in §11.
4. Check the S27 board after the 3 Dec 21:00 GMT booking, and Shots Outside Box after the Thursday 21:00 GMT booking.
5. Ask the owner whether to cut a GitHub sideload release of 0.4.60.
6. Re-measure API latency after the next deploy, and reconcile the odds bands in §4 with the owner only if he wants that.

## 10. Build, test, deploy, release

```bash
git clone https://github.com/OriginalSolution/Betspapa.git
cd Betspapa
npm ci
npm test          # vitest + node --test (about 430 server tests)
npm run build     # tsc --noEmit && vite build -> dist/
npm run dev       # site :5173, API :8787 (Vite proxies /api)
npm run ci        # monitor judge tests + npm test + npm run build
```

Do one change per branch and pull request:

```bash
git checkout -b fix/<what> main
# edit, then:
npm run build && npm test
git commit -am "<what>" && git push -u origin fix/<what>
gh pr create -B main -t "<title>" -b "<why, how verified>"
gh run list --workflow CI -L 3          # wait for success
gh api -X PUT repos/OriginalSolution/Betspapa/pulls/<n>/merge -f merge_method=merge
```

(`gh pr merge --merge` also works in a terminal; in a non-interactive shell use the API call above.)

After merge: Pages (`Deploy Betspapa`) publishes the site in about 1 minute; Render redeploys the API in a few minutes (health may return 502 meanwhile). Verify:

```bash
curl -s https://api.betspapa.com/api/health
curl -sL -o /dev/null -w '%{http_code}\n' https://betspapa.com/picks
curl -s https://api.betspapa.com/api/codes | head -c 300
```

**Releases (owner's yes first).** Bump `android/app/build.gradle` (versionCode, versionName) and `src/lib/appVersion.ts` together, and the version pin in `native-qc.yml`. The Sideload APK and Play AAB workflows then build signed artifacts (see §3). A GitHub release with the `.apk` attached is a manual owner-approved step; the Download page picks it up by itself. The AI fixer and agents never publish, tag, or upload to Play unless the owner has said yes to that specific step. Production review of 0.4.60 was submitted on 3 Dec 2026 with his yes (see §11).

**Build-box tips.** Playwright with `channel="chrome"` works for QC; the bundled Chromium is not installed. Keep screenshots small. Do not delete other agents' files in `/workspace`.

When the product changes in a way the next person would miss, update this file and date it.

## 11. Play submission (submitted 3 Dec 2026, about 12:18 GMT)

**Status.** 0.4.60 (versionCode 83) was submitted to Google Play for **production review** on 3 Dec 2026 at about 12:18 GMT, after the owner's yes. Managed publishing is **OFF**, so the app goes live automatically once Google approves it. Watch for the review result (Google can take up to 7 days). Do not accept Play Terms of Service for the owner if the Console asks again.

**Console.** Use `/u/0`. Developer account: MEDIT USA LTD, id `6977922132613897579`. App id **`4974678700321192662`**. Never touch `4976459280848511213`. Internal testers: https://play.google.com/apps/internaltest/4699626149544871882


**Build.** Workflow `Play bundle` (`play-aab.yml`, `workflow_dispatch`). Official 0.4.60 run [47097248488](https://github.com/OriginalSolution/Betspapa/actions/runs/47097248488) on `main` @ `b208d9e` (merge of #265): artifact `betspapa-0.4.60-vc83-aab` (28.5 MB, kept 30 days), versionName 0.4.60, versionCode 83, targetSdk 36, signed with the upload key (SHA-256 `D0:B4:D5:86:87:33:F9:3E:05:50:77:FB:47:27:E4:D5:28:D4:25:65:D9:8C:7C:13:A5:8E:F7:84:3B:3C:A5:E7`, checked by the workflow), `app-release.aab` sha256 `f8d497949971572dfebc509e1880ad39b62dcd33ccb09fe6a0e1c66c529d0440`. `bundletool dump manifest` on that artifact contains no `AD_ID`, no `com.android.vending.BILLING`, and no `com.google.android.gms.ads` (the workflow fails if any of those return). Rebuild after any later app change; this hash then changes. The earlier 0.4.59 AAB (run 47089354572) is superseded.

**What went in the submission (12 changes in one go).** The production release covers 178 countries and regions plus rest of world; the en-GB store listing; the content rating questionnaire, resubmitted under category All Other App Types and rated ESRB M17+, PEGI 18 and IARC 18+, with age-restricted "gambling" promotion answered Yes; target audience 18+; privacy URL https://betspapa.com/privacy/; Ads No; Advertising ID No; Data safety with 4 data types collected and none shared, purchase history removed, and deletion URL https://betspapa.com/data-deletion/; Health apps none; trader status inherited from the developer account (trader), so no extra trader form was filled; category Sports.

**Internal testing.** Moved from 0.4.57 (versionCode 80) to 0.4.60 (versionCode 83). That replacement was required before production could be submitted.

**Lesson.** An old active artifact that still has `AD_ID` on any testing track blocks production submission with "Incomplete advertising ID declaration", even when the new declaration is No. The fix is to replace every testing-track build with the no-`AD_ID` build (here, 0.4.60) before submitting.

**Warning only.** No deobfuscation file was uploaded. That did not block submission.

**Play flavour.** Copy-only: no bookmaker names, logos, links or Load button; tiers 10/10, 9/10+, 8/10+; line "18+. Tips are analysis, not guarantees. Bet responsibly." on Picks; `PRO_UI_ENABLED` false. From 0.4.60 the Play AAB has **no AdMob SDK, no advertising ID permission, and no Play Billing library or BILLING permission**. The Play source set (`android/app/src/play/`) ships no-op Capacitor stubs and strips those entries from the merged manifest. The sideload APK still compiles the real plugins in `android/app/src/commercial/` (behind the Pro flag, which stays false). Server strategy text that names SportyBet or Football.com is reworded in the Play build (`neutralizePayload` in `src/lib/storeBuild.ts`, applied in `codesView`). All strategies, including both U4.5, Shots Outside Box, S26 and S27, reach the Play build through `/api/codes`.

**How to put ads or billing back for Pro (owner's yes first).** 1) Create the real AdMob app id and Play products. 2) In `android/app/build.gradle`, add the two libraries for the Play flavour too (or compile `src/commercial` for Play instead of the stubs). 3) Put the real `APPLICATION_ID` in the Play manifest and drop the `tools:node="remove"` lines for BILLING and AD_ID. 4) Bump versionCode/versionName, turn `PRO_UI_ENABLED` on only when products and real ad units exist, update the privacy policy and Data safety form, rebuild, and QC.

**Native QC.** `native-qc.yml` (PR runs when the QC files change, or `workflow_dispatch`) runs `TabsQcTest` for the sideload and Play flavours at 360, 412, Z Fold cover (280dp), Z Fold inner (673dp), tablet (800dp), landscape (915x412), large font (1.3) and a cutout/safe-area profile. It photographs Today, Picks, Codes, Slips, Trends, More and Settings (plus a scrolled-to-bottom shot), checks the header and tab bar are on screen and the last row clears the tab bar, and (Play) fails on any bookmaker name or Load button. Screenshots are the artifact `native-qc-play` / `native-qc-sideload`. Green run for 0.4.60: [47097254668](https://github.com/OriginalSolution/Betspapa/actions/runs/47097254668) (both flavours, all 8 profiles, all 7 tabs). Earlier green run for 0.4.59: [47090224169](https://github.com/OriginalSolution/Betspapa/actions/runs/47090224169). The first run (PR #258) layout was clean at every size; it found bookmaker names in server rule text on the Codes tab in the Play build, fixed by #260. The old `AgreeQcTest` shots are best effort because that section depends on live data.

**Landscape "action row under tab bar" (#160).** At landscape widths the side nav replaces the tab bar, and the QC metrics show content clear of the tab bar at every phone size, so the gap does not reproduce. #160 is closed as superseded.

**Store pack.** `/workspace/play-submission/` on the build box (not in the repo; copy it somewhere durable if the box is replaced): listing text, Data safety answers, content-rating answers, app-content declarations, reviewer notes, contacts and URLs, owner-only list, screenshots.

**Data deletion.** https://betspapa.com/data-deletion/ (old `/delete-data/` still works). Linked from the privacy policy, Settings, and More. Privacy policy dated 3 Dec 2026.

**After review (owner).** Watch for Google's result. The developer name stays TraffiAlert GH until the owner has the approvals. Putting ads or billing back for Pro follows the steps above and needs the owner's yes. A GitHub sideload release of 0.4.60 also needs the owner's yes. A keystore-history rewrite is not needed for Play. Do not accept Play Terms of Service for the owner.
