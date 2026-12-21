/**
 * Extra Codes strategies (S11+). Each picker uses only matches that kicked
 * off before the fixture, so a backtest has no lookahead.
 */
import { excludedCountryReason, isExcludedCountryMatch } from '../src/lib/excludedCountry.mjs';
import { LEAGUE_HOLD, holdQualified } from './leagueBlacklist.mjs';
import { isCupLeague, isSenior, dropReason } from './bankerFilters.mjs';
import { marketHit as baseMarketHit, leagueKeyOf, displayLeague, matchesBefore, oddsKeyFor } from './leagueStats.mjs';
import { excludeTableClashes, standingsNotes, MIN_TABLE_SIZE, dcStandingsVerdict, standingsVerdict } from './standingsFilter.mjs';
import { loseMarketVerdict } from './pedigreeGate.mjs';
import { packCleanParts, slipHasStarted, MIN_SLIP_RULE } from './packSlips.mjs';
import { priceInRange, strictInRange, rangeReason } from './oddsRange.mjs';
import { marketBackedSide } from './lastFiveFilter.mjs';
import { ONE_UP_FROM, ONE_UP_MAX_EXCL, isOneUpMarket, lostTooMany, oneUpBandText, oneUpPriceOk } from './oneUp.mjs';
import { TABLE_PEDIGREE, TABLE_PEDIGREE_ID, tablePedigreeDecision, tablePedigreeSkipReason } from './tablePedigree.mjs';
import { VENUE_GOALS, VENUE_GOALS_ID, profileForEvent, venueGoalsDecision, venueGoalsSkip } from './venueGoals.mjs';
import { SCORE_MIN, scoreTip, scoredMarket } from './ntScore.mjs';
import { teamUid } from './occurrence.mjs';
import { isDc12 } from './dc12.mjs';
import { ntBlockedReason, ntBoost, ntDcx2StrictReason, ntTableBoost, ntTableRuleDrop, ntTableRulesActive } from './ntRules.mjs';
import { tablePositionsCached } from './ntTablePositions.mjs';
import { join as joinPath } from 'node:path';
import { appendFileSync as appendDecision, mkdirSync as mkdirDecision } from 'node:fs';
import { labelFor } from './occurrence.mjs';
import { LAST_FIVE_RULE } from './lastFiveFilter.mjs';
import { STANDING_RULE, dcBacksLeader } from './standingsFilter.mjs';
import { sideAllowed } from './strongerSide.mjs';
import { LADDER_FIRST, LADDER_MAX, LADDER_STEP } from './nerdyLadder.mjs';
import { SURE_STRATEGIES, sureRules } from './sureStrategies.mjs';
import { NT_KICK_MARGIN_MS, NT_O25_MIN_ODDS, NT_O25_MAX_ODDS, NT_O25_MIN_SOT, NT_O25_MIN_BTTS, NT_MIN_VENUE_GAMES, NT_MAX_LEGS } from './nerdyTips.mjs';

export { TABLE_PEDIGREE, VENUE_GOALS };

export const EXTRA_PART = 50;
export const SAFETY_SIZE = 10;
export const SAFETY_MIN_CONF = 0.9;
export const BASELINE_RATE = 0.74;

/**
 * NerdyTips Best tips (S37) and NerdyTips by market (S38-S52), added 11 Dec 2026 on the owner's request.
 * S37: the day's best NerdyTips tips priced 1.45 or less, listed from the lowest to the highest odds.
 * S38-S52: one code per NerdyTips market group, each its own card ("NerdyTips · Over 1.5").
 */
export const NT_BEST_STRATEGY = 'nerdybest';
export const NT_MARKET_PREFIX = 'nerdym-';
/** Market groups, in card order. `markets` are Betspapa market ids as mapped by nerdyMarket() (server/nerdyTips.mjs). */
export const NT_MARKET_GROUPS = [
  { key: 'over15', name: 'Over 1.5', markets: ['over15'] },
  { key: 'over25', name: 'Over 2.5', markets: ['over25'] },
  { key: 'over35', name: 'Over 3.5', markets: ['over35'] },
  { key: 'over05', name: 'Over 0.5', markets: ['over05'] },
  { key: 'under15', name: 'Under 1.5', markets: ['under15'] },
  { key: 'under25', name: 'Under 2.5', markets: ['under25'] },
  { key: 'under35', name: 'Under 3.5', markets: ['under35'] },
  { key: 'btts', name: 'BTTS Yes', markets: ['btts'] },
  { key: 'bttsno', name: 'BTTS No', markets: ['btts-no'] },
  { key: 'home', name: 'Home win', markets: ['home'] },
  { key: 'away', name: 'Away win', markets: ['away'] },
  { key: 'dc', name: '1X / X2', markets: ['dc-1x', 'dc-x2'] },
  { key: 'score', name: 'Team to score', markets: ['home-score', 'away-score'] },
  { key: 'dnb', name: 'Draw no bet', markets: ['dnb-home', 'dnb-away'] },
  { key: 'teamover15', name: 'Team over 1.5', markets: ['home-over15', 'away-over15'] },
];
export const NT_MARKET_STRATEGIES = NT_MARKET_GROUPS.map((group, index) => ({
  id: `${NT_MARKET_PREFIX}${group.key}`,
  code: `S${38 + index}`,
  name: `NerdyTips · ${group.name}`,
  short: group.name,
  week: false,
  markets: group.markets,
}));
export const NT_MARKET_IDS = NT_MARKET_STRATEGIES.map((row) => row.id);
export const NT_MARKET_BY_ID = new Map(NT_MARKET_STRATEGIES.map((row) => [row.id, row]));
export const isNtMarketStrategy = (id) => NT_MARKET_BY_ID.has(id);
/** Odds ceiling for the Best tips code (the same 1.45 as Ascending, Descending, Confidence and Combos). */
export const NT_BEST_MAX_ODDS = 1.45;
export const NT_NEW_ROWS = [
  { id: NT_BEST_STRATEGY, code: 'S37', name: 'NerdyTips Best ≤1.45', week: false },
  ...NT_MARKET_STRATEGIES.map(({ id, code, name, week }) => ({ id, code, name, week })),
];

export const EXTRA_STRATEGIES = [
  { id: 'fortress', code: 'S11', name: 'Fortress home', week: false },
  { id: 'lategoals', code: 'S12', name: 'Late goals', week: false },
  { id: 'youth', code: 'S13', name: 'Women’s & youth', week: false },
  { id: 'safety', code: 'S14', name: 'Safety slip', week: false },
  { id: 'bounce', code: 'S15', name: 'Bounce-back', week: false },
  { id: 'congestion', code: 'S16', name: 'Fixture congestion', week: false },
  { id: 'sleepers', code: 'S17', name: 'Defensive sleepers', week: false },
  { id: 'dnb', code: 'S18', name: 'Draw no bet', week: false },
  { id: 'h2h', code: 'S19', name: 'Head to head', week: false },
  { id: 'movers', code: 'S20', name: 'Market movers', week: false },
  { id: 'nowin', code: 'S21', name: 'No win', week: false },
  { id: 'totalgoals', code: 'S22', name: 'Total goals', week: false },
  { id: 'under25', code: 'S23', name: 'Under 2.5 filter', week: false },
  { id: 'perfect', code: 'S24', name: 'Perfect record', week: false },
  { id: 'home2plus', code: 'S25', name: 'Home win or 2+', week: false },
  { id: 'similar', code: 'S26', name: 'Similar opponents', week: false },
  { id: 'handicap', code: 'S27', name: 'Handicap balance', week: false },
  { id: 'nerdytips', code: 'S28', name: 'NerdyTips 50', week: false },
  { id: 'nerdyladder', code: 'S29', name: 'NerdyTips Ladder', week: false },
  { id: 'nerdytreble', code: 'S30', name: 'NerdyTips Treble', week: false },
  { id: 'nerdyasc', code: 'S31', name: 'NerdyTips Ascending', week: false },
  { id: 'nerdydesc', code: 'S32', name: 'NerdyTips Descending', week: false },
  { id: 'nerdyconf', code: 'S33', name: 'NerdyTips Confidence', week: false },
  { id: 'nerdycombo', code: 'S34', name: 'NerdyTips Combos', week: false },
  ...NT_NEW_ROWS,
  { id: 'sure80', code: 'S35', name: '80% Sure', week: false },
  { id: 'sure100', code: 'S36', name: '100-odds Sure', week: false },
  { id: 'oneup', code: 'S53', name: '1UP early', week: false },
  TABLE_PEDIGREE,
  VENUE_GOALS,
];

export const EXTRA_BY_ID = new Map(EXTRA_STRATEGIES.map((row) => [row.id, row]));

/** Live Codes slots. Safety (S14) is built only from Fortress home, Late goals, and Women’s & youth. */
export const SHIPPED_EXTRA = [
  { id: 'fortress', code: 'S11', name: 'Fortress home', week: false },
  { id: 'lategoals', code: 'S12', name: 'Late goals', week: false },
  { id: 'youth', code: 'S13', name: 'Women’s & youth', week: false },
  { id: 'safety', code: 'S14', name: 'Safety slip', week: false },
  { id: 'bounce', code: 'S15', name: 'Bounce-back', week: false },
  { id: 'congestion', code: 'S16', name: 'Fixture congestion', week: false },
  { id: 'sleepers', code: 'S17', name: 'Defensive sleepers', week: false },
  { id: 'dnb', code: 'S18', name: 'Draw no bet', week: false },
  { id: 'h2h', code: 'S19', name: 'Head to head', week: false },
  { id: 'movers', code: 'S20', name: 'Market movers', week: false },
  { id: 'nowin', code: 'S21', name: 'No win', week: false },
  { id: 'totalgoals', code: 'S22', name: 'Total goals', week: false },
  { id: 'under25', code: 'S23', name: 'Under 2.5 filter', week: false },
  { id: 'perfect', code: 'S24', name: 'Perfect record', week: false },
  { id: 'home2plus', code: 'S25', name: 'Home win or 2+', week: false },
  { id: 'similar', code: 'S26', name: 'Similar opponents', week: false },
  { id: 'handicap', code: 'S27', name: 'Handicap balance', week: false },
  { id: 'nerdytips', code: 'S28', name: 'NerdyTips 50', week: false },
  { id: 'nerdyladder', code: 'S29', name: 'NerdyTips Ladder', week: false },
  { id: 'nerdytreble', code: 'S30', name: 'NerdyTips Treble', week: false },
  { id: 'nerdyasc', code: 'S31', name: 'NerdyTips Ascending', week: false },
  { id: 'nerdydesc', code: 'S32', name: 'NerdyTips Descending', week: false },
  { id: 'nerdyconf', code: 'S33', name: 'NerdyTips Confidence', week: false },
  { id: 'nerdycombo', code: 'S34', name: 'NerdyTips Combos', week: false },
  ...NT_NEW_ROWS,
  { id: 'sure80', code: 'S35', name: '80% Sure', week: false },
  { id: 'sure100', code: 'S36', name: '100-odds Sure', week: false },
  { id: 'oneup', code: 'S53', name: '1UP early', week: false },
  TABLE_PEDIGREE,
  VENUE_GOALS,
];
export const SHIPPED_EXTRA_IDS = SHIPPED_EXTRA.map((row) => row.id);
export const SAFETY_PARENTS = ['fortress', 'lategoals', 'youth'];
export const EXTRA_MIN_ODDS = 1.18;
export const MOVERS_MIN_DROP = 0.1;
/** Team-to-score over 0.5 band for the fade leg (inclusive). */
export const NOWIN_TTS_MIN = 1.6;
export const NOWIN_TTS_MAX = 1.8;
/** Match over 2.5 must be strictly under this. */
export const NOWIN_O25_UNDER = 2;
/** Favourite 1X2 win: strictly under this books the win, otherwise DNB. */
export const NOWIN_WIN_UNDER = 1.45;
/** Booked market for the fade leg: win, dc, or dnb on the opponent. */
export const NOWIN_FADE_MARKET = 'win';
/** Last finished games used to judge whether a side can score or concede 3+ (S22) or 2 or fewer (S23). */
export const TOTAL_GOALS_LAST_N = 5;
export const TOTAL_GOALS_VENUE = true;
export const TOTAL_GOALS_MODE = 'share';
export const TOTAL_GOALS_SHARE = 0.6;
/** Scored or conceded at least this many goals to support Over 2.5. */
export const TOTAL_GOALS_K = 3;
export const TOTAL_GOALS_MARKET = 'over25';
export const UNDER25_LAST_N = 5;
export const UNDER25_VENUE = true;
export const UNDER25_MODE = 'share';
export const UNDER25_SHARE = 0.6;
/** Scored or conceded at most this many goals to flag a quiet side (filter only). */
export const UNDER25_K = 2;
/** S23 uses Under 2.5 as a filter only. It never books Under 2.5. */
export const UNDER25_READING = 'price';
/** Filter: match or team Under 2.5 priced strictly under this. */
export const UNDER25_PRICE_MAX = 2;
/** 'match', 'team', or 'either'. */
export const UNDER25_FILTER = 'either';
/** Bump when the booked markets change, so unstarted leftover slips are replaced. */
export const UNDER25_RULES = 2;
/** Last finished games used to judge an unbeaten run. All competitions, not venue-only. */
export const PERFECT_LAST_N = 5;
export const PERFECT_VENUE = false;
/** Combined average match goals below this books Draw or Under 2.5; otherwise Draw in either half. */
export const PERFECT_GOALS_CUT = 2.5;
/** When true, the form filter requires both score/concede pairings. */
export const UNDER25_BOTH_PAIRS = true;

export function isExtraStrategy(id) {
  return SHIPPED_EXTRA_IDS.includes(id);
}

/** Current Under 2.5 filter legs for an unstarted slip; older rule versions are dropped. Started slips stay as they are. */
export function under25OpenLegs(row, now = Date.now()) {
  if (!row) return [];
  if (row.seed || slipHasStarted(row, now)) return row.legs || [];
  if (Number(row.rulesVersion) !== UNDER25_RULES) return [];
  return row.legs || [];
}

export function extraOddsKey(market) {
  if (market === 'sh-over15') return 'sh-over-15';
  if (market === 'hcp10-home' || market === 'hcp01-away') return market;
  return oddsKeyFor(market);
}

export function extraPriceOf(event, market) {
  const key = extraOddsKey(market);
  const odds = event?.odds || {};
  const value = Number(key && odds[key]);
  return Number.isFinite(value) && value > 1 ? value : 0;
}

const JUNK_RE = /srl|simulated|esoccer|e-?football|virtual/i;
const WEEK_MS = 7 * 86_400_000;

const H2H_MARKETS = [
  'over15', 'over25', 'under35', 'under25', 'btts', 'btts-no',
  'over05', 'sh-over05', 'dc-12', 'home-score', 'away-score', 'dc-1x', 'dc-x2', 'home', 'away',
];

export function extraMarketHit(market, match) {
  if (market === '2up-home' || market === '2up-away') {
    const h = Number(match?.ftHome);
    const a = Number(match?.ftAway);
    if (!Number.isFinite(h) || !Number.isFinite(a)) return null;
    return market === '2up-home' ? h > a : a > h;
  }
  if (market === 'draw-or-under25') {
    const h = Number(match?.ftHome);
    const a = Number(match?.ftAway);
    if (!Number.isFinite(h) || !Number.isFinite(a)) return null;
    return h === a || h + a <= 2;
  }
  if (market === 'draw-either-half') {
    const h = Number(match?.ftHome);
    const a = Number(match?.ftAway);
    const htH = Number(match?.htHome);
    const htA = Number(match?.htAway);
    if (!Number.isFinite(h) || !Number.isFinite(a) || !Number.isFinite(htH) || !Number.isFinite(htA)) return null;
    const shH = h - htH;
    const shA = a - htA;
    if (!Number.isFinite(shH) || !Number.isFinite(shA) || shH < 0 || shA < 0) return null;
    return htH === htA || shH === shA;
  }
  if (market === 'sh-over15') {
    const h = Number(match?.ftHome);
    const a = Number(match?.ftAway);
    if (!Number.isFinite(h) || !Number.isFinite(a) || match?.htHome == null || match?.htAway == null) return null;
    const htH = Number(match.htHome);
    const htA = Number(match.htAway);
    if (!Number.isFinite(htH) || !Number.isFinite(htA)) return null;
    return h + a - (htH + htA) > 1.5;
  }
  return baseMarketHit(market, match);
}

export function extraMarketLabel(market) {
  if (market === 'sh-over15') return '2nd half over 1.5';
  if (market === 'sh-over05') return '2nd half over 0.5';
  if (market === 'dnb-home') return 'Home DNB';
  if (market === 'dnb-away') return 'Away DNB';
  if (market === 'dc-1x') return 'DC 1X';
  if (market === 'dc-x2') return 'DC X2';
  if (market === 'draw-or-under25') return 'Draw or Under 2.5';
  if (market === 'draw-either-half') return 'Draw in either half';
  if (market === '2up-home') return 'Home 2UP';
  if (market === '2up-away') return 'Away 2UP';
  if (market === '1up-home') return 'Home 1UP';
  if (market === '1up-away') return 'Away 1UP';
  if (market === 'dc1up-1x') return 'Home or Draw 1UP';
  if (market === 'dc1up-x2') return 'Draw or Away 1UP';
  if (market === 'home-over15') return 'Home 2+';
  if (market === 'away-over15') return 'Away 2+';
  return labelFor(market) || market;
}

export function uidKey(value) {
  const id = teamUid(value);
  return Number.isFinite(id) ? String(id) : '';
}

export function pairKey(left, right) {
  const a = uidKey(left);
  const b = uidKey(right);
  if (!a || !b || a === b) return '';
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function isJunk(event) {
  const blob = `${event?.country || ''} ${event?.tournament || event?.league || ''} ${event?.home || ''} ${event?.away || ''}`;
  return JUNK_RE.test(blob);
}

export function isWomenOrYouth(event) {
  if (isJunk(event) || isExcludedCountryMatch(event)) return false;
  return Boolean(dropReason(event?.country, event?.tournament || event?.league, event?.home, event?.away));
}

function kickMsOf(row) {
  if (Number.isFinite(row?.kickMs)) return row.kickMs;
  const parsed = Date.parse(row?.kickoff || '');
  if (Number.isFinite(parsed)) return parsed;
  if (Number.isFinite(row?.uts) && row.uts > 0) return row.uts * 1000;
  return 0;
}

function dayKey(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function startOfDay(ms) {
  return Date.parse(`${dayKey(ms)}T00:00:00.000Z`);
}

function memoGet(indexes, key, fn) {
  if (!indexes.memo) indexes.memo = new Map();
  if (indexes.memo.has(key)) return indexes.memo.get(key);
  const value = fn();
  indexes.memo.set(key, value);
  return value;
}

function cachedLeagueRate(indexes, event, cutMs, market, minSample) {
  const cut = startOfDay(cutMs);
  const key = `rate|${leagueKeyOf(event)}|${dayKey(cutMs)}|${market}|${minSample}`;
  return memoGet(indexes, key, () => rateOf(before(indexes.byLeague.get(leagueKeyOf(event)) || [], cut), market, { minSample }));
}

function before(rows, cutMs) {
  const cut = Number(cutMs);
  if (!Number.isFinite(cut)) return [];
  const list = rows || [];
  // list is sorted ascending by kickMs
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].kickMs < cut) lo = mid + 1;
    else hi = mid;
  }
  return list.slice(0, lo);
}

function lastN(rows, n) {
  return rows.length <= n ? rows : rows.slice(rows.length - n);
}

function pointsFor(match, teamId) {
  const home = uidKey(match.homeId) === uidKey(teamId);
  const scored = home ? match.ftHome : match.ftAway;
  const conceded = home ? match.ftAway : match.ftHome;
  if (!Number.isFinite(scored) || !Number.isFinite(conceded)) return null;
  return scored > conceded ? 3 : scored === conceded ? 1 : 0;
}

function wonBy(match, teamId) {
  const pts = pointsFor(match, teamId);
  return pts === 3;
}

function lostBy(match, teamId) {
  const pts = pointsFor(match, teamId);
  return pts === 0;
}

function teamIsHome(match, teamId) {
  return uidKey(match.homeId) === uidKey(teamId);
}

export function venueRows(rows, teamId, home) {
  const want = uidKey(teamId);
  return (rows || []).filter((row) => {
    if (row?.neutral) return false;
    const isHome = uidKey(row.homeId) === want;
    if (uidKey(row.awayId) !== want && !isHome) return false;
    return home ? isHome : !isHome;
  });
}

export function formRecord(rows, teamId, n = 10) {
  const sample = lastN(rows || [], n);
  let wins = 0;
  let draws = 0;
  let losses = 0;
  let gf = 0;
  let ga = 0;
  let pts = 0;
  for (const row of sample) {
    const home = teamIsHome(row, teamId);
    const scored = home ? row.ftHome : row.ftAway;
    const conceded = home ? row.ftAway : row.ftHome;
    if (!Number.isFinite(scored) || !Number.isFinite(conceded)) continue;
    gf += scored;
    ga += conceded;
    if (scored > conceded) {
      wins += 1;
      pts += 3;
    } else if (scored === conceded) {
      draws += 1;
      pts += 1;
    } else losses += 1;
  }
  const played = wins + draws + losses;
  return {
    played,
    wins,
    draws,
    losses,
    gf,
    ga,
    pts,
    ppg: played ? pts / played : null,
    winRate: played ? wins / played : null,
  };
}

export function rateOf(rows, market, { minSample = 1 } = {}) {
  let hits = 0;
  let sample = 0;
  for (const row of rows || []) {
    const value = extraMarketHit(market, row);
    if (value == null) continue;
    sample += 1;
    if (value) hits += 1;
  }
  if (sample < minSample) return null;
  return { hits, sample, rate: hits / sample };
}

/** Running league tables from finished matches, no lookahead. */
export function buildLeagueTables(matches) {
  const byLeague = new Map();
  for (const row of matches || []) {
    const key = leagueKeyOf(row);
    if (!key || isCupLeague(row.tournament || row.league || '')) continue;
    const list = byLeague.get(key) || [];
    list.push(row);
    byLeague.set(key, list);
  }
  const cursors = new Map();
  for (const [key, list] of byLeague) {
    list.sort((a, b) => a.kickMs - b.kickMs || String(a.matchId).localeCompare(String(b.matchId)));
    cursors.set(key, list);
  }
  return cursors;
}

function tableFromRows(rows, event, cutMs) {
  const stats = new Map();
  const bump = (id, scored, conceded) => {
    if (!id) return;
    const row = stats.get(id) || { p: 0, gf: 0, ga: 0, pts: 0 };
    row.p += 1;
    row.gf += scored;
    row.ga += conceded;
    row.pts += scored > conceded ? 3 : scored === conceded ? 1 : 0;
    stats.set(id, row);
  };
  for (const match of rows) {
    if (match.kickMs >= cutMs) break;
    const home = uidKey(match.homeId);
    const away = uidKey(match.awayId);
    if (!home || !away || !Number.isFinite(match.ftHome) || !Number.isFinite(match.ftAway)) continue;
    bump(home, match.ftHome, match.ftAway);
    bump(away, match.ftAway, match.ftHome);
  }
  if (stats.size < MIN_TABLE_SIZE) return null;
  const ranked = [...stats.entries()].map(([id, row]) => ({ id, ...row, gd: row.gf - row.ga }));
  ranked.sort((a, b) => b.pts - a.pts || b.gd - a.gd || b.gf - a.gf || a.id.localeCompare(b.id));
  const pos = new Map(ranked.map((row, index) => [row.id, index + 1]));
  const home = pos.get(uidKey(event.homeId));
  const away = pos.get(uidKey(event.awayId));
  if (!home || !away) return null;
  return { hpos: home, apos: away, tableN: ranked.length };
}

export function tableAt(cursors, event, cutMs) {
  const key = leagueKeyOf(event);
  const rows = cursors.get(key);
  if (!rows?.length) return null;
  const cut = Number(cutMs) || kickMsOf(event);
  const cacheKey = `tbl|${key}|${cut}|${uidKey(event.homeId)}|${uidKey(event.awayId)}`;
  // tableAt is also used while indexes.memo may not exist yet (during build).
  if (cursors.memo?.has(cacheKey)) return cursors.memo.get(cacheKey);
  const table = tableFromRows(rows, event, cut);
  if (cursors.memo) cursors.memo.set(cacheKey, table);
  return table;
}

export function attachTables(events, cursors) {
  return (events || []).map((event) => {
    if (event?.tableSource === 'live' && event?.hpos && event?.apos && event?.tableN) return event;
    if (event?.hpos && event?.apos && event?.tableN) return event;
    const league = event?.tournament || event?.league || '';
    if (isCupLeague(league)) return event;
    const table = tableAt(cursors, event, kickMsOf(event));
    if (!table) return event;
    return { ...event, ...table, tableSource: 'reconstructed' };
  });
}

function dcMeta(event) {
  return {
    league: event?.tournament || event?.league || '',
    tableSource: event?.tableSource || '',
  };
}

export function buildIndexes(matches) {
  const list = [...(matches || [])].sort((a, b) => a.kickMs - b.kickMs || String(a.matchId).localeCompare(String(b.matchId)));
  const byLeague = new Map();
  const byTeam = new Map();
  const byPair = new Map();
  const byId = new Map();
  for (const row of list) {
    if (row.matchId != null) byId.set(String(row.matchId), row);
    if (row.eventId) byId.set(String(row.eventId), row);
    const league = leagueKeyOf(row);
    if (league) {
      const rows = byLeague.get(league) || [];
      rows.push(row);
      byLeague.set(league, rows);
    }
    for (const id of [uidKey(row.homeId), uidKey(row.awayId)]) {
      if (!id) continue;
      const rows = byTeam.get(id) || [];
      rows.push(row);
      byTeam.set(id, rows);
    }
    const pair = pairKey(row.homeId, row.awayId);
    if (pair) {
      const rows = byPair.get(pair) || [];
      rows.push(row);
      byPair.set(pair, rows);
    }
  }
  const tables = buildLeagueTables(list);
  const indexes = { matches: list, byLeague, byTeam, byPair, byId, tables, memo: new Map() };
  tables.memo = indexes.memo;
  return indexes;
}

function teamRows(indexes, teamId, cutMs) {
  return before(indexes.byTeam.get(uidKey(teamId)) || [], cutMs);
}

function leagueRows(indexes, event, cutMs) {
  return before(indexes.byLeague.get(leagueKeyOf(event)) || [], cutMs);
}

export function meetingsBefore(indexes, homeId, awayId, cutMs) {
  return before(indexes.byPair.get(pairKey(homeId, awayId)) || [], cutMs);
}

function pickShape(event, market, { confidence, reason, sample, hits, strategy, nowinLeg, backedSide } = {}) {
  const kick = kickMsOf(event);
  return {
    eventId: event.eventId || (Number.isFinite(event.matchId) ? `sr:match:${event.matchId}` : ''),
    home: event.home || '',
    away: event.away || '',
    homeId: event.homeId || '',
    awayId: event.awayId || '',
    league: displayLeague(event),
    country: event.country || '',
    kickoff: kick ? new Date(kick).toISOString() : event.kickoff || '',
    kickMs: kick,
    market,
    label: extraMarketLabel(market),
    grade: market,
    confidence,
    sample: sample ?? null,
    hits: hits ?? null,
    reason,
    strategy,
    nowinLeg: nowinLeg || undefined,
    backedSide: backedSide || undefined,
    match: `${event.home || ''} vs ${event.away || ''}`.replace(/\s+/g, ' ').trim(),
    hpos: event.hpos || null,
    apos: event.apos || null,
    tableN: event.tableN || null,
    tableSource: event.tableSource || '',
  };
}

/** Home side with at least 8 wins in its last 10 home games, vs a poor away side. */
export function pickFortress(event, indexes, cutMs, _priceOf) {
  const homeGames = venueRows(teamRows(indexes, event.homeId, cutMs), event.homeId, true);
  const awayGames = venueRows(teamRows(indexes, event.awayId, cutMs), event.awayId, false);
  const home = formRecord(homeGames, event.homeId, 10);
  const away = formRecord(awayGames, event.awayId, 10);
  if (home.played < 10 || home.wins < 8) return null;
  if (away.played < 10 || away.wins > 2) return null;
  const strong = home.wins >= 9 && away.wins <= 1;
  const dcOk = !strong && dcBacksLeader('dc-1x', event.hpos, event.apos, dcMeta(event));
  const market = strong || !dcOk ? 'home' : 'dc-1x';
  return pickShape(event, market, {
    strategy: 'fortress',
    confidence: home.winRate,
    sample: home.played,
    hits: home.wins,
    reason: `${event.home} won ${home.wins}/10 at home; ${event.away} won ${away.wins}/10 away. Booked ${extraMarketLabel(market)}.`,
  });
}

/** Leagues and teams that often score or concede after half-time. 2nd half over 0.5 or 1.5. */
export function pickLateGoals(event, indexes, cutMs, priceOf) {
  const sh15 = cachedLeagueRate(indexes, event, cutMs, 'sh-over15', 30);
  const sh05 = cachedLeagueRate(indexes, event, cutMs, 'sh-over05', 30);
  if (!sh05 || sh05.rate < 0.8) return null;
  const home = rateOf(lastN(teamRows(indexes, event.homeId, cutMs), 10), 'sh-over05', { minSample: 8 });
  const away = rateOf(lastN(teamRows(indexes, event.awayId, cutMs), 10), 'sh-over05', { minSample: 8 });
  if (!home || !away || home.rate < 0.7 || away.rate < 0.7) return null;
  const home15 = rateOf(lastN(teamRows(indexes, event.homeId, cutMs), 10), 'sh-over15', { minSample: 8 });
  const away15 = rateOf(lastN(teamRows(indexes, event.awayId, cutMs), 10), 'sh-over15', { minSample: 8 });
  const use15 = sh15 && sh15.rate >= 0.8 && home15 && away15 && home15.rate >= 0.6 && away15.rate >= 0.6;
  const candidates = [];
  if (use15) candidates.push(['sh-over15', sh15]);
  candidates.push(['sh-over05', sh05]);
  for (const [market, leagueRate] of candidates) {
    if (typeof priceOf === 'function' && !(priceOf(event, market) > 1)) continue;
    const confidence = Math.min(leagueRate.rate, home.rate, away.rate);
    return pickShape(event, market, {
      strategy: 'lategoals',
      confidence,
      sample: leagueRate.sample,
      hits: leagueRate.hits,
      reason: `${displayLeague(event)} 2nd-half over ${market === 'sh-over15' ? '1.5' : '0.5'} hits ${leagueRate.hits}/${leagueRate.sample}. Both teams also run late goals in their last 10.`,
    });
  }
  return null;
}

/** Low-scoring leagues plus two tight defences: under 3.5, or under 2.5 when both are very tight. */
export function pickSleepers(event, indexes, cutMs) {
  const under35 = cachedLeagueRate(indexes, event, cutMs, 'under35', 30);
  if (!under35 || under35.rate < 0.8) return null;
  const homeGames = lastN(teamRows(indexes, event.homeId, cutMs), 10);
  const awayGames = lastN(teamRows(indexes, event.awayId, cutMs), 10);
  const home = rateOf(homeGames, 'under35', { minSample: 8 });
  const away = rateOf(awayGames, 'under35', { minSample: 8 });
  if (!home || !away || home.rate < 0.75 || away.rate < 0.75) return null;
  const homeForm = formRecord(homeGames, event.homeId, 10);
  const awayForm = formRecord(awayGames, event.awayId, 10);
  const tight = homeForm.played >= 8 && awayForm.played >= 8 && homeForm.ga / homeForm.played <= 1.1 && awayForm.ga / awayForm.played <= 1.1;
  if (!tight) return null;
  const under25 = cachedLeagueRate(indexes, event, cutMs, 'under25', 30);
  const home25 = rateOf(homeGames, 'under25', { minSample: 8 });
  const away25 = rateOf(awayGames, 'under25', { minSample: 8 });
  const use25 = under25 && under25.rate >= 0.8 && home25 && away25 && home25.rate >= 0.7 && away25.rate >= 0.7;
  const market = use25 ? 'under25' : 'under35';
  const pack = use25 ? under25 : under35;
  return pickShape(event, market, {
    strategy: 'sleepers',
    confidence: Math.min(pack.rate, home.rate, away.rate),
    sample: pack.sample,
    hits: pack.hits,
    reason: `${displayLeague(event)} ${extraMarketLabel(market)} hits ${pack.hits}/${pack.sample}. Both defences are tight in their last 10.`,
  });
}

function favouriteSide(event, indexes, cutMs) {
  const cacheKey = `fav|${event.matchId || event.eventId || ''}|${cutMs}`;
  if (indexes.memo?.has(cacheKey)) return indexes.memo.get(cacheKey);
  let result = null;
  const table = tableAt(indexes.tables, event, cutMs) || (event.hpos && event.apos && event.tableN ? event : null);
  if (table && table.tableN >= MIN_TABLE_SIZE && table.hpos && table.apos) {
    const gap = table.apos - table.hpos;
    if (gap >= 3) result = { side: 'home', why: `home sits ${table.hpos} to away ${table.apos}`, gap };
    else if (gap <= -3) result = { side: 'away', why: `away sits ${table.apos} to home ${table.hpos}`, gap: -gap };
  }
  if (!result) {
    const home = formRecord(teamRows(indexes, event.homeId, cutMs), event.homeId, 10);
    const away = formRecord(teamRows(indexes, event.awayId, cutMs), event.awayId, 10);
    if (!(home.ppg == null || away.ppg == null || home.played < 8 || away.played < 8)) {
      const gap = home.ppg - away.ppg;
      if (gap >= 0.5) result = { side: 'home', why: `home form ${home.ppg.toFixed(2)} ppg vs ${away.ppg.toFixed(2)}`, gap };
      else if (gap <= -0.5) result = { side: 'away', why: `away form ${away.ppg.toFixed(2)} ppg vs ${home.ppg.toFixed(2)}`, gap: -gap };
    }
  }
  memoGet(indexes, cacheKey, () => result);
  if (!indexes.memo) indexes.memo = new Map();
  indexes.memo.set(cacheKey, result);
  return result;
}

function favouriteOutcomes(rows, indexes, cutMsLimit) {
  let favWins = 0;
  let draws = 0;
  let favLosses = 0;
  for (const row of rows || []) {
    if (row.kickMs >= cutMsLimit) continue;
    const fav = favouriteSide(row, indexes, row.kickMs);
    if (!fav) continue;
    const homeWin = row.ftHome > row.ftAway;
    const awayWin = row.ftAway > row.ftHome;
    if (row.ftHome === row.ftAway) draws += 1;
    else if ((fav.side === 'home' && homeWin) || (fav.side === 'away' && awayWin)) favWins += 1;
    else favLosses += 1;
  }
  const decided = favWins + favLosses;
  const sample = decided + draws;
  if (sample < 30 || decided < 16) return null;
  return {
    favWins,
    draws,
    favLosses,
    sample,
    decided,
    drawRate: draws / sample,
    loseRate: favLosses / decided,
    dnbRate: decided ? favWins / decided : null,
  };
}

/** Leagues where favourites often draw: book DNB on a clear favourite. */
export function pickDnb(event, indexes, cutMs) {
  const fav = favouriteSide(event, indexes, cutMs);
  if (!fav) return null;
  const cut = startOfDay(cutMs);
  const stats = memoGet(indexes, `dnb|${leagueKeyOf(event)}|${dayKey(cutMs)}`, () => (
    favouriteOutcomes(before(indexes.byLeague.get(leagueKeyOf(event)) || [], cut), indexes, cut)
  ));
  if (!stats || stats.drawRate < 0.28 || stats.loseRate > 0.22 || stats.dnbRate < 0.78) return null;
  const market = fav.side === 'home' ? 'dnb-home' : 'dnb-away';
  return pickShape(event, market, {
    strategy: 'dnb',
    confidence: stats.dnbRate,
    sample: stats.decided,
    hits: stats.favWins,
    reason: `${displayLeague(event)} favourites draw ${stats.draws}/${stats.sample} and DNB hits ${stats.favWins}/${stats.decided}. ${fav.why}.`,
  });
}

/** A top-half side coming off a loss, against a weaker opponent. */
export function pickBounce(event, indexes, cutMs) {
  const table = tableAt(indexes.tables, event, cutMs) || (event.hpos && event.apos ? { hpos: event.hpos, apos: event.apos, tableN: event.tableN } : null);
  if (!table || table.tableN < MIN_TABLE_SIZE || !table.hpos || !table.apos) return null;
  const half = Math.ceil(table.tableN / 2);
  const homeTop = table.hpos <= half;
  const awayTop = table.apos <= half;
  const homeWeaker = table.hpos - table.apos >= 3;
  const awayWeaker = table.apos - table.hpos >= 3;
  const trySide = (teamId, side, isTop, opponentWeaker, pos) => {
    if (!isTop || !opponentWeaker) return null;
    const rows = teamRows(indexes, teamId, cutMs);
    if (!rows.length) return null;
    const last = rows[rows.length - 1];
    if (!lostBy(last, teamId)) return null;
    const atHome = side === 'home';
    const strongGap = Math.abs((table.hpos || 0) - (table.apos || 0)) >= 5 && atHome;
    const market = strongGap ? (atHome ? 'home' : 'away') : (atHome ? 'home-score' : 'away-score');
    return pickShape(event, market, {
      strategy: 'bounce',
      confidence: 0.8,
      sample: 1,
      hits: null,
      reason: `${side === 'home' ? event.home : event.away} sits ${pos} of ${table.tableN} and lost last time; the other side is weaker. Booked ${extraMarketLabel(market)}.`,
    });
  };
  return trySide(event.homeId, 'home', homeTop, awayWeaker, table.hpos)
    || trySide(event.awayId, 'away', awayTop, homeWeaker, table.apos);
}

function gamesInWindow(rows, cutMs, windowMs = WEEK_MS) {
  const start = cutMs - windowMs;
  return (rows || []).filter((row) => row.kickMs >= start && row.kickMs < cutMs);
}

/** Fade a side on its third game in seven days, especially away. */
export function pickCongestion(event, indexes, cutMs) {
  const homePrior = gamesInWindow(teamRows(indexes, event.homeId, cutMs), cutMs).length;
  const awayPrior = gamesInWindow(teamRows(indexes, event.awayId, cutMs), cutMs).length;
  const homeBusy = homePrior >= 2;
  const awayBusy = awayPrior >= 2;
  if (!homeBusy && !awayBusy) return null;
  if (awayBusy && !homeBusy && dcBacksLeader('dc-1x', event.hpos, event.apos, dcMeta(event))) {
    return pickShape(event, 'dc-1x', {
      strategy: 'congestion',
      confidence: 0.8,
      sample: awayPrior + 1,
      reason: `${event.away} is on a third game in 7 days, away. Fresher home side gets DC 1X.`,
    });
  }
  return pickShape(event, 'under35', {
    strategy: 'congestion',
    confidence: 0.8,
    sample: Math.max(homePrior, awayPrior) + 1,
    reason: homeBusy && awayBusy
      ? 'Both sides are on a third game in 7 days. Booked under 3.5.'
      : `${event.home} is on a third game in 7 days at home. Booked under 3.5 rather than backing the visitor.`,
  });
}

function firstSnapshotOdds(snapshots, eventId) {
  const id = String(eventId || '');
  if (!id) return null;
  for (const snap of snapshots || []) {
    const row = (snap.events || []).find((item) => item.eventId === id);
    if (row?.odds && typeof row.odds === 'object') return { at: snap.at, tag: snap.tag, odds: row.odds };
  }
  return null;
}

const MOVERS_MARKETS = [
  'home', 'away', 'dc-1x', 'dc-x2', 'dnb-home', 'dnb-away',
  'over15', 'over25', 'under25', 'under35', 'btts', 'home-score', 'away-score',
  'sh-over05', 'sh-over15',
];

/** Book the SportyBet market whose price dropped at least 10% from the first snapshot of the day. */
export function pickMovers(event, _indexes, _cutMs, priceOf, snapshots) {
  const first = firstSnapshotOdds(snapshots, event?.eventId);
  if (!first) return null;
  const current = event?.odds || {};
  let best = null;
  for (const market of MOVERS_MARKETS) {
    const key = extraOddsKey(market);
    const open = Number(first.odds[key]);
    const now = Number((key && current[key]) || (typeof priceOf === 'function' ? priceOf(event, market) : 0));
    if (!(open > 1) || !(now > 1)) continue;
    const drop = (open - now) / open;
    if (drop + 1e-12 < MOVERS_MIN_DROP) continue;
    if (!best || drop > best.drop) best = { market, open, now, drop };
  }
  if (!best) return null;
  const pct = Math.round(best.drop * 100);
  return pickShape(event, best.market, {
    strategy: 'movers',
    confidence: Math.min(0.99, 0.7 + best.drop),
    sample: 1,
    hits: null,
    reason: `SportyBet ${extraMarketLabel(best.market)} dropped ${pct}% from ${best.open.toFixed(2)} to ${best.now.toFixed(2)} since the first snapshot of the day.`,
  });
}

function h2hRate(meetings, market, currentHomeId) {
  let hits = 0;
  let sample = 0;
  for (const row of meetings) {
    let value = null;
    if (market === 'home' || market === 'away' || market === 'dc-1x' || market === 'dc-x2' || market === 'home-score' || market === 'away-score') {
      const homeIsCurrent = uidKey(row.homeId) === uidKey(currentHomeId);
      const currentGoals = homeIsCurrent ? row.ftHome : row.ftAway;
      const otherGoals = homeIsCurrent ? row.ftAway : row.ftHome;
      if (!Number.isFinite(currentGoals) || !Number.isFinite(otherGoals)) continue;
      if (market === 'home') value = currentGoals > otherGoals;
      else if (market === 'away') value = otherGoals > currentGoals;
      else if (market === 'dc-1x') value = currentGoals >= otherGoals;
      else if (market === 'dc-x2') value = otherGoals >= currentGoals;
      else if (market === 'home-score') value = currentGoals > 0;
      else if (market === 'away-score') value = otherGoals > 0;
    } else {
      value = extraMarketHit(market, row);
    }
    if (value == null) continue;
    sample += 1;
    if (value) hits += 1;
  }
  if (sample < 6) return null;
  return { hits, sample, rate: hits / sample, market };
}

/** A market that has hit in at least 80% of six or more past meetings. */
export function pickH2H(event, indexes, cutMs) {
  const meetings = meetingsBefore(indexes, event.homeId, event.awayId, cutMs);
  if (meetings.length < 6) return null;
  const scored = [];
  for (const market of H2H_MARKETS) {
    const row = h2hRate(meetings, market, event.homeId);
    if (row && row.rate >= 0.8) scored.push(row);
  }
  scored.sort((a, b) => b.rate - a.rate || b.sample - a.sample);
  const best = scored[0];
  if (!best) return null;
  return pickShape(event, best.market, {
    strategy: 'h2h',
    confidence: best.rate,
    sample: best.sample,
    hits: best.hits,
    reason: `${extraMarketLabel(best.market)} hit ${best.hits}/${best.sample} in previous meetings between these sides.`,
  });
}

/** Overs and to-score in women’s, youth and reserve leagues (not virtual or SRL). */
export function pickYouth(event, indexes, cutMs, priceOf) {
  if (!isWomenOrYouth(event)) return null;
  const candidates = [];
  for (const market of ['over25', 'over15', 'btts', 'sh-over05', 'home-score', 'away-score']) {
    const pack = cachedLeagueRate(indexes, event, cutMs, market, 16);
    if (!pack || pack.rate < 0.8) continue;
    const home = rateOf(lastN(teamRows(indexes, event.homeId, cutMs), 8), market, { minSample: 6 });
    const away = rateOf(lastN(teamRows(indexes, event.awayId, cutMs), 8), market, { minSample: 6 });
    const fit = market === 'home-score' ? home : market === 'away-score' ? away : (home && away ? { rate: Math.min(home.rate, away.rate) } : null);
    if (!fit || fit.rate < 0.7) continue;
    candidates.push({ market, pack, confidence: Math.min(pack.rate, fit.rate) });
  }
  candidates.sort((a, b) => b.confidence - a.confidence || b.pack.sample - a.pack.sample);
  for (const best of candidates) {
    if (typeof priceOf === 'function' && !(priceOf(event, best.market) > 1)) continue;
    return pickShape(event, best.market, {
      strategy: 'youth',
      confidence: best.confidence,
      sample: best.pack.sample,
      hits: best.pack.hits,
      reason: `${displayLeague(event)} ${extraMarketLabel(best.market)} hits ${best.pack.hits}/${best.pack.sample} in women’s / youth / reserve games, and both sides fit.`,
    });
  }
  return null;
}

function priceOn(event, market, priceOf) {
  if (typeof priceOf === 'function') {
    const value = Number(priceOf(event, market));
    if (Number.isFinite(value) && value > 1) return value;
  }
  return extraPriceOf(event, market);
}

function inTtsBand(price, min, max) {
  return price >= min && price <= max;
}

function favouriteFromOdds(event, priceOf) {
  const home = priceOn(event, 'home', priceOf);
  const away = priceOn(event, 'away', priceOf);
  if (home > 1 && away > 1) {
    if (home < away) return { side: 'home', price: home };
    if (away < home) return { side: 'away', price: away };
    return null;
  }
  if (home > 1) return { side: 'home', price: home };
  if (away > 1) return { side: 'away', price: away };
  return null;
}

function opponentMarkets(fadedSide) {
  if (fadedSide === 'home') return { win: 'away', dc: 'dc-x2', dnb: 'dnb-away' };
  return { win: 'home', dc: 'dc-1x', dnb: 'dnb-home' };
}

/**
 * No win (S21). (a) A side priced in the team-to-score over 0.5 band is
 * faded — the opponent is booked. (b) Over 2.5 under 2.00 and a favourite
 * shorter than 1.45 books the favourite win. (c) The same over 2.5 filter
 * with a favourite at 1.45 or longer books favourite DNB. A match that
 * fits more than one leg is booked only once, in that order.
 */
export function pickNoWin(event, indexes, cutMs, priceOf, options = {}) {
  const ttsMin = options.ttsMin ?? NOWIN_TTS_MIN;
  const ttsMax = options.ttsMax ?? NOWIN_TTS_MAX;
  const o25Under = options.o25Under ?? NOWIN_O25_UNDER;
  const winUnder = options.winUnder ?? NOWIN_WIN_UNDER;
  const fadeMarket = options.fadeMarket || NOWIN_FADE_MARKET;
  const homeTts = priceOn(event, 'home-score', priceOf);
  const awayTts = priceOn(event, 'away-score', priceOf);
  const homeFits = inTtsBand(homeTts, ttsMin, ttsMax);
  const awayFits = inTtsBand(awayTts, ttsMin, ttsMax);
  if (homeFits !== awayFits) {
    const faded = homeFits ? 'home' : 'away';
    const fadedPrice = homeFits ? homeTts : awayTts;
    const fadedName = faded === 'home' ? event.home : event.away;
    const markets = opponentMarkets(faded);
    const market = markets[fadeMarket] || markets.win;
    const bandLabel = Number.isFinite(ttsMax) && ttsMax < 20
      ? `${ttsMin.toFixed(2)}–${ttsMax.toFixed(2)}`
      : `≥${ttsMin.toFixed(2)}`;
    return pickShape(event, market, {
      strategy: 'nowin',
      confidence: 0.7,
      sample: 1,
      reason: `${fadedName} is priced at ${fadedPrice.toFixed(2)} to score (over 0.5, band ${bandLabel}), so the opponent is booked as ${extraMarketLabel(market)}.`,
      nowinLeg: 'a',
    });
  }
  const over25 = priceOn(event, 'over25', priceOf);
  const fav = favouriteFromOdds(event, priceOf);
  if (over25 > 1 && over25 < o25Under && fav) {
    const favName = fav.side === 'home' ? event.home : event.away;
    if (fav.price < winUnder) {
      const market = fav.side === 'home' ? 'home' : 'away';
      return pickShape(event, market, {
        strategy: 'nowin',
        confidence: 0.75,
        sample: 1,
        reason: `Over 2.5 is ${over25.toFixed(2)} (under ${o25Under.toFixed(2)}) and ${favName} is ${fav.price.toFixed(2)} to win (under ${winUnder.toFixed(2)}), so the favourite win is booked.`,
        nowinLeg: 'b',
      });
    }
    const market = fav.side === 'home' ? 'dnb-home' : 'dnb-away';
    return pickShape(event, market, {
      strategy: 'nowin',
      confidence: 0.7,
      sample: 1,
      reason: `Over 2.5 is ${over25.toFixed(2)} (under ${o25Under.toFixed(2)}) and ${favName} is ${fav.price.toFixed(2)} to win (${winUnder.toFixed(2)} or longer), so favourite DNB is booked.`,
      nowinLeg: 'c',
    });
  }
  return null;
}

function goalCuts(rows, teamId) {
  const out = [];
  for (const row of rows || []) {
    const home = teamIsHome(row, teamId);
    const scored = home ? row.ftHome : row.ftAway;
    const conceded = home ? row.ftAway : row.ftHome;
    if (!Number.isFinite(scored) || !Number.isFinite(conceded)) continue;
    out.push({ scored, conceded, involving: scored + conceded });
  }
  return out;
}

function shareAtLeast(cuts, key, k) {
  if (!cuts.length) return null;
  let hits = 0;
  let sum = 0;
  for (const row of cuts) {
    const value = row[key];
    sum += value;
    if (value >= k) hits += 1;
  }
  return { hits, sample: cuts.length, rate: hits / cuts.length, avg: sum / cuts.length };
}

function shareAtMost(cuts, key, k) {
  if (!cuts.length) return null;
  let hits = 0;
  let sum = 0;
  for (const row of cuts) {
    const value = row[key];
    sum += value;
    if (value <= k) hits += 1;
  }
  return { hits, sample: cuts.length, rate: hits / cuts.length, avg: sum / cuts.length };
}

function goalsForm(event, indexes, cutMs, lastNCount, venue) {
  const homeAll = teamRows(indexes, event.homeId, cutMs);
  const awayAll = teamRows(indexes, event.awayId, cutMs);
  const homeRows = venue ? venueRows(homeAll, event.homeId, true) : homeAll;
  const awayRows = venue ? venueRows(awayAll, event.awayId, false) : awayAll;
  return {
    homeCuts: goalCuts(lastN(homeRows, lastNCount), event.homeId),
    awayCuts: goalCuts(lastN(awayRows, lastNCount), event.awayId),
  };
}

function pairFits(attack, defense, k, mode, share, minSample, atMost = false) {
  if (!attack || !defense || attack.sample < minSample || defense.sample < minSample) return false;
  if (mode === 'average') {
    return atMost
      ? attack.avg <= k + 1e-9 && defense.avg <= k + 1e-9
      : attack.avg >= k - 1e-9 && defense.avg >= k - 1e-9;
  }
  return attack.rate >= share - 1e-9 && defense.rate >= share - 1e-9;
}

function pairLabel(attack, defense, k, scorer, conceder, venue, scorerVenue, concederVenue, mode, atMost = false) {
  const whereS = venue ? ` ${scorerVenue}` : '';
  const whereC = venue ? ` ${concederVenue}` : '';
  if (mode === 'average') {
    const scoredHow = atMost ? 'or fewer' : 'or more';
    return `${scorer} averages ${attack.avg.toFixed(2)} goals scored in its last ${attack.sample}${whereS} games, and ${conceder} averages ${defense.avg.toFixed(2)} conceded in its last ${defense.sample}${whereC} games (${scoredHow} than ${k})`;
  }
  if (atMost) {
    return `${scorer} scored ${k} or fewer in ${attack.hits}/${attack.sample} last${whereS} games, and ${conceder} conceded ${k} or fewer in ${defense.hits}/${defense.sample} last${whereC} games`;
  }
  return `${scorer} scored ${k}+ in ${attack.hits}/${attack.sample} last${whereS} games, and ${conceder} conceded ${k}+ in ${defense.hits}/${defense.sample} last${whereC} games`;
}

/**
 * Total goals (S22). Book Over 2.5 when one side scored 3 or more often
 * enough in its last N games, and the other conceded 3 or more often enough.
 * Either pairing can qualify: home scores / away concedes, or away scores /
 * home concedes. Venue form is used by default (home games for the home
 * side, away games for the away side).
 */
export function pickTotalGoals(event, indexes, cutMs, priceOf, options = {}) {
  const lastNCount = options.lastN ?? TOTAL_GOALS_LAST_N;
  const venue = options.venue ?? TOTAL_GOALS_VENUE;
  const mode = options.mode || TOTAL_GOALS_MODE;
  const share = options.share ?? TOTAL_GOALS_SHARE;
  const minSample = options.minSample ?? lastNCount;
  const k = options.k ?? TOTAL_GOALS_K;
  const market = options.market || TOTAL_GOALS_MARKET;
  const price = priceOn(event, market, priceOf);
  if (!(price >= EXTRA_MIN_ODDS)) return null;
  const { homeCuts, awayCuts } = goalsForm(event, indexes, cutMs, lastNCount, venue);
  if (homeCuts.length < minSample || awayCuts.length < minSample) return null;

  if (mode === 'involving') {
    const homeInv = shareAtLeast(homeCuts, 'involving', k);
    const awayInv = shareAtLeast(awayCuts, 'involving', k);
    if (!pairFits(homeInv, awayInv, k, 'share', share, minSample)) return null;
    return pickShape(event, market, {
      strategy: 'totalgoals',
      confidence: Math.min(homeInv.rate, awayInv.rate),
      sample: Math.min(homeInv.sample, awayInv.sample),
      hits: Math.min(homeInv.hits, awayInv.hits),
      reason: `${event.home} had ${k}+ total goals in ${homeInv.hits}/${homeInv.sample} last${venue ? ' home' : ''} games, and ${event.away} had ${k}+ total goals in ${awayInv.hits}/${awayInv.sample} last${venue ? ' away' : ''} games. Over 2.5 is booked.`,
    });
  }

  const homeAttack = shareAtLeast(homeCuts, 'scored', k);
  const awayDefend = shareAtLeast(awayCuts, 'conceded', k);
  const awayAttack = shareAtLeast(awayCuts, 'scored', k);
  const homeDefend = shareAtLeast(homeCuts, 'conceded', k);
  const homePair = pairFits(homeAttack, awayDefend, k, mode, share, minSample);
  const awayPair = pairFits(awayAttack, homeDefend, k, mode, share, minSample);
  if (!homePair && !awayPair) return null;
  const usedHome = homePair;
  const attack = usedHome ? homeAttack : awayAttack;
  const defense = usedHome ? awayDefend : homeDefend;
  const detail = pairLabel(
    attack,
    defense,
    k,
    usedHome ? event.home : event.away,
    usedHome ? event.away : event.home,
    venue,
    usedHome ? 'home' : 'away',
    usedHome ? 'away' : 'home',
    mode,
  );
  return pickShape(event, market, {
    strategy: 'totalgoals',
    confidence: mode === 'average' ? 0.7 : Math.min(attack.rate, defense.rate),
    sample: Math.min(attack.sample, defense.sample),
    hits: Math.min(attack.hits, defense.hits),
    reason: `${detail}. Over 2.5 is booked.`,
  });
}

/**
 * Under 2.5 (S23). Book Under 2.5 when one side scored 2 or fewer often
 * enough in its last N games, and the other conceded 2 or fewer often enough.
 * Either pairing can qualify unless bothPairs is set, in which case both
 * pairings must fit (both sides quiet going forward and at the back).
 */
function inBandPrice(event, market, priceOf) {
  const price = priceOn(event, market, priceOf);
  return priceInRange(market, price) ? price : 0;
}

function shortUnderPrice(event, market, priceOf, priceMax) {
  const price = priceOn(event, market, priceOf);
  return price > 1 && price < priceMax - 1e-9 ? price : 0;
}

function bookWinOrOver(event, priceOf, { side, reason, confidence, sample, hits }) {
  const winMarket = side === 'home' ? 'home' : side === 'away' ? 'away' : '';
  if (winMarket && inBandPrice(event, winMarket, priceOf)) {
    const team = side === 'home' ? event.home : event.away;
    return pickShape(event, winMarket, {
      strategy: 'under25',
      confidence,
      sample,
      hits,
      reason: `${reason}. ${team} to win is booked.`,
      backedSide: side,
    });
  }
  if (inBandPrice(event, 'over25', priceOf)) {
    return pickShape(event, 'over25', {
      strategy: 'under25',
      confidence,
      sample,
      hits,
      reason: `${reason}. Over 2.5 is booked.`,
      backedSide: side || undefined,
    });
  }
  return null;
}

/**
 * Under 2.5 filter (S23). Under 2.5 is only a selector — the booked market
 * is never Under 2.5. When a particular side has the short / quiet Under 2.5
 * profile, that side’s win is booked (if it sits in the shared odds band).
 * Otherwise the match Over 2.5 is booked when that price is in band.
 */
export function pickUnder25(event, indexes, cutMs, priceOf, options = {}) {
  const lastNCount = options.lastN ?? UNDER25_LAST_N;
  const venue = options.venue ?? UNDER25_VENUE;
  const mode = options.mode || UNDER25_MODE;
  const share = options.share ?? UNDER25_SHARE;
  const minSample = options.minSample ?? lastNCount;
  const k = options.k ?? UNDER25_K;
  const bothPairs = options.bothPairs ?? UNDER25_BOTH_PAIRS;
  const reading = options.reading || UNDER25_READING;
  const priceMax = options.priceMax ?? UNDER25_PRICE_MAX;
  const filter = options.filter || UNDER25_FILTER;
  const wantForm = reading === 'form' || reading === 'form-price';
  const wantPrice = reading === 'price' || reading === 'form-price';

  let formOk = !wantForm;
  let formSide = '';
  let formReason = '';
  let formConf = 0.7;
  let formSample = null;
  let formHits = null;
  if (wantForm) {
    const { homeCuts, awayCuts } = goalsForm(event, indexes, cutMs, lastNCount, venue);
    if (homeCuts.length < minSample || awayCuts.length < minSample) return null;
    const homeAttack = shareAtMost(homeCuts, 'scored', k);
    const awayDefend = shareAtMost(awayCuts, 'conceded', k);
    const awayAttack = shareAtMost(awayCuts, 'scored', k);
    const homeDefend = shareAtMost(homeCuts, 'conceded', k);
    const homePair = pairFits(homeAttack, awayDefend, k, mode, share, minSample, true);
    const awayPair = pairFits(awayAttack, homeDefend, k, mode, share, minSample, true);
    const homeTight = pairFits(homeAttack, homeDefend, k, mode, share, minSample, true);
    const awayTight = pairFits(awayAttack, awayDefend, k, mode, share, minSample, true);
    const pairOk = bothPairs ? (homePair && awayPair) : (homePair || awayPair);
    formOk = pairOk || homeTight || awayTight;
    if (!formOk) return null;
    if (homeTight && !awayTight) formSide = 'home';
    else if (awayTight && !homeTight) formSide = 'away';
    if (formSide === 'home') {
      formReason = `${event.home} scored ${k} or fewer in ${homeAttack.hits}/${homeAttack.sample} last${venue ? ' home' : ''} games and conceded ${k} or fewer in ${homeDefend.hits}/${homeDefend.sample}, so it carries the Under 2.5 form filter`;
      formConf = Math.min(homeAttack.rate, homeDefend.rate);
      formSample = Math.min(homeAttack.sample, homeDefend.sample);
      formHits = Math.min(homeAttack.hits, homeDefend.hits);
    } else if (formSide === 'away') {
      formReason = `${event.away} scored ${k} or fewer in ${awayAttack.hits}/${awayAttack.sample} last${venue ? ' away' : ''} games and conceded ${k} or fewer in ${awayDefend.hits}/${awayDefend.sample}, so it carries the Under 2.5 form filter`;
      formConf = Math.min(awayAttack.rate, awayDefend.rate);
      formSample = Math.min(awayAttack.sample, awayDefend.sample);
      formHits = Math.min(awayAttack.hits, awayDefend.hits);
    } else {
      formReason = 'The Under 2.5 form filter flags this matchup, with no single quiet side';
      formConf = 0.66;
    }
  }

  let priceOk = !wantPrice;
  let priceSide = '';
  let priceReason = '';
  let priceConf = 0.68;
  if (wantPrice) {
    const matchUnder = shortUnderPrice(event, 'under25', priceOf, priceMax);
    const homeUnder = shortUnderPrice(event, 'home-under25', priceOf, priceMax);
    const awayUnder = shortUnderPrice(event, 'away-under25', priceOf, priceMax);
    const matchHit = Boolean(matchUnder);
    const homeHit = Boolean(homeUnder);
    const awayHit = Boolean(awayUnder);
    if (filter === 'match') priceOk = matchHit;
    else if (filter === 'team') priceOk = homeHit || awayHit;
    else priceOk = matchHit || homeHit || awayHit;
    if (!priceOk) return null;
    if (homeHit && !awayHit) priceSide = 'home';
    else if (awayHit && !homeHit) priceSide = 'away';
    else if (homeHit && awayHit && homeUnder < awayUnder - 1e-9) priceSide = 'home';
    else if (homeHit && awayHit && awayUnder < homeUnder - 1e-9) priceSide = 'away';
    if (priceSide === 'home') {
      priceReason = `${event.home} team Under 2.5 is priced at ${homeUnder.toFixed(2)} (under ${priceMax.toFixed(2)})`;
      priceConf = 0.7;
    } else if (priceSide === 'away') {
      priceReason = `${event.away} team Under 2.5 is priced at ${awayUnder.toFixed(2)} (under ${priceMax.toFixed(2)})`;
      priceConf = 0.7;
    } else if (matchHit) {
      priceReason = `Match Under 2.5 is priced at ${matchUnder.toFixed(2)} (under ${priceMax.toFixed(2)})`;
      priceConf = 0.66;
    } else {
      priceReason = 'A team Under 2.5 price sits under the filter, but neither side is clearly shorter';
    }
  }

  if (wantForm && !formOk) return null;
  if (wantPrice && !priceOk) return null;

  const side = (wantPrice && priceSide) || (wantForm && formSide) || '';
  const reasonParts = [wantForm ? formReason : '', wantPrice ? priceReason : ''].filter(Boolean);
  const reason = reasonParts.join('. ');
  return bookWinOrOver(event, priceOf, {
    side,
    reason,
    confidence: wantPrice ? priceConf : formConf,
    sample: formSample,
    hits: formHits,
  });
}


function pricedMarket(event, market, priceOf) {
  const odds = typeof priceOf === 'function' ? priceOf(event, market) : extraPriceOf(event, market);
  return Number.isFinite(odds) && odds >= EXTRA_MIN_ODDS - 1e-9 ? odds : 0;
}

function historyRows(indexes, event, teamId, cutMs, venue) {
  const rows = teamRows(indexes, teamId, cutMs || kickMsOf(event));
  if (!venue) return rows;
  return venueRows(rows, teamId, uidKey(event.homeId) === uidKey(teamId));
}

/**
 * Perfect record (S24). A side is unbeaten when it has no losses in its last
 * 5 finished games, in all competitions. If exactly one side is unbeaten,
 * back that team: double chance when that price sits in the shared DC band
 * (1.20–1.30), otherwise the win when it sits in the win band, otherwise DNB
 * when that price sits in the shared DNB band (1.20–1.30). If both sides are unbeaten, book Draw or Under 2.5
 * when their combined recent average match goals are under 2.5, otherwise
 * Draw in either half, falling back to the other market when it is not priced.
 */
export function pickPerfectRecord(event, indexes, cutMs, priceOf, options = {}) {
  const last = Number.isFinite(Number(options.lastN)) ? Number(options.lastN) : PERFECT_LAST_N;
  const venue = options.venue ?? PERFECT_VENUE;
  const cut = Number.isFinite(Number(options.goalsCut)) ? Number(options.goalsCut) : PERFECT_GOALS_CUT;
  const homeRows = historyRows(indexes, event, event.homeId, cutMs, venue);
  const awayRows = historyRows(indexes, event, event.awayId, cutMs, venue);
  const homeForm = formRecord(homeRows, event.homeId, last);
  const awayForm = formRecord(awayRows, event.awayId, last);
  const homeUnbeaten = homeForm.played >= last && homeForm.losses === 0;
  const awayUnbeaten = awayForm.played >= last && awayForm.losses === 0;
  if (!homeUnbeaten && !awayUnbeaten) return null;

  const goalSample = (rows) => {
    const sample = rows.length <= last ? rows : rows.slice(rows.length - last);
    let games = 0;
    let goals = 0;
    for (const row of sample) {
      if (!Number.isFinite(row.ftHome) || !Number.isFinite(row.ftAway)) continue;
      games += 1;
      goals += row.ftHome + row.ftAway;
    }
    return { avg: games ? goals / games : null, games };
  };
  const homeGoals = goalSample(homeRows);
  const awayGoals = goalSample(awayRows);
  const avgs = [homeGoals.avg, awayGoals.avg].filter((value) => value != null);
  const combinedAvg = avgs.length ? avgs.reduce((sum, value) => sum + value, 0) / avgs.length : null;

  if (homeUnbeaten && awayUnbeaten) {
    const preferUnder = combinedAvg == null || combinedAvg < cut;
    const first = preferUnder ? 'draw-or-under25' : 'draw-either-half';
    const second = preferUnder ? 'draw-either-half' : 'draw-or-under25';
    const market = pricedMarket(event, first, priceOf) ? first : pricedMarket(event, second, priceOf) ? second : '';
    if (!market) return null;
    const homeBit = `${event.home || 'Home'} is unbeaten in its last ${homeForm.played} (${homeForm.wins}W ${homeForm.draws}D)`;
    const awayBit = `${event.away || 'Away'} is unbeaten in its last ${awayForm.played} (${awayForm.wins}W ${awayForm.draws}D)`;
    const goalsBit = combinedAvg != null ? `their recent matches average ${combinedAvg.toFixed(1)} goals` : 'recent goal averages are thin';
    const why = market === 'draw-or-under25'
      ? `${goalsBit}, so Draw or Under 2.5 is booked`
      : `${goalsBit}, so Draw in either half is booked`;
    const fallback = market !== first ? ', after the first market was not priced at 1.18 or more' : '';
    return pickShape(event, market, {
      strategy: 'perfect',
      confidence: 0.8,
      sample: Math.min(homeForm.played, awayForm.played),
      hits: Math.min(homeForm.wins + homeForm.draws, awayForm.wins + awayForm.draws),
      reason: `${homeBit}. ${awayBit}. ${why}${fallback}.`,
      nowinLeg: 'both',
    });
  }

  const side = homeUnbeaten ? 'home' : 'away';
  const form = side === 'home' ? homeForm : awayForm;
  const name = side === 'home' ? (event.home || 'Home') : (event.away || 'Away');
  const dc = side === 'home' ? 'dc-1x' : 'dc-x2';
  const win = side === 'home' ? 'home' : 'away';
  const dnb = side === 'home' ? 'dnb-home' : 'dnb-away';
  const dcOk = inBandPrice(event, dc, priceOf) && dcBacksLeader(dc, event.hpos, event.apos, dcMeta(event));
  const market = dcOk ? dc : inBandPrice(event, win, priceOf) ? win : inBandPrice(event, dnb, priceOf) ? dnb : '';
  if (!market) return null;
  const why = market === dc
    ? `Double chance on ${name} is booked`
    : market === win
      ? (inBandPrice(event, dc, priceOf)
        ? `Double chance did not back the higher side on the table, so the ${name} win is booked`
        : `Double chance was outside the 1.20–1.30 band, so the ${name} win is booked`)
      : `Double chance and the win were outside their odds bands, so ${name} draw no bet is booked`;
  return pickShape(event, market, {
    strategy: 'perfect',
    confidence: market === dc ? 0.73 : 0.75,
    sample: form.played,
    hits: form.wins + form.draws,
    reason: `${name} is unbeaten in its last ${form.played} (${form.wins}W ${form.draws}D). ${why}.`,
    nowinLeg: 'one',
  });
}

/** Home Under 2.5 floor that makes the home side a Home-win-or-2+ candidate. */
export const HOME2PLUS_CAND_MIN = 1.32;
export const HOME2PLUS_TTS_LONG = 1.70;
export const HOME2PLUS_TTS_SHORT = 1.30;

/**
 * Home win or 2+ (S25). The home side is a candidate when its team Under 2.5
 * is priced at 1.32 or more. If the away side’s team-to-score Over 0.5 is
 * over 1.70, book Home 2UP, or the Home win if 2UP is not offered at 1.18+.
 * If that away to-score price is under 1.30, book match Over 2.5. Anything
 * else is Home 2+ (team over 1.5).
 */
export function pickHomeWinOr2Plus(event, _indexes, _cutMs, priceOf) {
  const under = priceOn(event, 'home-under25', priceOf);
  if (!(under >= HOME2PLUS_CAND_MIN - 1e-9)) return null;
  const awayTts = priceOn(event, 'away-score', priceOf);
  let market = 'home-over15';
  let branch = 'c';
  let why = '';
  if (awayTts > HOME2PLUS_TTS_LONG + 1e-9) {
    branch = 'a';
    market = pricedMarket(event, '2up-home', priceOf) ? '2up-home' : pricedMarket(event, 'home', priceOf) ? 'home' : '';
    why = market === '2up-home'
      ? `Away to score is priced at ${awayTts.toFixed(2)} (over 1.70), so the Home 2UP win is booked.`
      : `Away to score is priced at ${awayTts.toFixed(2)} (over 1.70). Home 2UP was not offered at 1.18 or more, so the Home win is booked.`;
  } else if (awayTts > 1 && awayTts < HOME2PLUS_TTS_SHORT - 1e-9) {
    branch = 'b';
    market = 'over25';
    why = `Away to score is priced at ${awayTts.toFixed(2)} (under 1.30), so match Over 2.5 is booked.`;
  } else {
    branch = 'c';
    market = 'home-over15';
    why = awayTts > 1
      ? `Away to score is priced at ${awayTts.toFixed(2)}, so Home 2+ (team over 1.5) is booked.`
      : 'Away to score was not priced in the 2UP or Over 2.5 bands, so Home 2+ (team over 1.5) is booked.';
  }
  if (!market || !pricedMarket(event, market, priceOf)) return null;
  const homeName = event.home || 'Home';
  return pickShape(event, market, {
    confidence: branch === 'b' ? 0.72 : branch === 'a' ? 0.7 : 0.66,
    reason: `${homeName} team Under 2.5 is priced at ${under.toFixed(2)} (≥1.32). ${why}`,
    strategy: 'home2plus',
    nowinLeg: branch,
    backedSide: 'home',
  });
}


/** Similar opponents (S26). Each side’s results against teams of similar
 * strength to today’s opponent: table position within ±3, and/or last-5 form
 * points within ±2. Same competition, current season, last season if the
 * sample is under 4. */
export const SIMILAR_POS_WINDOW = 3;
export const SIMILAR_FORM_WINDOW = 2;
export const SIMILAR_MIN_SAMPLE = 4;
export const SIMILAR_FORM_MIN = 3;
export const SIMILAR_PPG_GAP = 0.8;
export const SIMILAR_GOALS_HIGH = 3;
export const SIMILAR_BTTS_RATE = 0.7;
/** Average total goals at or below this books Under 3.5 when both sides fit. */
export const SIMILAR_GOALS_LOW = 2.2;
/** Booked order after the backtest: win if the PPG gap is clear, else DNB/DC
 * for the higher-placed side. Goals variants were worse on the priced window. */
export const SIMILAR_ORDER = 'win-safety';

export function seasonIdOf(row) {
  const n = Number(row?.seasonId ?? row?._seasonid);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** 1 July start, used only when a Sportradar season id is missing. */
export function seasonStartMs(kickMs) {
  const t = Number(kickMs);
  if (!Number.isFinite(t) || t <= 0) return 0;
  const d = new Date(t);
  const year = d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
  return Date.UTC(year, 6, 1);
}

function sameLeague(event, row) {
  const key = leagueKeyOf(event);
  return Boolean(key) && leagueKeyOf(row) === key && !isCupLeague(row.tournament || row.league || '');
}

function opponentIdOf(match, teamId) {
  const team = uidKey(teamId);
  if (!team) return '';
  if (uidKey(match.homeId) === team) return uidKey(match.awayId);
  if (uidKey(match.awayId) === team) return uidKey(match.homeId);
  return '';
}

function positionsAt(indexes, event, cutMs) {
  const key = leagueKeyOf(event);
  const rows = indexes?.tables?.get(key);
  if (!key || !rows?.length) return null;
  const cut = Number(cutMs) || kickMsOf(event);
  return memoGet(indexes, `posmap|${key}|${cut}`, () => {
    const stats = new Map();
    const bump = (id, scored, conceded) => {
      if (!id) return;
      const row = stats.get(id) || { p: 0, gf: 0, ga: 0, pts: 0 };
      row.p += 1;
      row.gf += scored;
      row.ga += conceded;
      row.pts += scored > conceded ? 3 : scored === conceded ? 1 : 0;
      stats.set(id, row);
    };
    for (const match of rows) {
      if (match.kickMs >= cut) break;
      const home = uidKey(match.homeId);
      const away = uidKey(match.awayId);
      if (!home || !away || !Number.isFinite(match.ftHome) || !Number.isFinite(match.ftAway)) continue;
      bump(home, match.ftHome, match.ftAway);
      bump(away, match.ftAway, match.ftHome);
    }
    if (stats.size < MIN_TABLE_SIZE) return null;
    const ranked = [...stats.entries()].map(([id, row]) => ({ id, ...row, gd: row.gf - row.ga }));
    ranked.sort((a, b) => b.pts - a.pts || b.gd - a.gd || b.gf - a.gf || a.id.localeCompare(b.id));
    return new Map(ranked.map((row, index) => [row.id, index + 1]));
  });
}

function sidePos(event, side) {
  const raw = side === 'home' ? Number(event?.hpos) : Number(event?.apos);
  return Number.isFinite(raw) && raw > 0 ? raw : 0;
}

function formPoints(indexes, teamId, cutMs, n = 5) {
  const rec = formRecord(teamRows(indexes, teamId, cutMs), teamId, n);
  return rec;
}

export function similarRecord(rows, teamId) {
  const rec = formRecord(rows || [], teamId, (rows || []).length);
  let btts = 0;
  let over25 = 0;
  let scored = 0;
  for (const row of rows || []) {
    if (!Number.isFinite(row.ftHome) || !Number.isFinite(row.ftAway)) continue;
    scored += 1;
    if (row.ftHome > 0 && row.ftAway > 0) btts += 1;
    if (row.ftHome + row.ftAway > 2.5) over25 += 1;
  }
  const played = rec.played;
  return {
    ...rec,
    winPct: played ? rec.wins / played : null,
    drawPct: played ? rec.draws / played : null,
    lossPct: played ? rec.losses / played : null,
    gfpg: played ? rec.gf / played : null,
    gapg: played ? rec.ga / played : null,
    avgGoals: played ? (rec.gf + rec.ga) / played : null,
    bttsRate: scored ? btts / scored : null,
    over25Rate: scored ? over25 / scored : null,
  };
}

function inCurrentSeason(row, event) {
  const season = seasonIdOf(event);
  const rowSeason = seasonIdOf(row);
  if (season && rowSeason) return rowSeason === season;
  const start = seasonStartMs(kickMsOf(event));
  return start ? kickMsOf(row) >= start : true;
}

function inLastSeason(row, event) {
  const season = seasonIdOf(event);
  const rowSeason = seasonIdOf(row);
  const start = seasonStartMs(kickMsOf(event));
  const prev = start ? Date.UTC(new Date(start).getUTCFullYear() - 1, 6, 1) : 0;
  const t = kickMsOf(row);
  if (start && t >= start) return false;
  if (season && rowSeason && rowSeason === season) return false;
  if (prev && t) return t >= prev && t < start;
  return Boolean(season && rowSeason && rowSeason !== season);
}

/**
 * Finished same-competition games for `teamId` against opponents similar
 * to today’s opposite side. Last season is added only when the current
 * season sample is under 4.
 */
export function similarGamesFor(indexes, event, teamId, opponentId, cutMs, options = {}) {
  const cut = Number(cutMs) || kickMsOf(event);
  const posWindow = Number.isFinite(Number(options.posWindow)) ? Number(options.posWindow) : SIMILAR_POS_WINDOW;
  const formWindow = Number.isFinite(Number(options.formWindow)) ? Number(options.formWindow) : SIMILAR_FORM_WINDOW;
  const minSample = Number.isFinite(Number(options.minSample)) ? Number(options.minSample) : SIMILAR_MIN_SAMPLE;
  const usePos = options.usePos !== false;
  const useForm = options.useForm !== false;
  const side = uidKey(event.homeId) === uidKey(teamId) ? 'home' : 'away';
  const livePos = side === 'home' ? sidePos(event, 'away') : sidePos(event, 'home');
  const recon = positionsAt(indexes, event, cut);
  const targetPos = livePos || recon?.get(uidKey(opponentId)) || 0;
  const oppForm = formPoints(indexes, opponentId, cut, 5);
  const targetFormPts = oppForm.played >= SIMILAR_FORM_MIN ? oppForm.pts : null;
  if (!targetPos && targetFormPts == null) return { games: [], record: similarRecord([], teamId), targetPos: 0, targetFormPts: null, usedLastSeason: false };

  const rows = (teamRows(indexes, teamId, cut) || []).filter((row) => sameLeague(event, row));
  const similarOf = (list) => list.filter((row) => {
    const opp = opponentIdOf(row, teamId);
    if (!opp) return false;
    const when = kickMsOf(row);
    let posOk = false;
    let formOk = false;
    if (usePos && targetPos) {
      const map = positionsAt(indexes, row, when);
      const oppPos = map?.get(opp);
      if (oppPos) posOk = Math.abs(oppPos - targetPos) <= posWindow;
    }
    if (useForm && targetFormPts != null) {
      const form = formPoints(indexes, opp, when, 5);
      if (form.played >= SIMILAR_FORM_MIN) formOk = Math.abs(form.pts - targetFormPts) <= formWindow;
    }
    return posOk || formOk;
  });

  const current = similarOf(rows.filter((row) => inCurrentSeason(row, event)));
  let usedLastSeason = false;
  let games = current;
  if (current.length < minSample) {
    const prior = similarOf(rows.filter((row) => inLastSeason(row, event)));
    if (prior.length) {
      games = current.concat(prior);
      usedLastSeason = true;
    }
  }
  return {
    games,
    record: similarRecord(games, teamId),
    targetPos,
    targetFormPts,
    usedLastSeason,
  };
}

function formatRecord(name, rec) {
  if (!rec?.played) return `${name} has no similar-opponent sample`;
  const ppg = rec.ppg == null ? 'n/a' : rec.ppg.toFixed(2);
  const gf = rec.gfpg == null ? 'n/a' : rec.gfpg.toFixed(1);
  const ga = rec.gapg == null ? 'n/a' : rec.gapg.toFixed(1);
  const btts = rec.bttsRate == null ? 'n/a' : `${Math.round(rec.bttsRate * 100)}%`;
  const o25 = rec.over25Rate == null ? 'n/a' : `${Math.round(rec.over25Rate * 100)}%`;
  return `${name} is ${rec.wins}W-${rec.draws}D-${rec.losses}L (PPG ${ppg}, ${gf} for / ${ga} against, BTTS ${btts}, Over 2.5 ${o25}) in ${rec.played} similar-opponent games`;
}

function lastFiveFailed(indexes, teamId, cutMs) {
  const rec = formRecord(teamRows(indexes, teamId, cutMs), teamId, 5);
  return rec.played >= 5 && rec.losses >= 3;
}

function marketPriced(event, market, priceOf) {
  const odds = typeof priceOf === 'function' ? priceOf(event, market) : extraPriceOf(event, market);
  if (Number.isFinite(odds) && odds > 1) return priceInRange(market, odds, null) ? odds : 0;
  // Unit tests with no prices still need to exercise the logic.
  if (typeof priceOf !== 'function' && !(event?.odds && Object.keys(event.odds).length)) return 1;
  return 0;
}

function higherPlacedSide(event) {
  const home = sidePos(event, 'home');
  const away = sidePos(event, 'away');
  if (home && away && home !== away) return home < away ? 'home' : 'away';
  return '';
}

function safetyMarket(event, side, priceOf) {
  if (!side) return '';
  const win = side === 'home' ? 'home' : 'away';
  const dnb = side === 'home' ? 'dnb-home' : 'dnb-away';
  const dc = side === 'home' ? 'dc-1x' : 'dc-x2';
  if (marketPriced(event, dnb, priceOf)) return dnb;
  if (dcBacksLeader(dc, event.hpos, event.apos, dcMeta(event)) && marketPriced(event, dc, priceOf)) return dc;
  return '';
}

function goalsMarket(homeRec, awayRec, event, priceOf, options = {}) {
  const high = Number.isFinite(Number(options.goalsHigh)) ? Number(options.goalsHigh) : SIMILAR_GOALS_HIGH;
  const low = Number.isFinite(Number(options.goalsLow)) ? Number(options.goalsLow) : SIMILAR_GOALS_LOW;
  const bttsCut = Number.isFinite(Number(options.bttsRate)) ? Number(options.bttsRate) : SIMILAR_BTTS_RATE;
  if (homeRec.played && awayRec.played && homeRec.avgGoals >= high && awayRec.avgGoals >= high) {
    if (marketPriced(event, 'over25', priceOf)) return 'over25';
  }
  if (homeRec.played && awayRec.played && homeRec.bttsRate >= bttsCut && awayRec.bttsRate >= bttsCut) {
    if (marketPriced(event, 'btts', priceOf)) return 'btts';
  }
  if (homeRec.played && awayRec.played && homeRec.avgGoals <= low && awayRec.avgGoals <= low) {
    if (marketPriced(event, 'under35', priceOf)) return 'under35';
  }
  return '';
}

function winMarket(event, side, priceOf, indexes, cutMs) {
  if (!side) return '';
  const teamId = side === 'home' ? event.homeId : event.awayId;
  if (lastFiveFailed(indexes, teamId, cutMs)) return '';
  const market = side === 'home' ? 'home' : 'away';
  return marketPriced(event, market, priceOf) ? market : '';
}

/**
 * Similar opponents (S26). When one side’s points-per-game against similar
 * opponents leads by 0.8 or more, from samples of at least 4, that side is
 * booked to win. Otherwise DNB, or double chance, is booked for the
 * higher-placed side, subject to the standing DC rules. Goals variants were
 * backtested and not shipped. `options.order` can be win-safety,
 * win-goals-safety, or goals-win-safety.
 */
export function pickSimilarOpponents(event, indexes, cutMs, priceOf, options = {}) {
  if (isCupLeague(event?.tournament || event?.league || '')) return null;
  const minSample = Number.isFinite(Number(options.minSample)) ? Number(options.minSample) : SIMILAR_MIN_SAMPLE;
  const gapNeed = Number.isFinite(Number(options.ppgGap)) ? Number(options.ppgGap) : SIMILAR_PPG_GAP;
  const order = options.order || SIMILAR_ORDER;
  const cut = Number(cutMs) || kickMsOf(event);
  const homePack = similarGamesFor(indexes, event, event.homeId, event.awayId, cut, options);
  const awayPack = similarGamesFor(indexes, event, event.awayId, event.homeId, cut, options);
  const homeRec = homePack.record;
  const awayRec = awayPack.record;
  const enough = homeRec.played >= minSample && awayRec.played >= minSample;
  if (!enough) return null;
  const gap = homeRec.ppg != null && awayRec.ppg != null ? homeRec.ppg - awayRec.ppg : 0;
  const winSide = enough && Math.abs(gap) >= gapNeed - 1e-9 ? (gap > 0 ? 'home' : 'away') : '';
  const placed = higherPlacedSide(event);

  const tryWin = () => {
    if (!winSide) return '';
    return winMarket(event, winSide, priceOf, indexes, cut);
  };
  const tryGoals = () => goalsMarket(homeRec, awayRec, event, priceOf, options);
  const trySafety = () => {
    const side = placed || winSide;
    if (!side) return '';
    if (lastFiveFailed(indexes, side === 'home' ? event.homeId : event.awayId, cut)) return '';
    return safetyMarket(event, side, priceOf);
  };

  let market = '';
  let branch = '';
  const steps = order === 'goals-win-safety'
    ? [['goals', tryGoals], ['win', tryWin], ['safety', trySafety]]
    : order === 'win-safety'
      ? [['win', tryWin], ['safety', trySafety]]
      : [['win', tryWin], ['goals', tryGoals], ['safety', trySafety]];
  for (const [name, fn] of steps) {
    market = fn();
    if (market) {
      branch = name;
      break;
    }
  }
  if (!market) return null;

  const homeName = event.home || 'Home';
  const awayName = event.away || 'Away';
  const lastBit = homePack.usedLastSeason || awayPack.usedLastSeason ? ' Last season results were added to reach a sample of 4.' : '';
  let why = '';
  if (branch === 'win') {
    const leader = winSide === 'home' ? homeName : awayName;
    why = `${leader} has a ${Math.abs(gap).toFixed(2)} points-per-game lead against similar opponents, so the win is booked.`;
  } else if (market === 'over25') {
    why = `Both similar-opponent records average ${homeRec.avgGoals.toFixed(1)} and ${awayRec.avgGoals.toFixed(1)} total goals, so Over 2.5 is booked.`;
  } else if (market === 'btts') {
    why = `Both similar-opponent records had both teams scoring in at least ${Math.round(SIMILAR_BTTS_RATE * 100)}% of games, so GG is booked.`;
  } else if (market === 'under35') {
    why = `Both similar-opponent records average ${homeRec.avgGoals.toFixed(1)} and ${awayRec.avgGoals.toFixed(1)} total goals, so Under 3.5 is booked.`;
  } else {
    const leader = (placed || winSide) === 'home' ? homeName : awayName;
    why = `The similar-opponent points-per-game gap is not large enough for a win, so ${extraMarketLabel(market)} is booked for ${leader}, the higher-placed side.`;
  }

  const backed = market.startsWith('dnb-') || market.startsWith('dc-') || market === 'home' || market === 'away'
    ? (market.includes('away') || market === 'away' || market === 'dc-x2' ? 'away' : 'home')
    : undefined;

  return pickShape(event, market, {
    strategy: 'similar',
    confidence: branch === 'win' ? Math.min(0.85, 0.62 + Math.abs(gap) / 4) : branch === 'goals' ? 0.64 : 0.58,
    sample: Math.min(homeRec.played, awayRec.played),
    hits: branch === 'win' ? (winSide === 'home' ? homeRec.wins : awayRec.wins) : null,
    reason: `${formatRecord(homeName, homeRec)}. ${formatRecord(awayName, awayRec)}. ${why}${lastBit}`,
    nowinLeg: branch,
    backedSide: backed,
  });
}


/** Handicap balance (S27). SportyBet European handicap market 14: Home (1:0)
 * (specifier hcp=1:0, outcome 1711) and Away (0:1) (hcp=0:1, outcome 1713).
 * When both sit in 1.40–1.60 neither side is trusted to win by itself, so
 * the match is read as an open game for GG or Over 1.5. */
export const HCP_BALANCE_MIN = 1.4;
export const HCP_BALANCE_MAX = 1.6;
/** Home (1:0) pays when the home side wins or draws, the same bet as DC 1X;
 * SportyBet prices it about 0.02 higher. Used only when market 14 is missing. */
export const HCP_DC_OFFSET = 0.02;
export const HCP_LAST_N = 10;
export const HCP_MIN_SAMPLE = 6;
/** GG: each side scored in at least this share of its last 10. */
export const HCP_GG_SCORED = 0.6;
/** GG: the two sides’ both-teams-scored shares average at least this. */
export const HCP_GG_BTTS = 0.5;
/** Over 1.5: the two sides’ over-1.5 shares average at least this. */
export const HCP_O15_RATE = 0.7;
/** GG that qualifies but is priced outside its band falls back to Over 1.5. */
export const HCP_GG_FALLBACK = true;

function handicapPrices(event, priceOf) {
  const home = priceOn(event, 'hcp10-home', priceOf);
  const away = priceOn(event, 'hcp01-away', priceOf);
  if (home > 1 && away > 1) return { home, away, source: 'handicap' };
  const dc1x = priceOn(event, 'dc-1x', priceOf);
  const dcx2 = priceOn(event, 'dc-x2', priceOf);
  if (dc1x > 1 && dcx2 > 1) {
    return {
      home: Math.round((dc1x + HCP_DC_OFFSET) * 100) / 100,
      away: Math.round((dcx2 + HCP_DC_OFFSET) * 100) / 100,
      source: 'dc',
    };
  }
  return null;
}

export function scoringProfile(rows, teamId, n = HCP_LAST_N) {
  const sample = lastN(rows || [], n);
  let played = 0;
  let scored = 0;
  let conceded = 0;
  let btts = 0;
  let over15 = 0;
  let goals = 0;
  for (const row of sample) {
    const home = teamIsHome(row, teamId);
    const gf = home ? row.ftHome : row.ftAway;
    const ga = home ? row.ftAway : row.ftHome;
    if (!Number.isFinite(gf) || !Number.isFinite(ga)) continue;
    played += 1;
    if (gf > 0) scored += 1;
    if (ga > 0) conceded += 1;
    if (gf > 0 && ga > 0) btts += 1;
    if (gf + ga >= 2) over15 += 1;
    goals += gf + ga;
  }
  return {
    played,
    scoredRate: played ? scored / played : null,
    concededRate: played ? conceded / played : null,
    bttsRate: played ? btts / played : null,
    over15Rate: played ? over15 / played : null,
    avgGoals: played ? goals / played : null,
  };
}

function inBand(market, odds) {
  return odds > 1 && priceInRange(market, odds, null);
}

function pctText(value) {
  return `${Math.round((value || 0) * 100)}%`;
}

export function pickHandicapBalance(event, indexes, cutMs, priceOf, options = {}) {
  const min = options.min ?? HCP_BALANCE_MIN;
  const max = options.max ?? HCP_BALANCE_MAX;
  const n = options.lastN ?? HCP_LAST_N;
  const minSample = options.minSample ?? HCP_MIN_SAMPLE;
  const ggScored = options.ggScored ?? HCP_GG_SCORED;
  const ggBtts = options.ggBtts ?? HCP_GG_BTTS;
  const o15Rate = options.o15Rate ?? HCP_O15_RATE;
  const fallback = options.ggFallback ?? HCP_GG_FALLBACK;
  const hcp = handicapPrices(event, priceOf);
  if (!hcp) return null;
  if (hcp.home < min - 1e-9 || hcp.home > max + 1e-9 || hcp.away < min - 1e-9 || hcp.away > max + 1e-9) return null;
  const homeName = event.home || 'Home';
  const awayName = event.away || 'Away';
  const home = scoringProfile(teamRows(indexes, event.homeId, cutMs), event.homeId, n);
  const away = scoringProfile(teamRows(indexes, event.awayId, cutMs), event.awayId, n);
  if (home.played < minSample || away.played < minSample) return null;
  const btts = (home.bttsRate + away.bttsRate) / 2;
  const o15 = (home.over15Rate + away.over15Rate) / 2;
  const ggPrice = priceOn(event, 'btts', priceOf);
  const o15Price = priceOn(event, 'over15', priceOf);
  const ggFits = home.scoredRate >= ggScored - 1e-9 && away.scoredRate >= ggScored - 1e-9 && btts >= ggBtts - 1e-9;
  const o15Fits = o15 >= o15Rate - 1e-9;
  let market = '';
  let branch = '';
  let why = '';
  if (ggFits && inBand('btts', ggPrice)) {
    market = 'btts';
    branch = 'gg';
    why = `Both sides score often (${homeName} ${pctText(home.scoredRate)}, ${awayName} ${pctText(away.scoredRate)} of their last ${n}) and both teams scored in ${pctText(btts)} of their games, so GG is booked.`;
  } else if ((o15Fits || (fallback && ggFits)) && inBand('over15', o15Price)) {
    market = 'over15';
    branch = ggFits ? 'gg-o15' : 'o15';
    why = ggFits
      ? `Both sides score often, but GG is priced outside 1.18–1.45${ggPrice > 1 ? ` (${ggPrice.toFixed(2)})` : ''}, so Over 1.5 is booked.`
      : `One side’s scoring is weaker (${homeName} ${pctText(home.scoredRate)}, ${awayName} ${pctText(away.scoredRate)}), but ${pctText(o15)} of their games had 2+ goals, so Over 1.5 is booked.`;
  }
  if (!market) return null;
  const source = hcp.source === 'handicap'
    ? `Handicap ${homeName} (1:0) ${hcp.home.toFixed(2)} and ${awayName} (0:1) ${hcp.away.toFixed(2)} are both within 1.40–1.60.`
    : `Handicap (1:0) / (0:1), read from the matching double-chance prices, are ${hcp.home.toFixed(2)} and ${hcp.away.toFixed(2)}, both within 1.40–1.60.`;
  return pickShape(event, market, {
    strategy: 'handicap',
    confidence: branch === 'gg' ? 0.7 : 0.74,
    sample: Math.min(home.played, away.played),
    reason: `${source} ${why}`,
    nowinLeg: branch,
  });
}


/**
 * Turn a NerdyTips tip into the market that is actually booked.
 * A home win, away win, DC 1X or DC X2 is booked as the matching SportyBet 1UP
 * market, and only when that 1UP price is under 1.31 (DC 1UP also stays inside
 * 1.20–1.30). Every other tip has to sit in the standing odds band. The backed
 * side must not have lost 3 or more of its last 5. DC still has to back the
 * side higher on the table.
 */
export function bookNtSelection(event, tipMarket, priceOf, indexes = null) {
  const excluded = excludedCountryReason(event);
  if (excluded) return { ok: false, reason: excluded };
  const market = String(tipMarket || '');
  if (!market || isDc12(market) || market === 'draw') return { ok: false, reason: 'not a bookable market' };
  const side = sideAllowed(market, event?.hpos, event?.apos);
  if (!side.keep) return { ok: false, reason: side.reason || 'weaker side' };
  const meta = {
    league: event?.tournament || event?.league || '',
    tournament: event?.tournament || event?.league || '',
    tableSource: event?.tableSource || '',
  };
  const dc = dcStandingsVerdict(market, event?.hpos, event?.apos, meta);
  if (dc.drop) return { ok: false, reason: dc.reason };
  const standing = standingsVerdict(event);
  if (standing.drop) return { ok: false, reason: standing.reason };
  const mapped = ONE_UP_FROM[market];
  let booked = market;
  let odds = priceOn(event, market, priceOf);
  if (mapped) {
    odds = priceOn(event, mapped, priceOf);
    if (!(odds > 1)) return { ok: false, reason: 'no SportyBet 1UP price' };
    if (!oneUpPriceOk(mapped, odds)) return { ok: false, reason: `1UP price ${Number(odds).toFixed(2)} is outside ${oneUpBandText(mapped)}` };
    booked = mapped;
    const dcUp = dcStandingsVerdict(booked, event?.hpos, event?.apos, meta);
    if (dcUp.drop) return { ok: false, reason: dcUp.reason };
  } else if (!strictInRange(booked, odds)) {
    return { ok: false, reason: rangeReason(booked, odds) };
  }
  const lose = loseMarketVerdict({ ...event, market: booked });
  if (lose.applies && lose.drop) return { ok: false, reason: lose.reason };
  const backed = marketBackedSide(booked);
  if (backed) {
    const teamId = backed === 'home' ? event?.homeId : event?.awayId;
    const name = backed === 'home' ? event?.home : event?.away;
    const rows = indexes?.byTeam?.get?.(uidKey(teamId)) || [];
    const verdict = lostTooMany(rows, teamId, kickMsOf(event), event?.eventId);
    if (verdict.drop) {
      const reason = verdict.missing
        ? `${name || 'The backed team'} last-5 form was not verified`
        : `${name || 'The backed team'} lost ${verdict.losses} of their last 5`;
      return { ok: false, reason };
    }
  }
  return { ok: true, market: booked, odds, tipMarket: market };
}

function stampNtPick(pick, booked) {
  pick.market = booked.market;
  pick.grade = booked.market;
  pick.label = extraMarketLabel(booked.market);
  pick.odds = booked.odds;
  pick.ntMarket = booked.tipMarket;
  if (isOneUpMarket(booked.market)) pick.oddsCapExclusive = ONE_UP_MAX_EXCL;
  return pick;
}

/** One 1UP win or 1UP double chance per match, odds under 1.31, standing rules applied by the caller. */
export function pickOneUp(event, indexes, _cutMs, priceOf) {
  const meta = {
    league: event?.tournament || event?.league || '',
    tournament: event?.tournament || event?.league || '',
    tableSource: event?.tableSource || '',
  };
  const cut = kickMsOf(event);
  const candidates = [];
  for (const market of ['1up-home', '1up-away']) {
    const odds = priceOn(event, market, priceOf);
    if (!oneUpPriceOk(market, odds)) continue;
    const side = market.endsWith('away') ? 'away' : 'home';
    const teamId = side === 'home' ? event.homeId : event.awayId;
    const rows = indexes?.byTeam?.get?.(uidKey(teamId)) || [];
    if (lostTooMany(rows, teamId, cut, event.eventId).drop) continue;
    candidates.push({ market, odds, kind: 'win' });
  }
  for (const market of ['dc1up-1x', 'dc1up-x2']) {
    const odds = priceOn(event, market, priceOf);
    if (!oneUpPriceOk(market, odds)) continue;
    if (dcStandingsVerdict(market, event.hpos, event.apos, meta).drop) continue;
    const side = market.endsWith('x2') ? 'away' : 'home';
    const teamId = side === 'home' ? event.homeId : event.awayId;
    const rows = indexes?.byTeam?.get?.(uidKey(teamId)) || [];
    if (lostTooMany(rows, teamId, cut, event.eventId).drop) continue;
    candidates.push({ market, odds, kind: 'dc' });
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => (a.kind === b.kind ? a.odds - b.odds : a.kind === 'win' ? -1 : 1));
  const best = candidates[0];
  const pick = pickShape(event, best.market, {
    strategy: 'oneup',
    confidence: 0.7,
    reason: `${extraMarketLabel(best.market)} at ${best.odds.toFixed(2)}. 1UP pays early if the backed side leads by one goal; double chance 1UP otherwise settles on the full-time result.`,
  });
  pick.odds = best.odds;
  pick.oddsCapExclusive = ONE_UP_MAX_EXCL;
  return pick;
}

function pedigreePrice(event, priceOf) {
  return (market) => priceOn(event, market, priceOf);
}

/** One Table Pedigree leg per match. The caller has already applied the standing clash list and the senior-side filter. */
export function pickTablePedigree(event, _indexes, _cutMs, priceOf) {
  const decision = tablePedigreeDecision(event, pedigreePrice(event, priceOf));
  if (!decision.ok) return null;
  const pick = pickShape(event, decision.market, {
    strategy: TABLE_PEDIGREE_ID,
    confidence: 0.74,
    reason: decision.reason,
  });
  pick.odds = decision.odds;
  pick.hpos = decision.hpos;
  pick.apos = decision.apos;
  pick.hposS = decision.hposS;
  pick.aposS = decision.aposS;
  pick.tableN = decision.tableN;
  pick.gap = decision.gap;
  pick.gpH = decision.gpH;
  pick.gpA = decision.gpA;
  pick.tableSource = 'live';
  return pick;
}

/** One Venue Goals leg per match. The highest-priority line that fits is the only one returned. */
export function pickVenueGoals(event, indexes, cutMs, priceOf) {
  const decision = venueGoalsDecision(event, profileForEvent(event, indexes, cutMs), (market) => priceOn(event, market, priceOf));
  if (!decision.ok) return null;
  const pick = pickShape(event, decision.market, {
    strategy: VENUE_GOALS_ID,
    confidence: 0.7,
    reason: '',
  });
  pick.odds = decision.odds;
  pick.marketRank = decision.marketRank;
  pick.strictness = decision.strictness;
  if (decision.path) pick.path = decision.path;
  return pick;
}

/**
 * NerdyTips 50 (S28). Books NerdyTips' own best tip for the match, never another
 * market. A win or double chance is booked as 1UP. `options.nerdy.tips` maps
 * eventId to the prepared tip (server/nerdyTips.mjs).
 */
/**
 * NerdyTips codes follow every standing Betspapa rule, plus 1UP for wins and
 * double chance. The league index (server/ntScore.mjs) still ranks the tip.
 */
export function nerdyScoreOf(event, tip, price) {
  return scoreTip({ market: tip.market, confidence: tip.confidence, odds: price, league: tip.league || event.tournament || event.league, country: event.country });
}

/** League names the NerdyTips rules match on: NerdyTips' own name and the live fixture name. */
function ntRuleKey(event, tip, market) {
  const leagues = [tip?.league, event?.tournament, event?.league, tip?.ntLeague].map((name) => String(name || '').trim()).filter(Boolean);
  return {
    market,
    league: leagues[0] || '',
    leagues: [...new Set(leagues)],
    country: event?.country || '',
  };
}

/**
 * Owner rules of 14 Dec 2026 (server/ntRules.mjs) for one candidate leg: the hard exclusions (items 1-3) and the stricter
 * dc-x2 1.20-1.29 bar (item 4). Returns the reason, or '' when the leg may stay. 'confidence' is NerdyTips 0-10.
 */
export function ntOwnerRuleReason(event, tip, market, confidence, price) {
  const blocked = ntBlockedReason(ntRuleKey(event, tip, market));
  if (blocked) return blocked;
  const odds = Number(price);
  if (odds > 1.01 && market === 'dc-x2' && scoredMarket(market)) {
    const scored = nerdyScoreOf(event, { market, confidence, league: tip?.league }, odds);
    const strict = ntDcx2StrictReason({ market, price: odds, expected: scored?.p, confidence });
    if (strict) return strict;
  }
  const table = ntTableDecision(event, tip, market, confidence, odds > 1.01 ? odds : 0);
  if (table?.drop) return table.drop.reason;
  return '';
}

const NT_TABLE_DATA_DIR = () => process.env.ENGINE_DATA_DIR || joinPath(process.cwd(), 'data', 'engine');
const decisionSeen = new Set();
/** Records one decision per (event, market, rule, outcome) for the settle report (learn/nt-table-rules-decisions.jsonl). */
function recordTableDecision(event, market, price, confidence, expected, rule, outcome, pos) {
  const key = [event?.eventId, market, rule, outcome].join('|');
  if (decisionSeen.has(key)) return;
  decisionSeen.add(key);
  try {
    const dir = joinPath(NT_TABLE_DATA_DIR(), 'learn');
    mkdirDecision(dir, { recursive: true });
    appendDecision(joinPath(dir, 'nt-table-rules-decisions.jsonl'), JSON.stringify({ at: new Date().toISOString(), eventId: event?.eventId, match: `${event?.home || ''} v ${event?.away || ''}`.trim(), league: event?.tournament || event?.league || '', market, price: Number(price) || null, confidence: Number(confidence) || null, expected: Number.isFinite(Number(expected)) ? Number(expected) : null, rule, outcome, hpos: pos?.hpos ?? null, apos: pos?.apos ?? null, hposS: pos?.hposS ?? null, aposS: pos?.aposS ?? null, tableN: pos?.tableN ?? null }) + '\n');
  } catch { /* logging only */ }
}

/**
 * Table-position rules of 15 Dec 2026 (server/ntRules.mjs). Returns null when they do not apply to this match
 * (switch off, another day, no usable table, cup), else { pos, drop, boost }.
 */
export function ntTableDecision(event, tip, market, confidence, price, record = true) {
  const kick = kickMsOf(event);
  if (!event?.eventId || !ntTableRulesActive(kick)) return null;
  const pos = tablePositionsCached(NT_TABLE_DATA_DIR()).get(event.eventId);
  const league = event?.tournament || event?.league || tip?.league || '';
  let expected = null;
  if (Number(price) > 1.01 && (market === 'under35' || market === 'dc-1x' || market === 'dc-x2') && scoredMarket(market)) {
    expected = nerdyScoreOf(event, { market, confidence, league: tip?.league }, Number(price))?.p ?? null;
  }
  const drop = ntTableRuleDrop({ market, pos, league, expected, confidence, kickMs: kick });
  const boost = ntTableBoost({ market, pos, league, kickMs: kick });
  if (!record) return { pos, drop, boost };
  if (drop) recordTableDecision(event, market, price, confidence, expected, drop.rule, 'dropped', pos);
  else if (boost) recordTableDecision(event, market, price, confidence, expected, 'T2', 'boosted', pos);
  return { pos, drop, boost };
}

/**
 * The same owner rules for a leg that is already on a booked slip (leg.confidence is 0-1, leg.league / leg.country as stored).
 * Used only by the one-shot NerdyTips rules re-book (banker.mjs, ntReplan) to strip rule-violating legs from unstarted codes.
 */
export function ntLegRuleReason(leg) {
  if (!leg?.market) return '';
  // Booked legs are stored with kickMs and no kickoff string; without kickMs the 15 Dec table rules saw day 1970 and
  // never stripped a violating leg (15 Dec 2026: S47 kept Cray, Hanwell and Halesowen home tips).
  const event = { eventId: leg.eventId, home: leg.home, away: leg.away, kickoff: leg.kickoff, kickMs: Number.isFinite(leg.kickMs) ? leg.kickMs : undefined, tournament: leg.tournament || leg.league || '', league: leg.league || leg.tournament || '', country: leg.country || '' };
  if (event.kickMs === undefined) delete event.kickMs;
  return ntOwnerRuleReason(event, { league: leg.ntLeague || leg.league || '', leagues: [leg.ntLeague, leg.league, leg.tournament].filter(Boolean) }, leg.ntMarket || leg.market, Math.round(Number(leg.confidence) * 100) / 10, leg.odds);
}

/** Item 5 ranking boost for a leg (0 or ntRules NT_BOOST); added to the ranking score only, after every filter has passed. */
function ntBoostFor(event, tip, market) {
  const table = ntTableDecision(event, tip, market, tip?.confidence, 0, false);
  return ntBoost(ntRuleKey(event, tip, market)) + (table?.boost || 0);
}

export function nerdySkipReason(event, tip, priceOf, now = 0, indexes = null) {
  if (!tip) return 'no NerdyTips tip';
  const market = tip.market;
  if (!market) return 'NerdyTips tip is not a bookable market';
  const kick = kickMsOf(event);
  if (now && kick && kick <= now + NT_KICK_MARGIN_MS) return 'kicks off within 15 minutes';
  const price = priceOn(event, market, priceOf);
  const ownerRule = ntOwnerRuleReason(event, tip, market, tip.confidence, price > 1 ? price : 0);
  if (ownerRule) return ownerRule;
  const booked = bookNtSelection(event, market, priceOf, indexes);
  if (!booked.ok) return booked.reason;
  const scorePrice = price > 1 ? price : booked.odds;
  if (!scoredMarket(market)) return 'no history for this market';
  const scored = nerdyScoreOf(event, tip, scorePrice);
  if (!scored) return 'no history for this market';
  if (scored.p < SCORE_MIN - 1e-9) return `league index: expected hit rate ${Math.round(scored.p * 100)}% is under ${Math.round(SCORE_MIN * 100)}%`;
  return '';
}

export function pickNerdyTips(event, indexes, _cutMs, priceOf, options = {}) {
  const tip = options?.nerdy?.tips?.get?.(event.eventId);
  if (nerdySkipReason(event, tip, priceOf, options?.nerdy?.now || 0, indexes)) return null;
  const price = priceOn(event, tip.market, priceOf);
  const booked = bookNtSelection(event, tip.market, priceOf, indexes);
  const scored = nerdyScoreOf(event, tip, price > 1 ? price : booked.odds);
  const basis = scored.level === 'league' ? `${event.country ? `${event.country} ` : ''}${tip.league || event.tournament || ''} (${scored.sample} past tips)` : 'this market overall';
  const pick = pickShape(event, tip.market, {
    strategy: 'nerdytips',
    confidence: Math.max(0, Math.min(1, Number(tip.confidence) / 10)),
    reason: `NerdyTips best tip “${tip.tip}”, confidence ${tip.confidence}/10. History index: ${Math.round(scored.p * 100)}% expected hit rate, from ${basis}. Booked as ${extraMarketLabel(booked.market)}.`,
  });
  stampNtPick(pick, booked);
  pick.score = Math.min(1, scored.p + ntBoostFor(event, tip, tip.market));
  pick.roiPrior = scored.roi;
  return pick;
}

/**
 * Ascending (S31), Descending (S32) and Confidence (S33): the day's NerdyTips tips, one per match.
 * Standing odds bands apply. A win or double chance is booked as 1UP under 1.31.
 * Ascending takes the lowest booked prices, Descending the highest, Confidence the highest NerdyTips confidence.
 */
export const NT_CAPPED_STRATEGIES = ['nerdyasc', 'nerdydesc', 'nerdyconf'];
export const NT_FAMILY = ['nerdytips', ...NT_CAPPED_STRATEGIES, NT_BEST_STRATEGY, ...NT_MARKET_IDS];
export const NT_CAPPED_MAX_ODDS = 1.45;

export function nerdyCappedSkipReason(event, tip, priceOf, now = 0, indexes = null) {
  if (!tip) return 'no NerdyTips tip';
  if (!tip.market) return 'NerdyTips tip is not a bookable market';
  const kick = kickMsOf(event);
  if (now && kick && kick <= now + NT_KICK_MARGIN_MS) return 'kicks off within 15 minutes';
  const price = priceOn(event, tip.market, priceOf);
  const ownerRule = ntOwnerRuleReason(event, tip, tip.market, tip.confidence, price > 1 ? price : 0);
  if (ownerRule) return ownerRule;
  const booked = bookNtSelection(event, tip.market, priceOf, indexes);
  return booked.ok ? '' : booked.reason;
}

function pickNerdyCapped(strategy) {
  return (event, indexes, _cutMs, priceOf, options = {}) => {
    const tip = options?.nerdy?.tips?.get?.(event.eventId);
    if (nerdyCappedSkipReason(event, tip, priceOf, options?.nerdy?.now || 0, indexes)) return null;
    const booked = bookNtSelection(event, tip.market, priceOf, indexes);
    const how = strategy === 'nerdyasc' ? 'ranked by price, lowest first' : strategy === 'nerdydesc' ? 'ranked by price, highest first' : 'ranked by NerdyTips confidence, lower price on ties';
    const pick = pickShape(event, booked.market, {
      strategy,
      confidence: Math.max(0, Math.min(1, Number(tip.confidence) / 10)),
      reason: `NerdyTips best tip “${tip.tip}”, confidence ${tip.confidence}/10, ${how}. Booked as ${extraMarketLabel(booked.market)}.`,
    });
    stampNtPick(pick, booked);
    return pick;
  };
}


/**
 * The tip a match gives S37 and S38-S52: NerdyTips' best tip, unless Betspapa's global rules rule it out, in which case the
 * next best tip for the match is used. Ruled out: Double chance 12 (never picked), and a team-to-score, Draw no bet or
 * Double chance 1X/X2 tip that backs the side lower on the league table (or when the table is unknown). The next best tip
 * is read from the other All Matches columns (1X2, Total Goals, BTTS) by NerdyTips trust. A match whose best tip is not a
 * bookable market at all stays out, as everywhere in the family.
 */
function ntTipAllowed(event, market, tip = null, confidence = 0, priceOf = null) {
  if (!market || isDc12(market) || market === 'draw' || !sideAllowed(market, event.hpos, event.apos).keep) return false;
  // Owner rules of 14 Dec 2026 (server/ntRules.mjs): a ruled-out best tip falls to the next best tip, like the rules above.
  const price = typeof priceOf === 'function' ? priceOn(event, market, priceOf) : 0;
  return !ntOwnerRuleReason(event, tip, market, confidence, price);
}

export function nerdyUsableTip(event, tip, priceOf = null, indexes = null) {
  if (!tip || !tip.market) return null;
  const take = (market, confidence, pickText, nextBest) => {
    if (!ntTipAllowed(event, market, tip, confidence, priceOf)) return null;
    const booked = bookNtSelection(event, market, priceOf, indexes);
    if (!booked.ok) return null;
    return {
      ...tip,
      market,
      tip: pickText || market,
      confidence: Number(confidence),
      nextBest: Boolean(nextBest),
      bookedMarket: booked.market,
      bookedOdds: booked.odds,
    };
  };
  const first = take(tip.market, tip.confidence, tip.tip, false);
  if (first) return first;
  const others = Object.values(tip.cols || {})
    .filter((col) => col?.market && col.market !== tip.market)
    .sort((a, b) => Number(b.trust) - Number(a.trust));
  for (const col of others) {
    const next = take(col.market, col.trust, col.pick, true);
    if (next) return next;
  }
  return null;
}

function nerdyUnusableWhy(event, tip, priceOf = null, indexes = null) {
  if (!tip?.market) return 'NerdyTips tip is not a bookable market';
  const blocked = ntBlockedReason(ntRuleKey(event, tip, tip.market));
  if (blocked) return blocked + ' and no other tip is usable';
  if (isDc12(tip.market)) return 'best tip is Double chance 12 and no other tip is usable';
  const side = sideAllowed(tip.market, event.hpos, event.apos);
  if (!side.keep) return `best tip backs the weaker side (${side.reason}) and no other tip is usable`;
  const booked = bookNtSelection(event, tip.market, priceOf, indexes);
  return booked.ok ? 'no usable tip' : `${booked.reason}, and no other tip is usable`;
}

/** League-index rating of a tip (expected hit rate), or 0 when its market has no history. Used to rank, never to filter. */
function nerdyRating(event, tip, price) {
  if (!scoredMarket(tip.market)) return { p: 0, roi: 0 };
  const scored = nerdyScoreOf(event, tip, price);
  return scored ? { p: scored.p, roi: scored.roi } : { p: 0, roi: 0 };
}

export function nerdyBestSkipReason(event, rawTip, priceOf, now = 0, indexes = null) {
  if (!rawTip) return 'no NerdyTips tip';
  const tip = nerdyUsableTip(event, rawTip, priceOf, indexes);
  if (!tip) return nerdyUnusableWhy(event, rawTip, priceOf, indexes);
  const kick = kickMsOf(event);
  if (now && kick && kick <= now + NT_KICK_MARGIN_MS) return 'kicks off within 15 minutes';
  return '';
}

function pickNerdyBest(event, indexes, _cutMs, priceOf, options = {}) {
  const raw = options?.nerdy?.tips?.get?.(event.eventId);
  if (nerdyBestSkipReason(event, raw, priceOf, options?.nerdy?.now || 0, indexes)) return null;
  const tip = nerdyUsableTip(event, raw, priceOf, indexes);
  const price = priceOn(event, tip.market, priceOf);
  const rating = nerdyRating(event, tip, price > 1 ? price : tip.bookedOdds);
  const booked = { market: tip.bookedMarket, odds: tip.bookedOdds, tipMarket: tip.market };
  const pick = pickShape(event, booked.market, {
    strategy: NT_BEST_STRATEGY,
    confidence: Math.max(0, Math.min(1, Number(tip.confidence) / 10)),
    reason: `NerdyTips ${tip.nextBest ? 'next best tip' : 'best tip'} “${tip.tip}”, confidence ${tip.confidence}/10${rating.p ? `, league-index rating ${Math.round(rating.p * 100)}%` : ''}. Booked as ${extraMarketLabel(booked.market)}, then listed from the lowest to the highest odds.`,
  });
  stampNtPick(pick, booked);
  pick.score = rating.p ? Math.min(1, rating.p + ntBoostFor(event, tip, tip.market)) : 0;
  pick.roiPrior = rating.roi;
  return pick;
}

export function nerdyMarketSkipReason(strategy, event, rawTip, priceOf, now = 0, indexes = null) {
  if (!rawTip) return 'no NerdyTips tip';
  const group = NT_MARKET_BY_ID.get(strategy);
  const tip = nerdyUsableTip(event, rawTip, priceOf, indexes);
  if (!tip) return nerdyUnusableWhy(event, rawTip, priceOf, indexes);
  if (!group.markets.includes(tip.market)) return 'another market';
  const kick = kickMsOf(event);
  if (now && kick && kick <= now + NT_KICK_MARGIN_MS) return 'kicks off within 15 minutes';
  return '';
}

function pickNerdyMarket(strategy) {
  return (event, indexes, _cutMs, priceOf, options = {}) => {
    const raw = options?.nerdy?.tips?.get?.(event.eventId);
    if (nerdyMarketSkipReason(strategy, event, raw, priceOf, options?.nerdy?.now || 0, indexes)) return null;
    const tip = nerdyUsableTip(event, raw, priceOf, indexes);
    const price = priceOn(event, tip.market, priceOf);
    const rating = nerdyRating(event, tip, price > 1 ? price : tip.bookedOdds);
    const booked = { market: tip.bookedMarket, odds: tip.bookedOdds, tipMarket: tip.market };
    const pick = pickShape(event, booked.market, {
      strategy,
      confidence: Math.max(0, Math.min(1, Number(tip.confidence) / 10)),
      reason: `NerdyTips ${tip.nextBest ? 'next best tip' : 'best tip'} “${tip.tip}”, confidence ${tip.confidence}/10${rating.p ? `, league-index rating ${Math.round(rating.p * 100)}%` : ''}. Booked as ${extraMarketLabel(booked.market)}.`,
    });
    stampNtPick(pick, booked);
    pick.score = rating.p ? Math.min(1, rating.p + ntBoostFor(event, tip, tip.market)) : 0;
    pick.roiPrior = rating.roi;
    return pick;
  };
}

/** Why a NerdyTips match is not on this family code (S31-S33, S37, S38-S52), for the "skipped" list and the empty reason. */
function ntFamilySkipReason(strategy, event, tip, priceOf, now, indexes) {
  if (strategy === 'nerdytips') return nerdySkipReason(event, tip, priceOf, now, indexes);
  if (strategy === NT_BEST_STRATEGY) return nerdyBestSkipReason(event, tip, priceOf, now, indexes);
  if (isNtMarketStrategy(strategy)) return nerdyMarketSkipReason(strategy, event, tip, priceOf, now, indexes);
  return nerdyCappedSkipReason(event, tip, priceOf, now, indexes);
}

/**
 * NerdyTips Combos (S34): the All Matches filters (market column x sort x order) rebuilt from the per-column tips of each
 * row (1X2, Total Goals, BTTS, Best Tip), every leg priced 1.45 or less on SportyBet Ghana, one leg per match, 50 legs at
 * most. Picked from the history study: trust-ranked columns hit best; odds-ranked ones are the owner's descending / ascending idea.
 */
export const NT_COMBO_STRATEGY = 'nerdycombo';
export const NT_COMBOS = [
  { key: 'goals-trust', col: 'goals', sort: 'trust', label: 'Total goals · trust, highest first' },
  { key: 'goals-asc', col: 'goals', sort: 'asc', label: 'Total goals · odds, lowest first' },
  { key: 'goals-desc', col: 'goals', sort: 'desc', label: 'Total goals · odds, highest first' },
  { key: 'btts-trust', col: 'btts', sort: 'trust', label: 'Both teams to score · trust, highest first' },
  { key: '1x2-trust', col: 'pickscore', sort: 'trust', label: '1X2 · trust, highest first' },
  { key: '1x2-asc', col: 'pickscore', sort: 'asc', label: '1X2 · odds, lowest first' },
  { key: 'dc-trust', col: 'besttip', sort: 'trust', markets: ['dc-1x', 'dc-x2'], label: 'Double chance · trust, highest first' },
];

export function nerdyComboPicks(events, indexes, { now = 0, priceOf, nerdy } = {}) {
  const board = attachTables((events || []).map(withEventId), indexes.tables);
  const clash = excludeTableClashes(board);
  const out = [];
  const skipped = [];
  for (const event of clash.events) {
    if (eligibleEvent(event, 'nerdytips', { now })) continue;
    const tip = nerdy?.tips?.get?.(event.eventId);
    if (!tip) continue;
    const kick = kickMsOf(event);
    if (now && kick && kick <= now + NT_KICK_MARGIN_MS) continue;
    for (const combo of NT_COMBOS) {
      const col = combo.col === 'besttip' ? { market: tip.market, trust: Number(tip.confidence), pick: tip.tip } : tip.cols?.[combo.col];
      const market = col?.market;
      if (!market || (combo.markets && !combo.markets.includes(market))) continue;
      const price = priceOn(event, market, priceOf);
      if (ntOwnerRuleReason(event, tip, market, Number(col.trust), price > 1 ? price : 0)) continue;
      const booked = bookNtSelection(event, market, priceOf, indexes);
      if (!booked.ok) continue;
      const pick = pickShape(event, booked.market, {
        strategy: NT_COMBO_STRATEGY,
        confidence: Math.max(0, Math.min(1, Number(col.trust) / 10)),
        reason: `NerdyTips ${combo.label}: ${col.pick} (trust ${col.trust}/10). Booked as ${extraMarketLabel(booked.market)}.`,
      });
      stampNtPick(pick, booked);
      pick.combo = combo.key;
      out.push(pick);
    }
  }
  return { picks: out, skipped, dropped: clash.dropped };
}

const PICKERS = {
  nerdyasc: pickNerdyCapped('nerdyasc'),
  nerdydesc: pickNerdyCapped('nerdydesc'),
  nerdyconf: pickNerdyCapped('nerdyconf'),
  [NT_BEST_STRATEGY]: pickNerdyBest,
  ...Object.fromEntries(NT_MARKET_IDS.map((id) => [id, pickNerdyMarket(id)])),
  fortress: pickFortress,
  lategoals: pickLateGoals,
  sleepers: pickSleepers,
  dnb: pickDnb,
  bounce: pickBounce,
  congestion: pickCongestion,
  movers: pickMovers,
  h2h: pickH2H,
  youth: pickYouth,
  nowin: pickNoWin,
  totalgoals: pickTotalGoals,
  under25: pickUnder25,
  perfect: pickPerfectRecord,
  home2plus: pickHomeWinOr2Plus,
  similar: pickSimilarOpponents,
  handicap: pickHandicapBalance,
  nerdytips: pickNerdyTips,
  oneup: pickOneUp,
  [TABLE_PEDIGREE_ID]: pickTablePedigree,
  [VENUE_GOALS_ID]: pickVenueGoals,
};

export function eligibleEvent(event, strategy, { now = 0 } = {}) {
  const excluded = excludedCountryReason(event);
  if (excluded) return excluded;
  const kick = kickMsOf(event);
  if (!kick) return 'no kick-off';
  if (now && kick < now) return 'already kicked off';
  if (!/^sr:match:\d+$/.test(String(event.eventId || (Number.isFinite(event.matchId) ? `sr:match:${event.matchId}` : '')))) {
    return 'no sportradar id';
  }
  if (isJunk(event)) return 'virtual / SRL';
  if (strategy === 'youth') {
    if (!isWomenOrYouth(event)) return 'not a women’s or youth match';
    return '';
  }
  if (!isSenior(event.country, event.tournament || event.league, event.home, event.away)) {
    return 'youth / reserve / women / SRL';
  }
  return '';
}

function withEventId(event) {
  if (event.eventId) return event;
  if (Number.isFinite(event.matchId)) return { ...event, eventId: `sr:match:${event.matchId}` };
  return event;
}

/**
 * Pick one strategy against a board. Tables are reconstructed from earlier
 * results and the standing rule is applied. `requireOdds` is reserved for
 * live booking (SportyBet prices); the backtest can leave it off.
 */
export function pickStrategy(strategy, events, indexes, { now = 0, requireOdds = false, priceOf, keepSkipped = true, snapshots = [], nerdy = null } = {}) {
  if (strategy === 'safety') {
    return { picks: [], skipped: [], dropped: [], missing: [], notes: ['Safety slip is built from the other strategies’ 90%+ legs.'] };
  }
  if (SURE_STRATEGIES.includes(strategy)) {
    return { picks: [], skipped: [], dropped: [], missing: [], notes: ['80% Sure and 100-odds Sure are picked by server/sureStrategies.mjs.'] };
  }
  const board = attachTables((events || []).map(withEventId), indexes.tables);
  const clash = excludeTableClashes(board);
  const picks = [];
  const skipped = [];
  const picker = PICKERS[strategy];
  if (!picker) return { picks, skipped, dropped: clash.dropped, missing: clash.missing, notes: [`Unknown strategy ${strategy}`] };
  for (const event of clash.events) {
    const why = eligibleEvent(event, strategy, { now });
    if (why) {
      if (keepSkipped) skipped.push({ event, reason: why });
      continue;
    }
    const cut = kickMsOf(event);
    const pick = strategy === 'movers'
      ? pickMovers(event, indexes, cut, priceOf, snapshots)
      : NT_FAMILY.includes(strategy)
        ? (strategy === 'nerdytips' ? pickNerdyTips : picker)(event, indexes, cut, priceOf, { nerdy: { ...(nerdy || {}), now } })
        : picker(event, indexes, cut, priceOf);
    if (NT_FAMILY.includes(strategy) && !pick) {
      const why = ntFamilySkipReason(strategy, event, nerdy?.tips?.get?.(event.eventId), priceOf, now, indexes);
      if (keepSkipped) skipped.push({ event, reason: why || 'did not fit' });
      continue;
    }
    if (strategy === 'movers' && !pick) {
      if (keepSkipped) {
        const first = firstSnapshotOdds(snapshots, event.eventId);
        skipped.push({ event, reason: first ? 'no 10%+ SportyBet odds drop' : 'no first snapshot' });
      }
      continue;
    }
    if (!pick) {
      if (keepSkipped) {
        const why = strategy === TABLE_PEDIGREE_ID ? tablePedigreeSkipReason(event, pedigreePrice(event, priceOf)) : '';
        if (why === LEAGUE_HOLD) continue;
        if (strategy === VENUE_GOALS_ID) {
          const skip = venueGoalsSkip(event, indexes, cut, priceOf);
          if (!skip.public && !skip.detail) continue;
          skipped.push({ event, reason: skip.public || 'did not fit', detail: skip.detail || '' });
        } else skipped.push({ event, reason: why || 'did not fit' });
      }
      continue;
    }
    if (typeof priceOf === 'function') pick.odds = priceOf(event, pick.market) || 0;
    if (requireOdds && !(pick.odds > 1)) {
      if (keepSkipped) skipped.push({ event, reason: 'no SportyBet Ghana price' });
      continue;
    }
    if (requireOdds && pick.odds < EXTRA_MIN_ODDS - 1e-9) {
      if (keepSkipped) skipped.push({ event, reason: `priced under ${EXTRA_MIN_ODDS}` });
      continue;
    }
    if (holdQualified({ ...event, market: pick.market }, pick.market)) continue;
    const lose = loseMarketVerdict({ ...event, market: pick.market, side: pick.side });
    if (lose.applies && lose.drop) {
      if (keepSkipped) skipped.push({ event, reason: lose.reason });
      continue;
    }
    picks.push(pick);
  }
  const order = {
    nerdytips: (a, b) => b.score - a.score || b.roiPrior - a.roiPrior || b.confidence - a.confidence,
    nerdyasc: (a, b) => a.odds - b.odds || b.confidence - a.confidence,
    nerdydesc: (a, b) => b.odds - a.odds || b.confidence - a.confidence,
    nerdyconf: (a, b) => b.confidence - a.confidence || a.odds - b.odds,
    // S37 and S38-S52 choose by league-index rating, then NerdyTips confidence, then the lower price.
    [NT_BEST_STRATEGY]: (a, b) => b.score - a.score || b.confidence - a.confidence || a.odds - b.odds,
    [VENUE_GOALS_ID]: (a, b) => a.marketRank - b.marketRank || b.strictness - a.strictness,
    ...Object.fromEntries(NT_MARKET_IDS.map((id) => [id, (a, b) => b.score - a.score || b.confidence - a.confidence || a.odds - b.odds])),
  }[strategy] || ((a, b) => b.confidence - a.confidence);
  picks.sort((a, b) => order(a, b) || a.kickMs - b.kickMs || String(a.eventId).localeCompare(String(b.eventId)));
  return {
    picks,
    skipped,
    dropped: clash.dropped,
    missing: clash.missing,
    notes: standingsNotes(clash, `${EXTRA_BY_ID.get(strategy)?.name || strategy} fixtures`),
  };
}

/** Daily top 10 legs at 90%+ confidence, one match per slip, no duplicate events. */
export function buildSafetySlip(picks, { minConfidence = SAFETY_MIN_CONF, size = SAFETY_SIZE, parents = SAFETY_PARENTS } = {}) {
  const seen = new Set();
  const chosen = [];
  const ranked = [...(picks || [])]
    .filter((row) => Number(row.confidence) >= minConfidence && parents.includes(row.strategy))
    .sort((a, b) => b.confidence - a.confidence || a.kickMs - b.kickMs || String(a.eventId).localeCompare(String(b.eventId)));
  for (const pick of ranked) {
    const eventId = String(pick.eventId || '');
    if (!eventId || seen.has(eventId)) continue;
    seen.add(eventId);
    chosen.push({
      ...pick,
      strategy: 'safety',
      source: pick.strategy,
      reason: `Safety slip: ${pick.reason}`,
    });
    if (chosen.length >= size) break;
  }
  return chosen;
}

export function pickAllStrategies(events, matchesOrIndexes, options = {}) {
  const indexes = matchesOrIndexes?.byTeam ? matchesOrIndexes : buildIndexes(matchesOrIndexes);
  const byStrategy = {};
  const combined = [];
  for (const row of EXTRA_STRATEGIES) {
    if (row.id === 'safety') continue;
    const result = pickStrategy(row.id, events, indexes, options);
    if (options.keepSkipped === false) result.skipped = [];
    byStrategy[row.id] = result;
    combined.push(...result.picks);
  }
  const safetyPicks = buildSafetySlip(combined);
  byStrategy.safety = {
    picks: safetyPicks,
    skipped: [],
    dropped: [],
    missing: [],
    notes: [`Safety slip takes the day’s top ${SAFETY_SIZE} legs at ${Math.round(SAFETY_MIN_CONF * 100)}%+ confidence, one match each.`],
  };
  return { indexes, byStrategy, combined, safety: safetyPicks };
}

export function extraLegKey(leg) {
  return `${leg?.eventId || ''}|${leg?.market || leg?.grade || ''}`;
}

export function freshExtraLegs(legs, bookedKeys) {
  const seen = bookedKeys instanceof Set ? bookedKeys : new Set(bookedKeys || []);
  const bookedEvents = new Set([...seen].map((key) => String(key).split('|')[0]).filter(Boolean));
  const used = new Set();
  return (Array.isArray(legs) ? legs : []).filter((leg) => {
    const id = leg?.eventId || '';
    if (seen.has(extraLegKey(leg)) || (id && (bookedEvents.has(id) || used.has(id)))) return false;
    if (id) used.add(id);
    return true;
  });
}

export function packExtraParts(legs, size = EXTRA_PART) {
  return packCleanParts(legs, Math.max(1, Number(size) || EXTRA_PART));
}

export function rulesForExtra(id) {
  const pack = 'Dailies only. Selections that SportyBet Ghana prices at 1.18 or more are packed into slips of at least 5 and at most 50 tips, with no match repeated on a slip. If fewer than 5 games qualify, no slip is published. A last slip is rebalanced so it never has fewer than 5 picks. An open slip with room and no kicked-off leg is rebooked when new tips arrive, instead of starting a tiny extra slip. SportyBet and Football.com only. A blacklisted team, competition, or market is left off this phone.';
  const standing = STANDING_RULE;
  const form = LAST_FIVE_RULE;
  const minSlip = MIN_SLIP_RULE;
  if (SURE_STRATEGIES.includes(id)) return sureRules(id);
  if (id === 'fortress') {
    return [
      standing,
      form,
      minSlip,
      'Fortress home: the home side has won at least 8 of its last 10 home games, and the visitor has won at most 2 of its last 10 away games. Both samples must be 10 games, counted only from matches that had already finished.',
      'The booked market is the home win when the home side has 9 or 10 home wins and the visitor has at most 1 away win; otherwise DC 1X.',
      pack,
    ];
  }
  if (id === 'lategoals') {
    return [
      standing,
      form,
      minSlip,
      'Late goals uses second-half scores (full time minus half time), not minute 60+, because stored history carries half-time and full-time only.',
      'The league’s 2nd half over 0.5 must have hit at least 80% over 30 earlier games, and both teams at least 70% in their last 10. If 2nd half over 1.5 also hits 80% in the league and both teams fit, that is the booked market instead.',
      pack,
    ];
  }
  if (id === 'sleepers') {
    return [
      standing,
      form,
      minSlip,
      'Defensive sleepers: the league’s under 3.5 has hit at least 80% over 30 earlier games, both teams’ last 10 also fit, and both have conceded at most 1.1 goals a game. Under 2.5 is booked when that line also hits the same bars.',
      'On 36 days of past results this hit 86.7% (13 of 15).',
      pack,
    ];
  }
  if (id === 'dnb') {
    return [
      standing,
      form,
      minSlip,
      'Draw no bet is used in leagues where a clear favourite often draws. The favourite is the higher team on the reconstructed table by 3 or more places, or, with no table, the side with at least 0.5 more points per game over its last 10.',
      'The league must show a favourite-draw rate of 28% or more, and the favourite’s DNB hit rate (excluding draws) must be at least 78% from 30 earlier favourite matches.',
      'On 36 days of past results this had 2 decided picks (1 won, 1 lost).',
      pack,
    ];
  }
  if (id === 'bounce') {
    return [
      standing,
      form,
      minSlip,
      'Bounce-back: a side in the top half of the reconstructed table, coming off a loss, against a side at least 3 places below. The booked market is the win at home when the gap is 5 or more places; otherwise that side to score.',
      'On 36 days of past results this hit 69.5% (299 of 430).',
      pack,
    ];
  }
  if (id === 'congestion') {
    return [
      standing,
      form,
      minSlip,
      'Fixture congestion: a side on its third game in 7 days. If only the away side is congested, the fresher home side is booked as DC 1X. If the home side is congested, or both are, the booked market is under 3.5.',
      'On 36 days of past results this hit 61.7% (325 of 527).',
      pack,
    ];
  }
  if (id === 'movers') {
    return [
      standing,
      form,
      minSlip,
      'Market movers books the SportyBet Ghana market whose price has dropped 10% or more from the first snapshot of the day, and is still 1.18 or more. The first snapshot is kept in the morning when one exists, otherwise the first later snapshot that day. There was no historical series to score before this went live.',
      pack,
    ];
  }
  if (id === 'nowin') {
    return [
      standing,
      form,
      minSlip,
      'No win: a side priced between 1.60 and 1.80 (inclusive) to score — team to score over 0.5 — is faded, and the opponent’s win is booked. If both sides sit in that band, the match is skipped for this leg.',
      'If over 2.5 is priced under 2.00 and the favourite’s 1X2 win is under 1.45, the favourite win is booked. If over 2.5 is under 2.00 and the favourite is 1.45 or longer, favourite draw no bet is booked. The favourite is the shorter 1X2 price. Equal prices are skipped.',
      'A match is booked only once, in that order (fade first, then the short favourite win, then favourite DNB). SportyBet Ghana prices are required, and the booked market must be 1.18 or more.',
      'On SportyBet prices from 28–30 Nov 2026 this hit 70.6% (127 of 180 decided): the fade 71.9% (23 of 32), the short favourite win 72.4% (21 of 29), and favourite DNB 69.7% (83 of 119). Opponent DC and DNB were also tested on the fade; most of those prices sat under 1.18, so the opponent win is the booked market.',
      pack,
    ];
  }
  if (id === 'totalgoals') {
    return [
      standing,
      form,
      minSlip,
      'Total goals books Over 2.5 when one team scored 3 or more in at least 3 of its last 5 games at this venue, and the other team conceded 3 or more in at least 3 of its last 5 games at this venue. Either pairing can qualify (home scores and away concedes, or away scores and home concedes).',
      'The booked market must be priced at 1.18 or more on SportyBet Ghana.',
      'On SportyBet prices from 28–30 Nov 2026 this hit 75.0% (3 of 4 decided), with 2 still open. The sample is small because the 3+ / 3-of-5 venue cut is tight. A looser “goals involving” cut (both teams’ last 5 venue games often had 3+ total goals) had 113 decided picks but only 56.6%, so the exact rule is the one that ships.',
      pack,
    ];
  }
  if (id === 'under25') {
    return [
      standing,
      form,
      minSlip,
      'Under 2.5 filter uses an Under 2.5 price as a selector only. It never books Under 2.5.',
      'If a side’s team Under 2.5 is priced under 2.00 and the other side’s is not (or is longer), that side’s win is booked when the win sits in the shared win band (1.20–1.45). Otherwise, when the match Under 2.5 is under 2.00, match Over 2.5 is booked when that price is in the same band.',
      'On SportyBet prices from 28 Nov–1 Dec 2026 this hit 50.0% (28 of 56 decided), average odds 1.40: the team win 2 of 5, and Over 2.5 26 of 51 (51.0%). A form-only filter was also tested and hit 55.8% (29 of 52), but Joe’s wording points to a short Under 2.5 price, so that is the cut that ships. The priced window is short, and the rate is under the usual 74% line, so it is evaluated day by day.',
      pack,
    ];
  }
  if (id === 'home2plus') {
    return [
      standing,
      form,
      minSlip,
      'Home win or 2+ looks at the home side’s team total Under 2.5 (SportyBet market 19, specifier total=2.5). That price must be 1.32 or more, so the home side is not strongly expected to score 3 or more.',
      'If the away side’s price to score (team-to-score Over 0.5) is over 1.70, the Home 2UP win is booked (market 60100). If 2UP is not offered or is priced under 1.18, the Home win is booked instead.',
      'If the away side’s price to score is under 1.30, match Over 2.5 is booked.',
      'Any other priced case books Home 2+ — the home side’s team Over 1.5 goals.',
      'The booked market must be priced at 1.18 or more on SportyBet Ghana. Codes are packed in clean 50-tip slips, and a match never appears twice on one slip.',
      'On SportyBet prices from 28–30 Nov 2026 this hit 61.8% (42 of 68 decided): (a) 2UP / win fallback 75.0% (9 of 12), (b) Over 2.5 90.0% (9 of 10), (c) Home 2+ 52.2% (24 of 46). Applying the same branches to the stronger team, home or away, was only 57.0% (57 of 100). 2UP itself had no archived prices, so branch (a) was priced and settled as a full-time win. The priced window is short, and the combined rate is below the usual 74% line.',
    ];
  }
  const ntOnly = 'Every standing rule applies: no top-5 v top-5 or bottom-3 v bottom-3, a domestic league match with no official league table is left off, the backed team has not lost 3 or more of its last 5 and missing last-5 form drops the leg, double chance backs the side higher on an official table, and the booked price sits in the standing odds band (1UP and 2UP at most 1.45, nothing above 1.50). A home win, away win or double chance is booked as SportyBet 1UP (market 60200 for a win, market 60110 for double chance) and only when that 1UP price is under 1.31. Double chance 1UP also stays inside 1.20–1.30. Double chance 12 is never booked. One leg per match, youth, reserve and women’s sides left out.';
  const ntNew = ntOnly;
  if (id === 'nerdytips') {
    return [
      ntOnly,
      minSlip,
      'NerdyTips 50 books NerdyTips’ own best tip for each match and nothing else. Tips are read from the owner’s NerdyTips subscriber account. Every tip is scored with a league index built from 163,734 settled NerdyTips tips (Jan 2024 to 3 Dec 2026, NerdyTips listed prices): the hit rate of its market at its confidence and odds band, adjusted by how that league has done with that market. Shrinkage toward the market rate stops thin leagues from over-ruling.',
      `Tips at ${Math.round(SCORE_MIN * 100)}% expected hit rate or better are ranked by that rate (then the history ROI of the market and odds band) and the top ${NT_MAX_LEGS} are booked. If fewer pass, only those are booked.`,
      'Validated on 2026 with a model fitted on 2024–25 only: the top 50 by league score hit 74.5% of legs against 70.9% for the top 50 by NerdyTips confidence. A 50-leg slip still almost never wins (0.745 to the 50th power), so this is a high-variance code.',
      `Up to ${NT_MAX_LEGS} legs a day. The next day’s list is read from 21:00 GMT and the code is refreshed through the day: a withdrawn leg or one with no price is rebooked before the first kick-off.`,
      pack,
    ];
  }
  if (id === 'nerdytreble') {
    return [
      ntOnly,
      'Treble is the one Codes slip with fewer than 5 picks: it is exactly 3 legs, by design (a 3-leg accumulator), and is never padded.',
      'It takes the 3 best-scored tips of the NerdyTips 50 league index (expected hit rate for the league, market, confidence and odds band). With fewer than 3 qualifying tips nothing is published.',
      'On 2026 history the top 3 by NerdyTips confidence hit 78.1% of legs; the league-score top 3 hit 77.5%. A 3-leg slip wins about half the days it fills.',
      'The code is read back, refreshed through the day until the first game kicks off, and graded every day.',
    ];
  }
  if (id === 'nerdyladder') {
    return [
      ntOnly,
      minSlip,
      `NerdyTips Ladder books the same tips as NerdyTips 50, ranked the same way (league-index expected hit rate, then ROI), as nested codes: the top ${LADDER_FIRST}, top ${LADDER_FIRST + LADDER_STEP}, and so on in steps of ${LADDER_STEP} up to the top ${LADDER_MAX}. Each code has its own copy button, and every smaller code is inside the bigger ones.`,
      `If only a few tips qualify, only the codes that fit are booked: the largest step that fits, plus one code of every qualifying tip when the count is not a multiple of ${LADDER_STEP}. Nothing else fills a gap, and with fewer than 5 qualifying tips there is no code that day.`,
      'On 2026 history the league-score ranking hit 76.6% of legs in the top 10, 76.0% in the top 20 and 74.5% in the top 50. The bigger the code, the lower the chance that every leg wins.',
      'Codes are refreshed through the day until each one’s first game kicks off, and graded every day.',
    ];
  }
  if (id === NT_BEST_STRATEGY) {
    return [
      ntNew,
      minSlip,
      `NerdyTips Best takes the day’s best NerdyTips tips that pass the standing odds band, one tip per match, best first (league-index rating, then NerdyTips confidence), up to ${NT_MAX_LEGS} legs. The code lists them from the lowest to the highest booked odds. A win or double chance is booked as 1UP under 1.31.`,
      'A Double chance 12 tip is never used (the match’s next best tip is used instead). If fewer than 5 tips qualify, nothing is booked and nothing is padded.',
      'The next day’s list is read from 21:00 GMT; the code is refreshed through the day until its first game kicks off and graded every day.',
      pack,
    ];
  }
  if (isNtMarketStrategy(id)) {
    const group = NT_MARKET_BY_ID.get(id);
    return [
      ntNew,
      minSlip,
      `${group.name}: every NerdyTips best tip of this market for the day, one tip per match, booked as its own code on SportyBet Ghana and Football.com. Tips are ranked by league-index rating, then NerdyTips confidence, and the best ${NT_MAX_LEGS} are booked. The standing odds band applies. A home win, away win or double chance on this card is booked as 1UP, and only when that price is under 1.31.`,
      'A Double chance 12 tip is never used (the match’s next best tip is used instead), and a team-to-score, Draw no bet or Double chance 1X/X2 tip must back the side higher on the league table. With fewer than 5 tips in this market the card shows why it is empty; nothing is padded from another market.',
      'The next day’s list is read from 21:00 GMT; the code is refreshed through the day until its first game kicks off and graded every day.',
      pack,
    ];
  }
  if (id === 'nerdycombo') {
    return [
      ntOnly,
      minSlip,
      'NerdyTips Combos copies the filters of the NerdyTips All Matches table: a market column (Total Goals, Both Teams to Score, 1X2, Best Tip), a sort (NerdyTips trust or price) and an order. One code is booked for each combination, from the tip that column gives for each match, one leg per match, up to 50 legs. The standing odds band applies, and a win or double chance is booked as 1UP under 1.31.',
      `The combinations: ${NT_COMBOS.map((combo) => combo.label).join('; ')}. A combination that has fewer than 5 legs, or the same legs as another code, is not booked.`,
      'Trust-ranked columns were chosen because the history study found them the best hit rate; price-ranked ones follow the owner’s ascending and descending idea. Each code is a long accumulator, so most lose.',
      'The next day’s list is read from 21:00 GMT; each code is refreshed until its first game kicks off and graded every day.',
    ];
  }
  if (id === 'nerdyasc' || id === 'nerdydesc' || id === 'nerdyconf') {
    const how = id === 'nerdyasc'
      ? 'Ascending takes the 50 tips with the lowest SportyBet Ghana price, lowest first.'
      : id === 'nerdydesc'
        ? 'Descending takes the 50 tips with the highest booked price that still passes the standing band, highest first.'
        : 'Confidence takes the 50 tips with the highest NerdyTips confidence, the lower price first when confidence ties.';
    return [
      ntOnly,
      minSlip,
      `${how} Every leg is NerdyTips’ best tip for its match, booked only when it passes the standing odds band. A win or double chance is booked as 1UP under 1.31. If fewer than 50 qualify, only those are booked.`,
      'Nothing here is scored by the league index; the order is exactly as named. A 50-leg slip rarely wins, so treat it as a high-variance code.',
      'The next day’s list is read from 21:00 GMT; the code is refreshed through the day until its first game kicks off and graded every day.',
      pack,
    ];
  }
  if (id === 'handicap') {
    return [
      standing,
      form,
      minSlip,
      'Handicap balance reads SportyBet’s European handicap (market 14): Home (1:0), specifier hcp=1:0, and Away (0:1), specifier hcp=0:1. Each side is given a one-goal start in turn. When both prices sit within 1.40–1.60, neither side is trusted to win on its own, and the game is read as open for goals. If market 14 is not offered, the same bets are read from double chance 1X and X2 plus 0.02, because SportyBet prices the handicap about 0.02 above them.',
      'GG or Over 1.5 is then chosen from each side’s last 10 finished games (at least 6 each, all competitions, before kick-off). GG is booked when both sides scored in at least 60% of their games and the two sides’ both-teams-scored rates average at least 50%. Otherwise Over 1.5 is booked when at least 70% of the two sides’ games had 2 or more goals. A GG match whose GG price is outside 1.18–1.45 is booked as Over 1.5 instead.',
      'Prices must sit in the published bands: GG 1.18–1.45 and Over 1.5 1.20–1.30, under the 1.50 cap on every market. Top-5 v top-5 and bottom-3 v bottom-3 games are excluded. A match is never repeated on a slip.',
      'On SportyBet prices from 28 Nov–2 Dec 2026 this hit 78.1% (25 of 32 decided, 34 picks, average odds 1.26, ROI −0.8%): GG 75.0% (3 of 4), GG read but booked as Over 1.5 76.5% (13 of 17), Over 1.5 81.8% (9 of 11). The priced window is 5 days.',
      pack,
    ];
  }
  if (id === 'similar') {
    return [
      standing,
      form,
      minSlip,
      'Similar opponents rates each side on its results against teams of similar strength to today’s opponent: official or reconstructed league table position within 3 places, and/or last-5 form points within 2 points. Only the same competition is used, in the current season. If that sample is under 4 games, last season against similarly placed or similarly in-form sides is added.',
      'Each similar-opponent record has win/draw/loss rate, points per game, goals for and against per game, both-teams-to-score rate, and Over 2.5 rate. Cup ties are skipped because they have no league table of this kind.',
      'If one side’s points per game is at least 0.8 higher, from samples of at least 4 games each, that side is booked to win when the price sits in the win band (1.20–1.45). Otherwise draw no bet, or double chance, is booked for the higher-placed side. Double chance still needs an official league table and must back the higher-placed team. A match is skipped when either similar-opponent sample is under 4, or when no priced market in band remains.',
      'On SportyBet prices from 28 Nov–1 Dec 2026 this hit 80.0% (4 of 5 decided, 8 void, 13 picks): the win branch 50.0% (1 of 2) and DNB 80.0% (3 of 3 decided, 8 void). Adding goals markets (Over 2.5 / Under 3.5 / GG) fell to 57.1% (4 of 7) because Over 2.5 went 0 of 2. The priced window is short, and many days will have fewer than 5 qualifying games.',
      pack,
    ];
  }
  if (id === 'perfect') {
    return [
      standing,
      form,
      minSlip,
      'Perfect record looks at each side’s last 5 finished games, in all competitions. A side is unbeaten when those 5 games have no losses, so the sample must be a full 5.',
      'If exactly one team is unbeaten, that team is backed. Double chance (the unbeaten team or a draw) is booked when it sits in the shared 1.20–1.30 band and that team sits higher on the league table. If there is no table, or the unbeaten team is not higher, or double chance is outside that band, the unbeaten team’s win is booked when that price sits in the win band (1.20–1.45), otherwise draw no bet when it sits in the 1.20–1.30 DNB band.',
      'If both teams are unbeaten, a draw-type market is booked. When the two teams’ recent matches average under 2.5 goals (goals scored and conceded in each side’s last 5, then averaged), the pick is SportyBet’s Draw or Under 2.5. When that average is 2.5 or more, the pick is Draw in either half. If the chosen market is not offered or is priced under 1.18, the other market is used.',
      'The booked market must be priced at 1.18 or more on SportyBet Ghana. Codes are packed in clean 50-tip slips, and a match never appears twice on one slip.',
      'On SportyBet prices from 28–30 Nov 2026 this hit 74.6% (50 of 67 decided): one-unbeaten 72.6% (45 of 62), and both-unbeaten 5 of 5 on the goals-profile chooser. Always backing the unbeaten team to win was only 48.4%. The priced window is short, and Draw or Under 2.5 / Draw in either half had no archived prices, so those five were settled from scores only.',
      pack,
    ];
  }
  if (id === 'h2h') {
    return [
      standing,
      form,
      minSlip,
      'Head to head: a market that has hit in at least 80% of 6 or more previous meetings between these two sides, counted only from matches that had already finished. Side markets are taken from the current home side’s point of view. The strongest qualifying market is booked.',
      'On 36 days of past results this hit 80.0% (12 of 15).',
      pack,
    ];
  }
  if (id === 'youth') {
    return [
      standing,
      form,
      minSlip,
      'Women’s & youth: only women’s, youth, reserve or academy fixtures that SportyBet Ghana prices, never virtual or SRL. The league’s over / BTTS / to-score market must have hit at least 80% over 16 earlier games, and both sides must fit.',
      pack,
    ];
  }
  if (id === VENUE_GOALS_ID) {
    return [
      standing,
      form,
      minSlip,
      'Venue Goals books one goals leg for a match. The match is used once. Women’s, youth, reserve and SRL matches are left out. Cup ties are left out.',
      pack,
    ];
  }
  if (id === TABLE_PEDIGREE_ID) {
    return [
      standing,
      form,
      minSlip,
      'Table Pedigree backs the side that leads by at least 5 places on a verified league table of 8 or more teams. Both clubs must have played at least 5 league games. The lead must also show on the split table: when the home side leads, its home-only place is higher than the away side’s away-only place, and the other way when the away side leads. Places are the match-day Sportradar table (overall, home-only and away-only).',
      'Home leader: Home win when the price is 1.20–1.30. If the home win is above 1.30 and DC 1X is 1.20–1.30, DC 1X is booked. Otherwise the match is skipped. Draw no bet is not used: in this band it lost money.',
      'Away leader: only when that side is in the top 3 overall, or the home side is in the bottom 3. DC X2 is booked when it is 1.20–1.30. Away win and away draw no bet are never booked. Double chance 12 is never booked.',
      'Women’s, youth, reserve and SRL matches are left out. Cup ties are left out. Top-5 v top-5 and bottom-3 v bottom-3 are left out. The leg reason names the overall places, the split places and the gap.',
      pack,
    ];
  }
  if (id === 'oneup') {
    return [
      standing,
      form,
      minSlip,
      '1UP early books one SportyBet 1UP leg per match. Home 1UP and Away 1UP are market 60200 (outcomes Home and Away). Home or Draw 1UP and Draw or Away 1UP are market 60110 (outcomes 9 and 11). Market 60180 is Over/Under Early Goals and is not used. Home or Away on 60110 is not booked.',
      'A 1UP win pays as soon as that side leads by one goal, and otherwise settles as a full-time win. Double chance 1UP pays early only if the named side leads by one (home for Home or Draw, away for Draw or Away). If that lead never happens, it settles on the full-time double chance.',
      'Home 1UP and Away 1UP are priced from 1.18 to under 1.31. Double chance 1UP is priced from 1.20 to 1.30, which is also under 1.31. When a win 1UP qualifies it is booked ahead of double chance 1UP. One match, one leg.',
      pack,
    ];
  }
  if (id === 'safety') {
    return [
      standing,
      form,
      minSlip,
      'Safety slip: each day the top 10 legs from Fortress home, Late goals, or Women’s & youth at 90% or higher confidence, one match per slip, packed as one short code.',
      'Dailies only. SportyBet and Football.com only. A blacklisted team, competition, or market is left off this phone.',
    ];
  }
  return [standing, form, pack];
}

export { matchesBefore };
