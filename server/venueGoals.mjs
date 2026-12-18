/**
 * Venue Goals (S55). One goals leg per match, from the season league table
 * and each side's home-only or away-only record. A match is booked once.
 * Priority when more than one line fits: Under 3.5, Over 1.5, Under 2.5, Over 2.5.
 * The strictest fits are listed first inside that order.
 *
 * Season profiles come from the match-day Sportradar rebuild
 * (server/legPositions.mjs, stamped by ensureExtraStrategies). Until that
 * row exists, the same sums are taken from finished league matches already
 * in the extra-strategy index. Either way only matches kicked off before
 * this one are counted.
 *
 * Customer copy is the strategy name and the market label. The cuts live here.
 */
import { isExcludedCountryMatch } from '../src/lib/excludedCountry.mjs';
import { LEAGUE_HOLD, holdQualified } from './leagueBlacklist.mjs';
import { isCupLeague, isSenior, tableClash } from './bankerFilters.mjs';
import { leagueKeyOf } from './leagueStats.mjs';
import { priceAllowed, freePriceOk } from './oddsRange.mjs';
import { teamUid } from './occurrence.mjs';
import { pedigreeRefreshable } from './tablePedigree.mjs';

export const VENUE_GOALS_ID = 'venuegoals';
export const VENUE_GOALS_CODE = 'S55';
export const VENUE_GOALS_NAME = 'Venue Goals';
export const VENUE_GOALS = { id: VENUE_GOALS_ID, code: VENUE_GOALS_CODE, name: VENUE_GOALS_NAME, week: false };

export const VENUE_GOALS_REFRESH_BATCH = 12;
/** Same 2 h hold as the table rebuild, so a match still in progress is not in the season sums. */
export const SEASON_HOLD_MS = 2 * 3600 * 1000;
const FRESH_MS = 3 * 3600 * 1000;
const ERROR_RETRY_MS = 15 * 60 * 1000;
const EPS = 1e-9;

export const MIN_LEAGUE_GP = 8;
export const MIN_VENUE_GP = 4;
export const PRICE_FLOOR = 1.18;
export const PRICE_CAP = 1.5;

const MARKET_ORDER = ['under35', 'over15', 'under25', 'over25'];

const EMPTY_RATES = { n: 0, u35: 0, o15: 0, u25: 0, o25: 0 };

function idOf(value) {
  const n = teamUid(value);
  if (Number.isFinite(n)) return String(n);
  if (value == null || value === '') return '';
  return String(value);
}

function sameId(left, right) {
  const a = idOf(left);
  return a !== '' && a === idOf(right);
}

function idsHave(ids, value) {
  if (!ids) return true;
  for (const item of ids) if (sameId(item, value)) return true;
  return false;
}

function emptySide() {
  return { gp: 0, venue: 0, gf: null, ga: null, all: { ...EMPTY_RATES }, ven: { ...EMPTY_RATES }, l5: null };
}

function emptyProfile() {
  return { matches: 0, teams: 0, avgGp: 0, gpm: 0, homeGpm: 0, awayGpm: 0, home: emptySide(), away: emptySide() };
}

function lineRates(totals) {
  const n = totals.length;
  if (!n) return { ...EMPTY_RATES };
  let u35 = 0;
  let o15 = 0;
  let u25 = 0;
  let o25 = 0;
  for (const total of totals) {
    if (total <= 3) u35 += 1;
    if (total >= 2) o15 += 1;
    if (total <= 2) u25 += 1;
    if (total >= 3) o25 += 1;
  }
  return { n, u35: u35 / n, o15: o15 / n, u25: u25 / n, o25: o25 / n };
}

function counted(kick, cutMs, holdMs) {
  if (!Number.isFinite(kick) || !Number.isFinite(cutMs) || cutMs <= 0) return false;
  if (kick >= cutMs) return false;
  if (holdMs > 0 && kick + holdMs > cutMs) return false;
  return true;
}

function sideOf(played, team, venue) {
  const all = [];
  const ven = [];
  const recent = [];
  let gf = 0;
  let ga = 0;
  for (const row of played) {
    const home = row.h === team;
    const away = row.a === team;
    if (!home && !away) continue;
    all.push(row.total);
    recent.push(row);
    const atVenue = venue === 'home' ? home : away;
    if (!atVenue) continue;
    ven.push(row.total);
    gf += home ? row.hg : row.ag;
    ga += home ? row.ag : row.hg;
  }
  recent.sort((a, b) => b.kick - a.kick);
  const last = recent.slice(0, 5);
  return {
    gp: all.length,
    venue: ven.length,
    gf: ven.length ? gf / ven.length : null,
    ga: ven.length ? ga / ven.length : null,
    all: lineRates(all),
    ven: lineRates(ven),
    l5: last.length === 5 ? last.reduce((sum, row) => sum + row.total, 0) / 5 : null,
  };
}

/**
 * Season or league rows kicked off before cutMs.
 * Row: { kickMs, homeId|hu, awayId|au, ftHome|hg, ftAway|ag }.
 * tableN, when it is at least the number of clubs that have played, is the
 * denominator for matches per team (clubs on the table that have not played count as zero).
 */
export function goalSplitFromRows(rows, homeId, awayId, cutMs, tableN = 0, { holdMs = 0 } = {}) {
  const played = [];
  for (const row of rows || []) {
    if (row?.neutral) continue;
    const kick = Number(row.kickMs) || 0;
    if (!counted(kick, cutMs, holdMs)) continue;
    const hg = Number(row.ftHome ?? row.hg);
    const ag = Number(row.ftAway ?? row.ag);
    if (!Number.isFinite(hg) || !Number.isFinite(ag)) continue;
    const h = idOf(row.homeId ?? row.hu);
    const a = idOf(row.awayId ?? row.au);
    if (!h || !a || h === a) continue;
    played.push({ kick, h, a, hg, ag, total: hg + ag });
  }
  if (!played.length) return emptyProfile();
  const teams = new Set();
  let goals = 0;
  let homeGoals = 0;
  let awayGoals = 0;
  for (const row of played) {
    teams.add(row.h);
    teams.add(row.a);
    goals += row.total;
    homeGoals += row.hg;
    awayGoals += row.ag;
  }
  const size = Number(tableN) > 0 ? Number(tableN) : 0;
  const denom = size >= teams.size ? size : teams.size;
  const n = played.length;
  return {
    matches: n,
    teams: denom,
    avgGp: denom ? (n * 2) / denom : 0,
    gpm: goals / n,
    homeGpm: homeGoals / n,
    awayGpm: awayGoals / n,
    home: sideOf(played, idOf(homeId), 'home'),
    away: sideOf(played, idOf(awayId), 'away'),
  };
}

/** Season fixtures from the table rebuild. `ids` is the table's club set. */
export function goalSplitFromSeason(matches, home, away, cutMs, { tid = 0, tableN = 0, ids = null, holdMs = SEASON_HOLD_MS } = {}) {
  const rows = [];
  for (const match of matches || []) {
    if (tid && match?.tid && Number(match.tid) !== Number(tid)) continue;
    if (ids && (!idsHave(ids, match?.hu) || !idsHave(ids, match?.au))) continue;
    rows.push(match);
  }
  return goalSplitFromRows(rows, home, away, cutMs, tableN, { holdMs });
}

export function profileForEvent(event, indexes, cutMs) {
  const stamped = event?.goalSplit;
  if (stamped && Number.isFinite(Number(stamped.gpm)) && Number.isFinite(Number(stamped.avgGp))) return stamped;
  const rows = indexes?.byLeague?.get?.(leagueKeyOf(event)) || [];
  // Denominator is the clubs in this sample. An official table size belongs on the stamped season profile.
  return goalSplitFromRows(rows, event?.homeId, event?.awayId, cutMs, 0, { holdMs: 0 });
}

/**
 * Venue ExpG, adjusted ExpG, and the combined last-5 goals per match.
 * Per-game venue rates, not season totals.
 */
export function expectations(profile) {
  const home = profile?.home || emptySide();
  const away = profile?.away || emptySide();
  if (home.gf == null || home.ga == null || away.gf == null || away.ga == null) {
    return { venueExpG: null, adjExpG: null, l5: null };
  }
  const venueExpG = (home.gf + away.ga) / 2 + (away.gf + home.ga) / 2;
  const homeAvg = Number(profile.homeGpm);
  const awayAvg = Number(profile.awayGpm);
  const adjExpG = homeAvg > 0 && awayAvg > 0
    ? (home.gf * away.ga) / homeAvg + (away.gf * home.ga) / awayAvg
    : null;
  const l5 = home.l5 == null || away.l5 == null ? null : (home.l5 + away.l5) / 2;
  return { venueExpG, adjExpG, l5 };
}

function rateAt(side, bucket, key) {
  const value = Number(side?.[bucket]?.[key]);
  return Number.isFinite(value) ? value : 0;
}

function minRate(profile, key) {
  return Math.min(
    rateAt(profile.home, 'all', key),
    rateAt(profile.home, 'ven', key),
    rateAt(profile.away, 'all', key),
    rateAt(profile.away, 'ven', key),
  );
}

function clears(profile, key, min) {
  return minRate(profile, key) >= min - EPS;
}

function inBand(price, min, max) {
  const value = Number(price);
  if (!Number.isFinite(value) || value <= 1) return false;
  if (value + EPS < min) return false;
  return value <= max + EPS;
}

function priceFits(market, odds) {
  if (market === 'under35') return inBand(odds, 1.18, 1.25) && priceAllowed('under35', odds);
  return inBand(odds, PRICE_FLOOR, PRICE_CAP) && freePriceOk({ free: true, freeFloor: PRICE_FLOOR, freeCap: PRICE_CAP }, odds);
}

function strictUnder35(profile, exp, rate) {
  let score = 0;
  if (profile.gpm <= 2.2 + EPS) score += 300;
  if (exp.venueExpG <= 2.1 + EPS) score += 200;
  if (rate >= 0.9 - EPS) score += 100;
  score += Math.max(0, 2.35 - profile.gpm);
  score += Math.max(0, 2.3 - exp.venueExpG) * 0.1;
  return score + rate;
}

function strictOver15(profile, rate) {
  let score = 0;
  if (profile.gpm >= 3.1 - EPS) score += 300;
  if (rate >= 0.9 - EPS) score += 200;
  return score + profile.gpm + rate;
}

function strictUnder25(profile, exp, rate, path) {
  let score = path === 'ultra' ? 400 : 0;
  score += Math.max(0, 2.5 - profile.gpm);
  score += Math.max(0, 2.1 - (exp.venueExpG ?? 3));
  return score + rate;
}

function strictOver25(profile, exp, rate) {
  return profile.gpm + (exp.adjExpG || 0) * 0.1 + rate + (exp.l5 || 0) * 0.01;
}

function under35Stat(profile, exp) {
  if (!(profile.gpm <= 2.35 + EPS)) return 'u35:league';
  if (!clears(profile, 'u35', 0.7)) return 'u35:rate';
  if (exp.venueExpG == null || !(exp.venueExpG <= 2.3 + EPS)) return 'u35:exp';
  if (exp.l5 == null || !(exp.l5 <= 2.3 + EPS)) return 'u35:l5';
  return '';
}

function over15Stat(profile, exp) {
  if (!(profile.gpm >= 2.95 - EPS)) return 'o15:league';
  if (!clears(profile, 'o15', 0.85)) return 'o15:rate';
  if (exp.adjExpG == null || !(exp.adjExpG >= 3.5 - EPS)) return 'o15:adj';
  if (exp.l5 == null || !(exp.l5 >= 3.2 - EPS)) return 'o15:l5';
  return '';
}

function under25Stat(profile, exp) {
  const ultra = profile.gpm <= 2.5 + EPS
    && clears(profile, 'u25', 0.7)
    && exp.venueExpG != null
    && exp.venueExpG <= 2.1 + EPS;
  if (ultra) return { ok: true, path: 'ultra', detail: '' };
  const work = profile.gpm <= 2.35 + EPS
    && clears(profile, 'u25', 0.5)
    && exp.venueExpG != null
    && exp.venueExpG <= 1.7 + EPS
    && exp.l5 != null
    && exp.l5 <= 2 + EPS;
  if (work) return { ok: true, path: 'workhorse', detail: '' };
  return { ok: false, path: '', detail: 'u25:profile' };
}

function over25Stat(profile, exp) {
  if (!(profile.gpm >= 3.1 - EPS)) return 'o25:league';
  if (!clears(profile, 'o25', 0.6)) return 'o25:rate';
  if (exp.adjExpG == null || !(exp.adjExpG >= 3.5 - EPS)) return 'o25:adj';
  if (exp.l5 == null || !(exp.l5 >= 3 - EPS)) return 'o25:l5';
  return '';
}

function statOf(market, profile, exp) {
  if (market === 'under25') return under25Stat(profile, exp);
  const detail = market === 'under35' ? under35Stat(profile, exp) : market === 'over15' ? over15Stat(profile, exp) : over25Stat(profile, exp);
  return { ok: detail === '', path: '', detail };
}

function primaryMiss(profile, rows) {
  const priced = rows.find((row) => row.ok && !row.priced);
  if (priced) return `${priced.market === 'under35' ? 'u35' : priced.market === 'over15' ? 'o15' : priced.market === 'under25' ? 'u25' : 'o25'}:price`;
  if (profile.gpm >= 2.95 - EPS) return rows.find((row) => row.market === 'over15')?.detail || 'o15:league';
  if (profile.gpm <= 2.35 + EPS) return rows.find((row) => row.market === 'under35')?.detail || 'u35:league';
  if (profile.gpm <= 2.5 + EPS) return rows.find((row) => row.market === 'under25')?.detail || 'u25:profile';
  return 'between';
}

function fail(detail) {
  return { ok: false, detail };
}

function leagueOf(event) {
  return event?.tournament || event?.league || '';
}

function placeNumber(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 ? n : 0;
}

/**
 * @returns {{ ok: true, market: string, odds: number, marketRank: number, strictness: number, path: string, free: boolean, freeFloor?: number, freeCap?: number, detail: string } | { ok: false, detail: string }}
 */
function venueGoalsDecisionInner(event, profile, priceOf) {
  if (!event) return fail('none');
  if (isExcludedCountryMatch(event)) return fail('Vietnam');
  const league = leagueOf(event);
  if (!isSenior(event.country, league, event.home, event.away)) return fail('senior');
  if (isCupLeague(league)) return fail('cup');
  const hpos = placeNumber(event.hpos);
  const apos = placeNumber(event.apos);
  const tableN = placeNumber(event.tableN);
  if (!hpos || !apos || !tableN) return fail('table');
  const clash = tableClash(hpos, apos, tableN);
  if (clash) return fail(clash.startsWith('top-5') ? 'clash:top' : 'clash:bottom');
  const split = profile || emptyProfile();
  if (!(split.avgGp >= MIN_LEAGUE_GP - EPS)) return fail('season');
  if (!(split.home?.venue >= MIN_VENUE_GP)) return fail('sample:home');
  if (!(split.away?.venue >= MIN_VENUE_GP)) return fail('sample:away');
  const exp = expectations(split);
  const read = typeof priceOf === 'function' ? priceOf : () => 0;
  const rows = MARKET_ORDER.map((market) => {
    const stat = statOf(market, split, exp);
    const odds = Number(read(market));
    return { market, ...stat, odds, priced: stat.ok && priceFits(market, odds) };
  });
  const best = rows.find((row) => row.ok && row.priced);
  if (!best) return fail(primaryMiss(split, rows));
  const rateKey = best.market === 'under35' ? 'u35' : best.market === 'over15' ? 'o15' : best.market === 'under25' ? 'u25' : 'o25';
  const rate = minRate(split, rateKey);
  const strictness = best.market === 'under35'
    ? strictUnder35(split, exp, rate)
    : best.market === 'over15'
      ? strictOver15(split, rate)
      : best.market === 'under25'
        ? strictUnder25(split, exp, rate, best.path)
        : strictOver25(split, exp, rate);
  const free = best.market !== 'under35';
  return {
    ok: true,
    market: best.market,
    odds: best.odds,
    marketRank: MARKET_ORDER.indexOf(best.market),
    strictness,
    path: best.path || '',
    free,
    ...(free ? { freeFloor: PRICE_FLOOR, freeCap: PRICE_CAP } : {}),
    detail: best.path || best.market,
  };
}

export function venueGoalsDecision(event, profile, priceOf) {
  const decision = venueGoalsDecisionInner(event, profile, priceOf);
  if (decision?.ok && holdQualified(event, decision.market)) return fail(LEAGUE_HOLD);
  return decision;
}

export function venueGoalsSkip(event, indexes, cutMs, priceOf) {
  const decision = venueGoalsDecision(event, profileForEvent(event, indexes, cutMs), priceOf);
  if (decision.ok) return { public: '', detail: '' };
  if (decision.detail === LEAGUE_HOLD) return { public: '', detail: '' };
  return { public: 'did not fit', detail: decision.detail || 'none' };
}

/** One line for the server log. Not shown on the site. */
export function venueGoalsSummary(picks, skipped) {
  const counts = { under35: 0, over15: 0, under25: 0, over25: 0 };
  for (const leg of picks || []) if (counts[leg?.market] != null) counts[leg.market] += 1;
  const details = new Map();
  for (const row of skipped || []) {
    const key = row?.detail || row?.reason || 'skipped';
    details.set(key, (details.get(key) || 0) + 1);
  }
  const skip = [...details.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, 6)
    .map(([key, n]) => `${n} ${key}`).join(', ');
  const markets = MARKET_ORDER.map((market) => `${market} ${counts[market]}`).join(', ');
  return `${(picks || []).length} legs (${markets})${skip ? `; skip ${skip}` : ''}`;
}

export function venueGoalsRefreshIds(events, cached, now = Date.now(), limit = VENUE_GOALS_REFRESH_BATCH) {
  const map = cached && typeof cached.get === 'function' ? cached : new Map();
  const missing = [];
  const retry = [];
  const seen = new Set();
  for (const event of events || []) {
    if (!pedigreeRefreshable(event, now)) continue;
    const id = String(event.eventId || '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const row = map.get(id);
    if (!row) {
      missing.push(id);
      continue;
    }
    if (row.status === 'error') {
      const age = now - Date.parse(row.fetchedAt || 0);
      if (!Number.isFinite(age) || age > ERROR_RETRY_MS) retry.push(id);
      continue;
    }
    if (row.goalSplit && (row.status === 'ok' || row.status === 'early')) continue;
    if (row.status === 'unverified' || row.status === 'no-table') {
      const age = now - Date.parse(row.fetchedAt || 0);
      if (Number.isFinite(age) && age <= FRESH_MS) continue;
    }
    missing.push(id);
  }
  const cap = Math.max(0, Number(limit) || 0);
  return [...missing, ...retry].slice(0, cap);
}

/** Copy a verified season profile onto new event objects. The input board is not changed. */
export function stampVenueGoals(events, cached) {
  const map = cached && typeof cached.get === 'function' ? cached : new Map();
  return (events || []).map((event) => {
    const row = map.get(String(event?.eventId || ''));
    if (!row?.goalSplit || (row.status !== 'ok' && row.status !== 'early')) return event;
    return {
      ...event,
      goalSplit: row.goalSplit,
      hpos: row.hpos || event.hpos,
      apos: row.apos || event.apos,
      tableN: row.tableN || event.tableN,
      tableSource: row.hpos ? 'live' : (event.tableSource || ''),
    };
  });
}
