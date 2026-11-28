/**
 * Second form check, switched on per market only where the 28 Nov 2026
 * home/away backtest improved or held the hit rate (docs/home-away-report.md).
 *
 * Match lines (over 1.5, under 3.5) are graded on each team's last 10 in all
 * venues. With the gate on, the home team's last 10 home games and the away
 * team's last 10 away games must also clear the market minimum.
 * Away team to score is graded on venue form already. With the gate on, both
 * teams' all-venue form must also clear the minimum.
 *
 * A side without 8 games in the second view does not block the pick: missing
 * data is not a reason to drop.
 */
export const VENUE_GATE = new Set(['over15', 'under35', 'away-score']);

function venue(rows, side) {
  return (rows || []).filter((row) => !row.neutral && (side === 'home' ? row.teamIsHome : !row.teamIsHome));
}

function flip(rows, teamIsHome) {
  return rows.map((row) => ({ ...row, teamIsHome: teamIsHome ?? !row.teamIsHome }));
}

/** Rows for the view the board does not use today, for one market. */
export function secondViewRows(market, homeRows, awayRows) {
  if (market.scope === 'either') return { home: venue(homeRows, 'home'), away: venue(awayRows, 'away') };
  if (market.scope === 'home') return { home: homeRows || [], away: flip(awayRows || []) };
  if (market.scope === 'away') return { home: flip(homeRows || []), away: awayRows || [] };
  return { home: homeRows || [], away: awayRows || [] };
}

/**
 * { checked: false } when the market is not gated or a side is short.
 * { checked: true, pass, home, away } otherwise.
 */
export function venueGate(market, homeRows, awayRows, rateOf, floor) {
  if (!VENUE_GATE.has(market?.id)) return { checked: false, pass: true };
  const rows = secondViewRows(market, homeRows, awayRows);
  const home = rateOf(rows.home, market.hit);
  const away = rateOf(rows.away, market.hit);
  if (!home || !away) return { checked: false, pass: true };
  const pass = home.rate + 1e-12 >= floor && away.rate + 1e-12 >= floor;
  return { checked: true, pass, home, away };
}
