/**
 * Table Pedigree (S54). Back the side that leads by 5 or more places on a
 * verified league table, and only when the home/away split table agrees.
 * Home leaders: Home win at 1.20–1.30, else DC 1X in that band. Away leaders
 * who are top 3, or who face a bottom-3 home side: DC X2 in that band.
 * Draw no bet is not used (it lost money in this band). Away win and
 * Double chance 12 are never booked.
 *
 * Live places come from the match-day Sportradar rebuild
 * (server/ntTablePositions.mjs). ensureExtraStrategies stamps a copy of the
 * board before picking, so this module only reads the fields on the event.
 */
import { excludedCountryReason, isExcludedCountryMatch } from '../src/lib/excludedCountry.mjs';
import { LEAGUE_HOLD, holdQualified } from './leagueBlacklist.mjs';
import { isCupLeague, isSenior, tableClash } from './bankerFilters.mjs';
import { priceAllowed, rangeReason } from './oddsRange.mjs';
import { standingsVerdict } from './standingsFilter.mjs';
import { loseMarketVerdict } from './pedigreeGate.mjs';

export const TABLE_PEDIGREE_ID = 'tablepedigree';
export const TABLE_PEDIGREE_CODE = 'S54';
export const TABLE_PEDIGREE_NAME = 'Table Pedigree';
export const TABLE_PEDIGREE = { id: TABLE_PEDIGREE_ID, code: TABLE_PEDIGREE_CODE, name: TABLE_PEDIGREE_NAME, week: false };

export const PEDIGREE_MIN = 1.2;
export const PEDIGREE_MAX = 1.3;
export const PEDIGREE_MIN_TABLE = 8;
export const PEDIGREE_MIN_GP = 5;
export const PEDIGREE_MIN_GAP = 5;
/** New Sportradar rows per booking pass. The cache keeps the rest, so a pass does not refetch the whole day. */
export const PEDIGREE_REFRESH_BATCH = 12;
const EPS = 1e-9;
const ERROR_RETRY_MS = 15 * 60 * 1000;
const FRESH_MS = 3 * 3600 * 1000;
const SR_MATCH = /^sr:match:\d+$/;

const MARKET_LABEL = { home: 'Home win', 'dc-1x': 'DC 1X', 'dc-x2': 'DC X2' };

export function pedigreeInBand(price, min = PEDIGREE_MIN, max = PEDIGREE_MAX) {
  const value = Number(price);
  if (!Number.isFinite(value) || value <= 1) return false;
  if (value + EPS < min) return false;
  return value <= max + EPS;
}

/** Strictly above the band, with the same tolerance as the inclusive ceiling. */
export function pedigreeAbove(price, max = PEDIGREE_MAX) {
  const value = Number(price);
  return Number.isFinite(value) && value > max + EPS;
}

function placeNumber(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 ? n : 0;
}

export function pedigreeFacts(event) {
  const src = event || {};
  return {
    status: String(src.status || ''),
    tableN: placeNumber(src.tableN ?? src.n),
    hpos: placeNumber(src.hpos),
    apos: placeNumber(src.apos),
    hposS: placeNumber(src.hposS),
    aposS: placeNumber(src.aposS),
    gpH: Number(src.gpH),
    gpA: Number(src.gpA),
  };
}

function leagueOf(event) {
  return event?.tournament || event?.league || '';
}

function reasonFor(facts, market, odds) {
  const gap = Math.abs(facts.hpos - facts.apos);
  const side = facts.hpos < facts.apos ? 'Home' : 'Away';
  return `${side} leads by ${gap} places (overall ${facts.hpos} v ${facts.apos}, home table ${facts.hposS}, away table ${facts.aposS}, ${facts.tableN} teams). ${MARKET_LABEL[market] || market} at ${Number(odds).toFixed(2)}.`;
}

function priced(market, odds) {
  if (!pedigreeInBand(odds)) return '';
  if (!priceAllowed(market, odds)) return rangeReason(market, odds);
  return '';
}

/**
 * @param {object} event fixture, including verified table fields when known
 * @param {(market: string) => number} priceOf
 * @returns {{ ok: true, market: string, odds: number, reason: string, hpos: number, apos: number, hposS: number, aposS: number, tableN: number, gap: number, gpH: number, gpA: number } | { ok: false, reason: string }}
 */
function tablePedigreeDecisionInner(event, priceOf) {
  const skip = (reason) => ({ ok: false, reason });
  const read = typeof priceOf === 'function' ? priceOf : () => 0;
  if (!event) return skip('no fixture');
  const excluded = excludedCountryReason(event);
  if (excluded) return skip(excluded);
  const league = leagueOf(event);
  if (!isSenior(event.country, league, event.home, event.away)) return skip('youth / reserve / women / SRL');
  if (isCupLeague(league)) return skip('cup ties have no league table');
  const facts = pedigreeFacts(event);
  if (facts.status !== 'ok') return skip('no verified league table');
  if (facts.tableN < PEDIGREE_MIN_TABLE) return skip('table has fewer than 8 teams');
  if (!(facts.gpH >= PEDIGREE_MIN_GP && facts.gpA >= PEDIGREE_MIN_GP)) return skip('a team has played fewer than 5 league games');
  if (!facts.hpos || !facts.apos || !facts.hposS || !facts.aposS) return skip('no verified league table');
  const clash = tableClash(facts.hpos, facts.apos, facts.tableN);
  if (clash) return skip(clash);
  const pedigree = standingsVerdict({ ...event, hpos: facts.hpos, apos: facts.apos, tableN: facts.tableN, tableSource: event.tableSource || 'live' });
  if (pedigree.drop) return skip(pedigree.reason);
  const gap = Math.abs(facts.hpos - facts.apos);
  if (gap < PEDIGREE_MIN_GAP) return skip('table gap is under 5 places');
  const homeLeads = facts.hpos + PEDIGREE_MIN_GAP <= facts.apos;
  const awayLeads = facts.apos + PEDIGREE_MIN_GAP <= facts.hpos;
  const meta = {
    hpos: facts.hpos,
    apos: facts.apos,
    hposS: facts.hposS,
    aposS: facts.aposS,
    tableN: facts.tableN,
    gap,
    gpH: facts.gpH,
    gpA: facts.gpA,
  };
  if (homeLeads) {
    if (!(facts.hposS < facts.aposS)) return skip('home table does not confirm the home lead');
    const home = Number(read('home'));
    if (pedigreeInBand(home)) {
      const blocked = priced('home', home);
      if (blocked) return skip(blocked);
      return { ok: true, market: 'home', odds: home, reason: reasonFor(facts, 'home', home), ...meta };
    }
    const dc = Number(read('dc-1x'));
    if (pedigreeAbove(home) && pedigreeInBand(dc)) {
      const blocked = priced('dc-1x', dc);
      if (blocked) return skip(blocked);
      return { ok: true, market: 'dc-1x', odds: dc, reason: reasonFor(facts, 'dc-1x', dc), ...meta };
    }
    return skip('home win is outside 1.20–1.30 and DC 1X is not in that band');
  }
  if (awayLeads) {
    if (!(facts.aposS < facts.hposS)) return skip('away table does not confirm the away lead');
    const top = facts.apos <= 3;
    const homeBottom = facts.hpos >= facts.tableN - 2;
    if (!top && !homeBottom) return skip('away leader is not top 3 and the home side is not bottom 3');
    const dc = Number(read('dc-x2'));
    if (!pedigreeInBand(dc)) return skip('DC X2 is outside 1.20–1.30');
    const blocked = priced('dc-x2', dc);
    if (blocked) return skip(blocked);
    return { ok: true, market: 'dc-x2', odds: dc, reason: reasonFor(facts, 'dc-x2', dc), ...meta };
  }
  return skip('no table leader');
}

export function tablePedigreeDecision(event, priceOf) {
  const decision = tablePedigreeDecisionInner(event, priceOf);
  if (decision?.ok && holdQualified(event, decision.market)) return { ok: false, reason: LEAGUE_HOLD };
  if (decision?.ok) {
    const lose = loseMarketVerdict({ ...event, hpos: decision.hpos, apos: decision.apos, tableN: decision.tableN, tableSource: event?.tableSource || 'live', market: decision.market });
    if (lose.applies && lose.drop) return { ok: false, reason: lose.reason };
  }
  return decision;
}

export function tablePedigreeSkipReason(event, priceOf) {
  const decision = tablePedigreeDecision(event, priceOf);
  return decision.ok ? '' : decision.reason;
}

function kickOf(event) {
  const kick = Number(event?.kickMs);
  if (Number.isFinite(kick) && kick > 0) return kick;
  const parsed = Date.parse(event?.kickoff || '');
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Senior league fixtures still to play. Cups, women, youth and virtual matches are not asked of Sportradar. */
export function pedigreeRefreshable(event, now = Date.now()) {
  const id = String(event?.eventId || '');
  if (!SR_MATCH.test(id)) return false;
  const kick = kickOf(event);
  if (kick && kick <= now) return false;
  const league = leagueOf(event);
  if (isCupLeague(league) || isExcludedCountryMatch(event)) return false;
  return isSenior(event?.country, league, event?.home, event?.away);
}

/**
 * Event ids whose cached row is missing, stale, or an old error.
 * Fresh rows and matches that have kicked off are left alone.
 * At most `limit` ids, so one booking pass cannot walk the whole day.
 */
export function pedigreeRefreshIds(events, cached, now = Date.now(), limit = PEDIGREE_REFRESH_BATCH) {
  const missing = [];
  const retry = [];
  const seen = new Set();
  const map = cached && typeof cached.get === 'function' ? cached : new Map();
  for (const event of events || []) {
    if (!pedigreeRefreshable(event, now)) continue;
    const id = String(event.eventId);
    if (seen.has(id)) continue;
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
    const kick = Number(row.kickMs) || 0;
    if (kick && kick <= now) continue;
    const age = now - Date.parse(row.fetchedAt || 0);
    if (!Number.isFinite(age) || age > FRESH_MS) missing.push(id);
  }
  const cap = Math.max(0, Number(limit) || 0);
  return [...missing, ...retry].slice(0, cap);
}

/** Copy verified split places onto new event objects. The input board is not changed. */
export function stampPedigreePositions(events, cached) {
  const map = cached && typeof cached.get === 'function' ? cached : new Map();
  return (events || []).map((event) => {
    const row = map.get(String(event?.eventId || ''));
    if (!row || row.status !== 'ok') return event;
    return {
      ...event,
      status: 'ok',
      hpos: row.hpos,
      apos: row.apos,
      hposS: row.hposS,
      aposS: row.aposS,
      gpH: row.gpH,
      gpA: row.gpA,
      tableN: row.tableN,
      tableSource: 'live',
    };
  });
}
