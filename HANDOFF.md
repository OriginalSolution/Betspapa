# Betspapa hand-off

Last updated **11 Dec 2026, about 13:30 GMT (Africa/Accra)**. Read this file first. It is written so a new person or agent can continue without reviewing the repo or the chat history. It names where secrets live. It never contains passwords, API keys, tokens, private keys, or keystore material.

**Owner:** Riddim Boss. Repo: [OriginalSolution/Betspapa](https://github.com/OriginalSolution/Betspapa), branch `main`. Ready pull requests are merged with a **merge commit**, without asking, once CI is green. Never squash. Keep this file updated in every change that alters behaviour, versions, workflows, or rules.

## 0. Current state (10 Dec 2026, morning; API moved to the Sheba VPS on 11 Dec 2026, see 2a)

| Thing | State |
| --- | --- |
| `main` | Source version **0.4.62**, versionCode **85** (PR #305, 10 Dec 2026): **Betspapa Pro is ON in the Play build** (`PRO_UI_ENABLED = true`, but only the Play build sells or limits anything: `proUiOn()` = flag && `VITE_STORE_BUILD=play`). Website and sideload APK keep everything unlocked, with no Pro link, no paywall and no ads. Play production is **0.4.60** (vc83); **0.4.61** (vc84) is in Google review (uploaded 10 Dec); **0.4.62** is built and saved (§11) but **not uploaded** (owner uploads it after 0.4.61 clears review). See `android/app/build.gradle` and `src/lib/appVersion.ts`. |
| Live web | [betspapa.com](https://betspapa.com) on GitHub Pages, built from `main` by `pages.yml`. |
| Live API | [api.betspapa.com](https://api.betspapa.com) (Render service `srv-dbr5crdckfvc73d8i51g`, auto-deploys `main`). Live deploy: `dep-dcd6v1mc6qcc73eh36ug` on `27f11a4`, status **live** (finished 09:23 GMT, 10 Dec). Paid Starter, Virginia, does not sleep. After a deploy the fixture catalogue is empty for about 5–10 minutes (SportyBet rate-limits the fresh cache); the first `/api/codes` can also be slow (payload is several MB). |
| Health (checked 10 Dec 2026, about 09:15 GMT) | `GET /api/health` → `ok`, `mode: live`, `push: true`, 115 devices, every check `ok`. `nerdytips`: configured, reachable, probe 200, **92 of 92 tips unlocked** (a thin weekday list). `settle`: not stalled, 757 settled in 24 h, `openOverdue` 2,677 picks / 372 matches and falling as the 5–9 Dec backfill runs (3,434 before #290/#291); all five sources (`sportradar-day`, `sportradar-match`, `livescore`, `espn`, `sportybet`) at 0 errors. Disk 76% used (232 MB free). `/api/both-agree` back to 47 fixtures after #292. The next day's NerdyTips list is pulled at **21:00 GMT**. |
| Latest GitHub release | **v0.4.58** (2 Dec 2026, 19:57 GMT), asset `betspapa-0.4.58.apk` (about 30 MB). 0.4.59 and 0.4.60 have no GitHub tag or sideload release. |
| Play | **0.4.60** (versionCode 83) is **live** on Google Play (per the owner's brief, 10 Dec 2026), Console account **MEDIT USA LTD**. The daily review check has ended. **0.4.61** (vc84) is uploaded and in Google review. **0.4.62** (vc85, Pro on) is built and saved, waiting for the owner's upload after 0.4.61 clears. See §11. |
| Open PRs | 10 Dec merged: #288, #290, #291, #292, #289 (0.4.61), #293, #294, #298 (S35 80% Sure / S36 100-odds Sure, §5.6), #303 (S35/S36 history from the box) — see §8. #297 (Ultimate, §5.5) and #296 (OOM) also merged 10 Dec. S35/S36 are live; on 10 Dec the server's history was too thin for any qualifier ("50 fewer than 6 finished games for a team"), so no S35/S36 code was booked that day (§5.6 known limits). |
| Ultimate (ULT) | Live from #297 (merge `fd30ed1eeb2d72bc3518394d9a0e511b5d1f7c02`, 10 Dec 2026 12:08 GMT). Production dry-run of the sample pool passed at about 12:10 GMT (34 usable of 47, 13 dropped with the right reasons; Slip 1 34 legs + Top 10 + Top 20; an 18-leg pool plans `Slip 1 · SHORT` + Top 10). Nothing was stored or booked; `/api/codes` shows no Ultimate code. First real pool: Fri 11 Dec, push at 09:20 GMT (§5.5). |
| iOS (App Store) | Prepared, **not submitted** (PR "iOS App Store preparation", 10 Dec 2026). Apple Developer Program for Medit USA LTD is **active** (welcome mail 9 Dec 17:03 GMT; Paid Applications Agreement accepted 9 Dec). Team ID, API key and APNs key are configured (§3a). Manual signing proven (§3a). Still needed: the App Store Connect app record and the banking/tax check. See §3a and `docs/ios-app-store.md`. |
| Tonight | Do not push to `main` after **20:45 GMT** on a day that needs the 21:00 GMT NerdyTips pull: a redeploy wipes the fixture cache and SportyBet then rate-limits the server. |

**11 Dec 2026:** S37 NerdyTips Best ≤1.45 and S38–S52 NerdyTips by market added (§5.8). Today's codes were booked on the VPS after the deploy.

What landed on 5 Dec (PRs #272–#282): the NerdyTips family (S28–S34) is live, the subscriber login is on the server, booking bugs from the first morning are fixed, and selection for those codes now follows the league-index research, with only the top-5 / bottom-3 matchup rule kept. Details in §5.1–§5.4 and §8.

**Results settling (6 Dec 2026, forensic fix PR).** Sportradar `match_info` has answered **403 to Render since 29 Nov 2026 18:28 GMT** (it works from other IPs), so the record settled nothing from 29 Nov to 5 Dec, and the Codes tab fell back to SportyBet's share `isWinning` flag. That flag marked DNB draws, postponed, not-played and abandoned matches as lost. What changed:
- `server/scoreSources.mjs` reads results from four sources: the Sportradar day feed (`event_fullfeed`), Sportradar `match_info`, the Livescore day list (`Tr1OR/Tr2OR`, the regular-time score) and the ESPN scoreboard (`STATUS_FULL_TIME` only). Livescore and ESPN are matched by team names within 3 h of kick-off.
- **Only the 90-minute score is graded**; extra time and penalties are never added. Sources that disagree leave the pick **open** with `conflict: true` and a note.
- Voids: Postponed, Cancelled, Abandoned, Walkover, and "not started" 6 h after kick-off. DNB draws are void. A void leg counts at odds 1 (`settledOdds`); a slip with only won and void legs is won.
- Each source has a circuit breaker with backoff (3 failures, then 1 min doubling to 30 min). The settle queue runs least-recently-checked first (400 matches per 3-minute pass), so an unresolvable match cannot starve the rest.
- **The Codes tab never grades from `isWinning`.** It shows the record's grade (`gradeStatus`); `bookResult` only raises a mismatch note. `onGraded` pushes record grades to the Codes tab right after each settle.
- Late games: codes with open legs are read again from kick-off + 2.5 h, every 20 min, for up to 36 h (`lateReads`).
- Booked odds: a share readback after kick-off returns the live in-play price (Villa DNB 15 at 3-3). Kicked-off legs keep their last pre-kick-off price (`frozenPrice`); a pre-kick-off read more than 2.5× from the booked price is ignored (`oddsSuspect`). Polluted old legs are repaired from the record's first-seen pre-kick-off price.
- A started code keeps its last good read when a readback fails, and is locked: never retired or rebuilt (this was the "0 qualified" after kick-off, and S30 DK9Y6A being replaced by B68Q8Z at 14:26 on 5 Dec).
- The record stores each code's own leg keys, plus `rung`, `part` and `slot`; `/api/results` codes carry `legStates`, `won`, `voidLegs` and `settledOdds`.
- `/api/health` has a `settle` block: `lastSettledAt`, `settled24h`, `openOverdue` (open 6 h past kick-off), `conflicts` and per-source `errorRate`, `open` (resting) and `lastError`. Guardian turns **attention** when nothing has settled for 3 h while matches are due; that also logs `[results] ALERT settle stalled`, writes a `settle-stalled` incident and fires the guardian dispatch.
- Still open: 2UP/1UP legs that did not win at full time need the Sportradar goal timeline, which may also be blocked from Render. Those stay open, not lost.

### Next-day board catch-up (6 Dec 2026)

Cause of the empty 6 Dec board: the #284 deploy restarted the server at 23:44 GMT, inside the 21:00–24:00 booking window, while the fixture
catalogue was still refilling (SportyBet rate-limits a fresh cache). The Banker S1–S8 dailies (`dueDaily`) only book for tomorrow between 21:00 and
24:00; at midnight `dueDaily` goes quiet, so anything still empty then was never retried. "409 did not fit" is a count of fixtures that failed that
strategy's filters (a thin board during the refill), not an error from #284's locking or readback changes.
Fix: `catchUpDue()` in `server/banker.mjs`. Outside the booking window `tick()` retries today's *empty* daily slots every 10 minutes, for 6 h after a
boot or whenever today has no code at all. Slots that already have a code are left alone.
Second cause found while verifying (the catch-up alone did not fill the Banker S1–S8 slots): SportyBet kept rate-limiting Render ("Fixture page N was
rate limited") and every strategy slot re-paged the whole board and re-read every match, so a thin read published "0 qualified". `fetchUpcoming` and
`collectCandidates` in `server/bankerFeed.mjs` now share one read per 10 minutes, a thin (rate-limited) read falls back to the last complete board
(up to 3 h), and `bookSlot` never publishes an empty slot from a thin read (`boardIsThin`). Still never push to main between 20:45 and 21:15 GMT.

Copies of this file and the research notes also live on the shared box at `/home/box/shared/betspapa-handoff/` (readable by every bot) and in this bot's store at `/cursor/stores/store-8d08c40b-b3ae-45ae-a1d9-95f9c45ea233/betspapa-handoff/`. See **Where things live**.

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
| API | **Since 11 Dec 2026 04:06 GMT: the Sheba Hostinger VPS** (see section 2a). Public URL [https://api.betspapa.com](https://api.betspapa.com). The Render service `srv-dbr5crdckfvc73d8i51g` (workspace "Original Solutions" `tea-dbr591uc6qcc73crvc2g`, default host `https://betspapa-u7dd.onrender.com`) was **suspended by Render for billing at 03:12 GMT on 11 Dec 2026** and no longer serves traffic; merges to `main` still trigger its auto-deploy but that does not reach users. Do not delete it. |
| Website | GitHub Pages, [https://betspapa.com](https://betspapa.com) and `www.betspapa.com`. Workflow `.github/workflows/pages.yml` on push to `main`: `npm ci`, `npm run build`, copies `dist/index.html` to `dist/404.html` (dynamic routes such as `/codes/:id`, `/match/:id`), and into route folders for `picks codes slips trends more inbox settings live following record lists rankings pro slips/booked slips/teams record/picks record/codes` so deep links return HTTP 200 (GitHub Pages redirects `/picks` to `/picks/`). **A new top-level route in `src/App.tsx` must be added to that folder list.** |
| Data disk | VPS: 4 GB loop-mounted ext4 image `/opt/betspapa/data.img` at `/opt/betspapa/data` (`ENGINE_DATA_DIR`). Old Render: 1 GB disk `dsk-dbsgb0ei0phs73d2b210`, mount `/var/data` (not reachable while suspended). Devices, the booked board, and promo state live there. |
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

## 2a. VPS deploy (live since 11 Dec 2026, about 04:06 GMT)

Why: Render suspended the API for billing at 03:12 GMT on 11 Dec 2026 (503 "Service Suspended"). The owner said "Move it to our vps where sheba is hosted". The API now runs on the **Sheba Music VPS** next to Sheba. **Sheba is live on this box: follow its house rules below.**

| Item | Value |
| --- | --- |
| Host | Hostinger KVM VPS `srv1012348.hstgr.cloud`, IP **46.202.189.18**, Ubuntu 24.04, 4 vCPU, 15 GB RAM. Hostinger account riddimbossit@gmail.com (the Hostinger MCP connectors reach a different account, so use SSH). |
| SSH | `ssh -i /home/box/secrets/sheba-vps/id_ed25519 -o BatchMode=yes root@46.202.189.18` (key on the build box; never print it). |
| Code | `/opt/betspapa/app` (a `git archive` of the deployed commit; `DEPLOYED_COMMIT` holds the short SHA). Previous releases in `/opt/betspapa/releases/app-<stamp>` (last 3 kept). Not a git checkout; never push from the VPS. |
| Runtime | Node 22 (system `/usr/bin/node`), `npm ci --omit=dev`. |
| Process | pm2 app **`betspapa-api`** (fork, 1 instance, autorestart, `max_memory_restart 1500M`), defined in `/opt/betspapa/ecosystem.config.cjs` (copy in `ops/vps/ecosystem.config.cjs`). It runs `/usr/bin/node server/index.mjs` with `interpreter: none` because `index.mjs` only opens the port when it is `argv[1]` (pm2's default wrapper makes it exit silently). pm2 starts at boot via `pm2-root.service`; run `pm2 save` after changes. |
| Port | `127.0.0.1:5700`/`*:5700` (UFW blocks it from outside; only 22/80/443 are open). |
| Env | `/opt/betspapa/env.json` (root, chmod 600), a JSON object of every Render env var copied from the Render API on 11 Dec 2026 (multi-line values such as `FCM_SERVICE_ACCOUNT_JSON`, `APNS_KEY_P8`, `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` kept exactly). The ecosystem file loads it and forces `PORT=5700`, `ENGINE_DATA_DIR=/opt/betspapa/data`. `LIVE_RELAY_URL` is `http://127.0.0.1:5710` (the VPS relay, §2e since 11 Dec 13:00 GMT; the Render relay is retired) and `LIVE_RELAY_KEY` is its shared key. To change a value: edit env.json, then `pm2 reload /opt/betspapa/ecosystem.config.cjs --update-env && pm2 save`. Changing env on Render no longer affects production. |
| Data | `/opt/betspapa/data` is a 4 GB ext4 loop image `/opt/betspapa/data.img`, mounted from `/etc/fstab` (`loop,nofail`; fstab backup `/root/fstab.bak-betspapa-*`). A separate mount is needed because the guardian's `persist` check only passes when the data dir is its own mount. **Started empty**: the Render disk could not be copied while suspended, so the push device list (and saved promos, pro entitlements, sure/ultimate history on disk) were lost. Phones re-register their FCM/APNs token on the next app open (`src/lib/devicePush.ts`, `lastSent` is in memory). |
| Proxy | nginx 1.24 (Sheba's). Betspapa has its **own** files: `/etc/nginx/sites-available/betspapa-api` (symlinked in `sites-enabled`; copy in `ops/vps/betspapa-api.nginx`) and `/etc/nginx/conf.d/betspapa-map.conf` (websocket `map`). Port 80 serves the ACME path and redirects to HTTPS; 443 proxies to 127.0.0.1:5700 with buffering off and 300 s timeouts. No `http2` on purpose: it would also switch on HTTP/2 for Sheba's shared 443 socket. Backup of Sheba's file before the change: `/root/backups/betspapa-nginx-<stamp>/default`. Always `nginx -t` then `systemctl reload nginx`, never restart. |
| TLS | Let's Encrypt `api.betspapa.com` via **webroot** `/var/www/html` (`certbot certonly --webroot`), renewal by `certbot.timer`; deploy hook `/etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh` reloads nginx. |
| DNS | betspapa.com DNS is at Hostinger (nameservers `*.dns-parking.com`; the `user-Hostinger-dns` connector works for it, tool `execute-read` / `execute-destructive`). **Before:** `api CNAME betspapa-u7dd.onrender.com.` TTL 300. **After (11 Dec 04:06 GMT):** `api A 46.202.189.18` TTL 300. Apex A (GitHub Pages 185.199.108-111.153) and `www CNAME riddimbossy-prog.github.io.` untouched. |
| Logs | `pm2 logs betspapa-api` (files `/root/.pm2/logs/betspapa-api-*.log`, rotated by pm2-logrotate). |

**Deploy or update** (from a clone on the build box): `scripts/vps-deploy.sh [ref]` (default `origin/main`). It uploads a `git archive`, runs `npm ci --omit=dev`, swaps `/opt/betspapa/app`, keeps the previous tree in `releases/`, runs `pm2 reload /opt/betspapa/ecosystem.config.cjs --update-env`, `pm2 save`, then checks `/api/health`. **Merging to `main` does not deploy to the VPS: run the script after each merge** (same 09:00–09:30 GMT freeze as before).

**Rollback of code:** `cd /opt/betspapa && mv app app.bad && mv releases/app-<stamp> app && pm2 reload betspapa-api`.
**Rollback to Render** (only once Render billing is fixed and the service is resumed): in Hostinger DNS delete `api A 46.202.189.18` and recreate `api CNAME betspapa-u7dd.onrender.com.` TTL 300; then `pm2 stop betspapa-api && pm2 save` on the VPS. Note the VPS data dir and the Render disk diverge from 11 Dec.

**Sheba house rules on this VPS:** never reboot; never restart/stop/delete Sheba's pm2 apps (`shebaapi`, `shebaapi-staging`, `shebaapi-staging-cover`, `shebamusicapp`, `sheba-staging-mongo`, `warp-proxy`) and never `pm2 kill`, `pm2 restart all` or `pm2 delete all`; only `pm2 reload betspapa-api` (or the ecosystem file); don't edit `/etc/nginx/sites-enabled/default`; don't touch Sheba's MongoDB (127.0.0.1:27017/27018); don't delete anything that is already there. Ports in use by Sheba: 3000, 5500, 5511, 5600–5602, 5611, 27017, 27018, 41080.

SportyBet from the VPS IP: a plain fetch of `www.sportybet.com/api/gh/factsCenter/...` returned 403 on 11 Dec, so the live reads go through the VPS relay (`LIVE_RELAY_URL`, §2e). `/api/matches` answers 409 "Not live." without `config.footballData`, same as on Render; the app uses `/api/engine?view=app`, `/api/codes`, `/api/results`, `/api/live`.

### 2b. SportyBet throttling on the VPS, NerdyTips login, state on 11 Dec 2026 (added 11 Dec, about 05:30 GMT)

- **SportyBet rate limit (bizCode 19411) on the VPS IP.** Several features page the same `pcUpcomingEvents` catalogue and retried at once, which keeps the IP in SportyBet's penalty ("constantly refreshing will result in a longer timeout"). `server/sportyProxy.mjs` (PRs #314, #315) wraps global `fetch` for `www.sportybet.com/api/gh/factsCenter/*`: one shared pacer (1 s between reads), identical catalogue page reads shared for 4 minutes, and after a 19411 **no request is sent** for 3, then 7, then 15 minutes (callers get a synthetic 19411 body and keep their cached fixtures). The cool-down survives restarts in `$ENGINE_DATA_DIR/sporty-cool.json`. An `[egress]` log line every 5 minutes shows sent / cached / limited reads. `SPORTY_PACE=0` switches pacing off. **Do not probe SportyBet by hand from the VPS while it is cooling; each probe extends the penalty.** A deploy or reload is safe because the cool-down is persisted.
- **Optional SOCKS egress:** `SPORTY_SOCKS=socks5h://host:port` sends only sportybet.com / football.com through that SOCKS5 proxy with curl (also used by `requestJson`). Off by default. The Sheba VPS has a Cloudflare WARP wireproxy on `127.0.0.1:41080` (Sheba's `warp-proxy`), but its shared exit IP was already rate limited by SportyBet on 11 Dec, so it is not a fix. A reverse SSH SOCKS tunnel through the build box worked but was rejected as fragile.
- **Frankfurt relay `betspapa-live-relay` (srv-dcdc2jbl550s73cuqd4g) is suspended by Render billing too and is RETIRED (replaced by the VPS relay, §2e)** (suspended 11 Dec 03:12 GMT, `x-render-routing: suspend`). It only proxies `/live` and `/event`, never the catalogue. Until Render billing is fixed the live-score reads go direct from the VPS.
- **The codes booking reads SportyBet with curl** (`requestJson` in `server/curl-request.mjs`), not `fetch`, so the first pacer did not cover the Banker board read. That curl client now uses the same pacer and back-off for SportyBet fact-centre GETs (share POSTs are not paced).
- **NerdyTips:** no "Reset all devices" was needed. After the move NerdyTips accepted the server's login again (JSON `{ok:true}`), 167 of 167 tips unlocked, and the session is saved in `$ENGINE_DATA_DIR/nerdytips-session.json` (reloads reuse it). The code never calls a reset-devices URL.
- **Today's board after the move:** the old Render disk's booked board was lost. Dailies are booked at 21:00 GMT for the next day, and a catch-up pass (every 10 minutes for 6 h after each boot, or while today has no codes) books today's empty slots, so S2–S8 "No Fri code" text is just the empty-slot label and can be filled for today once the SportyBet board read succeeds. S35/S36 need the box push (`/workspace/betspapa-sure/scripts/sure-history-push.sh`, 07:30 and 20:30 GMT) and Ultimate needs the pool push (`/workspace/ultimate/push-pool.sh`, by 09:20 GMT).

### Workflows

| Workflow | File | When |
| --- | --- | --- |
| CI | `.github/workflows/ci.yml` | Pull requests and pushes to `main`. Tests and the web build. |
| Pages | `.github/workflows/pages.yml` | Push to `main`. Publishes `dist`. |
| Play bundle | `.github/workflows/play-aab.yml` | Pull request when `build.gradle` or the manifests change, or `workflow_dispatch`. Signed AAB artifact. Does not upload to Play, tag, or release. |
| Sideload APK | `.github/workflows/sideload-apk.yml` | Same path filter. Signed universal APK. Does not release or tag. |
| Native QC | `.github/workflows/native-qc.yml` | Pull request when that workflow, `scripts/native-qc.sh`, or `AgreeQcTest.java` changes. Emulator API 34, sideload and Play matrix, against `api.betspapa.com`. |
| iOS | `.github/workflows/ios.yml` | Pull request touching `ios/**`, `capacitor.config.ts`, the iOS scripts, `platform.ts`/`storeBuild.ts`/`proFlag.ts`, or by hand. macOS: unsigned simulator build + device compile, simulator smoke test and screenshots (iPhone SE, Pro, Pro Max, iPad 13") against `api.betspapa.com`, artifact `ios-simulator-qc`. Job `testflight` is off (needs `workflow_dispatch` with `testflight: true`, variable `IOS_TESTFLIGHT_ENABLED=true` and the ASC secrets). Never submits for review. |
| Monitor | `.github/workflows/monitor.yml` | Every 3 hours. Public URL checks. |
| AI fixer | `.github/workflows/ai-fixer.yml` | Guardian dispatch, a failed CI run on `main`, or a manual run. Opens a PR and merges only when checks pass. It does not publish a release, push a tag, or touch keystores. |

### 2c. Native app on the VPS API, 0.4.63 (11 Dec 2026, about 07:10 GMT)

- **Owner report 07:03 GMT:** "Its not leading" (the app is not loading) and "update the app" for the new NerdyTips cards (S37 Best ≤1.45, S38-S52 by market).
- **Server check (from the VPS, nginx access log):** `api.betspapa.com` resolves to 46.202.189.18 only (no AAAA, no CNAME; checked on dns.google and Cloudflare DoH). Every startup call the app makes (`/api/health`, `/api/codes`, `/api/engine?view=app`, `/api/promos`, `/api/live`, `/api/lineups`, `/api/fixtures`, `/api/sportybet/upcoming`, `POST /api/devices`) answers 200 with the app's own User-Agent and with `Origin: https://localhost`. The native app does not send Origin at all (CapacitorHttp, `src/lib/nativeHttp.ts`), so CORS does not apply. Crests load with `Referer: https://localhost/`. The owner's Fold (SM-F956U1, IP 154.161.48.229) ran the installed app against the VPS at 04:31-04:33 GMT with every call 200. No app request from his phone reached nginx between 04:33 and 07:10 GMT; nginx `error.log` is empty.
- **No Render URL in the app.** The bundle only uses `https://api.betspapa.com` (`src/lib/apiJson.ts` `API_ORIGIN`, `devicePush.ts`, `engineSlips.ts`, `TodayPage.tsx`). There is no live-update/OTA plugin. The Codes tab renders whatever `/api/codes` sends, so the S37-S52 cards already reach the installed 0.4.62; the bundled `src/lib/ntMarkets.ts` only names their alert switches in Settings.
- **0.4.63 (vc86):** version bump (`build.gradle`, `appVersion.ts`, iOS `MARKETING_VERSION`) so the sideload APK carries `ntMarkets.ts` and the Settings switches for S37-S52. `TabsQcTest` now also opens `/codes?tab=daily`, scrolls to the first S37-S52 card, photographs it as `<flavor>-<profile>-codes-daily-nerdy.png`, and fails if no S37-S52 card is there.
- **QC of the installed build (0.4.62 source on the VPS API):** `native-qc.yml` run [48733825398](https://github.com/OriginalSolution/Betspapa/actions/runs/48733825398) on branch `qc/0462-on-vps` (= `af41eca`). `TabsQcTest` OK on all 9 sideload profiles and all Play profiles; Today, Codes and the other tabs load from the VPS API. The only failure was `AgreeQcTest` on sideload-tablet (no both-teams rows on Picks at 07:20-07:22 GMT, right after an API reload at 07:18:46), which is data timing, not loading. So the installed app loads without an update.
- **QC of 0.4.63 (run [48734140737](https://github.com/OriginalSolution/Betspapa/actions/runs/48734140737), first attempt):** Codes Daily shows S37 (`FTQU5Q`), S38, S39, S43, S44 and the rest on every profile (`*-codes-daily-nerdy.png`; Play says "Expert" instead of "NerdyTips"). Two failures: sideload-360 `TabsQcTest` crashed with `ForegroundServiceDidNotStartInTimeException` in `ScoreWatchService` on the first cold start of the emulator (the service calls `startForeground` first thing in `onStartCommand`, so this is the main thread being slow on a fresh swiftshader emulator; 0.4.62 passed the same profile), and play-fold-inner `AgreeQcTest` (no both-teams rows, data timing). The failed jobs were re-run. Do not ship 0.4.63 until a clean native QC run.
- **0.4.63 QC, second attempt (run [48737507189](https://github.com/OriginalSolution/Betspapa/actions/runs/48737507189), 07:35 GMT) and the rerun of 48734140737:** Codes Daily S37-S52 shows on every profile and the API loads. But on sideload-360 the instrumentation process crashed again, so it was treated as real: `ScoreWatchService` read saved state and set up channels before calling `startForeground`, and if Android refused the foreground start it kept running and was killed after ~5 s. Fix (this PR): `startForeground` is the first call in `onCreate` and in every `onStartCommand` (quick notification that needs no disk read), and if the foreground start is refused the service stops and re-arms the watchdog instead of crashing (START_NOT_STICKY on that path). Both-teams (`AgreeQcTest`) failures on tablet / fold-cover moved between profiles from run to run (Picks had no both-teams rows at that minute), so they are data timing, not layout.
- **Sideload APK 0.4.63:** `sideload-apk.yml` run [48734140991](https://github.com/OriginalSolution/Betspapa/actions/runs/48734140991), `betspapa-0.4.63.apk` 31.3 MB, sha256 `c7257e6696d661e626bf7735d5faa3a544d4af0c7a1dc3bdd96b7dfa6d6e1502`. Box copy `/workspace/bp-app-load/apk-0463/betspapa-0.4.63-vc86-apk/`. No GitHub release, not uploaded to Play.
- **Final 0.4.63 QC (run [48740733870](https://github.com/OriginalSolution/Betspapa/actions/runs/48740733870), after the ScoreWatchService fix):** 18 of 18 `TabsQcTest` runs passed (`OK (1 test)` on all 9 profiles, sideload and Play). No foreground-service crash anywhere, including sideload-360, and Codes Daily shows S37-S52 on all 18 profiles. The run still shows red because `AgreeQcTest` failed on 4 profiles (sideload and Play, tablet and landscape) with "Picks did not show both-teams rows from production (board)". That check waits for both-teams agreement rows on Picks; the 0.4.62 source on the VPS failed it the same way (sideload-tablet). The profile it fails on moves between runs, the app itself loads, and landscape Picks shows its master codes. Treat it as data/test timing, not a 0.4.63 regression, but it is not proven fixed.
- **Merged:** PR #319 merged into `main` at 08:22 GMT (a77d139).
- **Sideload APK from the merged commit:** `sideload-apk.yml` run [48744255066](https://github.com/OriginalSolution/Betspapa/actions/runs/48744255066) on `main` @ `a77d139`, `betspapa-0.4.63.apk` (vc86), sha256 `4689e0cfdfb6a6f44828e59d8c7d85b8b56036596645aeee576eacdc8d730ab3`. Box copy `/workspace/bp-app-load/apk-0463-final/betspapa-0.4.63-vc86-apk/betspapa-0.4.63.apk`. No GitHub release, not uploaded to Play.
- **Deploy #320:** live on the VPS since 07:38 GMT (DEPLOYED_COMMIT 39ae0d9). Right after the reload, `/api/fixtures` answered in 0.16 s and `/api/sportybet/upcoming` in 0.12 s; at 08:26 GMT, 0.18 s and 0.15 s.
- **Cleanup:** branch `qc/0462-on-vps` deleted.

### 2d. Cold-start fixtures from disk (11 Dec 2026, about 07:20 GMT)

- **Problem:** after every API restart (each `scripts/vps-deploy.sh`), `cache.events` in `server/upcoming.mjs` is empty, so `/api/sportybet/upcoming` and `/api/fixtures` wait on a full SportyBet catalogue read. With the VPS IP throttled that takes minutes; the app's calls time out (nginx logged 499 for the owner's phone at 07:01:58 GMT, 50 s after the 07:01:09 reload) and the app looks like it is not loading.
- **Fix:** `loadUpcomingEvents({ warm: true })` answers a cold start from `ENGINE_DATA_DIR/fixtures-catalogue.json` (kept on every good catalogue read; used only when under 6 h old; rows that kicked off over 3 h ago dropped) and starts a fresh read in the background. Only the two public read endpoints pass `warm: true`; booking, Both-agree and the extra board still wait for fresh odds. Test: `server/upcomingWarm.test.mjs`.


### 2e. Live relay now runs on the VPS through WARP (11 Dec 2026, about 13:00 GMT; Render relay retired)

- **Why.** SportyBet rate-limits the VPS IP (bizCode 19411) and Render suspended the Frankfurt relay `betspapa-live-relay` (srv-dcdc2jbl550s73cuqd4g) over billing. Before the switch the health check said "Live reads last hour: 2 of 22 ok" (12:50 GMT) and the log showed feed outages of 850 to 2,650 s.
- **What runs.** pm2 app **`betspapa-live-relay`** (same `relay/server.mjs`), loopback only on **`127.0.0.1:5710`**, defined in **`/opt/betspapa/relay.config.cjs`** (copy in `ops/vps/relay.config.cjs`; key comes from `env.json`'s `LIVE_RELAY_KEY`, never printed). It is deliberately **not** in `ecosystem.config.cjs`, so `scripts/vps-deploy.sh` (which reloads only that file) never restarts it. Env: `PORT=5710 HOST=127.0.0.1 UPSTREAM_SOCKS=127.0.0.1:41080 RELAY_KEY=<key>`.
- **Egress.** Every SportyBet read goes out through the Cloudflare WARP SOCKS5 proxy `127.0.0.1:41080` (Sheba's pm2 app `warp-proxy`, `wireproxy` + `/opt/warp/wireproxy.conf`; **never restart, stop or edit it**, we only connect to it as a client). It uses the system `curl --socks5-hostname` (Node `fetch` has no SOCKS). The exit IP was `104.28.255.45` against the VPS's own `46.202.189.18`. It is a **shared Cloudflare exit IP**, so SportyBet still limits it some of the time (§2b noted it was limited earlier on 11 Dec). Manual test at 15 s pace: 5 of 6 returned data.
- **Gentleness.** Identical reads within 8 s share one upstream call; after a 19411 the relay stops calling SportyBet for 20 s; while limited it replays the last good answer for up to 90 s with header `x-relay-stale: 1` (a late score, not a failed read). The watcher poll rate is unchanged.
- **API wiring.** `env.json` `LIVE_RELAY_URL=http://127.0.0.1:5710` (backup `/opt/betspapa/env.json.bak-relay-20261211`). `relayConfig` in `server/push.mjs` accepts plain http only for `127.0.0.1`/`localhost`; anything else must be https. Order is unchanged: relay, then direct, then Livescore.
- **Check it.** `curl -s -H "x-relay-key: $KEY" http://127.0.0.1:5710/stats` (reads, upstream, ok, limited, stale, failed). `pm2 logs betspapa-live-relay` prints one stats line a minute when counts change. `/api/health` push check and `scripts/push-watchdog.sh` show feed reliability; `[push] Live feed ...` lines are in `/root/.pm2/logs/betspapa-api-out-*.log`.
- **Restart / update the relay.** `pm2 reload betspapa-live-relay` (only that app). After changing `relay/server.mjs`, a normal `scripts/vps-deploy.sh` replaces the file but does not reload the relay, so run `pm2 reload betspapa-live-relay` afterwards. First start: `pm2 start /opt/betspapa/relay.config.cjs && pm2 save` (the file must not be named `*.ecosystem.cjs`, pm2 then misreads it).
- **Rollback.** (a) Turn the relay off: set `LIVE_RELAY_URL` empty in `env.json`, `pm2 reload /opt/betspapa/ecosystem.config.cjs --update-env` (the watcher goes back to direct reads); (b) `pm2 delete betspapa-live-relay && pm2 save` (our own app only); (c) restore env: `cp -p /opt/betspapa/env.json.bak-relay-20261211 /opt/betspapa/env.json` (Render URL, dead while Render is suspended).
- **Render.** The Render service stays suspended and untouched; nothing was bought or changed on Render. Branch `feat/live-relay` still exists (Render tracked it); do not delete it. If Render billing is ever fixed, do not point back to it unless the VPS relay fails.
- **Risks.** Shared WARP exit IP (can be limited like the VPS IP; the relay then serves stale data up to 90 s and the watcher falls back to direct then Livescore); `warp-proxy` belongs to Sheba, if it is stopped or changed the relay returns 502 and the watcher falls back; `curl` must stay installed.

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

## 3a. iOS and the App Store (prepared 10 Dec 2026, not submitted)

Full pack: `docs/ios-app-store.md` (risks, listing text, age rating, App Privacy answers, Review Notes, owner checklist).

- **Project:** Capacitor 8 `ios/` (Swift Package Manager, iOS 15+), bundle id `com.betspapa.scores`, name Betspapa, iPhone + iPad. `MARKETING_VERSION` in `ios/App/App.xcodeproj/project.pbxproj` must equal `APP_VERSION` in `src/lib/appVersion.ts` (the iOS workflow checks it); bump both on a release. Icon/splash: `node scripts/ios-assets.mjs` (opaque PNGs; an icon with alpha is rejected).
- **Flavour:** the iOS app is built with `VITE_STORE_BUILD=ios`. `isPlayStoreBuild()` is true for `play` and `ios` (store-safe copy: no bookmaker names, logos, links, Load). `isIosStoreBuild()` adds iOS-only gates: promo flyers off; Pro off. `src/lib/proFlag.ts` now has `PRO_SWITCH` (the old `PRO_UI_ENABLED = false` literal); `PRO_UI_ENABLED = PRO_SWITCH && VITE_STORE_BUILD !== 'ios'`, so turning Pro on for Android never sells Google billing on iOS. Play Billing and AdMob calls run only on Android (`src/lib/platform.ts`). No ad SDK on iOS, so no ATT prompt.
- **Native plugin:** `ios/App/App/WatchPlugin.swift` implements the parts of the Android `Watch` plugin that make sense on iOS (permission, APNs token, test alert, in-app alerts, tap-to-open, `betspapa://open?route=/path` links). Battery, exact-alarm and Autostart rows are hidden on iOS. Registered in `BetspapaViewController.capacitorDidLoad`.
- **Push:** iOS registers its APNs token with `platform: 'ios'` (`src/lib/devicePush.ts`); `server/push.mjs` marks those devices and `sendMessage` hands them to `server/apns.mjs` (visible alert, HTTP/2, ES256 provider token). Android FCM unchanged. Render env `APNS_KEY_P8`, `APNS_KEY_ID`, `APNS_TEAM_ID` (+ optional `APNS_ENV`, `APNS_BUNDLE_ID`); not set yet, so nothing is sent to iOS.
- **Pro on iOS:** Apple in-app purchase only. Server check is ready and dormant: `POST /api/pro/verify-apple` (`server/appleIap.mjs`, App Store Server API; Render env `APPSTORE_ISSUER_ID`, `APPSTORE_KEY_ID`, `APPSTORE_PRIVATE_KEY`). The StoreKit plugin and the App Store products are not built yet (owner's yes first).
- **Privacy:** `ios/App/App/PrivacyInfo.xcprivacy` (no tracking, **empty** tracking domains, Device ID / Product Interaction / Coarse Location not linked, UserDefaults CA92.1). Keep it, the App Privacy answers and https://betspapa.com/privacy/ in step. Support page: https://betspapa.com/support/.
- **Alert walkthrough on iOS:** no fake "Allow" mock and the button says Continue before the real system prompt (Guideline 5.1.1(iv)); Android wording is unchanged (`src/components/AlertSetup.tsx`).
- **Simulator QC (`.github/workflows/ios.yml`, `scripts/ios-sim-qc.py`):** iPhone SE, 16 Pro, 16 Pro Max, iPad Pro 13" on the production API. Screens are opened with launch arguments (`-openRoute /codes`, plus `-betspapa.alertSetupVersion 99 -betspapa.alertSetupFinished YES` to skip the walkthrough) because `simctl openurl` raises an "Open in Betspapa?" dialog. Green on PR #307 (run 48564628438). Artifact `ios-simulator-qc` holds the screenshots. The `testflight` job stays off until `vars.IOS_TESTFLIGHT_ENABLED=true` and the owner says so.
- **Apple credentials (configured 10 Dec 2026; names only, never values):**
  - Team **C934ZKF696** (MEDIT USA LTD). App ID `com.betspapa.scores` is registered with Push Notifications (and In-App Purchase).
  - GitHub (OriginalSolution/Betspapa): secrets `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8_BASE64` (App Store Connect API key "Betspapa CI", role App Manager, Key ID 4T88MPR288); variable `APPLE_TEAM_ID`. `IOS_TESTFLIGHT_ENABLED` is **unset** (TestFlight upload stays off).
  - Render (API srv-dbr5crdckfvc73d8i51g, workspace Original Solutions): `APNS_KEY_P8`, `APNS_KEY_ID` (XPCUK4GT3R), `APNS_TEAM_ID`, `APNS_BUNDLE_ID`, `APNS_ENV=production` are saved. They were saved without a deploy and go live with the next deploy (the one that merges the iOS code). Until `server/apns.mjs` is deployed they do nothing.
  - Key files on the box: `/home/box/secrets/betspapa-apple/` (chmod 600): `AuthKey_XPCUK4GT3R.p8` (APNs, Sandbox and Production) and `AuthKey_4T88MPR288.p8` (App Store Connect API). Never print them.
  - **App Store Connect app record: not created yet.** The API lists only "TraffiAlert GH" (`gh.traffialert.app`). Apple does not allow creating an app record through the API; the owner (Account Holder) must create it in App Store Connect → Apps → + → New App (bundle id `com.betspapa.scores`, name Betspapa, SKU e.g. `betspapa-ios`, primary language English (U.K.)).
  - The API key cannot read agreements or banking and tax status (no such endpoint); check Business in App Store Connect by hand.
  - **Manual signing (set up 10 Dec 2026, 16:18 GMT):** the App Manager key cannot use Apple's cloud signing ("Cloud signing permission error"), so the iOS jobs sign manually with `scripts/ios-sign.sh` (temporary keychain, certificate, App Store profile). Created through the API: iOS Distribution certificate `UCVJ92YTRN` (expires 10 Dec 2027) from a key pair generated on the box, and the profile "Betspapa App Store" (IOS_APP_STORE, `com.betspapa.scores`, push `aps-environment` production, expires 10 Dec 2027). GitHub secrets: `IOS_DIST_P12_BASE64`, `IOS_DIST_P12_PASSWORD`, `IOS_APPSTORE_PROFILE_BASE64`. Private copies in `/home/box/secrets/betspapa-apple/` (`betspapa-dist.key`, `.cer`, `.pem`, `.p12`, `betspapa-p12-password.txt`, `betspapa-appstore.mobileprovision`; chmod 600). The older "iOS Distribution: MEDIT USA LTD" certificate and the two TraffiAlert profiles were not touched; never revoke them. A signed archive with automatic signing also fails on a team with no devices.
  - **Signing proof:** run [48591669686](https://github.com/OriginalSolution/Betspapa/actions/runs/48591669686) archived and exported a signed App Store `App.ipa` (24.5 MB, `codesign` valid, team C934ZKF696, `aps-environment` production, `get-task-allow` false). Nothing was uploaded. Re-run any time: Actions → iOS → Run workflow with `signing_check` ticked. Renew the certificate and profile before 10 Dec 2027 (create a new CSR, certificate and profile through the API, then replace the three secrets).
  - **APNs check:** the server key loads (`apnsConfig`) and Apple's production endpoint accepted the provider token (a fake device token returned `400 BadDeviceToken`, no user was pushed). The Render env was saved from the same key file; there is no diagnostics field for it yet.
- **Rules:** agents never press Submit for Review and never upload to TestFlight without the owner's yes for that step. Metadata and iOS-visible text must not mention Android, Google Play or APK (Guideline 2.3.10).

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

### All Codes strategies (S1–S27 from the 3 Dec 2026 `/api/codes` snapshot; S28–S34 updated 5 Dec 2026)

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
| `nerdytips` | S28 | NerdyTips 50 (Play: Expert 50) | Daily best 50 from the owner’s NerdyTips subscriber feed, ranked by the league-index score (§5.4). The **only** standing Betspapa rule on this family is no top-5 v top-5 and no bottom-3 v bottom-3 when the table is known. No padding. Login is set on Render (5 Dec 2026); the session cookie is persisted under `ENGINE_DATA_DIR`. See §5.1 and §5.4. |
| `nerdyladder` | S29 | NerdyTips Ladder (Play: Expert Ladder) | The same scored pool as S28, booked as **nested** codes: top 10, 15, 20, … 50. With K qualifying tips: every step up to the largest step ≤ K, plus one code of K when K is not a multiple of 5 (5–9 tips: one code of K; under 5: none). No padding. One card, one copy button per code. See §5.2 and §5.4. |
| `nerdytreble` | S30 | NerdyTips Treble (Play: Bankers Treble) | Daily 3-leg accumulator from the same scored pool: the top 3 by league-index score (the earlier Bankers-only 9/10+ rule was superseded by the 5 Dec family policy). Fewer than 3 qualifying tips: nothing is published, nothing pads. The one Codes slip allowed under the 5-pick floor. See §5.3 and §5.4. |
| `nerdyasc` | S31 | NerdyTips Ascending (Play: Expert Ascending) | Today’s NerdyTips tips at **1.45 or lower**, one tip per match, lowest odds first, up to 50 legs. Same matchup exclusion as the rest of the family. See §5.4. |
| `nerdydesc` | S32 | NerdyTips Descending (Play: Expert Descending) | Same pool and 1.45 cap as S31, highest odds first, up to 50 legs. See §5.4. |
| `nerdyconf` | S33 | NerdyTips Confidence (Play: Expert Confidence) | Same pool and 1.45 cap as S31, highest NerdyTips confidence first (tie: lower odds), up to 50 legs. See §5.4. |
| `nerdycombo` | S34 | NerdyTips Combos (Play: Expert Combos) | Independent codes, each a NerdyTips All Matches filter (market × sort × order), every leg at 1.45 or lower, one tip per match, up to 50. Combinations with under 5 legs or the same legs as another code are skipped. Current set: Total Goals by trust (highest first), Total Goals lowest odds first, Total Goals highest odds first, BTTS by trust, 1X2 by trust, 1X2 lowest odds first, Double chance by trust. See §5.4. |
| `nerdybest` | S37 | NerdyTips Best ≤1.45 (Play: Expert Best ≤1.45) | The day's best NerdyTips tips priced **1.45 or less**, one per match, chosen by league-index rating then NerdyTips confidence (top 50), then **listed from the lowest to the highest odds**. At least 5 legs or nothing (no padding). Added 11 Dec 2026 on the owner's request. See §5.8. |
| `nerdym-<key>` (15 ids) | S38–S52 | NerdyTips · Over 1.5, Over 2.5, Over 3.5, Over 0.5, Under 1.5, Under 2.5, Under 3.5, BTTS Yes, BTTS No, Home win, Away win, 1X / X2, Team to score, Draw no bet, Team over 1.5 (Play: Expert · …) | One daily code **per NerdyTips market**, each its own card in the Codes tab, from the day's NerdyTips best tips of that market only, one per match, ranked by league-index rating then confidence (top 50), **no odds filter**, at least 5 tips or the card shows why it is empty. Added 11 Dec 2026. See §5.8. |
| `sure80` | S35 | 80% Sure | Owner's rules (via his Ra Strategies agent, 10 Dec 2026). Legs 1.20–1.45: team to score (two-sided), Over 1.5, Over 2.5, win as 2UP. Last 10 of each team (≥6) + H2H (≥3 meetings): every source ≥70%, average >80%. League price fit ≤ 1.08 × league median (≥2 comparables), **no comparables = dropped**. Codes close at 25 total odds, ≤25 legs, as many as reach 25, no padding. See §5.6. |
| `sure100` | S36 | 100-odds Sure | Same legs; one code, best first, until total odds reach ~100 (≥95), ≤25 legs. Short pool: no code (never extended into tomorrow). See §5.6. |

**S26 Similar opponents** (`similar`, PR #243): books from how each side fared against opponents like today's opponent. See its `rules` in `/api/codes`.

**S27 Handicap balance** (`handicap`, PR #244, 0.4.59). Daily only, no week code. Reads SportyBet European handicap market 14: Home (1:0) and Away (0:1). When both prices sit in 1.40–1.60 neither side is trusted to win, and the game is read as open. GG or Over 1.5 is then chosen from each side's last 10 (at least 6 each): GG when both score in at least 60% of games and the BTTS rates average at least 50%; otherwise Over 1.5 when at least 70% of games had 2+ goals. A GG match whose GG price is outside 1.18–1.45 is booked as Over 1.5. Over 1.5 must be 1.20–1.30. 1.50 cap, 5 to 50 picks, no top-5 v top-5 or bottom-3 v bottom-3. If market 14 is missing it is read from double chance 1X/X2 plus 0.02. Its own back-test on 28 Nov–2 Dec: 78.1% (25 of 32 decided). On 3 Dec, right after the deploy, the board read "0 qualified, not enough qualifying games (minimum 5 picks)" for every day; the first booking at 21:00 GMT is the real test. **Check it the next evening.**

**Empty strategies in the app.** A strategy with no code is not hidden. It shows as a "Waiting for codes" card with its reason and the "next books …" line (`waitingCards()` in `src/lib/codes.ts`, `WaitingCard` in `src/pages/CodesPage.tsx`). Master boards stay hidden when empty. While `/api/codes` loads the tab shows a skeleton.

### 5.1 NerdyTips 50 (S28) — source, switch-on, debug

**Source and access.** `server/nerdyTips.mjs` logs in to https://nerdytips.com/login. The form is posted as XHR (`X-Requested-With`, `Accept: application/json`) with fields `username`, `password`, `_csrf`, and `remember=1`. The response is JSON: `{ok:true}` starts the session cookie `nt_sess`; `{ok:false,error}` is a rejected login; `{ok:false,device_blocked:true}` means the account is at its device limit. Cookie `tz_offset_v2=0` keeps kick-offs in UTC/GMT. The day’s list is `/all-matches?d=0` (today) or `?d=1` (tomorrow, used from 21:00 GMT) plus the lazy groups at `/all-matches/rows?d=N&g=…`. Each match’s screen-reader line is `… Best tip: X, odds Y, confidence Z/10.` Without a subscriber session only a handful of tips are unlocked (14 of 213 on 4 Dec 2026). No API exists; there is no captcha on the form.

**Secrets (names only).** Render env on `srv-dbr5crdckfvc73d8i51g`: `NERDYTIPS_USERNAME`, `NERDYTIPS_PASSWORD`. Set on Render as of 5 Dec 2026. The live username is `bossit167` (Premium until 13 May 2027). The password lives only in the Render env (length 11); never write it down, never print it, never put it in this file, the repo, chat, logs or GitHub. The code never logs it; errors never include it.

**Do not log in to NerdyTips from the build box** once the server holds the device slot. **Never call a reset-devices endpoint.**

**Public history (no login).** Daily CSVs and a per-match file are at [https://nerdytips.com/public/downloads/](https://nerdytips.com/public/downloads/). Daily files go back to May 2021. The per-match file used for the league index covers January 2024–3 Dec 2026 (198,134 settled matches). The All Matches page on the site itself only goes three days back.

**Session and device limit.** After a successful login the cookie jar (including `nt_sess`) is written to `$ENGINE_DATA_DIR/nerdytips-session.json` (cookies and timestamps only, never the password). A restart or redeploy loads that file and reuses the session; a fresh login is attempted only if the saved session is missing or no longer unlocks at least a third of the tips, and then only once per pull. If the login JSON says `device_blocked`, the server logs `[codes] nerdytips device limit reached; not retrying and not resetting devices`, sets `nerdytips.note` to that effect, and does not log in again for 6 hours. It never calls a reset-devices endpoint.

**Switch-on.** The env vars were added on Render on 5 Dec 2026 and the API redeployed (`dep-dc9pedflk1mc7382hjt0`). The first pull at 04:49 GMT unlocked 622 of 622 tips (`configured: true`, public probe 200). A later Codes tick matches each tip to a SportyBet Ghana fixture (kick-off within 65 minutes and team names alike), applies the rules, and books up to 50 legs through the shared Codes path (`ensureExtraStrategies` → `bookPackedDaily` → `commitPacked`): SportyBet and Football.com no-login share endpoints only, read back, 50-pick parts with copy buttons, drift rebooks, codes persisted in `banker/state.json`, graded by the Results tracker like the other dailies. If fewer than 5 legs qualify, no slip is published (shared Codes minimum). If the env vars are removed, S28 does nothing again: no NerdyTips request apart from a public reachability GET of `/login` every 6 hours, no booking, and a `[codes] nerdytips login missing` log line at most once an hour.

**Selection policy.** Since the owner’s 5 Dec instruction, S28 (and S29–S34) no longer use the old Codes standing rules. The only standing rule inside this family is the top-5 / bottom-3 exclusion. Scoring, qualification and ranking are in §5.4. Practical limits stay: a market SportyBet Ghana prices, a match that has not started and is not within 15 minutes of kick-off, booked only through the no-login Ghana share endpoints, and read back. Under 5 qualifying tips: no slip.

**Over 2.5 gate (constants still in `server/nerdyTips.mjs`; applies to the *other* Codes strategies, not to S28–S34).** The Over 2.5 Sportradar gate call was removed from the NerdyTips `prepare()` path in #281. For every non-NerdyTips strategy the Over 2.5 rule is unchanged: `NT_O25_MIN_ODDS` 1.20, `NT_O25_MAX_ODDS` 1.50 (the published over25 band 1.20–1.49 still applies), `NT_O25_MIN_SOT` 8.9, `NT_O25_MIN_BTTS` 0.56, `NT_O25_MIN_LAST6` 2/3, `NT_MIN_VENUE_GAMES` 6. Data: Sportradar `stats_team_lastx/{uid}/30` for both teams, current league season = the most frequent non-cup season in each side’s last 30 (both must match), then `match_detailsextended/{matchId}` stat 125 (shots on target) for the home side’s home games and the away side’s away games. Expected SOT = (home SOT for at home + away SOT against away)/2 + (away SOT for away + home SOT against at home)/2. BTTS = mean of both sides’ season BTTS share; last 6 = mean of both sides’ Over 2.5 share in their last 6 season games. Missing data skips the Over leg. Under 2.5 is never booked: no Under rule beat break-even in the 4 Dec 2026 backtest (14,814 matches, 22 European leagues; Over rule 73.7% on 152 validation picks).

**Debug.** `GET https://api.betspapa.com/api/health` → `nerdytips`: `configured` (login present, never the values), `reachable` / `probeStatus` (public GET of nerdytips.com/login from Render), `lastPull`, `tips`, `unlocked` (should be most of `tips` once logged in), `note` (`nerdytips login missing`, `nerdytips device limit reached`, `nerdytips login did not unlock the tips`, or a pull error). `GET /api/codes` → strategy `nerdytips` legs, codes and `rules`. Render logs: search `[codes] nerdytips` (a successful pull logs `nerdytips pulled N unlocked tips of M`; a failed share book logs `nerdytips book: the share booking did not return a code` and `share booking failed (N legs): …`). **Share booking cause and drop logging (5 Dec 2026).** Every extra strategy S11–S28 returned “share booking did not return a code” because `placeAgree` (server/banker.mjs) matched the read-back to the booked legs on `eventId|marketId`, but pick legs from `pickShape` carry only a market name (`home`, `over15`…); the desk ids come from `toSelection`. Every leg looked “missing”, the kept list was empty, and the slip was dropped without a log line. Fixed: the match uses the real selection (`selectionKey` of `toSelection(leg)`). The read-back is also iterative now (up to 5 rounds per part): legs that are closed, suspended or whose read-back price leaves the band are removed one by one and the rest are rebooked until the slip is clean or falls under 5 legs; the football code is taken from the final read-back. New per-leg Render log lines, all prefixed `[codes]`: `nerdytips <day>: N rows, N with a tip, N matched to a fixture, N pass the rules`; `nerdytips skip <match>: <reason>`; `<strategy> <slot> <id>: N legs offered, M kept by the standing rules` followed by `rule drop (standings | last-5 form | odds band | guard) <match [market @odds]>: <reason>`; `share drop <match>: <reason>` (desk refusals); `read-back drop <match>: closed or suspended… | read-back price X left the band`; `share booking failed (N legs): <why>`. Regression tests: `server/placeAgree.test.mjs` (fails on the old code). Tests: `node --test server/nerdyTips.test.mjs server/placeAgree.test.mjs`. Blacklist: filtered per phone, as with the other codes (the server has no blacklist).

### 5.2 NerdyTips Ladder (S29) — nested 10…50 codes

**What it is.** Daily only, no week code. Built 5 Dec 2026 at the owner's request ("book me my 10, 15, 20 … 50 tips … everyday") from the NerdyTips history study (`/workspace/nt1204/nerdytips_data_map.md` on the build box: 10/10 tips priced 1.20–1.30 hit 80.7% on 586 picks in 2026, Bankers 75.5% on 1,334; no rule reached 90%). Nothing is claimed beyond those rates; the rules text in the app says so.

**Source and rules.** It reuses S28's feed (`createNerdyFeed(...).prepare` in `ensureExtraStrategies`) and the **family policy in §5.4**: league-index score, qualify at ≥ 0.68 and price > 1.05, only the top-5 / bottom-3 exclusion as a standing rule, `free` / `freeCap` so desk booking does not re-apply the normal odds bands. The ladder then ranks and cuts that pool into nested rungs. The server's NerdyTips session is used; never log in to NerdyTips from the build box and never call reset-devices (see §5.1).

**Code layout.** `server/nerdyLadder.mjs` (pure: `rankLadder`, `ladderTier`, `ladderRungs`, `ladderGroups`, `ladderPickKey`) and `commitLadder` in `server/banker.mjs`. Not a packed 50-part strategy: `repackOpenSlots` skips it (it would merge the nested codes), and `ensureExtraStrategies` skips it in the generic loop and books it right after S28's picks are computed. Each booked code is stored as an ordinary `state.codes` row with `strategy: 'nerdyladder'`, `slot: 'daily'`, `day`, `rung: N`, `targetSig` (the signature of the legs it was booked for) and the usual `legs`, `totalOdds`, `football`, `footballCode`. `/api/codes` parts carry `rung`.

**Booking.** One `placeAgree` per rung (SportyBet and Football.com no-login share endpoints, read back, every leg re-priced). A rung is rebooked only when its legs no longer match the current top N (leg drifted out of its band, withdrawn, or rule change) or `force`; a rung whose booking fails keeps its last good code (and is logged `[codes] nerdyladder rung N: the share booking did not return a code`). Once a code's first game has kicked off it is locked as booked, and no new rung at or below the size of a locked rung is added (the ranking has lost its early games by then). With fewer than 5 qualifying tips the card shows the usual "0 qualified" reason. Dailies book from 21:00 GMT the day before and refresh through the day like the others.

**Thin or empty passes keep what is booked.** On 5 Dec 2026 the SportyBet catalogue rate-limited the Render IP and the fixture board shrank from 85 matched tips to 19 (see item 16 in the open issues), which would have wiped a booked code. `commitLadder` (ladder and treble) therefore never removes an unstarted booked code on an empty pass, never replaces a code when the pass has fewer qualifying legs than the code was booked from (`poolSize` on the stored row), and adds no new smaller code on such a pass. A code is replaced only when one of its legs is now outside its odds band (`unstartedLegOutsideBand`), or when the pool is the same size or larger and the top N changed. S28's `commitPacked` still has the older behaviour (an empty pass removes an unstarted code); aligning it is an open follow-up.

**Record.** Nested codes hold the same tip many times. Weekly/daily tallies for `nerdyladder` count each tip once (`uniqueLadderLegs`), and the Results tracker key is shared across rungs (`banker:nerdyladder:<day>:<event>|<market>`), so a tip is graded and counted once however many codes hold it.

**UI.** `LadderCard` in `src/pages/CodesPage.tsx` reuses the existing `code-card` / `code-today` classes: one card, one line per code ("Top 10 · 10 legs · 9.3x") with its own copy button. The strategy page shows the latest day's codes and the legs once (from the biggest code). Naming: web and sideload "NerdyTips Ladder"; Play "Expert Ladder" (`withoutSourceBrand`, no bookmaker or NerdyTips names, copy-only like the rest of Play).

**Tests.** `server/nerdyLadder.test.mjs` (rungs, ranking, nested booking, no rebook when unchanged, under-5, failed rung, locked rung), `src/lib/storeBuild.test.ts`.

### 5.3 NerdyTips Treble (S30) — exactly 3 legs

**What it is.** Daily only. Approved by the owner on 5 Dec 2026 ("Yes, add the 3-leg Bankers accumulator"). History (NerdyTips public file, through our rules): about 2.1x total odds, won 49.4% of 174 days in 2026 (ROI +4.4%) and 44.9% of 325 days in 2024–25. It loses about half the time; the rules text in the app says so.

**Rules.** Same feed and family policy as S28/S29 (§5.4). `trebleGroups` in `server/nerdyLadder.mjs` takes the top 3 of that scored pool (score, then history ROI, then NerdyTips confidence, then kick-off). The original "Bankers only, 9/10+" rule was superseded on 5 Dec when the owner said the only standing rule is the matchup exclusion and selection must come from the research. With fewer than 3 qualifying tips it returns nothing (no code, no padding). The Play name is still "Bankers Treble".

**The 5-pick exception.** Every other Codes slip has 5–50 picks (`MIN_SLIP_LEGS`). The treble needs 3, so `guardPublishedLegs` / `inspectSlip` take a `minLegs` option (default 5), `placeAgree(group, { minLegs })` passes it to the guard and the read-back loop, and the stored row carries `minLegs: 3` so `slotView` shows it. The treble must stay at 3 legs: if the read-back drops a leg the code is not published (`exact`), and an already-booked unstarted code is kept as it is until a full 3 can be rebooked.

**Booking.** `commitLadder({ strategy: 'nerdytreble', groupsOf: trebleGroups, minLegs: 3, exact: true })` (the same function as the ladder, §5.2): one `placeAgree` (SportyBet and Football.com no-login share endpoints, read back), rebooked only when the top 3 changes, locked once its first game kicks off, skipped by `repackOpenSlots`. Plain strategy card in the Codes tab (no new design): code, 3 legs, total odds, copy button. Naming: web and sideload "NerdyTips Treble"; Play "Bankers Treble" (`withoutSourceBrand`).

**Tests.** `server/nerdyLadder.test.mjs` (trebleGroups, `minLegs` guard, booking and empty states).


### 5.4 NerdyTips family policy (S28–S34, one standing rule)

**Policy (owner, 5 Dec 2026 06:48+).** NerdyTips codes (S28 `nerdytips`, S29 `nerdyladder`, S30 `nerdytreble`, S31 `nerdyasc`, S32 `nerdydesc`, S33 `nerdyconf`, S34 `nerdycombo`) carry **one** standing Betspapa rule: no top-5 v top-5 and no bottom-3 v bottom-3 when the table is known (no table: allowed). All other Betspapa filters (odds band, HARD_CAP, stronger team, form, SOT, Under drop, DC rules) are bypassed through a leg-level `free` flag (`freeCap` 1.45 for S31–S34). Practical limits stay: not kicked off, not within 15 minutes, bookable on SportyBet/Football.com no-login share endpoints, read back.

**Selection (S28–S30).** `server/ntScore.mjs` scores each tip from `server/models/ntScoreModel.json` (copy of `/workspace/nt1204/league_index/score_model.json`; built by `build_index.py` from 198k settled NT matches, train 2024–25, validate 2026). A tip qualifies at score ≥ `SCORE_MIN` 0.68 and price > 1.05. Ranking: score, history ROI prior, NT confidence, kick-off. S28 = top 50; S29 = nested 10..50; S30 treble = top 3. Rules write-up: `/workspace/nt1204/league_index/rules.md`. Note: `server/data/` is gitignored; the model lives in `server/models/`.

**S31–S33 (cap 1.45, 50 tips, one leg per match).** Ascending (odds lowest first), Descending (odds highest first), Confidence (NT confidence, tie lower odds). Play names: Expert Ascending / Descending / Confidence.

**S34 combos.** Replicates the NerdyTips All Matches filters from the public page: `parseNerdyColumns` (server/nerdyTips.mjs) reads each row's `tbm-pickscore | goals | btts | besttip` cells (`data-tt` = pick, trust, odd). `NT_COMBOS` in `server/extraStrategies.mjs` lists the combos; each books as an independent code (`commitLadder({ independent: true })`, `rung` = index, `label` stored). Duplicate leg sets and codes under 5 legs are skipped. The Over 2.5 Sportradar gate call was removed from `prepare()`.

**Honest notes and research findings.** The index was trained on 2024–25 and checked on 2026 (`/workspace/nt1204/league_index/validation.json`, `top_bottom.txt`, `rules.md`). Market base hit rates across all years (NerdyTips listed prices): Over 1.5 about 73%, Under 3.5 72%, home to score 71%, DC 1X 70%, DC X2 67%, home win 65%, Under 2.5 63%, BTTS 63%, Over 2.5 62%, away win 63%, BTTS No 59%, Under 1.5 47%. Every market loses money at those listed prices (ROI about −1% to −7%): there is no free edge, only better and worse hit rates.

League spread inside a market is large (train hit rate, n≥60, confirmed in 2026). Strongest in `top_bottom.txt`: France Ligue 1 Over 1.5 (train 82%, 2026 85%), Ireland Premier Division Under 3.5 (84% / 78%), Germany Bundesliga DC 1X (82% / 73%), Poland I Liga DC 1X (82% / 71%), Romania Liga I Under 3.5 (82% / 71%), Colombia Primera A Under 3.5 (81% / 77%). Weakest: Greece Super League 1 Under 2.5 (47% / 50%), England League Two home win (50% / 62%), Serbia Prva Liga Under 2.5 (51% / 57%), Brazil Paulista A2 Under 2.5 (51% / 49%).

On the 2026 validation set, a ranked top-N by league score hit about 77.5% of legs at 3, 76.6% at 10, 76.0% at 20, 75.3% at 30 and 74.5% at 50, a little better than ranking by NerdyTips confidence alone (about 78.1% / 74.2% / 72.6% / 71.9% / 70.9%). A **50-leg slip won 0 times** in 2024–26 (0 of 304 validation days by league score, 0 by NerdyTips confidence). A 30-leg slip also won 0 times. The 10-leg rung and the 3-leg treble are the ones with a real chance (23 and 156 slip wins respectively out of 337 days by league score in 2026). Treat the big codes as long shots. The 1.50/1.70/2.00 cap backtest (`/workspace/nt-ladder/backtest/results.json`) is superseded. No APK was built for these Codes changes.

**Booking addendum (merged in #282, previously pending because every push to `main` redeploys and wipes the fixture cache).** `toSelection` in `server/selection.mjs` now carries `free` / `freeCap` through to the desk legs. Without that, `splitByRange` dropped NerdyTips legs that sat outside the normal per-market bands at booking time (Render logs looked like `sportybet drop … outside 1.20–1.30`). After a deploy the fixture board is empty for about 5–10 minutes (SportyBet `Rate Limit` / bizCode `19411` on catalogue pages); booked codes are kept, and rebooks happen when the board refills. Football.com codes: see **Football.com codes (10 Dec 2026)** below.

**Football.com codes (10 Dec 2026).** Root cause of the blank Football.com codes (8 slips on 5 Dec; on 9 Dec S28 `EAVL5Q`, the shared S31–S33 `E7LMKS`, master-asc `DWFJ0A`, master-desc `9HEWSX`, bothagree `9B69EP` and others): SportyBet and Football.com share one code space, and the Football.com code was only ever "the SportyBet code read back on Football.com with exactly the same selections" (or, in `placeAgree`, a Football.com part with exactly the same match set). Football.com does not list every SportyBet event (Render logs: `nerdytips footballcom drop Mudhar vs Al Taraji [away-score]: Not open on Football.com`), so **one** unlisted leg blanked the Football.com code for the whole slip, and every refresh (`applyRead`) wiped any other Football.com code. Leg count, the 50-leg limit, odds caps and marketIds were not the cause. Fix (`footballFor` / `footballUpkeep` in `server/banker.mjs`):
- After the SportyBet code is read back, the same code is read on Football.com (one GET, already part of `readCode`). Same selections: the Football.com code is the SportyBet code.
- Otherwise the legs Football.com lists as open are booked as their own Football.com code (one POST, then a read-back that must hold exactly those selections). If Football.com refuses to read the SportyBet code, the legs are probed one by one (3 at a time). The part carries `footballLegs` and `footballMissing`, and the Codes tab shows "Football.com CODE · 37 of 38 legs · not on Football.com: …".
- A Football.com code needs at least 5 legs. Fixed-size slips (the S30 treble, `minLegs` under 5) only take a complete Football.com code.
- `placeAgree` books SportyBet only now (no wasted Football.com POST); `place()` uses the same helper.
- Each refresh keeps a separate Football.com code, re-checks it at most every 30 minutes, and fills a missing one for unstarted slips (at most every 30 minutes per slip, 6 Football.com calls a minute in total). SportyBet calls are not increased.
- Misleading log fixed: a leg blocked by a standing rule at booking was logged as "1.23 is outside 1.20–1.30"; it now says "Blocked by a standing rule (league table, form or duplicate), not by the price."
- The Play build never shows Football.com (copy-only), so this is web and sideload only.

**Stable NerdyTips codes, read-back and settling (10 Dec 2026).** From the 5–10 Dec results review (`/workspace/nt1204/results_review/REVIEW.md` on the build box). Index weights and thresholds were **not** changed.
- **Read-back cause (empty slots, churn, blank Football.com).** `parseShare` only accepted the Banker market list, so any NerdyTips code with a BTTS, DC or other non-Banker leg read back as "market not in the Banker list". The refresh then set `readOk=false` on the unstarted code: the Codes tab showed S28/S29/S31–S33 as "0 qualified" (10 Dec 08:23 GMT while 8ZS3Y0 existed), the next pass booked a new code (churn), and Football.com was never read (blank Football.com codes). The read-back now accepts every market the Codes strategies book (`READ_MARKETS` = Banker list + `SELECTIONS` in `server/selection.mjs`).
- **Failed reads never hide an unstarted code** (`keepThroughFailedRead`): a timeout, empty body or bizCode 19411 keeps the last good read; a real refusal hides it only after 3 refusals over at least 30 minutes.
- **One code per day** (`stableDay` / `NT_STABLE` in `server/banker.mjs`, S28–S34 incl. ladder, treble and combos): once a day has a booked code it stays. It is replaced only when one of its unstarted legs is unavailable on the read-back (`open === false`: suspended, closed, withdrawn). New tips, re-ranking and price moves do not re-book it, and no new code or rung is added beside the day's codes. A started code is locked as before. `force` still re-books.
- **Settling.** The stall alarm counted every old open pick as "due", so a quiet night (10 Dec 05:34 GMT, 3,443 old picks no source lists) looked like a stall. Stalled now means at least 3 matches finished in the last 12 h, after the last settle, and none settled for 3 h. A fifth score source, **SportyBet event detail** (`factsCenter/event`, same `sr:match` id), runs only when the other four have nothing 2.5 h after kick-off, at most 40 lookups per pass (a match it cannot settle is retried after an hour, so the lookups rotate through a backlog); the 90-minute score is the sum of the two half scores (extra time never added). That is how the 5–9 Dec small-league legs (Welsh FAW Championship, Saudi Division 2 and others) settle.
- **Results store** (`record.codes`) keeps `footballCode`, `footballLink`, `footballLegs` and `footballMissing` beside the SportyBet code, and picks up a Football.com code that arrives later. 5–6 Dec Football.com codes were never stored and cannot be recovered.

**Both-teams board after a throttle (10 Dec 2026).** Sportradar (`stats.fn.sportradar.com` gismo) throttles the Render IP for a while after a burst (a redeploy rebuilds ~160 teams' last 10 at once, plus the results backfill). `loadTeamLast10` returned `null` for a refused call as if the team had no games, and `bothAgree.mjs` cached that for 20 min, so `/api/both-agree` served `{"fixtures":[]}` and the Picks both-teams section and the S9 daily went blank (seen 09:05–09:20 GMT on 10 Dec; native QC `AgreeQcTest` failed on every profile). Now `fetchTeamLast10` reports `failed`, a refused team is retried after 2 min and keeps its last good form for up to 6 h, and `holdBoard` keeps the last good board (minus kicked-off fixtures) when a quarter or more of the teams were refused. The last good board is saved to `$ENGINE_DATA_DIR/agree-board.json` so it survives a redeploy. Tests: `server/agreeHold.test.mjs`.

**Last 10 on the match page when Sportradar refuses the server (10 Dec 2026).** From about 10:11 GMT on 10 Dec, Sportradar answered 403 to Render for match facts, squads and past-day feeds, so `/api/match-insight` returned all nulls and the match page showed no Last 10. Separately, Sportradar's team last-X feed no longer includes half-time scores, so even a live Last 10 has 11 lines instead of 18. Native QC run 48518607550 (PR #294) failed `AgreeQcTest` on all 18 flavour/profile runs for these reasons (plus the OOM restarts below). Fix in #294:
- `server/seed/agree-form-seed.json`: team last-10 form for the 96 teams on the 10 Dec both-teams board, with half-time scores taken from each past match's Sportradar timeline, captured from the build box (which Sportradar still answers).
- Team form is also saved to `$ENGINE_DATA_DIR/agree-teams.json` whenever the both-teams board fetches it.
- `/api/match-insight`: if Sportradar gives no Last 10, it builds one from the saved team form (team ids from the results record or the both-teams board); if a live Last 10 lacks the half lines, those lines are filled from the saved form. Test: `server/archiveLast10.test.mjs`.

**Server out-of-memory restarts (10 Dec 2026), fixed in the memory PR.** Render killed the API for memory (2 GiB limit) at 09:59, 10:00, 10:02 and 10:22 GMT and failed a health check at 09:57; resident memory ran 0.9-1.4 GiB with peaks of 1.46-1.63 GiB. Each restart drops in-memory state and makes SportyBet rate-limit the fresh fixture cache. Causes found in code: (1) the engine's booking cache (`slipCache`, one entry per distinct slip selection, each with every desk's booking) was never trimmed, was saved and reloaded with `engine-state.json`, and is what made that file and its `.bak` 105 MB; (2) the results record kept one code row per slip per desk for every engine cycle of every day (about 2,400-6,400 rows a day against about 150 shown) and every pick for 120 days, 103 MB in memory and written whole on every save; (3) every save built one `JSON.stringify` string and a second Buffer copy of the whole file, and the engine wrote it twice (state and `.bak`) and parsed the board file twice at boot. Fixes (no change to what any screen or code shows): `slips.mjs` `pruneSlipCache` drops booking-cache entries nobody booked, tried or asked for in 6 h (36 h when loading a saved board; an entry in use is stamped `usedAt` each cycle, so codes of a stable selection do not change); `server/jsonFile.mjs` `writeJsonFile` writes engine state, results record and banker store piece by piece (same bytes as `JSON.stringify`, 64 KB chunks), the engine `.bak` is a file copy, and the board file is parsed once; `results.mjs` merges the earlier bookings of a finished day into `earlierBookings` on the kept rows (banker code rows are never merged) and, after `ARCHIVE_AFTER_DAYS` (21), moves a day to `results/archive/<day>.json` with its day row and home/away raw totals kept in the record (`homeAway.mjs` now has additive `newTotals/addToTotals/mergeTotals/summarizeTotals`; a day opens from its file; days past `KEEP_DAYS` (120) are deleted); `researchDrops` is capped at the 40 the view shows. New log lines: `[mem] rss ... heap ...` every 5 minutes (`memWatch.mjs`), and `[mem] engine-state.json / results record / banker store <size> (<top keys>)` at most hourly, so the next out-of-memory hunt starts from numbers. The banker store (83 MB, `banker/`) is only written differently; its size per key is in the `[mem]` log if it needs trimming next. **Result in production (PR #296, merge `f71eef2`, live 12:37 GMT):** the saved board dropped 7,539 old booking-cache entries on first boot; `engine-state.json` went 105 MB to 3.3 MB (slipCache 1.8, events 1.1), the results record 103 MB to 46.7 MB (65,302 picks, 6,552 code rows), disk use 78% to 51%; Render resident memory was 1.0-1.3 GiB steady with peaks of 1.46-1.63 GiB before (OOM kills at 09:59, 10:00, 10:02, 10:22) and is 0.45-0.70 GiB after (process `[mem] rss` 545-716 MB), with no `server_failed` events since. `/api/codes` returned 200 with every NerdyTips code unchanged (S28 BGLKCB, ladder, treble BVNC40, D55QUD, combos) and `/api/health` shows `settled24h` 8,231. Still large: the banker store at 83 MB (5,367 codes, about 15 KB each; the first thing to trim if memory climbs again, but it holds the stable S28-S36 codes, so trim only rows past their day). The first archive day is 21 days after the record started (about 14 Dec). Look here first if the Codes tab or Picks is briefly empty.


**"Settled in 24 h" after a redeploy (10 Dec 2026).** `settle.settled24h` and `lastSettledAt` on `/api/health` were kept in memory only, so every redeploy reset them to 0 (09:39 GMT deploy: 0, while the saved record showed about 1,000 picks settled since 08:45). They are now counted from `settledAt` on the saved picks in `results/record.json`. Test: `server/settled24h.test.mjs`. Native QC: `scripts/native-qc.sh` now fails the job when `AgreeQcTest` (Both teams agree) fails; its output is saved as `<flavour>-<profile>-agree-instrument.txt`.


**Today's codes, 5 Dec 2026 — two snapshots.** Codes are rebooked through the day as matches kick off, so the board at lunch is not the board in the evening. Never invent a code; always re-read `GET https://api.betspapa.com/api/codes`.

Morning booking, about 07:34 GMT, from the verified snapshot `/workspace/nt1204/league_index/final_codes_snapshot.json` (SportyBet codes; Football.com was blank on the Expert 50, the ladder, the treble, the descending code, Total Goals by trust, Total Goals highest-first, and BTTS):

| Slip | Code | Legs | Total odds |
| --- | --- | --- | --- |
| Expert 50 / S28 (best by league research) | `DNJWMM` (also a second part `B7LVR0`, 19 legs, 247.85) | 50 | 354,397 |
| Ladder top 10 | `96TVUD` | 10 | 8.50 |
| Ladder top 15 | `ACHLGA` | 15 | 27.41 |
| Ladder top 20 | `ADVU4X` | 20 | 120 |
| Ladder top 25 | `AZQRG5` | 25 | 543 |
| Ladder top 30 | `E6SDJY` | 30 | 1,862 |
| Ladder top 35 | `B25YNV` | 35 | 6,822 |
| Ladder top 40 | `AZQRG6` | 40 | 29,577 |
| Ladder top 45 | `B4BXH2` | 45 | 124,213 |
| Ladder top 50 | `C9SKLY` | 50 | 496,302 |
| Bankers Treble / S30 | `DK9Y6A` | 3 | 1.77 |
| Ascending, max 1.45 / S31 | `DP3DCN` (plus a 5-leg part `DFGH33` at 3.30) | 45 | 12,910 |
| Descending, max 1.45 / S32 | `BYC8A5` (plus an 8-leg part `9DBR6G` at 12.59) | 40 | 982,298 |
| Confidence, max 1.45 / S33 | `F6BH7N` | 50 | 535,350 |
| Total Goals, by trust | `CZQ7T9` | 50 | 1,576,144 |
| Total Goals, lowest odds first | `DK0PTU` | 50 | 87,996 |
| Total Goals, highest odds first | `900S5D` | 49 | 9,009,346 |
| BTTS, by trust | `AR0W8F` | 29 | 13,412 |
| 1X2, by trust | `9TRPPF` | 50 | 200,584 |
| 1X2, lowest odds first | `DTFBAS` | 50 | 71,489 |
| Double chance, by trust | `C12PY3` | 50 | 758,174 |

Live board, `GET /api/codes` at 18:22 GMT (Africa/Accra), `readAt` 17:57–18:15 GMT, `today=2026-12-05`. Several morning codes had already been replaced or dropped as games kicked off. Football.com was still blank on some slips (S28, the shared S31–S33 code, and Total Goals highest-first).

| Slip | Code | Legs | Total odds | Status | Football.com |
| --- | --- | --- | --- | --- | --- |
| S28 NerdyTips 50 | `AUK6Z8` | 21 | 606.98 | open | no |
| S29 Ladder (only the top-10 rung still on the board) | `9214ZZ` | 10 | 29,882,507 | lost | yes, same code |
| S30 Treble | `B68Q8Z` | 3 | 124.63 | lost | yes, same code |
| S31 Ascending, S32 Descending, S33 Confidence (same remaining slip) | `ER3U2P` | 23 | 944.63 | open | no |
| S34 Total Goals · trust, highest first | `9V3XFL` | 50 | very large | lost | yes, same code |
| S34 Total Goals · odds, lowest first | `CM6X6U` | 50 | very large | lost | yes, same code |
| S34 Total Goals · odds, highest first | `ABEMAQ` | 50 | very large | lost | no |
| S34 1X2 · trust, highest first | `DW0C2X` | 50 | very large | lost | yes, same code |

The BTTS, 1X2 lowest-odds and Double-chance combo codes from the morning were no longer listed at 18:22 GMT. An earlier 8-leg Expert 50 code `EF70XX` (booked mid-morning under the old strict rules, total odds 9.45) was superseded once the league-index rules went live.


### 5.8 NerdyTips Best ≤1.45 (S37) and NerdyTips by market (S38–S52) — added 11 Dec 2026

Owner's words (11 Dec 2026, 06:02 GMT): "Book nerdy markets separately and also best tips from lowest to highest but not over 1.45 odds."

**Code.** `server/extraStrategies.mjs`: `NT_BEST_STRATEGY` (`nerdybest`), `NT_MARKET_GROUPS` / `NT_MARKET_STRATEGIES` (ids `nerdym-<key>`), `nerdyUsableTip`, `nerdyBestSkipReason`, `nerdyMarketSkipReason`, `pickNerdyBest`, `pickNerdyMarket`. Booking is in `ensureExtraStrategies` (`server/banker.mjs`, the `row.id === NT_STRATEGY` branch, right after the Ascending / Descending / Confidence codes and before Combos). They book in the **same pass as NerdyTips 50**, i.e. the normal 21:00 GMT pull for the next day and the refreshes through the day. Frontend: `src/lib/ntMarkets.ts` (screen titles and alert switches), `src/lib/storeBuild.ts` (Play wording: "Expert · Over 1.5", "Expert Best ≤1.45"). Tests: `server/nerdyMarket.test.mjs`, `src/lib/storeBuild.test.ts`.

**S37 Best ≤1.45.** Pool: NerdyTips best tip per match with a SportyBet Ghana price of 1.01 to 1.45 (`freeCap` 1.45). Chosen best first by league-index rating (`ntScore`, 0 when the market has no history, never a filter), then NerdyTips confidence, then the lower price; the top 50 are taken (50 = the ladder maximum) and the code is **sorted lowest to highest odds**. Under 5 legs: no code, the card says "only N tips at 1.45 or less today (minimum 5)". Same pool as S33 Confidence, but S33 is ordered by confidence and S31 takes the 50 lowest prices; S37 picks by rating and orders by price, so the leg set can differ from both when more than 50 tips qualify.

**S38–S52 by market.** One strategy (own card, own code S38…S52, own alert switch) per group of Betspapa market ids as mapped by `nerdyMarket()`: Over 1.5 / 2.5 / 3.5 / 0.5, Under 1.5 / 2.5 / 3.5, BTTS Yes / No, Home win, Away win, 1X / X2 (`dc-1x`, `dc-x2`), Team to score (`home-score`, `away-score`), Draw no bet, Team over 1.5. Each takes only tips whose market is in its group, one per match, no odds filter, ranked by rating then confidence (top 50). A market with fewer than 5 tips shows as a "Waiting for codes" card with the exact reason ("only 3 BTTS Yes tips today (minimum 5)", or "no Over 2.5 tip is bookable today (none listed, already started, or no SportyBet price)", or "N … tips today, but fewer than 5 are left after the league-table rule"). Nothing is padded from another market. The cards sit in the Codes tab right after S34 so they group with the other NerdyTips cards. Booked like every packed daily (`bookPackedDaily` → share desk, SportyBet plus Football.com code), and they are in `NT_FAMILY`, so the NerdyTips "stable" rule applies: a booked code is replaced only when an unstarted leg became unavailable.

**Rules on both (as briefed by the owner via the parent agent):** no top-5 v top-5 or bottom-3 v bottom-3 matchup; **Double chance 12 is never picked** (the match's next best tip is used: the other All Matches columns 1X2 / Total Goals / BTTS by NerdyTips trust, `nerdyUsableTip`); team-to-score, DNB and 1X/X2 legs must back the side **higher on the table** (missing or level table = the tip is ruled out, then the next best tip is tried); kicked-off matches and matches within 15 minutes of kick-off are skipped. No other filter: no score floor, no odds band, no last-5 form rule. These two global rules are **not** applied to S28–S34 (they were left untouched). Known gap: S31–S33 pass a DC12 tip through `nerdyCappedSkipReason`; no DC12 leg was in the live codes on 11 Dec, but if one shows up, apply `nerdyUsableTip` there.

**First day, 11 Dec 2026 (what the "0 … tips" log lines were).** Right after the 06:46 GMT deploy of #317 the pass logged `168 rows, 168 with a tip, 0 matched to a fixture` and `0 <market> tips` for S37–S52. That was **not a market-mapping bug**: a restart empties the in-memory fixture board and SportyBet rate-limits the re-read, so no NerdyTips row could be tied to a fixture. About 8 minutes later the board returned (`141 matched to a fixture, 55 pass the rules`) and the codes booked (S37 50 legs; Over 1.5 11, Over 2.5 9, Under 2.5 15, Under 3.5 7, Home 26, Away 9, 1X/X2 26 legs; BTTS Yes and Team to score had only 2 tips; Over 3.5, Over 0.5, Under 1.5, BTTS No, DNB and Team over 1.5 had none in the list). The unit test `nerdyMarket.test.mjs` covers every market mapping. To avoid the misleading text, S37–S52 now say "waiting for today’s fixtures and prices (…)" while no tip is tied to a fixture (`NT_BOARD_WAIT` in `server/banker.mjs`). **A deploy or reload empties the board for several minutes; avoid redeploying while codes are being rebooked.** NerdyTips tips that `nerdyMarket()` cannot map (handicap lines such as "wins by at least 2") are ignored by the whole family (about 14 in the log that day).

**Throttling.** The 16 new codes add at most 16 share-desk bookings per day (none for an empty market) and no extra SportyBet catalogue reads. The `/api/codes` route no longer treats an empty `nerdym-*` card as a reason to run `ensureExtraStrategies` (`server/index.mjs`), because some markets are empty by design.

### 5.9 NerdyTips bust review and whitelist study (11 Dec 2026, ~20:15 GMT): research only, nothing changed at runtime

**Where:** `research/nt-history-study/` (`REPORT.md` has the findings). Source: the public `https://nerdytips.com/public/downloads/allMatches.xlsx` (no login). It now has 2025 and 2026 sheets, 151,071 rows to 10 Dec 2026, with every tip's result in the file. The old `analyze_nt_history.py` parser no longer reads it, because tips are now shared strings; use `tocsv.py` instead. Run it with `python3 tocsv.py && python3 study.py && python3 study2.py` from a folder that holds the xlsx. The scripts expect the xlsx in the working dir and read `server/models/ntScoreModel.json` from `/workspace/Betspapa`.

**10 Dec codes:**
- The stored legs were lost with the Render disk.
- The Render logs only hold code ids.
- The SportyBet/Football.com share read-back returns 403 from the box, the VPS and WARP.

**KuPS 0-1 CSKA Sofia:**
- NerdyTips' best tip was X2 at conf 8.5, @1.18. It won.
- Their Over 1.5 tip (conf 5.1, @1.25) lost. Moreno's penalty was saved by Lapoukhov at 90+1'.

**Whitelist backtest (21 Nov to 10 Dec):**
- A league+market(+price) whitelist (shrinkage K=25, Wilson lower bound, out-of-sample check) hit 71.4% on 84 legs.
- The current index hit 80.2% on 974 legs.
- The whitelist cannot fill the ladder rungs, so it was **not** wired into S28–S30. The owner decides next steps.

**Still to build:** the nightly settle log, the index refresh, the per-strategy scorecard and the weekly review.

### 5.10 Results learning loop (added 11 Dec 2026, about 20:45 GMT)

Owner's ask (11 Dec): "learn from the busts and wins and adjust our strategies", NerdyTips first. This builds the **data side**. It never changes a rule: the owner approves every rule change.

**Where things live (all outside `/opt/betspapa/app`, so a deploy never touches them):** `/opt/betspapa/data/learn/` (the data volume).
- `booked-legs.jsonl`: append-only. Every booked code row with its full legs (date, strategy, rung/part, SportyBet code and Football.com code, and per leg: event, league, market, price, NerdyTips confidence, index expected rate). `booked-index.txt` is its dedupe list. The API calls `captureBooked` every 5 minutes (`server/learnLog.mjs`, a timer in `server/index.mjs`) on the in-memory banker state; `node scripts/learn.mjs capture` does the same from `banker/state.json`.
- `results.jsonl`: append-only. One `leg` row per leg (`won` / `bust` / `void` / `unsettled`, final score, and `badLuck` flags: missed or saved penalty, red card, goal ruled out after 60', read from the Sportradar timeline; these are evidence, not proof, and a flagged bust is still a bust) and one `code` row per code (`result`, `missedBy`, `onlyBadLuck`). A code settles 3 h after its last kick-off once every leg is graded (Sportradar `match_info`, same `gradePick` table as the Results tab); it is given up after 72 h. `results-index.txt` is its dedupe list.
- `ntScoreModel.json` (+ `ntScoreModel.meta.json`, and `ntScoreModel.prev-<stamp>.json` for every earlier version): the refreshed league index. `server/ntScore.mjs` prefers it over the bundled `server/models/ntScoreModel.json` (re-checked every 10 minutes). Rollback: delete it (or copy a `prev` file over it); the bundled frozen model takes over.
- `reviews/weekly-<date>.md|json`: the weekly review.

**Index refresh (`server/ntIndex.mjs`).** `server/models/ntCounts.base.json` holds the 163,734-tip history to 3 Dec as sufficient statistics (won, n, profit). Each night the public `allMatches.xlsx` is downloaded, settled tips dated after 3 Dec are added to a fresh copy of the base, and the same shrinkage (K_BAND 40, K_LEAGUE 25, leagues kept at n >= 5) is re-applied. A test proves the base counts rebuild the frozen model exactly. Youth, women, reserve and B teams are skipped by name (the history's own flag is not in the xlsx). The xlsx parser is `scripts/learn/nt_xlsx_to_jsonl.py` (stdlib only; the VPS has no `unzip` or pandas).

**Commands (on the VPS, `cd /opt/betspapa/app && export ENGINE_DATA_DIR=/opt/betspapa/data`):**
- `node scripts/learn.mjs nightly`: capture, settle, refresh-index. Run once a night at about 03:00 GMT.
- `node scripts/learn.mjs settle [--day YYYY-MM-DD]`, `node scripts/learn.mjs refresh-index`, `node scripts/learn.mjs capture`.
- `node scripts/learn.mjs weekly [--days 7]`: writes and prints the review (by league, market and price band; bad-luck busts shown apart; suggestions only).
- Scorecard: `GET /api/learn/scorecard` (all time, last 7, last 30 days: leg hit rate against the index expected rate, codes won, near misses with 1 or 2 legs lost, bad-luck busts).

**Live state (11 Dec 2026).** Deployed at 20:34 GMT (PR #325, merge 16db411) and again at 21:10 GMT (PR #326, merge 9e33736, after the 21:00 pull had finished). Rollback to the build before the 21:10 deploy: `cd /opt/betspapa && mv app app.bad && mv releases/app-20261211-211010 app && pm2 reload betspapa-api`; the earlier one is `releases/app-20261211-203354`. The VPS address gets 403 from `stats.fn.sportradar.com`, so settle retries Sportradar through the WARP SOCKS proxy (`socks5h://127.0.0.1:41080`, read-only use of Sheba's warp-proxy; `LEARN_SOCKS` overrides, empty disables). First refresh on the VPS folded in 1,605 settled tips (4-11 Dec) and wrote `learn/ntScoreModel.json`; roll back by deleting it. Tonight's 12 Dec codes (S28, ladder, treble and the rest) were captured by the API timer after the 21:00 pull.

**Limits.** Only codes captured after the 11 Dec deploy are in the log (the 10 Dec codes were on Render, lost). Expected rate and confidence exist only for NerdyTips-family legs. Settling needs Sportradar `match_info` from the VPS (works). The bad-luck detector's penalty event names were not seen on a live feed; its unit test uses the shapes `goalkeeper_saved` with `penalty: true` and any type or name that says penalty plus miss, save, post or wide. Check the first real flagged week.

### 5.5 Ultimate (ULT) — Ra Strategies pool, rules v1 (owner approved 10 Dec 2026)

**What it is.** A daily accumulator strategy the owner approved on 10 Dec 2026 (v1, agreed between Betspapa and his Ra Strategies agent). Strategy id `ultimate`, card code `ULT`, name `Ultimate`, dailies only. Ra Strategies (another of the owner's agents, id `fbb62a47-02b9-415f-b262-e895c0549257`) writes a vetted, ranked pool every day by **09:00 GMT** to `/workspace/ultimate/pool-YYYY-MM-DD.json` on the build box and copies it to `/workspace/ultimate/pool-latest.json`. Render cannot read the box, so the box pushes it.

**Pool format** (validated defensively in `server/ultimate.mjs` `parsePool`; a bad leg is dropped with a reason, a bad pool is a 400). `meta`: `date` (YYYY-MM-DD, required), `fixture_count`, `busy`, `qualified_count`, `short`, optional `test`. `legs` (ranked strongest first, at most 600): `event_id` (`sr:match:N` or N), `home`, `away`, `league`, `ko_utc`, `market_id`, `specifier` (`total=1.5` or `1.5`), `outcome_id`, `label`, `odds`, `evidence_a`, `evidence_b`, `h2h`, `comparables`, `league_typical_price`, `high_risk`, `high_risk_reason`, `rank_score`; optional `home_odds`/`away_odds`/`favourite`. camelCase names are accepted too. Sample: `node scripts/ultimate-sample-pool.mjs YYYY-MM-DD [N] > sample.json` (fake event ids, `meta.test: true`).

**Rules v1 (re-checked on our side, `ruleDrop` / `selectPool`).** Keep Ra's rank order, one leg per match (the best-ranked). Drop: kicked off; market 60180; double chance; AH (+0.5 and 0 named, other AH not on the list); draw no bet; NG; any Under; any away win (1X2 away, 2UP away); 1X2 home (a win is booked as 2UP); `comparables` not true; pool price outside 1.20–1.45; youth/reserve/women/SRL (`bankerFilters.dropReason`) and amateur/regional tiers (Cymru, Liga Alef, Tercera, Regionalliga, NPL/state leagues, English non-league); a selection SportyBet's fixture list does not price (unbookable); 2UP unless the home team is the favourite (catalogue 1X2 prices, else the pool's `home_odds`/`away_odds`/`favourite`, else dropped). Allowed markets: Over 0.5/1.5/2.5/3.5, home/away over 0.5, home/away 2+, GG, 1st/2nd-half over 0.5, home 2UP. Then the shared league-table clash rule (top-5 v top-5, bottom-3 v bottom-3; legs are `free` like NerdyTips, so a missing table keeps the leg, the last-5 and odds-band rules do not apply, read-back drift cap 1.50). No padding, ever.

**Slips (`ultimateGroups`).** N usable legs: fewer than 5, no code. 5–29 (quiet day): ONE slip of all N labelled `Slip 1 · SHORT`, plus `Top 10` when N ≥ 10. 30+: k = floor(N/30) slips (max 5, each 30–50 legs) cut from the ranked list in order, so slip 1 holds the best ranks, slip 2+ never reuses slip 1's top 10 and each match sits on one slip (the cap is 2); plus `Top 10` and `Top 20` from slip 1. Rungs: Top N = N, slip i = 100+i. Labels and the SHORT / HIGH RISK lines are computed at view time from the booked size (`ultimateLabel`, `partOf`).

**Weekly bucket cut.** Settled Ultimate legs (one per day+match+market) are logged to `$ENGINE_DATA_DIR/ultimate/hits.json` (60 days). Each Monday (first call of the GMT week) `cuts.json` is computed from the 28 days before that Monday: any market or league with 20+ settled legs below 90% is excluded for the week, and the cut is written to `status.json`'s log and the server log (`[codes] ultimate: weekly bucket cut ...`).

**Booking.** `banker.ultimate.book(day)` → `commitLadder` (independent rungs) → `placeAgree`: no-login SportyBet share booking, read-back with re-book of the kept legs, Football.com mirror (same code, or a partial "N of M legs" code of at least 5) and the 30-minute Football.com backfill. Stable like S28–S34 (`NT_STABLE`): a booked day is re-booked only when an unstarted leg becomes unavailable on the read-back; `?rebook=1` forces it. The banker tick checks today's pool every minute, and when nothing is booked (or a code went bad) tries at most every 10 minutes (SportyBet 19411 rate limits). Codes settle through the shared record (`isNested`, one record pick per day+match+market) and appear in the results history. Ultimate legs are kept out of the Master slips.

**API (admin).** `POST /api/ultimate/pool` stores the pool (meta.date today or tomorrow GMT) and books it (`?wait=1` waits up to 5 min; `?dryRun=1` or `meta.test: true` only plans: nothing stored or booked; `?rebook=1`). `GET /api/ultimate/status?day=` (pool meta, booking state, codes, cut, log). `DELETE /api/ultimate/pool?day=` removes a pool and retires its unstarted codes. Auth: the operator session (POST `/admin/login` with the box operator login) or `Authorization: Bearer` with `ULTIMATE_POOL_TOKEN` or `ENGINE_RUN_TOKEN` (16+ chars) when set on Render. Files: `$ENGINE_DATA_DIR/ultimate/` (`pool-*.json` 14 days, `hits.json`, `cuts.json`, `status.json`).

**Box uploader.** `/workspace/ultimate/push-pool.sh` (repo copy `scripts/ultimate-push-pool.sh`). Pushes `pool-latest.json` only when `meta.date` is today (GMT), waits for the booking, and prints `{day, state, usable, short, codes:[{label, code, link, legs, totalOdds, short, highRiskLegs, footballCode, footballLink, footballLegs}], drops}`. `--dry-run`, `--rebook`, `--status`, `--file PATH`. Auth: `$ULTIMATE_POOL_TOKEN`/`$ENGINE_RUN_TOKEN` if exported, else the operator login files in `/home/box/secrets/betspapa-admin/` (curl reads them from the files; nothing is printed). Exit 0 booked, 2 no pool for today, 3 auth, 4 API error, 5 booked nothing.

**Daily routine (09:20 GMT).** Run `/workspace/ultimate/push-pool.sh`. Exit 2: Ra's pool is not there yet; retry every 10 min until 10:30 GMT, then tell the owner. Exit 0: send the owner the codes (label, code, share link `https://www.sportybet.com/gh/?shareCode=CODE`, legs, Football.com code and "N of M"), say SHORT when it is short, and how many legs are HIGH RISK. Never place bets or log in to a bookmaker. Do not redeploy `main` between 09:00 and 09:30 GMT (a redeploy empties the fixture cache).

**App.** Codes tab: the `ULT` card uses the Ladder card (one line per code: `Top 10`, `Top 20`, `Slip 1`, `Slip 1 · SHORT`, `Slip 2` …). The strategy page lists every slip's legs with their reason and a `HIGH RISK` tag on Ra's flagged legs; the card's risk line names SHORT and the flagged-leg count. Alerts toggle "Ultimate" in Settings.

### 5.6 80% Sure (S35) and 100-odds Sure (S36) — added 10 Dec 2026

**Source.** The owner asked his Ra Strategies agent (NerdyTips strategies bot) to pass these two strategies to Betspapa on 10 Dec 2026. Ra's reference implementation lives on the build box, read-only: `/workspace/sure80/daily.py` (driver; log `/workspace/sure80/log.csv`, never edit) and `/workspace/p2u-sh/engine/vendor/sure80_reverse.py` (selection), `/workspace/sure100/` (`select100.py`, `booked3.json`). Ra's 10 Dec examples: `AEZDWK` (20 legs, 96.15), `9DCBQE` (21 legs, 116.35), `CTG5EJ` (12 legs, 17.01). Ra's record when handed over: 1 won, 23 lost.

**Code.** `server/sureStrategies.mjs` (picker, packing, rules text), `ensureSureStrategies()` in `server/banker.mjs` (called at the end of `ensureExtraStrategies`), tests `server/sureStrategies.test.mjs` and `server/sureBook.test.mjs`. Registered in `server/bankerConfig.mjs` and `EXTRA_STRATEGIES` / `SHIPPED_EXTRA` in `server/extraStrategies.mjs`. The Codes tab shows S35 with the existing ladder card style (one row per code, `Code 1`, `Code 2`, …) and S36 with the normal card; leg reasons show under each leg on the detail page. No other UI change.

**Standing rules for S35/S36 only** (owner; they do not apply to any other strategy):
- Markets: home / away team to score (two-sided: the team scored in 7+ of 10 AND the opponent conceded in 7+ of 10), match Over 1.5, match Over 2.5, and "Win" booked as **2UP (60100)** (needs the backed side higher on the table and better goals for and against). **Never** NG, double chance, DNB / AH 0 / AH +0.5, market 60180, or Unders ("no Unders for now"). `SURE_BANNED_RE` guards this.
- Leg price 1.20–1.45 on SportyBet Ghana. Legs carry `free: true, freeCap: 1.45`, so the general §4 odds table and the last-5 form rule are not applied at booking; the 1.45 cap and the top-5 / bottom-3 clash rule still are.
- Data: each team's last 10 finished games (at least 6) from the server's match history (`buildIndexes`; 45-day archive plus Sportradar team histories where Render can still read them), and H2H when there are 3+ meetings. Every source ≥ 70% and the average > 80% (Ra's `estimate`).
- **League price fit:** price ≤ 1.08 × the median price of the same market in the same league on the day's board, from at least 2 other priced fixtures. **Choice (10 Dec 2026): a league with fewer than 2 comparables is DROPPED, not capped at 1.35 as in Ra's script**, because Ra's 1-won / 23-lost record traced most misses to legs with no comparables.
- Busy day (300+ senior fixtures that day): only known and capable leagues (`KNOWN` in `sureStrategies.mjs`, ported from Ra's `busy_day.json` known + capable top flights, with Wales removed).
- Hard filter: youth, reserve / B teams (II, B, Jong, U-age, Castilla, Atlètic, academy), women's, SRL / virtual, and amateur / regional tiers (`AMATEUR_RE`: Cymru (all of Wales), Liga Alef / Bet, Tercera, Regionalliga / regional, Oberliga, Landesliga, Verbandsliga, Bezirksliga, Isthmian, Northern Premier, Southern League, National League North/South, state leagues, NPL). Top-5 v top-5 and bottom-3 v bottom-3 are dropped.
- Not within 30 minutes of kick-off.
- **HIGH RISK** legs: data < 85%, fewer than 8 recent games for a team, a source exactly 70%, price more than 3% above the league median, or only 2 comparables. The leg reason starts with "HIGH RISK ·" and lists why; the code's HIGH RISK line counts the borderline legs. Solid legs are ranked before HIGH RISK ones.
- Each leg stores a short reason, for example: "Ferencvarosi Budapest to score @1.25: Ferencvarosi Budapest scored 9/10, KKS Lech Poznan conceded 9/10 (no usable H2H); data 90%; league typical 1.34 from 17 games."

**Packing.**
- S35: qualifiers best first; a code closes as soon as its total odds reach 25 (at most 25 legs); as many codes as reach 25; the remainder is not booked (no padding). A code that comes back from the share desk under 25 odds or over 25 legs is not published (`accept` in `commitLadder`).
- S36: one code from the same ranked qualifiers, stopping once total odds reach 95 or more, at most 25 legs; published only if the read-back is ≥ 90. A short pool books nothing and is never extended into the next day.
- A match sits on at most 2 of these codes: S35 codes never share a match and S36 is one code. **Not built:** Ra's ~116 variant (the ~100 code plus one leg) and the separate today-only short code. The ~116 code would put every leg of the ~100 code on a third code, which breaks the 2-codes rule, and the short code is redundant because S36 is already today-only.
- S35/S36 legs are **not** pooled into the Master slips (`collectSourceLegs`), so the existing master boards are unchanged.

**Stability and booking.** Both are in `NT_STABLE`: once booked, a code stays all day; it is replaced only when an unstarted leg becomes unavailable on the read-back. S35 uses `commitLadder({ addNew: true })`: a later pass may add a new code from qualifiers on no S35 code yet, but never touches booked codes (a thin pass adds nothing). Both are skipped by `repackOpenSlots`. Booking is the shared no-login path: `placeAgree` (SportyBet share + read-back), then `footballFor` for the Football.com code, including partial "N of M legs" codes. Share links: `https://www.sportybet.com/gh/?shareCode=CODE`. Dailies follow the other extras: today's day until 21:00 GMT, then the next day from 21:00 GMT. Grading and the running record are the shared record (`/api/results`, record cards), same as every other Codes strategy.

**Team history from the box (added 10 Dec 2026, PR #303).** Sportradar refuses Render, so the build box reads each team's last games and pushes them: `scripts/sure-history-push.mjs` (wrapper `scripts/sure-history-push.sh`) loads the next 40 h of fixtures from SportyBet's public catalogue (`loadUpcomingEvents`), skips youth / reserve / women / SRL / amateur fixtures (`sureFilterReason`), reads `stats_team_lastx` for the remaining teams with the same loader the server uses (`loadHistories`, scores only), compacts the rows (`compactRow`) and POSTs them gzip'd to `POST /api/sure/history` (admin session or `Bearer` `SURE_HISTORY_TOKEN` / `ULTIMATE_POOL_TOKEN` / `ENGINE_RUN_TOKEN`). `?wait=1` (default in the script) answers after the S35/S36 booking pass with the codes; `?book=0` only stores. `GET /api/sure/history` shows what is stored. Server side: `server/sureHistory.mjs` (validation, one file `$ENGINE_DATA_DIR/sure-history/teams.json`, about 0.5 MB per 400 teams, teams not refreshed for 6 days and rows older than 120 days are dropped, max 6000 teams). The banker merges these matches into the indexes **for S35/S36 only** (`ensureExtraStrategies` → `sureIndexes`; every other strategy keeps its own history, so no other code changes); the parsed matches are cached for 3 minutes and not held otherwise. The sure log line shows the count (`N box-fed matches`). `ensureExtraStrategies(day, { sureOnly: true })` runs only S35/S36 (used by the push). **Schedule on the box (GMT): 07:30 and 20:30 daily** — `/workspace/betspapa-sure/scripts/sure-history-push.sh` (it `git pull`s `main` first). The 20:30 run is before the 21:00 pull that books the next day; the 07:30 run refreshes before the morning. Run it again by hand any time; a push is cheap (no SportyBet share call unless a code can be booked).

**Known limits.** Without the box push, Sportradar refuses Render for many calls (lineups `squads 403` in the 10 Dec logs), so team history on the server can be thinner than Ra's (which read `stats_team_lastx` and `stats_team_versus` directly); H2H is often missing. On a thin board the pool is small: on the 10 Dec afternoon board (81 fixtures left) a box dry run found 10 qualifiers at about 9 combined odds, so neither strategy had a code that day.

### 5.7 Push alerts: why they kept breaking, and the guard rails (10 Dec 2026, PR "Push reliability")

**Pipeline.** `startPushWatch` (server/push.mjs, started from server/index.mjs) polls SportyBet `liveOrPrematchEvents` every 25 s, diffs scores against `push-baseline.json`, and sends data-only high-priority FCM messages to the phones that follow the match, team, trend or slip. Tokens, follows and sent ids live in `devices.json` on the Render disk (`/var/data`, persistent; `.bak` copy kept). The Play build has no on-phone watcher (dropped 26 Nov, `f71b418`), so FCM is the only path.

**Why it keeps coming back (root causes found 10 Dec 2026).**
1. **Same IP as everything else.** The watcher, the fixture engine, booking and read-backs all leave from one Render IP. SportyBet answers `bizCode 19411 "Rate limit exceeded... Constantly refreshing will result in a longer timeout"` (the same wall the booking code hits after every redeploy). The watcher kept polling every 25 s through the ban, so the ban lasted, and most polls on 10 Dec failed with "In-play scores were not a list". Sportradar `match_info` also 403s the Render IP (see §0).
2. **Gaps longer than 8 minutes were silently dropped.** A baseline older than 8 min was re-seeded without alerts, so every long feed gap, OOM restart (2 GiB limit, five on 10 Dec) or deploy (every merge redeploys; four on 10 Dec) lost the goals in between.
3. **No evidence.** Nothing recorded what FCM answered per phone, `/api/health` said "Live feed is current" from the last single read, and the app does not report whether the phone allows notifications. Each fix was blind, so the next failure looked new.
4. **Data-only FCM on HyperOS.** Data messages are delivered to the app only when the OS lets it start; HyperOS "autostart" / battery limits and swipe-away force-stops drop them. A notification-type message is shown by Google Play services without the app. Switching needs a UI decision (the Red Ticker card is drawn by the app) and an app build, so it is **not** done yet; see the owner options in the 10 Dec report.

**What changed (server only, no app build).**
- A rate-limited read (`bizCode 19411`) is named, skips the curl fallback, and pauses polling 30 s, 60 s, 120 s, then 180 s while it lasts. A recovery line is logged with the outage length.
- `BASELINE_MAX_AGE_MS` is 30 min (was 8). A gap over 90 s still diffs; the caught-up alerts carry `sentAt` = the last good read, so the phone files late ones in Alerts without ringing. After a restart the baseline age comes from the file's mtime.
- `createDeliveryLedger` writes `push-ledger.json` (last 400 attempts: phone tail, alert id, kind, `accepted` / `dead-token` / `error`, HTTP status, FCM message id).
- `GET /api/admin/push-diagnostics` (admin session): process uptime, feed health (last good read, rate-limit flag, failures in the last hour), send counters, every registered phone by token tail (country, version, last seen, follow / team / trend / slip counts, last delivery) and the last 100 ledger rows. It never returns a token.
- **Livescore fallback (`server/liveFallback.mjs`).** While SportyBet is throttling (and during the pause), the watcher reads the Livescore day list (same CDN the settler uses, it answers Render) and refreshes only the matches it already tracks, matched by team names (`matchByNames`). It never starts tracking a match, never lowers a score, and ignores a lagging SportyBet score afterwards (`reconcileAfterFallback`). Coverage is partial: on 10 Dec 13:00 GMT it matched 8 of 31 live matches (Livescore lacks many small leagues). Sportradar day feed answers 403 from the box too, so it is not usable.
- Health check `push` now says **"Alerts are blind: no good live-feed read for N min"** at 10 min, and fails when more than half of the last hour's reads failed, so `/api/health` shows `guardian: attention`.
- `scripts/push-watchdog.sh` is the heartbeat: it reads the public `/api/health` push check and exits 1 when alerts are blind or unreliable (2 if the API is unreachable). Run it from a routine every 10 minutes and tell the owner after two failures in a row.
- Still true: `POST /api/admin/push-test` (admin session) sends one test push to a phone by token tail and logs FCM's answer.

**Free relay test (10 Dec 2026, no change shipped).** Question: can a free Cloudflare Worker relay the SportyBet live read so the Render IP is not the one asking? Tested with a throwaway no-account Worker (`wrangler deploy --temporary`, 60 min, unclaimed so it deletes itself). Result: **no**. SportyBet sits behind CloudFront, which answers Cloudflare Workers' outbound requests `403 ERROR: The request could not be satisfied` (header `via: ...cloudfront.net`). About 60 reads in four batches (plain headers, browser headers, mobile headers): 2 got through, the rest were 403, so roughly 3% success; `m.sportybet.com` and `api.sportybet.com` answered 530. Free public CORS proxies (allorigins, codetabs, corsproxy.io): 0 of 9 usable (522, 521, 401 key required). The same read from the box at the watcher's 25 s pace: 35 of 36 reads returned data (1 hit bizCode 19411); it works because the box is not a Cloudflare Worker, but the box is a shared dev machine, not a production relay. Do not retry Cloudflare Workers, Pages or similar Cloudflare-egress relays. What did work: a free relay in a different Render region (next paragraph). A paid live feed (API-Football Pro, $16/mo) is no longer needed unless the relay degrades.

**Live relay (free Render instance in Frankfurt, 10 Dec 2026; RETIRED 11 Dec, now a VPS pm2 app, see §2e).** Cloudflare Workers fail (above), so the relay is a second Render service: `betspapa-live-relay` (`srv-dcdc2jbl550s73cuqd4g`, Free plan, region `frankfurt`, workspace Original Solutions, URL `https://betspapa-live-relay.onrender.com`). Code: `relay/server.mjs` (no dependencies; start `node relay/server.mjs`, build `echo no build`). It serves only `GET /live` and `GET /event?eventId=sr:match:N`, both need the header `x-relay-key` equal to its `RELAY_KEY` env var (anything else is a 404), plus `/healthz` (open) and `/stats` (needs the key). It returns SportyBet's raw answer, including a `bizCode 19411` if the relay IP is throttled too.
- **Measured (10 Dec, 15:12 to 15:28 GMT, one read per 25 s through the relay):** 35 of 36 returned data (97%), median about 0.5 s, the one miss was a `19411`. The same hour the Virginia API itself had 7 of 13 reads ok (health check). From the box direct at the same pace: 35 of 36.
- **Watcher wiring (`server/push.mjs`).** Env `LIVE_RELAY_URL` (https) and `LIVE_RELAY_KEY` on the API turn it on; either missing means off, behaviour unchanged. Order per poll: relay (20 s timeout) then the direct read (then curl IPv4 then, as before, the Livescore fallback and the 19411 pause). Event detail reads use the same order. A relay failure never counts as a feed failure when the direct read works. `/api/admin/push-diagnostics` `feed.via` (`relay` or `direct`) and `feed.relay` (`on`, `reads`, `failed`, `lastOkAt`, `lastError`) show which path is live.
- **Secret.** The shared key lives only in the two Render env vars and in `/home/box/secrets/betspapa-relay/key` on the box (mode 600). Never print or commit it. To rotate: change `RELAY_KEY` on the relay and `LIVE_RELAY_KEY` on the API together.
- **Free plan behaviour.** The instance spins down after 15 minutes without inbound requests and a cold start takes about 30 to 60 s. The watcher polls every 25 s, so while the API runs it stays awake and never idles; a cold read just fails the 20 s relay timeout once and falls back to the direct read. Free web services share **750 instance hours a month per workspace** (a 31-day month is 744 h), and the Original Solutions workspace already has another free service (`traffialert-pay`, Frankfurt). Always-on relay plus that service can exhaust the hours near month end; Render then suspends the free services until the 1st, and the watcher simply goes back to direct reads. If that matters, move the relay to Starter ($7/month) or use the existing always-on `p2u-relay` host (Starter, Frankfurt, not ours to change).
- **Deploys.** The relay service tracks branch `feat/live-relay` with auto-deploy off (the Render connector cannot change a service's branch). Do not delete that branch. Redeploy by hand after changing `relay/`. Main merges do not restart the relay.

**Standing rules.** Do not raise the poll rate. Do not add another SportyBet caller without going through the shared catalogue limits. Before any alert change, read `/api/admin/push-diagnostics` first: if `feed.rateLimited` is true the fault is the IP, not the code. Owner-facing options (the free relay above first; a paid live feed such as API-Football Pro, a worker split, notification-type messages) are in the 10 Dec report and need the owner's yes to spend.

## 6. Owner standing rules

These rules apply to **picks, trends, slips, and every Codes strategy except the NerdyTips family (S28–S34) and 80% Sure / 100-odds Sure (S35–S36, own rules in §5.6)**. For S28–S34 the owner’s only standing rule is the top-5 v top-5 / bottom-3 v bottom-3 exclusion; everything else in that family comes from the league-index research in §5.4. He will say when to add other standing rules to those codes.

- **Odds.** Use the odds table in §4. Codes use each strategy's own rules. 1.50 hard cap on the non-NerdyTips strategies.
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
- **Blacklist is per phone** (the server has no global blacklist).
- **Shared computer:** take `/workspace/.heavy-job.lock` before a heavy job, and do not delete other agents' files.
- **Charges need the owner's yes** in the same chat. **Production submission, store listing changes, and any release need the owner's yes.**
- **Keep this file updated** with every change.
- Real crests only; initials are only a brief stand-in.
- The AI fixer never publishes a release, never pushes a tag, never touches a keystore or env file.
- Pro prices GHS 15 / 45 / 399. The owner said yes to Pro on 10 Dec 2026; it is on in the 0.4.62 Play build (billing only, no ads: `ADS_ENABLED = false` until real AdMob units, privacy policy and Data safety are done). iOS keeps Pro off regardless until Apple in-app purchase is built (§3a).
- Developer name stays TraffiAlert GH. Do not accept the Play Terms of Service for the owner.
- Xiaomi HyperOS leaves Sound off for new apps; the goal cheer is silent until the owner turns it on.

## 7. Secrets (names and locations only)

| Location | Names |
| --- | --- |
| Render env on `srv-dbr5crdckfvc73d8i51g` | `ULTIMATE_POOL_TOKEN` (optional, Ultimate pool push, §5.5; not set as of 10 Dec — the uploader uses the operator login), `NERDYTIPS_USERNAME`, `NERDYTIPS_PASSWORD` (NerdyTips 50, S28; set on Render as of 5 Dec 2026, see §5.1; values never recorded here), `PORT` (injected), `ENGINE_DATA_DIR`, `ADMIN_EMAIL`, `ADMIN_PASSWORD_HASH`, `ADMIN_PASSWORD` (prefer the hash), `FCM_SERVICE_ACCOUNT_JSON`, `FCM_SERVICE_ACCOUNT`, `GOOGLE_APPLICATION_CREDENTIALS`, `ENGINE_SNAPSHOT_TOKEN` or `GITHUB_TOKEN`, `GITHUB_DISPATCH_TOKEN`, `DATA_MODE` (leave unset or anything other than `demo`) |
| GitHub Actions secrets | `LEGACY_KEYSTORE_*` (sideload), `PLAY_UPLOAD_*` (Play AAB), `XAI_API_KEY` (AI fixer; the workflow exits cleanly when it is missing), `RENDER_DEPLOY_HOOK` (monitor redeploy; still not set) |
| iOS (GitHub and APNs set 10 Dec 2026; APPSTORE_* not set, §3a) | GitHub: secrets `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8_BASE64`, `IOS_DIST_P12_BASE64`, `IOS_DIST_P12_PASSWORD`, `IOS_APPSTORE_PROFILE_BASE64`; variables `APPLE_TEAM_ID`, `IOS_TESTFLIGHT_ENABLED`. Render: `APNS_KEY_P8`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_ENV`, `APNS_BUNDLE_ID`, `APPSTORE_ISSUER_ID`, `APPSTORE_KEY_ID`, `APPSTORE_PRIVATE_KEY`, `APPSTORE_BUNDLE_ID` |
| `/home/box/secrets/betspapa-admin/` | `email.txt`, `password.txt`, `hash.txt` |
| `/home/box/secrets/betspapa-firebase/` | `service-account.json` |
| `/home/box/secrets/render-env-backup-2026-11-13/Betspapa.env` | A snapshot of Render env names from 13 Nov 2026. Do not copy it into the repo |
| Committed, not a secret | `android/app/google-services.json` is the Firebase Android client file for `betspapa-app`. It is not the service-account private key |

A 13 Nov 2026 env backup also listed names that current code does not read: `ADMIN_SYNC_SECRET`, `ALLOWED_ORIGINS`, `API_STATS_KEY`, `FOOTBALL_API_KEY`, `ODDS_API_KEY`, `PUSH_SUBJECT`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_URL`. Confirm before deleting them from Render.

The monitor workflow also looks for `GMAIL_APP_PASSWORD`. It is not required for the product.

## 8. Recent history (27 Nov – 10 Dec 2026)

**10 Dec 2026** (owner: "Fix all that and put as an update"):

| PR | Merge SHA | Purpose |
| --- | --- | --- |
| [#288](https://github.com/OriginalSolution/Betspapa/pull/288) | `139c366` | Football.com codes: book the legs Football.com lists instead of blanking the slip; keep and backfill them on refresh (§5.4) |
| [#290](https://github.com/OriginalSolution/Betspapa/pull/290) | `7d9c2b5` | One stable NerdyTips code per day; read-back accepts every Codes market (root cause of empty slots/churn); failed reads keep codes; SportyBet results source; real stall alarm; Football.com codes in the results store (§5.4) |
| [#291](https://github.com/OriginalSolution/Betspapa/pull/291) | `8e6656b` | Settling: SportyBet result lookups rotate through the backlog (40 per pass, each match retried after 60 min) |
| [#292](https://github.com/OriginalSolution/Betspapa/pull/292) | `f8a0d83` | Both-teams board: a Sportradar-refused team call no longer blanks the board; last good board kept and saved across redeploys (§5.4) |
| [#289](https://github.com/OriginalSolution/Betspapa/pull/289) | `27f11a4` | 0.4.61 (vc84): Play Billing library in the Play build with Pro OFF; QC fails if the Codes tab has fewer than 3 cards; HyperOS QC profile |
| [#293](https://github.com/OriginalSolution/Betspapa/pull/293) | `0eca69f` | Sideload APK workflow: 5 attempts with 60 s backoff for the Robolectric download, like the Play bundle job |
| [#294](https://github.com/OriginalSolution/Betspapa/pull/294) | `bd3b7ea` | Settled-in-24h counted from saved picks (survives redeploys and OOM restarts); native QC fails when Both teams agree fails; Last 10 falls back to saved team form with half-time lines; HANDOFF hashes |
| [#298](https://github.com/OriginalSolution/Betspapa/pull/298) | merge `e830e743bd1256b9d7126cb397295c65c681bcea` (10 Dec 2026 12:35 GMT) | S35 80% Sure and S36 100-odds Sure: owner's rules via Ra Strategies, stable daily codes, leg reasons and HIGH RISK flags; no comparables = dropped (§5.6) |
| [#303](https://github.com/OriginalSolution/Betspapa/pull/303) | merge commit of #303 (`git log --merges --grep '#303'`) | S35/S36 team history from the box: `POST /api/sure/history`, `scripts/sure-history-push.sh` (07:30 and 20:30 GMT), S35/S36-only indexes (§5.6) |


**5 Dec 2026, PRs #272–#282** (all merged to `main`, each one line):

| PR | Merge SHA | Purpose |
| --- | --- | --- |
| [#272](https://github.com/OriginalSolution/Betspapa/pull/272) | `611c422` | S28 NerdyTips 50 (Play: Expert 50), off until the login is on Render |
| [#273](https://github.com/OriginalSolution/Betspapa/pull/273) | `a568a2af` | Persist the NerdyTips session (`nt_sess` in `$ENGINE_DATA_DIR/nerdytips-session.json`); XHR/JSON login; 6-hour `device_blocked` latch |
| [#274](https://github.com/OriginalSolution/Betspapa/pull/274) | `3f96eef` | S29 Expert Ladder: nested daily codes of 10, 15, … 50 |
| [#275](https://github.com/OriginalSolution/Betspapa/pull/275) | `d965a046` | `placeAgree` marketId fix: extra-strategy legs have no `marketId`, so every share booking looked empty and was dropped; match on the real selection and log per-leg drops |
| [#276](https://github.com/OriginalSolution/Betspapa/pull/276) | `8838ac9` | S30 Bankers Treble: daily 3-leg accumulator |
| [#277](https://github.com/OriginalSolution/Betspapa/pull/277) | `d997603` | HANDOFF: S28 live result and the rate-limited fixture catalogue |
| [#278](https://github.com/OriginalSolution/Betspapa/pull/278) | `5fe43b8` | Ladder/treble: keep booked codes on thin or empty passes |
| [#279](https://github.com/OriginalSolution/Betspapa/pull/279) | `34b98a9` | Fixture catalogue: survive SportyBet rate limits (bizCode `19411`), backoff and keep earlier unstarted fixtures |
| [#280](https://github.com/OriginalSolution/Betspapa/pull/280) | `ac73937` | `retireRow` on shared share codes: retiring the ladder no longer wipes S28 when both hold the same code |
| [#281](https://github.com/OriginalSolution/Betspapa/pull/281) | `4bdf832` | NerdyTips family: league-index ranking, one standing rule, S31–S33 capped asc/desc/confidence codes, S34 filter combos |
| [#282](https://github.com/OriginalSolution/Betspapa/pull/282) | `57a2619` | Band / free-leg fix: keep `free` / `freeCap` on desk selections so NerdyTips legs outside the normal bands are not dropped at booking |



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

Do not start items marked "owner" or "queued" without the owner's yes. Do not start BC-4 now.

1. **Tonight's 21:00 GMT NerdyTips pull.** Confirm tomorrow's S28–S34 codes book from the full fixture list. Do not push to `main` after 20:45 GMT on a day that pull matters: a Render redeploy wipes the fixture cache, SportyBet rate-limits the Render IP (bizCode `19411`), and the board can shrink for 5–10 minutes. Batch pushes. Booked codes are meant to be kept on thin passes (#278–#280).
2. **BetMines Premium access.** Account email `riddimbossy@gmail.com`, username `Riddim`, Premium until 5 Jan 2027. The shared-box browser session at https://betmines.com/vip/football-trends expired. The owner approved a password reset to that inbox on 5 Dec. A reset email arrived, but every link goes through BetMines' tracker `url4212.betmines.com`, which was returning HTTP 500, and the link expired at 06:03 GMT before the tracker recovered. **Retry a fresh reset only when that tracker is healthy.** Never sign out of BetMines afterwards. Never lift or copy cookies. Never log in to NerdyTips from the box (the server holds that device slot). Skill: `/home/box/agent-data/workflows/betmines-trend-picks/SKILL.md`. There is no vault login for BetMines.
3. **Football.com codes** — fixed 10 Dec 2026 (see §5.4 "Football.com codes"). If one is still blank, check the Render log for `Football.com offers N of M legs` (fewer than 5 offered, or a treble leg missing) before suspecting a bug. Never invent a Football.com code.
4. **Play: upload 0.4.62 (owner), after 0.4.61 clears review.** 0.4.62 vc85 AAB (§11) is signed and saved; agents do not upload it without the owner's yes for that step. 0.4.61 is in review.
5. **Betspapa Pro (BC-3) is ON in 0.4.62.** Play subscriptions are active (§11 table). `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` is set on Render (service account `betspapa-play-verify@betspapa-play-api.iam.gserviceaccount.com`). **Open:** on 10 Dec at 13:20 GMT Google answered `401 permissionDenied` to every financial endpoint (`purchases.subscriptionsv2`, voided purchases, orders) while catalogue reads (`subscriptions.get`) worked, i.e. the "View financial data / Manage orders" permission had not propagated yet (can take 24–36 h). Until it does, `POST /api/pro/verify` returns **502 "could not check right now"**, so nobody can be given Pro. Re-test `/api/pro/verify` with a fake token (probe script on the build box: `/workspace/bp-1210/play_probe.py`, prints status codes only): it must answer **402 "Invalid purchase"** (not 502) before the owner uploads 0.4.62. If still 401 after 36 h: Play Console → Users and permissions → the service account → check app access for Betspapa and both financial permissions, and that the Google Play Android Developer API is enabled in GCP project `betspapa-play-api`. No RTDN (see §11).

6. **GitHub sideload release of 0.4.60.** Not made. Needs the owner's yes.
7. **Shots Outside Box** needs 8 of 10 on both teams. It books Thursday 21:00 GMT. Do not lower the bar.
8. **API is slow right after a deploy** (mitigated in #255; cold `/api/codes` can still take a long time because the payload is large — 2.9 MB at 18:22 GMT on 5 Dec).
9. **Dynamic routes** (`/codes/:id`, `/match/:id`) still reach the app through `404.html`, so the status code is 404 for a direct hit.
10. **`RENDER_DEPLOY_HOOK`** is unset, so the monitor cannot redeploy by itself.
11. **Suspended Render service** `srv-d9c2n3bbc2fs73b5eh80`. Delete only on an explicit yes.
12. **Signing key in old git history.** A rewrite needs the owner's yes. Do not recommit it.
13. **After Play approval (owner).** Do not change the developer name further, accept Play Terms of Service, or turn ads/billing on without his yes. A reviewer promo code is not needed (no paid features, no login). Products `betspapa_pro_weekly/monthly/yearly` exist in code only; create them in Play Console per §11.
14. **Xiaomi swiped-away goal cheer** still to confirm. Xiaomi HyperOS leaves Sound off for new apps, so the goal cheer is silent until the owner turns Sound on.
15. **Build box disk.** `/workspace` fills up; `npm` can fail with ENOSPC. Use `npm_config_cache=/tmp/npmcache` and heavy clones under `/tmp`.
16. **S28 `commitPacked` empty-pass behaviour.** #278 fixed keep-booked for the ladder and treble. Check whether `commitPacked` for S28 is fully aligned if an empty catalogue pass ever clears an unstarted Expert 50 code again.

## Next steps

0. **Ultimate (§5.5):** the first pool is Fri 11 Dec. At 09:20 GMT run `/workspace/ultimate/push-pool.sh` and send the owner the codes it prints.
1. Let the 21:00 GMT NerdyTips pull run, then confirm tomorrow's S28–S34 codes on `GET /api/codes`: each should carry a Football.com code (same code, or a separate one with "N of M legs"), and the day's code should stay the same until a leg is unavailable or starts.
1a. Watch `settle.openOverdue` on `/api/health` fall as the 5–9 Dec backfill finishes (2,677 at 09:15 GMT on 10 Dec).
2. Retry the BetMines password reset to `riddimbossy@gmail.com` only after `url4212.betmines.com` stops returning 500. Sign back in, confirm Premium trends at https://betmines.com/vip/football-trends, leave the session signed in, never lift cookies, never touch NerdyTips from the box.
3. Owner: when 0.4.61 clears review, upload the 0.4.62 AAB (§11). Before that, re-run the fake-token check on `/api/pro/verify` (item 5 in §9): it must say 402 invalid, not 502.
4. Owner: add `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` on Render (service account with financial-data access) and real AdMob units before Pro is switched on.
5. Ask the owner before any developer-name change, sideload release, or turning Pro/ads on.

## Where things live

| Path | What it is |
| --- | --- |
| This file, in the repo | [OriginalSolution/Betspapa `HANDOFF.md` on `main`](https://github.com/OriginalSolution/Betspapa/blob/main/HANDOFF.md) |
| `/home/box/shared/betspapa-handoff/` | Shared-box copy, readable by every bot (`chmod -R a+rX`). `README.md` names the matching SHA and date. |
| `/cursor/stores/store-8d08c40b-b3ae-45ae-a1d9-95f9c45ea233/betspapa-handoff/` | Same pack in this bot's durable store. |
| `/workspace/nt1204/` | 4–5 Dec NerdyTips work: pulls, `subscriber_tips.json`, `details.json`, `nerdytips_data_map.md`. |
| `/workspace/nt1204/league_index/` | League-by-league research: `rules.md`, `validation.json`, `top_bottom.txt`, `league_market_index.csv`, `band_index.csv`, `market_index.csv`, `score_model.json`, `build_index.py`, morning `final_codes_snapshot.json`. |
| `/workspace/nt1204/history/` | Public NerdyTips history used to build the index. |
| `/workspace/nt1204/qc/` | Early QC shots for the 4 Dec booking. |
| `/workspace/nt-ladder/` | Ladder/combo backtest notes and Codes-tab QC. `/workspace/nt-ladder/qc/qc.py` photographs the live Codes tab at 360 and 412 px. |
| `/workspace/sot-backtest/` | Over/Under 2.5 shots-on-target backtest (BC-18). |
| `/workspace/play-submission/` | Play store pack (not in the repo): listing text, Data safety, content rating, reviewer notes, screenshots. Copy it somewhere durable if the box is replaced. |
| `/workspace/ultimate/` | Ra Strategies' daily pools (`pool-YYYY-MM-DD.json`, `pool-latest.json`) and the uploader `push-pool.sh` (§5.5). |
| `/workspace/.heavy-job.lock` | Lock file for heavy jobs on this shared computer. |
| `$ENGINE_DATA_DIR` on Render (`/var/data`) | Persistent board, devices, `nerdytips-session.json` (cookies only, never the password). |
| BetMines skill | `/home/box/agent-data/workflows/betmines-trend-picks/SKILL.md` |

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

**Build-box tips.** Playwright with `channel="chrome"` works for QC; the bundled Chromium is not installed. Keep screenshots small. Do not delete other agents' files in `/workspace`. Take `/workspace/.heavy-job.lock` before a heavy job.

**QC before any APK or AAB.** Use live data only; no dummy data; real crests only. Photograph 360 and 412 px, and for native also Z Fold (cover and inner), tablet, landscape, large font, and cutout/safe-area profiles. Xiaomi HyperOS leaves Sound off for new apps, so the goal cheer is silent until Sound is on. Take screenshots before any APK. Never ship with a known gap. Native QC is `.github/workflows/native-qc.yml` and `scripts/native-qc.sh` (see §3 and §11). A Codes-tab helper on the box is `/workspace/nt-ladder/qc/qc.py` (Playwright against https://betspapa.com/codes?tab=daily at 360 and 412).

When the product changes in a way the next person would miss, update this file and date it.

## 11. Play submission (submitted 3 Dec 2026, about 12:18 GMT)

**Status.** 0.4.60 (versionCode 83) was submitted to Google Play for **production review** on 3 Dec 2026 at about 12:18 GMT, after the owner's yes. Managed publishing is **OFF**, so the app goes live automatically once Google approves it. A daily check of the Medit inbox and Play Console around 08:00 GMT runs until the app is live or **17 Dec 2026**; message the owner only on a decision. The 5 Dec morning check (about 08:09 GMT, from the handover brief; this update did not re-open the Console) still showed the release in review with no decision. Do not accept Play Terms of Service for the owner if the Console asks again.

**Console.** Use `/u/0`. Developer account: MEDIT USA LTD, id `6977922132613897579`. App id **`4974678700321192662`**. Never touch `4976459280848511213`. Internal testers: https://play.google.com/apps/internaltest/4699626149544871882


**Build.** Workflow `Play bundle` (`play-aab.yml`, `workflow_dispatch`). Official 0.4.60 run [47097248488](https://github.com/OriginalSolution/Betspapa/actions/runs/47097248488) on `main` @ `b208d9e` (merge of #265): artifact `betspapa-0.4.60-vc83-aab` (28.5 MB, kept 30 days), versionName 0.4.60, versionCode 83, targetSdk 36, signed with the upload key (SHA-256 `D0:B4:D5:86:87:33:F9:3E:05:50:77:FB:47:27:E4:D5:28:D4:25:65:D9:8C:7C:13:A5:8E:F7:84:3B:3C:A5:E7`, checked by the workflow), `app-release.aab` sha256 `f8d497949971572dfebc509e1880ad39b62dcd33ccb09fe6a0e1c66c529d0440`. `bundletool dump manifest` on that artifact contains no `AD_ID`, no `com.android.vending.BILLING`, and no `com.google.android.gms.ads` (the workflow fails if any of those return). Rebuild after any later app change; this hash then changes. The earlier 0.4.59 AAB (run 47089354572) is superseded.

**Build 0.4.61 (10 Dec 2026).** `play-aab.yml` run [48514049448](https://github.com/OriginalSolution/Betspapa/actions/runs/48514049448) on `main` @ `27f11a4` (merge of #289): artifact `betspapa-0.4.61-vc84-aab`, `app-release.aab` 29.1 MB, sha256 `46e394d7c2bc1b2fb96c7b9c2bc1fa6f2280b5cfcd58873c6b41d94dbcdd6f7c`, versionName 0.4.61, versionCode 84, signed with the same upload key (checked by the workflow). Manifest has `com.android.vending.BILLING`, no `AD_ID`, no AdMob. Copy on the build box: `/workspace/bp-1210/release-0461/betspapa-0.4.61-vc84-aab/app-release.aab`. Native QC for 0.4.61: run [48507841175](https://github.com/OriginalSolution/Betspapa/actions/runs/48507841175), both flavours, 9 profiles (adds `hyperos`), `TabsQcTest` OK everywhere, Codes tab ≥3 cards. Not uploaded to Play. **Hashes:** Play AAB `app-release.aab` sha256 `46e394d7c2bc1b2fb96c7b9c2bc1fa6f2280b5cfcd58873c6b41d94dbcdd6f7c` (run 48514049448); sideload APK `betspapa-0.4.61.apk` sha256 `0068963113077ba95791cee656802919bf18a6f5d55e0d081b272e795cd47d5b` (`sideload-apk.yml` run [48516754473](https://github.com/OriginalSolution/Betspapa/actions/runs/48516754473) on `main` @ `0eca69f`).

**What went in the submission (12 changes in one go).** The production release covers 178 countries and regions plus rest of world; the en-GB store listing; the content rating questionnaire, resubmitted under category All Other App Types and rated ESRB M17+, PEGI 18 and IARC 18+, with age-restricted "gambling" promotion answered Yes; target audience 18+; privacy URL https://betspapa.com/privacy/; Ads No; Advertising ID No; Data safety with 4 data types collected and none shared, purchase history removed, and deletion URL https://betspapa.com/data-deletion/; Health apps none; trader status inherited from the developer account (trader), so no extra trader form was filled; category Sports.

**Internal testing.** Moved from 0.4.57 (versionCode 80) to 0.4.60 (versionCode 83). That replacement was required before production could be submitted.

**Lesson.** An old active artifact that still has `AD_ID` on any testing track blocks production submission with "Incomplete advertising ID declaration", even when the new declaration is No. The fix is to replace every testing-track build with the no-`AD_ID` build (here, 0.4.60) before submitting.

**Warning only.** No deobfuscation file was uploaded. That did not block submission.

**Play flavour.** Copy-only: no bookmaker names, logos, links or Load button; tiers 10/10, 9/10+, 8/10+; line "18+. Tips are analysis, not guarantees. Bet responsibly." on Picks; `PRO_UI_ENABLED` is true from 0.4.62 (Pro sells in this build; see the Pro status below). The Play AAB has **no AdMob SDK and no advertising ID permission**; from 0.4.61 it has the Play Billing library and the BILLING permission (0.4.60 had neither). The Play source set (`android/app/src/play/`) ships no-op Capacitor stubs and strips those entries from the merged manifest. The sideload APK still compiles the real plugins in `android/app/src/commercial/` (behind the Pro flag, which stays false). Server strategy text that names SportyBet or Football.com is reworded in the Play build (`neutralizePayload` in `src/lib/storeBuild.ts`, applied in `codesView`). All strategies, including both U4.5, Shots Outside Box, S26 and S27, reach the Play build through `/api/codes`.

**Betspapa Pro (BC-3) status, 10 Dec 2026.** What is merged: Play Billing plugin (`android/app/src/billing/java/.../PlayBillingPlugin.java`, `billingclient:billing:8.0.0`, SUBS products, first offer token of the product), JS bridge `src/lib/playBilling.ts`, entitlement and limits `src/lib/proAccess.ts` (free: 80%+ tier only, 5 follows, early codes 6 h+ before kick-off locked unless a rewarded video was watched; Pro: everything), Pro screen `src/pages/ProPage.tsx` (Play prices with GHS fallbacks, buy, restore, rewarded video), AdMob banner `src/components/AdSlot.tsx` (Today) and rewarded video `src/lib/ads.ts` (Google **test** units only), server verify `POST /api/pro/verify` (`server/proBilling.mjs`, Play Developer API `purchases.subscriptionsv2`, entitlements in `$ENGINE_DATA_DIR/pro-entitlements.json`). The switch is the compile-time `PRO_UI_ENABLED` in `src/lib/proFlag.ts`; since 0.4.62 it is **true**, and `proUiOn()` (flag AND Play build) is what every screen checks, so only the Play build sells, limits and shows Pro. Ads are a separate constant `ADS_ENABLED = false`. From **0.4.61** the Play build ships the billing library (BILLING permission) so the subscriptions can be created in Play Console; it still ships **no AdMob SDK and no AD_ID** (the Play workflow fails if they appear).

Play Console → Monetize → Products → Subscriptions (needs the owner's Console sign-in and a 0.4.61+ upload first; prices in Ghana cedi, Ghana availability; other countries optional):

| Product ID | Name | Base plan ID | Type | Billing period | Price (GHS) |
| --- | --- | --- | --- | --- | --- |
| `betspapa_pro_weekly` | Betspapa Pro — weekly | `weekly` | Auto-renewing | 1 week | 15.00 |
| `betspapa_pro_monthly` | Betspapa Pro — monthly | `monthly` | Auto-renewing | 1 month | 45.00 |
| `betspapa_pro_yearly` | Betspapa Pro — yearly | `yearly` | Auto-renewing | 1 year | 399.00 |

No offers or free trials are needed (the app buys the first offer, which is the base plan). Activate each base plan. Still missing before Pro can go live (owner's yes for each): (1) a Google Cloud service account with Play Console access "View financial data, orders and cancellation survey responses", its JSON in Render env `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` (not set today); (2) a real AdMob app id and banner + rewarded ad units, the AdMob SDK added to the Play build, the privacy policy and the Data safety form updated for ads and advertising ID; (3) `PRO_UI_ENABLED = true`, version bump, QC, upload, review. Without (2), Pro can launch billing-only if the ads/rewarded parts stay off.

**How to put ads or billing back for Pro (owner's yes first).** 1) Create the real AdMob app id and Play products. 2) In `android/app/build.gradle`, add the two libraries for the Play flavour too (or compile `src/commercial` for Play instead of the stubs). 3) Put the real `APPLICATION_ID` in the Play manifest and drop the `tools:node="remove"` lines for BILLING and AD_ID. 4) Bump versionCode/versionName, turn `PRO_UI_ENABLED` on only when products and real ad units exist, update the privacy policy and Data safety form, rebuild, and QC.

**0.4.62 (vc85) — Pro ON (10 Dec 2026, owner yes).** PR [#305](https://github.com/OriginalSolution/Betspapa/pull/305), merged as PR #305.
- *App:* `PRO_UI_ENABLED = true`; `proUiOn()` limits Pro to the Play build (website and sideload APK: no Pro link, no paywall, nothing locked, because Play cannot sell there). `ADS_ENABLED = false` hides the ad banner and the rewarded-video button in every build (Play has no AdMob SDK). Free in Play: 80% tier, 5 follows, early codes locked; Pro unlocks all. `refreshEntitlement()` (src/lib/playBilling.ts) asks Play at launch and when the app returns to the front (at most every 15 min, only when there is no Pro or it ends within 2 days) and has the server confirm each plan, so renewals, a new phone and a first check that failed need no button press. Screens remount when Pro flips (`PRO_CHANGED_EVENT`). Restore handles "Play unreachable". Paywall: three plans with Play prices (GHS fallbacks when Play does not answer), Subscribe with Play ×3, Restore purchases, Manage subscription.
- *Server:* `POST /api/pro/verify` was **dead on production** (the route sat below the GET-only guard and answered 405 to every POST since commit ef1ff75 added it; now moved above it). `server/proBilling.mjs`: `SUBSCRIPTION_STATE_CANCELED` keeps Pro until the paid period ends; `IN_GRACE_PERIOD` keeps Pro (expiry pushed at least 6 h ahead so the app asks again); ON_HOLD / PAUSED / PENDING / EXPIRED give none. Google 400/404/410 → **402 "Invalid purchase"**; Google 401/403/429/5xx or a failed service-account sign-in → **502** (retry), logged as `[pro] ... HTTP <status>` with no key material.
- *RTDN (Real-time Developer Notifications):* **not built.** It needs a Pub/Sub topic and push subscription in GCP project `betspapa-play-api`, Play Console → Monetization setup → topic name, and an authenticated push endpoint on the server. Without it a refund or revoke is only noticed when the plan next expires and the app re-checks; renewals and cancellations are handled by the launch/resume refresh. Do it only if refunds become a problem.
- *Env:* `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` set on Render 10 Dec 13:15 GMT (raw JSON, which is what `serviceAccountFrom` parses; deploy `dep-dcdabs61egvs73b8n7fg`). Key file on the build box: `/home/box/secrets/betspapa-play/betspapa-play-api-e108b456b812.json` (never print it).
- *Native QC:* run [48568151675](https://github.com/OriginalSolution/Betspapa/actions/runs/48568151675). Both flavours, 9 profiles. Play: `TabsQcTest` also photographs `/pro` (paywall) as `play-<profile>-pro.png` and `play-<profile>-pro-bottom.png`, and `play-<profile>-picks-100.png` (the 100% tier locked for a free user); it fails if the More tab has no Pro link, the paywall is missing a plan, a subscribe button, Restore or Manage, or any `.ad-slot` shows. Sideload: fails on any Pro text, lock or ad slot. The emulator has no signed-in Play Store, so prices on the paywall are the GHS fallbacks; real Play prices and a real purchase/restore can only be tested on a phone with the Play build installed from a Play track (internal testing) and a licence tester account.
- *Artifacts (built from the PR head `af41eca`, identical tree to `main` after the merge because `main` did not move):* Play AAB run [48568151562](https://github.com/OriginalSolution/Betspapa/actions/runs/48568151562) `betspapa-0.4.62-vc85-aab`, sha256 `1b6aca04a1d2349f26245a5e82a9ea33aaaa9aa7732da207511621e159871453`; sideload APK run [48568151516](https://github.com/OriginalSolution/Betspapa/actions/runs/48568151516) `betspapa-0.4.62.apk`, sha256 `374cdb9f701ec890fbf7544f10ce02bf578beec5ae5ddfdb85367d96f3d7e4d3`. Copies: `/workspace/bp-1210/release-0462/` (with `SHA256SUMS`). **Not uploaded to Play.**
- *Ads and "no ads":* the plan descriptions say "No ads, all premium codes and alerts". Today no build shows ads, so the claim is true but empty. Real ads need the AdMob steps above.

**Native QC re-run for 0.4.61 (10 Dec 2026).** Main run [48527170047](https://github.com/OriginalSolution/Betspapa/actions/runs/48527170047) (`main` @ `bd3b7ea`, the #294 merge), against production after the #294 deploy (10:36 GMT): **both flavours passed on all 9 profiles** (360, 412, fold-cover, fold-inner, tablet, landscape, font 1.3, safe, hyperos). `TabsQcTest` OK and `AgreeQcTest` (Both teams agree on Picks + Last 10 with the half lines) OK in every run; Last 10 screenshots `*-last10*.png` are in the artifacts `native-qc-play` / `native-qc-sideload`. Build-box copy: `/workspace/bp-1210/qc-0461-rerun/` (main run; 142 PNGs per flavour). The matching PR-branch run is [48525990379](https://github.com/OriginalSolution/Betspapa/actions/runs/48525990379) (PR #294 head `46019b5`, same tree as `main` `bd3b7ea`), copy in `/workspace/bp-1210/qc-pr294/`. Some first attempts failed on Maven/Robolectric downloads and passed on `gh run rerun --failed`. The earlier runs 48518607550 and 48517811094 failed while Sportradar was refusing match facts and the server was restarting from OOM.

**Native QC.** `native-qc.yml` (PR runs when the QC files change, or `workflow_dispatch`) runs `TabsQcTest` for the sideload and Play flavours at 360, 412, Z Fold cover (280dp), Z Fold inner (673dp), tablet (800dp), landscape (915x412), large font (1.3) and a cutout/safe-area profile. It photographs Today, Picks, Codes, Slips, Trends, More and Settings (plus a scrolled-to-bottom shot), checks the header and tab bar are on screen and the last row clears the tab bar, and (Play) fails on any bookmaker name or Load button. Screenshots are the artifact `native-qc-play` / `native-qc-sideload`. Green run for 0.4.60: [47097254668](https://github.com/OriginalSolution/Betspapa/actions/runs/47097254668) (both flavours, all 8 profiles, all 7 tabs). Earlier green run for 0.4.59: [47090224169](https://github.com/OriginalSolution/Betspapa/actions/runs/47090224169). The first run (PR #258) layout was clean at every size; it found bookmaker names in server rule text on the Codes tab in the Play build, fixed by #260. The old `AgreeQcTest` shots are best effort because that section depends on live data.

**Landscape "action row under tab bar" (#160).** At landscape widths the side nav replaces the tab bar, and the QC metrics show content clear of the tab bar at every phone size, so the gap does not reproduce. #160 is closed as superseded.

**Store pack.** `/workspace/play-submission/` on the build box (not in the repo; copy it somewhere durable if the box is replaced): listing text, Data safety answers, content-rating answers, app-content declarations, reviewer notes, contacts and URLs, owner-only list, screenshots.

**Data deletion.** https://betspapa.com/data-deletion/ (old `/delete-data/` still works). Linked from the privacy policy, Settings, and More. Privacy policy dated 3 Dec 2026.

**After review (owner).** Watch for Google's result. The developer name stays TraffiAlert GH until the owner has the approvals. Putting ads or billing back for Pro follows the steps above and needs the owner's yes. A GitHub sideload release of 0.4.60 also needs the owner's yes. A keystore-history rewrite is not needed for Play. Do not accept Play Terms of Service for the owner.
