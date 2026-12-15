/**
 * Home and away reconciliation.
 *
 * A side market (home win, 1X, home team to score, 2UP home ...) belongs to the
 * side it backs. A match market (goals lines, both teams to score, halves, 12)
 * has no side, so it is split by the side that was stronger on venue form
 * before kick-off: points per game over the home team's last 10 home games
 * against the away team's last 10 away games. A gap under 0.25 points a game
 * is "level". Fewer than 5 venue games on either side is "unknown".
 */

const HOME = new Set(['home', 'dc-1x', 'dnb-home', 'home-score', 'home-over15', 'home-over25', 'home-under15', 'home-clean', 'fh-home', '2up-home', '1up-home', 'dc1up-1x', 'ah-1-home']);
const AWAY = new Set(['away', 'dc-x2', 'dnb-away', 'away-score', 'away-over15', 'away-over25', 'away-under15', 'away-clean', 'fh-away', '2up-away', '1up-away', 'dc1up-x2', 'ah-1-away']);

export const FAV_GAP = 0.25;
export const FAV_MIN_GAMES = 5;
const FORM_GAMES = 10;

/** 'home' | 'away' | null (a match market). */
export function sideOf(market) {
  const key = String(market || '');
  if (HOME.has(key)) return 'home';
  if (AWAY.has(key)) return 'away';
  return null;
}

function points(row) {
  const team = row.teamIsHome ? row.ftHome : row.ftAway;
  const opp = row.teamIsHome ? row.ftAway : row.ftHome;
  if (!Number.isFinite(team) || !Number.isFinite(opp)) return null;
  return team > opp ? 3 : team === opp ? 1 : 0;
}

function venuePpg(rows, side) {
  const list = (rows || []).filter((row) => !row.neutral && (side === 'home' ? row.teamIsHome : !row.teamIsHome));
  const scored = [];
  for (const row of list) {
    const value = points(row);
    if (value == null) continue;
    scored.push(value);
    if (scored.length === FORM_GAMES) break;
  }
  if (scored.length < FAV_MIN_GAMES) return null;
  return scored.reduce((sum, value) => sum + value, 0) / scored.length;
}

/** Stronger side on venue form: 'home' | 'away' | 'level' | 'unknown'. Rows are newest first. */
export function formFavourite(homeRows, awayRows) {
  const home = venuePpg(homeRows, 'home');
  const away = venuePpg(awayRows, 'away');
  if (home == null || away == null) return 'unknown';
  if (Math.abs(home - away) < FAV_GAP) return 'level';
  return home > away ? 'home' : 'away';
}

export function confidenceBand(rate) {
  const value = Number(rate);
  if (rate == null || !Number.isFinite(value)) return null;
  const unit = value > 1 ? value / 100 : value;
  if (unit >= 1 - 1e-9) return '100';
  if (unit >= 0.9 - 1e-9) return '90';
  if (unit >= 0.8 - 1e-9) return '80';
  return null;
}

function empty() {
  return { won: 0, lost: 0, void: 0, graded: 0, staked: 0, returned: 0 };
}

function add(cell, pick) {
  if (pick.status === 'won') {
    cell.won += 1;
    cell.graded += 1;
    const odds = Number(pick.odds);
    if (Number.isFinite(odds) && odds > 1) {
      cell.staked += 1;
      cell.returned += odds;
    }
  } else if (pick.status === 'lost') {
    cell.lost += 1;
    cell.graded += 1;
    if (Number.isFinite(Number(pick.odds)) && Number(pick.odds) > 1) cell.staked += 1;
  } else if (pick.status === 'void') {
    cell.void += 1;
  }
}

function finish(cell) {
  return {
    won: cell.won,
    lost: cell.lost,
    void: cell.void,
    graded: cell.graded,
    rate: cell.graded ? cell.won / cell.graded : null,
    roi: cell.staked ? (cell.returned - cell.staked) / cell.staked : null,
  };
}

function groupOf(pick) {
  const side = sideOf(pick.market);
  if (side) return side;
  const fav = pick.formFav;
  return fav === 'home' || fav === 'away' || fav === 'level' ? `fav-${fav}` : 'fav-unknown';
}

const GROUPS = ['home', 'away', 'fav-home', 'fav-away', 'fav-level', 'fav-unknown'];

function table() {
  return Object.fromEntries(GROUPS.map((key) => [key, empty()]));
}

function finishTable(cells) {
  return Object.fromEntries(Object.entries(cells).map(([key, cell]) => [key, finish(cell)]));
}

/**
 * The whole record split by home and away: overall, per market, and per
 * confidence band (100, 90+, 80+). Banker legs are left to the codes split.
 */
export function homeAwaySummary(picks) {
  return summarizeTotals(addToTotals(newTotals(), picks));
}

function addCell(into, from) {
  for (const key of Object.keys(into)) into[key] += Number(from?.[key]) || 0;
}

/** Raw counts behind homeAwaySummary. They add up, so old days can be kept as counts only. */
export function newTotals() {
  return { picksSeen: 0, overall: table(), markets: {}, bands: { 100: table(), 90: table(), 80: table() } };
}

export function addToTotals(totals, picks) {
  for (const pick of picks || []) {
    if (!pick || pick.banker) continue;
    if (pick.status !== 'won' && pick.status !== 'lost' && pick.status !== 'void') continue;
    totals.picksSeen += 1;
    const group = groupOf(pick);
    add(totals.overall[group], pick);
    if (!Object.prototype.hasOwnProperty.call(totals.markets, pick.market)) totals.markets[pick.market] = table();
    add(totals.markets[pick.market][group], pick);
    const band = confidenceBand(pick.rate);
    if (band) add(totals.bands[band][group], pick);
  }
  return totals;
}

export function mergeTotals(into, other) {
  if (!other) return into;
  into.picksSeen += Number(other.picksSeen) || 0;
  for (const group of GROUPS) addCell(into.overall[group], other.overall?.[group]);
  for (const [market, cells] of Object.entries(other.markets || {})) {
    if (!Object.prototype.hasOwnProperty.call(into.markets, market)) into.markets[market] = table();
    for (const group of GROUPS) addCell(into.markets[market][group], cells?.[group]);
  }
  for (const band of Object.keys(into.bands)) {
    for (const group of GROUPS) addCell(into.bands[band][group], other.bands?.[band]?.[group]);
  }
  return into;
}

export function summarizeTotals(totals) {
  return {
    picks: totals.picksSeen,
    rule: 'Side markets use the side they back. Goal lines and other match markets use the stronger side on venue form before kick-off (home team at home against the away team away, last 10, 0.25 points a game or more).',
    overall: finishTable(totals.overall),
    markets: Object.entries(totals.markets)
      .map(([market, cells]) => ({ market, side: sideOf(market), ...finishTable(cells) }))
      .map((row) => ({ ...row, graded: GROUPS.reduce((sum, key) => sum + row[key].graded, 0) }))
      .sort((a, b) => b.graded - a.graded || a.market.localeCompare(b.market)),
    bands: Object.fromEntries(Object.entries(totals.bands).map(([band, cells]) => [band, finishTable(cells)])),
  };
}

/** Codes strategy legs split by side, for the Codes record. */
export function strategySplit(legs) {
  const cells = table();
  for (const leg of legs || []) {
    const status = leg.gradeStatus || leg.status;
    if (status !== 'won' && status !== 'lost' && status !== 'void') continue;
    add(cells[groupOf({ market: leg.grade || leg.marketId || leg.market, formFav: leg.formFav })], { status, odds: leg.odds });
  }
  return finishTable(cells);
}
