# NerdyTips bust review (10 Dec 2026) and whitelist study — 11 Dec 2026, ~20:15 GMT
## Part 1
- The 10 Dec codes were booked on Render (disk lost when Render was suspended at 03:12 GMT on 11 Dec). The VPS data started empty on 11 Dec, so the banker state has no 10 Dec rows. The Render logs don't list legs (only code ids, e.g. 21:21 GMT on 9 Dec: ALYSE2, CMRYRC, FS380L, DNKFP1, FSRJSS, CNKPUW, FEY4J6; rebooked 22:31 GMT: A39UKN, B39HDJ, 9VDR3S). SportyBet/Football.com share read-back returns 403 from both the box and the VPS (and via WARP), so the exact booked legs could not be recovered.
- KuPS 0-1 CSKA Sofia (UECL, 10 Dec, 17:45 GMT). Godoy 15'. Pennanen (KuPS) sent off 84' (2nd yellow). Penalty: Jaime Moreno (KuPS sub) saved by Fedor Lapoukhov at 90+1' after a VAR review (kups.fi, Flashscore, BTA, Yle).
- NerdyTips list (allMatches.xlsx, downloaded 11 Dec): best tip X2 conf 8.5 @1.18 = WON. O/U tip Over 1.5 conf 5.1 @1.25 = LOST (would have won at 1-1). BTTS Yes @1.85 lost; 1X2 tip 2 @1.70 won.
- Index p (frozen ntScore): X2 0.769 (rank 15 of 50 qualifiers in a reconstruction); Over 1.5 0.764. League key world|uefaeuropaconferenceleague: X2 0.664 on 92, Over 1.5 0.740 on 147.
- So the S28/S29/S30 pipeline (best tip only) would have booked X2, which won. A busted KuPS leg must have been Over 1.5 (S34 Combos / S38 by-market Over 1.5) or a slip built by hand. That can't be confirmed without the stored codes.
- Reconstructed index top 50 (not the booked codes; the server pool differs by SportyBet prices, the women/youth filter and naming): the busts were Simal v MOIK X2 (rank 11, 2-0), Celje v Olympiakos 2 (1-1; the server rated it 62% and skipped it), Bournemouth v Plzen 1 (2-3), St Truiden v Ajax X2 (dropped by top-5 rule), Maccabi Yavne v Hapoel Ramat HaSharon 1X (0-1), Guadalajara W (the server skips women).
## Study (151,071 NT rows 2025-01-01..2026-12-10; youth/women filtered by name)
- Whitelist criteria: n>=20, shrunk(K=25)>=0.78, 90% Wilson lower >=0.70, and an out-of-sample check (validation n>=5 and hit >=0.70). Files: whitelist_loose.csv (36), blacklist_loose.csv (112), combos_all.csv. The strict version (n>=30, shrunk >=0.80, Wilson >=0.74) left only 5 combos.
- Backtest on held-out 21 Nov–10 Dec (20 days, all NT tips, no SportyBet price filter):
  - Index method: 974 legs at 80.2%. Treble won 14/20, rung 10 won 5/20, 15 won 3/20, 20 won 1/20, 25 won 1/20, 30+ won 0.
  - Whitelist only: 84 legs at 71.4%. Treble won 4/13, and rung 10 was formed twice (won 0).
  - On 4–10 Dec, with no leakage, index 341 legs 77.7% vs whitelist 24 legs 75%.
  - Note: the index model was fit on data through 3 Dec, which flatters it for 21 Nov–3 Dec.
- Verdict: whitelist-only filtering does NOT beat the index and cannot fill ladder rungs (about 4 tips a day). Not shipped.
