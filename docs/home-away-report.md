# Betspapa home vs away reconciliation

Built 28 Nov 2026, about 18:45 GMT (Africa/Accra). Version shipped with it: 0.4.43.

## Data used

- **Pick record**: `GET https://api.betspapa.com/api/results?day=…` for every recorded day. The record started on 23 Nov 2026 at 00:04 GMT, so it holds **6 graded days (23 to 28 Nov)**. There are 2,739 stored picks: 965 engine picks graded or void, plus banker (Codes strategy) legs. Every stored pick has odds, so ROI is computed at 1 unit a pick, using the price stored at kick-off.
- **Team history**: Sportradar `stats_team_lastx/{team}/50` for all **1,861 teams** that appear in the record. This is the same feed the engine uses, and only games *before* each kick-off were used. No other source was used and nothing was invented.
- **How "home" and "away" are defined**
  - *Side markets* (home win, 1X, home team to score, 2UP home, and so on) count for the side they back.
  - *Match markets* (goal lines, BTTS, halves, 12) have no side. They are split by the side that was **stronger on venue form** before kick-off: points per game over the home team's last 10 home games against the away team's last 10 away games. A gap under 0.25 points a game counts as *level*, and fewer than 5 venue games counts as *unknown*.
  - There is no stored 1X2 price for past picks, so price-favourite splits could not be computed. That is why venue form is used for match markets.
- **Sample size warning**: six days is a short record. Any cell under 20 graded picks is marked ⚠small, and no decision rests on a ⚠small cell alone.

## Headline

| | Hit rate | Graded | ROI |
|---|---|---|---|
| **Home** (home-side picks + match picks where home was stronger) | **78.4%** | 529 | −3.0% |
| **Away** (away-side picks + match picks where away was stronger) | **80.2%** | 217 | −0.9% |
| Level matches (match markets) | 76.1% | 159 | −5.7% |

- Away picks hit slightly more often than home picks: 82.1% vs 79.9% on side picks, and 79.3% vs 77.9% on match markets. The gaps are 1 to 2 points, which is within noise at these sample sizes.
- The real differences are inside particular markets and bands:
  - **Over 1.5**: 79.7% when home was stronger (69 picks), against **70.7% when away was stronger (41, ROI −12.9%)** and 86.7% when level (45).
  - **Under 3.5**: 66.7% when home was stronger (51 picks, ROI −12.6%), the weakest bigger cell on the board.
  - **First-half over 0.5**: 73.5% when home was stronger (34). The level cell was 45.5% (11, ⚠small).
  - **90%+ band, match markets, home stronger: 72.3% (94 picks, ROI −12.3%)**, against 81.1% when away was stronger (37). In this band the "home stronger" picks did worse than the 80%+ band did (79.2%).
- Over this window, every engine group except away-side picks has a negative ROI. Positive cells: away-side picks +1.5%, DC 1X +4.6%, second-half over 0.5 when away was stronger +1.8%, and over 1.5 when level +7.0%.

## 1. Pick win rates and record, home vs away

### Overall

| Group | Hit rate (won/graded), ROI | Void |
|---|---|---|
| Home side | 79.9% (119/149), ROI -0.8% | 3 |
| Away side | 82.1% (55/67), ROI +1.5% | 4 |
| Match mkt, home stronger | 77.9% (296/380), ROI -3.8% | 15 |
| Match mkt, away stronger | 79.3% (119/150), ROI -1.8% | 10 |
| Match mkt, level | 76.1% (121/159), ROI -5.7% | 2 |
| Match mkt, no venue form | 75.0% (18/24), ROI -6.5% | 2 |

### By market

| Market | Home side / home stronger | Away side / away stronger | Level | Unknown |
|---|---|---|---|---|
| dc-12 | 81.3% (87/107), ROI -1.1% | 80.0% (32/40), ROI -2.0% | 81.2% (26/32), ROI +0.2% | 83.3% (5/6), ROI +1.7% ⚠small |
| sh-over05 | 81.0% (81/100), ROI -2.1% | 84.2% (32/38), ROI +1.8% | 80.0% (36/45), ROI -3.0% | 100.0% (2/2), ROI +19.5% ⚠small |
| over15 | 79.7% (55/69), ROI -1.7% | 70.7% (29/41), ROI -12.9% | 86.7% (39/45), ROI +7.0% | 66.7% (2/3), ROI -16.3% ⚠small |
| home-score | 78.7% (74/94), ROI -3.1% | – | – | – |
| under35 | 66.7% (34/51), ROI -12.6% | 73.3% (11/15), ROI -1.2% ⚠small | 58.8% (10/17), ROI -22.8% ⚠small | 75.0% (3/4), ROI -9.3% ⚠small |
| fh-over05 | 73.5% (25/34), ROI -10.7% | 100.0% (10/10), ROI +20.7% ⚠small | 45.5% (5/11), ROI -45.0% ⚠small | 75.0% (3/4), ROI -9.3% ⚠small |
| away-score | – | 80.4% (41/51), ROI -1.4% | – | – |
| dc-1x | 83.3% (40/48), ROI +4.6% | – | – | – |
| over25 | 69.2% (9/13), ROI -7.5% ⚠small | 100.0% (4/4), ROI +32.5% ⚠small | 57.1% (4/7), ROI -19.7% ⚠small | 50.0% (2/4), ROI -34.8% ⚠small |
| dc-x2 | – | 86.7% (13/15), ROI +9.0% ⚠small | – | – |
| btts | 100.0% (3/3), ROI +38.0% ⚠small | 100.0% (1/1), ROI +47.0% ⚠small | 0.0% (0/1), ROI -100.0% ⚠small | – |
| home-over15 | 50.0% (2/4), ROI -33.2% ⚠small | – | – | – |
| under25 | 100.0% (2/2), ROI +36.0% ⚠small | 0.0% (0/1), ROI -100.0% ⚠small | 100.0% (1/1), ROI +32.0% ⚠small | – |
| home | 100.0% (2/2), ROI +34.5% ⚠small | – | – | – |
| away | – | 100.0% (1/1), ROI +35.0% ⚠small | – | – |
| btts-no | 0.0% (0/1), ROI -100.0% ⚠small | – | – | – |
| dnb-home | 100.0% (1/1), ROI +20.0% ⚠small | – | – | – |
| over35 | – | – | – | 100.0% (1/1), ROI +56.0% ⚠small |

### By confidence band

| Band | Home side | Away side | Home stronger | Away stronger | Level |
|---|---|---|---|---|---|
| 100% | 100.0% (5/5), ROI +26.0% ⚠small | 50.0% (1/2), ROI -36.0% ⚠small | 100.0% (7/7), ROI +20.7% ⚠small | 66.7% (2/3), ROI -21.3% ⚠small | 80.0% (8/10), ROI -4.1% ⚠small |
| 90%+ | 77.8% (28/36), ROI -3.5% | 85.7% (12/14), ROI +6.9% ⚠small | 72.3% (68/94), ROI -12.3% | 81.1% (30/37), ROI -0.2% | 87.5% (28/32), ROI +7.7% |
| 80%+ | 79.6% (86/108), ROI -1.1% | 82.4% (42/51), ROI +1.5% | 79.2% (221/279), ROI -1.6% | 79.1% (87/110), ROI -1.8% | 72.6% (85/117), ROI -9.5% |

## 2. Form on the match card

The match page (the card you open from any fixture) now has a **Home & away form** block under the head-to-head. It shows the home team's home games and the away team's away games, newest first, with a Last 5 / Last 10 toggle. Each team shows:
- W/D/L chips
- W-D-L count
- goals for and against
- over 1.5 and over 2.5 counts
- BTTS count
- clean sheets

The source is Sportradar `stats_team_lastx/30`, the feed the Last 10 table already used. Neutral-ground games are left out. When a team has fewer than 5 or 10 venue games in the feed, the card says "only N in the feed". When it has none, the card says so instead of showing a number. Every field is computed from final scores, so none are missing. Corners and cards were left out because that feed has no corner or card count without one extra call per game.

## 3. Picks engine: venue form backtest

**What the engine does today**
- Side markets (home win, 1X/X2, DNB, team to score, clean sheet, first-half result) are already graded on **venue form**: home team at home, away team away. The opponent is mirrored.
- Match markets (goal lines, BTTS, halves) are graded on each team's **last 10 in all venues**. The grade is the weaker of the two teams, and it must clear 80%.

**Change tested**
- Match markets: home-venue and away-venue form must *also* clear 80%.
- Side markets: all-venue form must *also* clear 80%.

A pure swap from overall form to venue form was tested too. It was worse on most goal lines: over 1.5 went 82.2% → 81.8%, over 2.5 71.0% → 67.6%, BTTS 68.9% → 65.6%, and second-half over 0.5 84.0% → 83.4%. So it was not adopted. Venue form works as a **second check**, not as a replacement.

**Two tests**
1. *Broad backtest*: **8,195 finished league matches** since 1 Aug 2026 where both teams were in the 1,861-team set. Each match was graded with pre-match form only, with no price filter.
2. *Published-pick replay*: the picks the engine actually published and that settled, 23 to 28 Nov, which are already price-filtered.

**Decision rule**: switch a market on only if hit rate improves or holds in **both** tests, with at least 20 replay picks kept.

| Market | Today uses | Today: hit (n) | With 2nd view: hit (n) | Change | Volume kept | Published-pick replay: today → kept | Decision |
|---|---|---|---|---|---|---|---|
| over15 | overall form | 82.2% (3884) | 82.8% (2422) | +0.7 pts | 62% | 125/158 79.1% → 66/82 80.5% | **ON** |
| under35 | overall form | 71.4% (683) | 72.2% (295) | +0.8 pts | 43% | 58/87 66.7% → 25/36 69.4% | **ON** |
| sh-over05 | overall form | 84.0% (3745) | 84.0% (2437) | +0.0 pts | 65% | 151/185 81.6% → 91/116 78.4% | off |
| fh-over05 | overall form | 75.7% (1602) | 77.4% (711) | +1.6 pts | 44% | 43/59 72.9% → 17/25 68.0% | off |
| over25 | overall form | 71.0% (489) | 76.9% (117) | +6.0 pts | 24% | 19/28 67.9% → 3/6 50.0% ⚠small | off |
| btts | overall form | 68.9% (177) | 70.0% (30) | +1.1 pts | 17% | 4/5 → none kept ⚠small | off |
| home-score | venue form | 82.5% (3167) | 84.5% (1589) | +2.0 pts | 50% | 74/94 78.7% → 29/37 78.4% | off |
| away-score | venue form | 78.6% (1735) | 80.1% (1041) | +1.5 pts | 60% | 41/51 80.4% → 27/33 81.8% | **ON** |
| dc-1x | venue form | 76.0% (833) | 82.7% (156) | +6.7 pts | 19% | 40/48 83.3% → 8/9 88.9% ⚠small | off |
| dc-x2 | venue form | 74.1% (174) | 78.4% (51) | +4.3 pts | 29% | 13/15 86.7% → 3/4 75.0% ⚠small | off |
| over05 | overall form | 95.4% (7932) | 95.5% (7593) | +0.1 pts | 96% | – | off |
| dc-12 | venue form | 80.7% (3559) | 81.3% (2294) | +0.6 pts | 64% | 150/185 81.1% → 80/97 82.5% | n/a (never published) |
**Switched on**: over 1.5, under 3.5, away team to score (`server/venueGate.mjs`).
- A side without 8 games in the second view does not block a pick.
- Expected volume on those three markets is about 40–60% of today's. The hit rate goes up as shown above, and most of the volume cut lands on picks that were losing more often.

**Kept off**
- Second-half over 0.5, first-half over 0.5, over 2.5, BTTS: the replay got worse or the sample was tiny.
- Home team to score: the replay went from 78.7% to 78.4% (−0.3) while volume halved.
- DC 1X and X2: the broad backtest is strong (+6.7 and +4.3 points), but the replay sample is only 9 and 4 picks. **Revisit DC 1X once the replay has 20+ kept picks.**

## 4. Code strategies, home vs away

**A grading bug found on the way and fixed.**
- The record graded 2UP as lost unless the side had gone two goals up. SportyBet settles 2UP as a **normal win when the side wins without ever leading by two**: 2-1 and 3-2 home wins were read back as "won".
- All 4 share-readback mismatches in the record were exactly that case.
- 28 unique strategy legs (46 stored rows, since the same leg sits in several codes) flip from lost to won. The server re-grades them when it loads the record, and the codes containing them are re-settled.
- The numbers below use the corrected grading. The same event in several codes of one strategy is counted once.

| Strategy | Home-side legs | Away-side legs | Match legs (Over 2.5 / 1.5) |
|---|---|---|---|
| classic | 68% (43/63), ROI -9% | 64% (7/11), ROI -16% ⚠small | – |
| gold | 69% (11/16), ROI -7% ⚠small | 67% (2/3), ROI -11% ⚠small | – |
| shield | 69% (25/36), ROI -6% | 50% (3/6), ROI -33% ⚠small | 64% (9/14), ROI -8% ⚠small |
| capped | 62% (33/53), ROI -13% | 50% (6/12), ROI -31% ⚠small | 67% (10/15), ROI -10% ⚠small |
| ladder | 86% (12/14), ROI +26% ⚠small | 60% (3/5), ROI -14% ⚠small | 67% (26/39), ROI -7% |
| under45 | – | – | 68% (26/38), ROI -6% |
| under45plus | – | – | 62% (20/32), ROI -13% |
| **all strategies** | 68% (124/182), ROI -7% | 57% (21/37), ROI -23% | 66% (91/138), ROI -8% |

| Leg type (all strategies) | Hit (n), ROI |
|---|---|
| 2up-home | 68% (86/126), ROI -5% |
| 2up-away | 48% (13/27), ROI -35% |
| 1up-home | 74% (29/39), ROI -4% |
| 1up-away | 100% (5/5), ROI +29% ⚠small |
| home-over15 | 53% (9/17), ROI -26% ⚠small |
| away-over15 | 60% (3/5), ROI -13% ⚠small |
| over25 | 65% (89/136), ROI -9% |

**Strategy goal-line legs (Over 2.5 / 1.5), by the side stronger on venue form.** Same venue-form rule as the record, corrected grading, each event counted once per strategy:

| Strategy | Home stronger | Away stronger | Level |
|---|---|---|---|
| Under 4.5 Goals | 83% (19/23) | 40% (4/10) ⚠small | 60% (3/5) ⚠small |
| Under 4.5 Goals 1.29+ | 78% (14/18) ⚠small | 33% (3/9) ⚠small | 60% (3/5) ⚠small |
| Banker Ladder | 70% (23/33) | 100% (3/3) ⚠small | 0% (0/3) ⚠small |
| Banker Shield | 75% (9/12) ⚠small | – | 0% (0/2) ⚠small |
| Banker Capped | 80% (8/10) ⚠small | 25% (1/4) ⚠small | – |

Shots Outside Box has not booked a code yet, so it has no record to split.

**Flags**
1. **Away-favourite 2UP is the weakest leg type: 48% (13/27), ROI −35%**, against 68% (86/126), ROI −5% for home-favourite 2UP. It is worse in every strategy that books it: Classic 4/8, Shield 2/5, Capped 4/8, Ladder 2/4, Gold 1/2. That is a 20-point gap, but on 27 legs. It is suggestive, not proven (two-sided p ≈ 0.05).
   - **Proposal (not applied)**: book 1UP instead of 2UP on away favourites, or skip them. Away 1UP was 5/5, which is too small to prove anything.
   - Recheck when away 2UP has 50+ graded legs. The new Codes record split shows this live.
2. **Under 4.5 strategies, goal leg when the away side is stronger: 4/10 and 3/9**, against 19/23 and 14/18 when home is stronger. The gap is large, but the away-stronger samples are 10 and 9 legs. **Proposal (not applied)**: skip away-stronger fixtures on both Under 4.5 strategies once 30+ away-stronger legs confirm it. The Codes record split now tracks this live.
3. **Capped Over 2.5 when away is stronger: 1/4.** The sample is too small to act on, and it is flagged only.
4. **Capped home team over 1.5: 53% (9/17), ROI −26%**, and Capped is the worst strategy overall. This is a home-side issue, not a home vs away one.

No strategy filter was switched on, because none of the gaps has a big enough sample. The only change to strategies is the 2UP grading fix, which is a bug fix.

## What shipped (0.4.43)

- `server/homeAway.mjs`: side and form-favourite rules, the record summary (`homeAway` on `/api/results`), and the per-strategy split (`split` on `/api/codes` record rows).
- `server/recordRepair.mjs` with `server/homeaway/formFavBackfill.json`: fills the form favourite for the 1,035 events already in the record, and re-grades 2UP full-time wins. Both run once at load and are idempotent.
- `server/venueGate.mjs`: the second form check on over 1.5, under 3.5 and away team to score. The engine notes say how many lines it dropped.
- `server/bankerGrade.mjs`: 2UP/1UP win on a full-time win.
- `server/matchInsight.mjs`: `venueForm` (last 5 and 10, home team at home, away team away).
- **Record screen**: a "Home vs away" block with headline tiles, side and match-market cells, and By market / By confidence toggles. Cells under 20 picks say "small sample".
- **Codes → Record**: a home/away/stronger-side split under each strategy.
- **Match page**: the Home & away form block.

Scripts and raw data: `/workspace/betspapa-play/homeaway-data/` (`analyse.mjs`, `replay2.mjs`, `strat.py`, `backfill.mjs`, `analysis.json`, `replay.json`, `strategy-fixed.json`, `homeaway-summary.json`).
