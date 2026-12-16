# Betspapa on the iOS App Store — preparation pack

Prepared 10 Dec 2026. Checked again **16 Dec 2026** against `main` at **0.4.63** (versionCode 86; `MARKETING_VERSION` matches). **Nothing has been submitted to Apple, and nothing has been uploaded to TestFlight.** Seller: **Medit USA LTD** (Apple Developer Program, organization). No personal names belong in the listing.

## 1. Apple account (from the meditusa2023 inbox, read only)

| Date (GMT) | Mail |
| --- | --- |
| 9 Dec 13:41 | "Continue your Apple Developer Program enrollment" (request accepted) |
| 9 Dec 16:53 | Apple Store order for the Apple Developer Program membership |
| 9 Dec 17:03 | **"Welcome to the Apple Developer Program."** — membership **active** |
| 9 Dec 21:02 | "You've accepted the Paid Applications Agreement" (needed for in-app purchases) |
| 9 Dec 23:47 | TraffiAlert GH (same team) **approved** for the App Store, submitted through an App Store Connect **API key** |

Team ID is not printed in any of these mails. It is on https://developer.apple.com/account → Membership details. Earlier enrollments (V57BR3M36N, 4STRUQ57X7) are history; do not pay again.

Lessons from TraffiAlert's first upload: ITMS-91064 (privacy manifest had tracking domains with `NSPrivacyTracking` false) and ITMS-90725 (built with the iOS 26.5 SDK; from April 2027 uploads need the iOS 27 SDK / Xcode 27). Both are guarded here: the manifest has an empty tracking-domain list and CI checks it; the workflow picks the newest non-beta Xcode on the runner.

## 2. What the iOS build is

- Capacitor 8 shell (`ios/`, Swift Package Manager, iOS 15+), bundle id `com.betspapa.scores`, display name **Betspapa**, `MARKETING_VERSION` = `src/lib/appVersion.ts` (0.4.63; CI fails if they differ). iPhone and iPad.
- Web app built with `VITE_STORE_BUILD=ios`. `isPlayStoreBuild()` is true for `play` **and** `ios`, so both hide bookmaker names, logos and share links, say "Expert" instead of the tip source, and put an 18+ line on Picks. Share caption, Copy all, and the share card are codes only (`plain` on the card: no logo, no bookmaker name, footer "Codes only. Analysis, not a bet."). From 16 Dec 2026 the Play build shows Load beside Copy and opens the bookmaker. The App Store build does not (`showsCodeLoad()` is false only for `ios`). `isIosStoreBuild()` adds iOS-only gates: promo flyers off, Pro off, no Load button. `limitsApply()` is false for `VITE_STORE_BUILD=ios`, so Codes stay open (see §11).
- Pro: `PRO_UI_ENABLED = PRO_SWITCH && VITE_STORE_BUILD !== 'ios'` (`src/lib/proFlag.ts`). Turning Pro on for Android does not turn it on for iOS. Google Play Billing and AdMob code paths only run on Android (`src/lib/platform.ts`).
- No ad SDK, no tracking, no IDFA → **no App Tracking Transparency prompt** is needed.
- Native `Watch` plugin (`ios/App/App/WatchPlugin.swift`): notification permission, APNs device token, "Play test sound" local alert after 10 s, in-app alerts, tapping an alert opens the match / codes / slip, and `betspapa://open?route=/codes` links. Android-only rows (battery, exact alarms, Autostart, watcher health) are hidden on iOS.
- Push: the phone registers its **APNs** token with `platform: 'ios'`; the server sends visible alerts straight to APNs (`server/apns.mjs`, HTTP/2 + ES256 token). Android keeps data-only FCM unchanged. Firebase is not used on iOS (no Firebase SDK, no `GoogleService-Info.plist`).
- `PrivacyInfo.xcprivacy`: no tracking; collected (not linked, not tracking): Device ID (push token, App Functionality), Product Interaction (follows and alert settings, App Functionality), Coarse Location (country only, App Functionality + Analytics); required-reason API UserDefaults `CA92.1`.
- `App.entitlements`: `aps-environment` (Push Notifications capability).
- Icon 1024×1024 opaque (no alpha) and dark launch splash: `node scripts/ios-assets.mjs`.

## 3. App Review risks and what was done

Guidelines checked on https://developer.apple.com/app-store/review/guidelines/ (Last Updated 16 Oct 2026; copy saved on the build box at `/workspace/bp-ios/research/`).

| Guideline | Risk for Betspapa | Done in the build | Recommendation |
| --- | --- | --- | --- |
| **5.3.4** real-money gaming needs licences, geo-restriction | Betspapa takes no bets and holds no money, but it shows betting tips and booking codes. A reviewer may read deep links into a sportsbook as facilitating betting. | iOS shows codes as plain text only: no bookmaker names, logos, links, Load button or bookmaker URLs in shares or pushes (server strips them). | Say plainly in Review Notes and the description: no wagering, no money, no links to bookmakers. Keep it that way on iOS. |
| **5.3.3** IAP for real-money gaming credit | Only if Pro were sold as betting credit. | Pro is off on iOS. | When Pro comes, sell it as an analysis/alerts subscription only, never as credit. |
| **5.1.1(ix)** regulated fields submitted by a legal entity | Gambling-adjacent. | Seller is Medit USA LTD (organization). | Keep the company as seller. |
| Links / share codes to SportyBet, Football.com | Apple has rejected tips apps that send users to sportsbooks. | Hidden on iOS by the store flavour (same as Play). Promo flyers off on iOS. | Do **not** geo-unlock links on iOS; the safest first pass is code-as-text everywhere. |
| **Age rating** | Betting content. | 18+ disclaimer on Picks; support page has responsible-gambling help links. | Answer the questionnaire honestly (Gambling: **No** — the app has no wagering; Simulated gambling: None; Advertising: No; no UGC, chat or web browsing), then use **Age Rating override → 18+**. Expected Apple rating without override would be 4+, which a reviewer may challenge for a tips app. |
| **5.1.1(i)** privacy policy, support URL | Required metadata. | `https://betspapa.com/privacy/` now covers iPhone/iPad (APNs, no ads/tracking, future Apple IAP). New `https://betspapa.com/support/` with e-mail contact. | Use those two URLs in App Store Connect. |
| **5.1.1(iv)** permission pre-prompts | Apple rejects custom screens that mimic the system alert or steer users to "Allow". | The Android walkthrough draws a fake "Allow Betspapa to send notifications?" box with "Tap this" on Allow. On iOS the mock is hidden and the button says "Continue" before the real system prompt; "Skip for now" stays. | Keep this iOS-only wording. |
| **5.1.1(v)** account deletion | Only if accounts exist. | There are no accounts. In-app "Delete my data" removes the push registration. | Say "no accounts" in Review Notes. |
| **4.2** minimum functionality | A wrapped website is rejected. | Native push alerts with tap-through, local test alerts, share sheet, offline-cached board, native networking; the web content is bundled in the app (no remote code). | Show alerts in the Review Notes and screenshots (live scores, match page, alerts settings). |
| **2.3.10** other platforms in app or metadata | The app says "Android" in a few places. | Those texts are hidden on iOS (store flavour / Pro off / Android-only rows). | Metadata must not mention Android, Google Play or APK. |
| **2.1** completeness | Reviewer sees an empty board at quiet times, or broken buttons. | Simulator QC opens every main tab against production. | Submit when there are fixtures that day (avoid a Monday morning with no matches). |
| **2.5.2 / 2.5.1** | No downloaded code; public APIs only. | Web assets ship in the bundle. | — |
| Privacy manifest / SDK | ITMS-91064 / 91053. | Manifest valid, empty tracking domains, required-reason API declared; Capacitor and its plugins ship their own manifests. | — |
| Encryption export | Asked on every upload. | `ITSAppUsesNonExemptEncryption = false` (HTTPS only). | — |
| Brazil / Korea regional rules | Brazil needs a fixed-odds licence for betting *features*; Korea for frequent simulated gambling. | Neither applies (no wagering, no simulated gambling). | For a cautious first pass, release in **Ghana** first (where the users are), then widen. |

## 4. App Store Connect listing (draft)

- **Name:** Betspapa (fallback if taken: "Betspapa: Football Scores")
- **Subtitle (30):** Live scores, trends and alerts
- **Category:** Sports. **Price:** Free. **Availability (first pass):** Ghana.
- **Promotional text:** Follow your matches and get goal, red card and full-time alerts, with form trends and daily picks.
- **Description:**
  Betspapa is a football matchday app.
  • Live scores and match pages with lineups, form and head-to-head
  • Alerts for kick-off, goals, red cards, VAR, half-time and full-time on the matches and teams you follow
  • Form trends: last-10 records, home and away runs, and the markets both teams agree on
  • Daily picks and published codes with their full record of wins and losses
  Betspapa does not take bets, hold money, or link to any betting site. Picks are analysis, not guarantees. For adults 18+. Please bet responsibly and only where it is legal for you.
- **Keywords (100):** football,soccer,live scores,results,fixtures,alerts,goals,form,trends,stats,premier league,picks
- **Support URL:** https://betspapa.com/support/ · **Marketing URL:** https://betspapa.com · **Privacy Policy URL:** https://betspapa.com/privacy/
- **Copyright:** 2026 Medit USA LTD
- **Screenshots:** 6.9" (iPhone Pro Max, 1320×2868) and 13" iPad (2064×2752) are the required sizes; the CI artifact `ios-simulator-qc` has raw captures to choose from (Today, Picks, Codes, Trends, Slips, Settings). Do not show bookmaker names or logos.

## 5. App Privacy answers (nutrition label)

Data **not linked** to the user, **no tracking**:
- Identifiers → Device ID (push token) — App Functionality
- Usage Data → Product Interaction (follows, alert choices) — App Functionality
- Location → Coarse Location (country only, from the network header) — App Functionality, Analytics

No contact info, no health, no financial info, no browsing history, no diagnostics SDK.

## 6. Review Notes (draft)

> Betspapa is a football scores and analysis app. There is no sign-in and no account; everything works on first launch. It does not accept bets, hold money, or link to any betting site; picks and codes are shown as text analysis only. It is intended for adults (18+), and the listing is rated 18+.
> To see alerts: open More → Settings, tap Allow notifications, then "Play test sound" and close the app; a test alert arrives after about 10 seconds. Follow any match on the Today tab to get kick-off, goal and full-time alerts.
> Data: the app sends our server a push token and the matches you follow, only to send those alerts (privacy policy: https://betspapa.com/privacy/). The app contains no ads, no tracking and no in-app purchases.

## 7. Pro on iOS (later; off for the first submission)

- Apple in-app purchase only (Guideline 3.1.1). Subscription group "Betspapa Pro", auto-renewable products mirroring Play: `betspapa_pro_weekly`, `betspapa_pro_monthly`, `betspapa_pro_yearly`. Pick the nearest App Store price points to GHS 20 / 59 / 449 for the Ghana storefront; no free trial (same as Play).
- App side (to build): a small StoreKit 2 native plugin (products, purchase, restore, `Transaction.currentEntitlements`) that sends the transaction id to `POST /api/pro/verify-apple`; Restore Purchases button; in-app links to Terms of Use (Apple's standard EULA is fine) and the privacy policy; price and period shown before purchase; then flip the iOS gate in `src/lib/proFlag.ts`.
- Server side (done, dormant): `server/appleIap.mjs` asks the App Store Server API for the transaction (production, then sandbox for TestFlight/review), checks bundle id, product id, revocation and expiry, and stores the entitlement in `pro-entitlements.json` as `apple:<originalTransactionId>`. Render env: `APPSTORE_ISSUER_ID`, `APPSTORE_KEY_ID`, `APPSTORE_PRIVATE_KEY` (an **In-App Purchase** key from App Store Connect → Users and Access → Integrations), optional `APPSTORE_BUNDLE_ID`.
- Optional later: App Store Server Notifications v2 URL for renewals and refunds.

## 8. Push on iOS (server env)

Render env for `server/apns.mjs`: `APNS_KEY_P8` (the .p8 text or base64), `APNS_KEY_ID`, `APNS_TEAM_ID`, optional `APNS_ENV` (`production` default; TestFlight and App Store use production) and `APNS_BUNDLE_ID`. One APNs auth key works for all of the team's apps. Until these are set, iOS phones can register but get no server alerts (the app still shows alerts while open).

## 9. CI

`.github/workflows/ios.yml` (macOS runner):
- `simulator` (pull requests touching iOS files, or by hand): `npm ci`, `VITE_STORE_BUILD=ios npm run build`, `cap sync ios`, manifest/icon checks, unsigned simulator build, unsigned device compile, then `scripts/ios-sim-qc.py` installs on iPhone SE, iPhone Pro, iPhone Pro Max and iPad 13" simulators, opens Today, Picks, Codes, Trends, Slips and Settings against `api.betspapa.com`, and fails on a crash, a blank screen, or screens that never change. Artifact `ios-simulator-qc` (PNG + `report.json` + app logs).
- `testflight` (off): runs only by hand with `testflight: true` **and** repo variable `IOS_TESTFLIGHT_ENABLED=true`. Signs with the manual certificate and App Store profile (`scripts/ios-sign.sh upload`; the App Manager key cannot use Apple's cloud signing), sets the build number to 1000 + run number, and uploads to TestFlight. It never submits for review. Leave it off until the owner says to upload.
- `signing-check` (by hand, `signing_check: true`): same manual signing, exports a signed `.ipa`, does not upload. Proved 10 Dec 2026 (run 48591669686). Certificate `UCVJ92YTRN` and profile "Betspapa App Store" expire 10 Dec 2027.
- `ios-asc-list.yml` (by hand): read-only `GET /v1/apps`. Prints app name, bundle id and SKU only. Does not create an app and does not upload.

## 10. What the owner must provide or do

1. **Team ID** (developer.apple.com → Membership details) → repo variable `APPLE_TEAM_ID`.
2. **App Store Connect API key** (Users and Access → Integrations → App Store Connect API → Team key, role **Admin**, so CI can create the signing certificate and profile): Issuer ID, Key ID and the `.p8` file (downloadable once) → secrets `ASC_ISSUER_ID`, `ASC_KEY_ID`, `ASC_KEY_P8_BASE64`. If the key TraffiAlert used through Expo is still downloadable from Expo, a new key is still cleaner.
3. **APNs auth key** (Certificates, Identifiers & Profiles → Keys → + → Apple Push Notifications service): Key ID + `.p8` → Render env `APNS_KEY_P8`, `APNS_KEY_ID`, `APNS_TEAM_ID`.
4. **Create the app** in App Store Connect (My Apps → + → New App): platform iOS, name Betspapa, primary language English (U.K.), bundle id `com.betspapa.scores` (register it under Identifiers first, with Push Notifications enabled, if CI has not), SKU e.g. `betspapa-ios`. Apple does not allow creating the app record through the API.
5. Agreements: Free Apps agreement is automatic; the **Paid Applications Agreement is already accepted** (9 Dec). For Pro later: **banking and tax forms** in App Store Connect → Business must be complete (W-8BEN-E for Medit USA LTD if it is not a US tax entity; W-9 if it is).
6. Approve the listing text, age rating override 18+, availability (Ghana first) and the App Privacy answers above.
7. Then: set `IOS_TESTFLIGHT_ENABLED=true`, run the iOS workflow with `testflight: true`, install from TestFlight on the iPhone 16, check alerts, and give the explicit go-ahead before anyone presses **Submit for Review**.
8. Later, for Pro on iOS: an **In-App Purchase key** (Users and Access → Integrations → In-App Purchase) for `APPSTORE_*` on Render, the three subscription products at the nearest Ghana price points to **GHS 20 / 59 / 449**, and a yes to build the StoreKit plugin. Do not turn Pro on for iOS before that purchase path exists.

## 11. Checked 16 Dec 2026 (not submitted)

Source on `main` is **0.4.63**. Simulator on this preparation passed on 16 Dec (run [49700627899](https://github.com/OriginalSolution/Betspapa/actions/runs/49700627899)): unsigned simulator build, device compile, and smoke screenshots. TestFlight was skipped. The `ios/` project (bundle id, team, entitlements, privacy manifest, icon) is unchanged since the previous green simulator run on 11 Dec (Actions run 48740733996, `release/0.4.63`). Signing was last proved on 10 Dec (run 48591669686); dispatch of `signing_check` was refused here (HTTP 403). Client changes since that run that the iOS bundle picks up: 1UP labels, the SHORT marker on lean codes, Pro price fallbacks **GHS 20 / 59 / 449**, and the store-build share/copy fix (bookmaker names had started appearing on Copy all and the WhatsApp card after Betika was added on 12 Dec). Load stays off on iOS. The Play build shows Load beside Copy. Pro stays off on iOS. No ad SDK.

**Codes locks and iOS.** A Play-only Codes Premium lock and an Expert yearly-only lock are being built separately and are not in this tree. Today `canSeeCode`, `canSeeTier`, the follow cap and `hasPro` all go through `limitsApply()`, which returns false when `VITE_STORE_BUILD=ios`. An iOS user therefore still sees every code, including Expert (the NerdyTips family and the market cards, shown as Expert). If those locks were keyed off `isPlayStoreBuild()` instead, iOS would hide Codes or Expert and the only Pro screen would say "Pro is not on", with no purchase. That is not this submission. Any later lock must call `limitsApply()` and must stay open on iOS until StoreKit exists.

**Still not done, and not done by this check:**

| Item | State on 16 Dec 2026 |
| --- | --- |
| App Store Connect app record | Not created as of 10 Dec (API listed only TraffiAlert GH). On 16 Dec this check could not call the API: the key is not on this machine, and starting the list workflow was refused (HTTP 403). Run Actions → "iOS App Store Connect list" to confirm. Apple does not allow creating the record through the API. The Account Holder creates it (bundle id `com.betspapa.scores`, name Betspapa, SKU `betspapa-ios`, English (U.K.)). |
| Banking and tax | The API key cannot read Business. Paid Applications Agreement was accepted 9 Dec. Banking and tax (W-8BEN-E or W-9) still have to be confirmed by hand in App Store Connect → Business before Pro, and are worth confirming before the first submission. |
| Screenshots | Not uploaded. Required sizes are 6.9" (1320×2868) and 13" iPad (2064×2752). The simulator artifact `ios-simulator-qc` is the source. Do not show bookmaker names or logos. Refresh them from a simulator run of this build before upload. |
| TestFlight | Off. `IOS_TESTFLIGHT_ENABLED` stays unset. No ipa from this check is uploaded. |
| Age rating, listing text, availability | Drafts in §4–§6. Owner still approves them in App Store Connect after the app record exists. |
| Review submission | Not started. Agents do not press Submit for Review. |
