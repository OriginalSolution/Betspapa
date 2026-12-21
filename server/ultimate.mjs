/**
 * Ultimate (rules v1, approved by the owner 10 Dec 2026).
 *
 * Ra Strategies (another of the owner's agents) writes a vetted, ranked pool of legs every day by 09:00 GMT
 * (`/workspace/ultimate/pool-YYYY-MM-DD.json` on the build box). The box uploader posts it to
 * POST /api/ultimate/pool. This module re-checks every leg on our side, keeps Ra's rank order, and plans the
 * day's codes. Booking, read-back, Football.com and settling reuse the Banker share path (server/banker.mjs).
 *
 * Pure functions only: no network, no disk.
 */
import { excludedCountryReason } from '../src/lib/excludedCountry.mjs';
import { pedigreeLegVerdict } from './pedigreeGate.mjs';
import { LEAGUE_HOLD, holdQualified } from './leagueBlacklist.mjs';
import { SELECTIONS } from './selection.mjs';
import { canon, dropReason } from './bankerFilters.mjs';
import { listedMarket, priceAllowed } from './oddsRange.mjs';

export const ULTIMATE_STRATEGY = 'ultimate';
export const ULTIMATE_RULES_VERSION = 'v1-2026-12-10';
/** A full slip has at least this many legs. Fewer usable legs make the day SHORT. */
export const ULT_SLIP_MIN = 30;
/** SportyBet takes at most 50 legs on one code. */
export const ULT_SLIP_MAX = 50;
/** No published Codes slip has fewer than 5 legs (standing rule since Nov 2026). */
export const ULT_FLOOR = 5;
/** Busy-day slips beyond this are not booked (SportyBet rate limits the server, bizCode 19411). */
export const ULT_MAX_SLIPS = 5;
/** Ra's price band for a leg (pool price). */
export const ULT_ODDS_MIN = 1.2;
export const ULT_ODDS_MAX = 1.45;
/** Ultimate's own ceiling, intersected with the published odds table. */
export const ULT_BAND_CAP = 1.45;
/** Ladder rungs from slip 1. */
export const ULT_LADDER = [10, 20];
/** Rung ids: ladder rungs keep their size (10, 20); slip N is 100 + N. */
export const ULT_SLIP_RUNG = 100;
/** Weekly bucket cut: a market or league below this hit rate over at least ULT_CUT_MIN settled legs is excluded. */
export const ULT_CUT_RATE = 0.9;
export const ULT_CUT_MIN = 20;
/** The cut is computed once per week (Monday 00:00 GMT) from this many days of settled Ultimate legs. */
export const ULT_CUT_WINDOW_DAYS = 28;
/** Most legs accepted in one pool. */
export const ULT_POOL_MAX_LEGS = 600;

/** Markets Ultimate may book (SportyBet selection keys from server/selection.mjs). Everything else is dropped. */
export const ULT_MARKETS = new Set([
  'over05', 'over15', 'over25', 'over35',
  'home-score', 'away-score', 'home-over15', 'away-over15',
  'btts', 'fh-over05', 'sh-over05',
  '2up-home',
]);

const AMATEUR_RE = /\bcymru\b|liga alef|tercera|amateur|regionalliga|regional league|\bnpl\b|state league|non[- ]league|national league north|national league south|isthmian|southern league|northern premier/i;

const SPEC_MARKETS = new Set(['18', '19', '20', '68', '90', '166']);

function specOf(marketId, specifier) {
  const raw = String(specifier ?? '').trim();
  if (!raw || raw === 'null') return '';
  if (/^\d+(\.\d+)?$/.test(raw) && SPEC_MARKETS.has(String(marketId))) return `total=${raw}`;
  return raw.replace(/\s+/g, '');
}

const BY_SELECTION = new Map();
for (const [key, row] of Object.entries(SELECTIONS)) {
  BY_SELECTION.set(`${row.marketId}|${row.specifier || ''}|${row.outcomeId}`, key);
}

/** The Betspapa market key for a SportyBet selection, or '' when we do not know it. */
export function marketKeyOf(marketId, specifier, outcomeId) {
  return BY_SELECTION.get(`${String(marketId ?? '').trim()}|${specOf(marketId, specifier)}|${String(outcomeId ?? '').trim()}`) || '';
}

function str(value, max = 200) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

function pick(row, ...names) {
  for (const name of names) {
    if (row && row[name] !== undefined && row[name] !== null && row[name] !== '') return row[name];
  }
  return undefined;
}

function truthy(value) {
  if (value === true || value === 1) return true;
  const text = String(value ?? '').trim().toLowerCase();
  return text === 'true' || text === 'yes' || text === '1' || text === 'y';
}

export function eventIdOf(value) {
  const raw = String(value ?? '').trim();
  if (/^sr:match:\d+$/.test(raw)) return raw;
  if (/^\d{5,}$/.test(raw)) return `sr:match:${raw}`;
  return '';
}

function evidenceText(value) {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number') return str(value, 160);
  if (Array.isArray(value)) return str(value.map((item) => evidenceText(item)).filter(Boolean).join('; '), 160);
  if (typeof value === 'object') {
    const text = value.text || value.summary || value.reason || value.note;
    if (text) return str(text, 160);
    return str(Object.entries(value).slice(0, 6).map(([k, v]) => `${k} ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(', '), 160);
  }
  return '';
}

/** Market bucket for the weekly cut. */
export function marketBucket(market) {
  return String(market || '');
}

/** League bucket for the weekly cut. */
export function leagueBucket(league) {
  return canon(league) || 'unknown';
}

/**
 * Validate a pool and normalise its legs. Throws an Error with `status = 400` when the pool cannot be used at all;
 * a single bad leg is kept as a drop with its reason instead.
 * @returns {{ meta: object, legs: object[], invalid: {index:number, reason:string, leg:object}[] }}
 */
export function parsePool(body) {
  const fail = (message) => Object.assign(new Error(message), { status: 400 });
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw fail('The pool must be a JSON object with meta and legs.');
  const meta = body.meta && typeof body.meta === 'object' ? body.meta : null;
  if (!meta) throw fail('The pool has no meta.');
  const date = str(meta.date, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(`${date}T00:00:00Z`))) throw fail('meta.date must be YYYY-MM-DD.');
  if (!Array.isArray(body.legs)) throw fail('The pool has no legs array.');
  if (body.legs.length > ULT_POOL_MAX_LEGS) throw fail(`The pool has ${body.legs.length} legs; the most accepted is ${ULT_POOL_MAX_LEGS}.`);
  const legs = [];
  const invalid = [];
  body.legs.forEach((raw, index) => {
    const leg = normaliseLeg(raw, index);
    if (leg.invalid) invalid.push({ index, reason: leg.invalid, leg: { eventId: leg.eventId, home: leg.home, away: leg.away, label: leg.label } });
    else legs.push(leg);
  });
  return {
    meta: {
      date,
      fixtures: Number.isFinite(num(pick(meta, 'fixture_count', 'fixtures', 'fixtureCount'))) ? num(pick(meta, 'fixture_count', 'fixtures', 'fixtureCount')) : null,
      busy: truthy(meta.busy),
      qualified: Number.isFinite(num(pick(meta, 'qualified_count', 'qualified', 'qualifiedCount'))) ? num(pick(meta, 'qualified_count', 'qualified', 'qualifiedCount')) : legs.length,
      short: truthy(meta.short),
      test: truthy(meta.test) || truthy(body.test),
      source: str(pick(meta, 'source', 'by') || 'Ra Strategies', 60),
      generatedAt: str(pick(meta, 'generated_at', 'generatedAt', 'written_at') || '', 40),
    },
    legs,
    invalid,
  };
}

function normaliseLeg(raw, index) {
  const row = raw && typeof raw === 'object' ? raw : {};
  const eventId = eventIdOf(pick(row, 'event_id', 'eventId', 'id', 'sr_id'));
  const home = str(pick(row, 'home', 'home_team', 'homeTeam'), 80);
  const away = str(pick(row, 'away', 'away_team', 'awayTeam'), 80);
  const league = str(pick(row, 'league', 'tournament', 'competition'), 100);
  const country = str(pick(row, 'country', 'category'), 60);
  const koRaw = pick(row, 'ko_utc', 'kickoff_utc', 'kickoff', 'ko', 'kickMs');
  const kickMs = typeof koRaw === 'number' ? koRaw : Date.parse(String(koRaw ?? '').replace(' ', 'T').replace(/(T\d{2}:\d{2}(:\d{2})?)$/, '$1Z'));
  const marketId = str(pick(row, 'market_id', 'marketId', 'sporty_market_id'), 20);
  const specifier = specOf(marketId, pick(row, 'specifier', 'spec', 'line'));
  const outcomeId = str(pick(row, 'outcome_id', 'outcomeId', 'sporty_outcome_id'), 40);
  const odds = Math.round(num(pick(row, 'odds', 'price')) * 100) / 100;
  const market = marketKeyOf(marketId, specifier, outcomeId);
  const label = str(pick(row, 'label', 'pick', 'selection') || '', 60);
  const comparables = pick(row, 'comparables', 'comparables_flag', 'has_comparables', 'comparablesFlag');
  const highRisk = truthy(pick(row, 'high_risk', 'highRisk'));
  const highRiskWhy = str(pick(row, 'high_risk_reason', 'highRiskReason', 'risk_reason') || '', 160);
  const evidenceA = evidenceText(pick(row, 'evidence_a', 'evidenceA'));
  const evidenceB = evidenceText(pick(row, 'evidence_b', 'evidenceB'));
  const h2h = evidenceText(pick(row, 'h2h', 'H2H'));
  const typical = num(pick(row, 'league_typical_price', 'leagueTypicalPrice', 'typical_price'));
  const rankScore = num(pick(row, 'rank_score', 'rankScore', 'score'));
  const leg = {
    index,
    rank: index + 1,
    eventId,
    home,
    away,
    match: home && away ? `${home} vs ${away}` : '',
    league,
    tournament: league,
    country,
    kickMs: Number.isFinite(kickMs) ? kickMs : 0,
    kickoff: Number.isFinite(kickMs) ? new Date(kickMs).toISOString() : '',
    marketId,
    specifier,
    outcomeId,
    market,
    grade: market,
    label: label || market,
    odds,
    comparables: comparables === undefined ? null : truthy(comparables),
    highRisk,
    highRiskWhy: highRisk ? (highRiskWhy || 'flagged by Ra') : '',
    evidenceA,
    evidenceB,
    h2h,
    typicalPrice: Number.isFinite(typical) ? typical : null,
    rankScore: Number.isFinite(rankScore) ? rankScore : null,
    homeOdds: num(pick(row, 'home_odds', 'homeOdds', 'odds_home')),
    awayOdds: num(pick(row, 'away_odds', 'awayOdds', 'odds_away')),
    favourite: str(pick(row, 'favourite', 'favorite', 'fav') || '', 10).toLowerCase(),
    hpos: Number(pick(row, 'hpos', 'homePos')) || null,
    apos: Number(pick(row, 'apos', 'awayPos')) || null,
    tableN: Number(pick(row, 'tableN', 'teamCount')) || null,
    tableSource: str(pick(row, 'tableSource') || '', 20),
    homeId: str(pick(row, 'homeId', 'home_id') || '', 40),
    awayId: str(pick(row, 'awayId', 'away_id') || '', 40),
  };
  if (!eventId) leg.invalid = 'no SportyBet event id (sr:match:N)';
  else if (!home || !away) leg.invalid = 'home or away team missing';
  else if (!leg.kickMs) leg.invalid = 'kick-off time missing or unreadable';
  else if (!marketId || !outcomeId) leg.invalid = 'SportyBet market id or outcome id missing';
  else if (!(odds > 1)) leg.invalid = 'no price';
  return leg;
}

/** The leg's own written reason: both sides' evidence, H2H, league price, and Ra's risk note. */
export function legReason(leg) {
  const parts = [];
  if (leg.evidenceA) parts.push(`${leg.home}: ${leg.evidenceA}`);
  if (leg.evidenceB) parts.push(`${leg.away}: ${leg.evidenceB}`);
  if (leg.h2h) parts.push(`H2H: ${leg.h2h}`);
  if (leg.typicalPrice > 1) parts.push(`league typical ${Number(leg.typicalPrice).toFixed(2)}`);
  if (leg.highRisk) parts.push(`HIGH RISK: ${leg.highRiskWhy}`);
  return str(parts.join(' · '), 400) || 'Ra Strategies pool';
}

function favouriteSide(leg, catalogueEvent) {
  const home = num(catalogueEvent?.odds?.home);
  const away = num(catalogueEvent?.odds?.away);
  if (home > 1 && away > 1) return home < away ? 'home' : away < home ? 'away' : 'level';
  if (leg.homeOdds > 1 && leg.awayOdds > 1) return leg.homeOdds < leg.awayOdds ? 'home' : leg.awayOdds < leg.homeOdds ? 'away' : 'level';
  if (leg.favourite === 'home' || leg.favourite === 'h' || leg.favourite === '1') return 'home';
  if (leg.favourite === 'away' || leg.favourite === 'a' || leg.favourite === '2') return 'away';
  return '';
}

/** Ultimate's own v1 rules for one leg. '' keeps it. */
function ruleDropInner(leg, { now = Date.now(), catalogueEvent = null, cuts = null } = {}) {
  const excluded = excludedCountryReason(leg) || excludedCountryReason(catalogueEvent);
  if (excluded) return excluded;
  const mid = String(leg.marketId);
  const oid = String(leg.outcomeId);
  const key = leg.market || '';
  const text = `${leg.label} ${key}`.toLowerCase();
  if (leg.kickMs && leg.kickMs <= now) return 'kicked off';
  if (mid === '60180') return 'market 60180 is not used';
  if (mid === '10' || key.startsWith('dc-') || /double chance/.test(text)) return 'double chance is not used';
  if (mid === '16' || /\bah\b|handicap/.test(text)) {
    if (/(^|[^0-9])[+]?0(\.0)?$|hcp=0(\.0)?($|[^.0-9])|[+]0\.5|hcp=0\.5|0:0\.5/.test(`${leg.specifier} ${leg.label}`)) return 'AH +0.5 / AH 0 is not used';
    return 'Asian handicap is not on the Ultimate list';
  }
  if (key === 'btts-no' || (mid === '29' && oid === '76') || /\bng\b|no goal|btts.?no|both teams to score.?no/.test(text)) return 'NG is not used';
  if (key.startsWith('under') || key.includes('-under') || oid === '13' || /\bunder\b/.test(text)) return 'no Unders';
  if (key === 'away' || key === '2up-away' || key === 'dnb-away' || key === 'fh-away' || (mid === '1' && oid === '3') || (mid === '60100' && oid !== '1')) return 'no away win';
  if (key === 'dnb-home' || mid === '11') return 'draw no bet (AH 0) is not used';
  if (key === 'home' || key === 'draw' || mid === '1') return 'a win is booked as 2UP (60100), not 1X2';
  if (!key) return `selection ${mid}/${leg.specifier || '-'}/${oid} is not a known SportyBet selection`;
  if (!ULT_MARKETS.has(key)) return `${key} is not on the Ultimate market list`;
  if (!listedMarket(key)) return `${key} is not on the published odds table`;
  if (leg.comparables !== true) return leg.comparables === false ? 'no league price comparables' : 'comparables flag missing';
  if (!(leg.odds >= ULT_ODDS_MIN - 1e-9 && leg.odds <= ULT_ODDS_MAX + 1e-9)) return `price ${leg.odds} is outside ${ULT_ODDS_MIN.toFixed(2)}–${ULT_ODDS_MAX.toFixed(2)}`;
  if (!priceAllowed(key, leg.odds, { minFloor: ULT_ODDS_MIN, maxCap: ULT_ODDS_MAX })) return `price ${leg.odds} is outside the published odds table for ${key}`;
  const senior = dropReason(leg.country || catalogueEvent?.country || '', leg.league || catalogueEvent?.tournament || '', leg.home, leg.away);
  if (senior) return senior;
  if (AMATEUR_RE.test(`${leg.country} ${leg.league}`)) return 'amateur / regional tier';
  if (key === '2up-home') {
    const fav = favouriteSide(leg, catalogueEvent);
    if (fav !== 'home') return fav ? `2UP only when the home team is favourite (${fav === 'level' ? 'level prices' : 'away favourite'})` : '2UP only when the home team is favourite (1X2 prices unknown)';
  }
  // Unbookable: SportyBet's fixture list has this match with prices, but not this selection.
  const ck = catalogueKey(key);
  if (ck && catalogueEvent?.odds && Object.keys(catalogueEvent.odds).length >= 3 && !(num(catalogueEvent.odds[ck]) > 1.01)) {
    return 'not offered on SportyBet now (unbookable)';
  }
  if (cuts) {
    const m = cuts.markets?.[marketBucket(key)];
    if (m) return `bucket cut: ${key} hit ${Math.round(m.rate * 100)}% over ${m.n} settled Ultimate legs`;
    const l = cuts.leagues?.[leagueBucket(leg.league)];
    if (l) return `bucket cut: ${leg.league} hit ${Math.round(l.rate * 100)}% over ${l.n} settled Ultimate legs`;
  }
  return '';
}

export function ruleDrop(leg, options = {}) {
  const reason = ruleDropInner(leg, options);
  if (reason) return reason;
  const event = options.catalogueEvent;
  const subject = {
    ...leg,
    country: leg?.country || event?.country || '',
    tournament: leg?.league || leg?.tournament || event?.tournament || '',
    league: leg?.league || event?.tournament || '',
    eventId: leg?.eventId || event?.eventId,
  };
  if (holdQualified(subject, leg?.market)) return LEAGUE_HOLD;
  const judged = {
    ...subject,
    hpos: leg?.hpos || event?.hpos,
    apos: leg?.apos || event?.apos,
    tableN: leg?.tableN || event?.tableN,
    tableSource: leg?.tableSource || event?.tableSource || '',
    market: leg?.market || '',
  };
  const pedigree = pedigreeLegVerdict(judged);
  if (pedigree.drop) return pedigree.reason;
  return '';
}

const CATALOGUE_KEYS = { over15: 'over-15', over25: 'over-25', over35: 'over-35', 'home-score': 'home-over-05', 'away-score': 'away-over-05', 'home-over15': 'home-over-15', 'away-over15': 'away-over-15', btts: 'btts-yes' };
function catalogueKey(market) {
  return CATALOGUE_KEYS[market] || '';
}

/** The stored and booked shape of a kept leg. Odds follow the published table intersected with 1.20–1.45. */
export function bookLeg(leg, catalogueEvent = null) {
  return {
    eventId: leg.eventId,
    match: leg.match,
    home: leg.home,
    away: leg.away,
    homeId: catalogueEvent?.homeId || leg.homeId || '',
    awayId: catalogueEvent?.awayId || leg.awayId || '',
    league: leg.league,
    tournament: leg.league,
    country: leg.country || catalogueEvent?.country || '',
    kickMs: leg.kickMs,
    kickoff: leg.kickoff,
    market: leg.market,
    grade: leg.market,
    marketId: leg.marketId,
    specifier: leg.specifier || null,
    outcomeId: leg.outcomeId,
    label: leg.label,
    odds: leg.odds,
    reason: legReason(leg),
    highRisk: leg.highRisk || undefined,
    highRiskWhy: leg.highRisk ? leg.highRiskWhy : undefined,
    rank: leg.rank,
    strategy: ULTIMATE_STRATEGY,
    side: leg.market.startsWith('home') || leg.market === '2up-home' ? 'home' : leg.market.startsWith('away') ? 'away' : '',
    hpos: catalogueEvent?.hpos ?? leg.hpos ?? null,
    apos: catalogueEvent?.apos ?? leg.apos ?? null,
    tableN: catalogueEvent?.tableN ?? leg.tableN ?? null,
    tableSource: catalogueEvent?.tableSource || leg.tableSource || '',
  };
}

/**
 * Re-check a parsed pool. Keeps Ra's rank order, one leg per match (the best-ranked one).
 * @returns {{ kept: object[], dropped: {rank:number, eventId:string, match:string, label:string, reason:string}[] }}
 */
export function selectPool(parsed, { now = Date.now(), catalogue = [], cuts = null } = {}) {
  const byId = new Map();
  for (const event of catalogue || []) {
    const id = String(event?.eventId || event?.id || '');
    if (id) byId.set(id, event);
  }
  const kept = [];
  const dropped = [];
  const seen = new Set();
  const order = [...(parsed?.legs || [])].sort((a, b) => a.index - b.index);
  for (const leg of order) {
    const event = byId.get(leg.eventId) || null;
    let reason = ruleDrop(leg, { now, catalogueEvent: event, cuts });
    if (!reason && seen.has(leg.eventId)) reason = 'second leg on the same match (the better-ranked one is kept)';
    if (reason === LEAGUE_HOLD) continue;
    if (reason) {
      dropped.push({ rank: leg.rank, eventId: leg.eventId, match: leg.match, label: leg.label, reason });
      continue;
    }
    seen.add(leg.eventId);
    kept.push(bookLeg(leg, event));
  }
  for (const row of parsed?.invalid || []) dropped.push({ rank: row.index + 1, eventId: row.leg.eventId, match: row.leg.home && row.leg.away ? `${row.leg.home} vs ${row.leg.away}` : '', label: row.leg.label || '', reason: `invalid: ${row.reason}` });
  dropped.sort((a, b) => a.rank - b.rank);
  return { kept, dropped };
}

/** Slip label from its rung and size (computed at view time, so a read-back drop keeps the label honest). */
export function ultimateLabel(rung, legCount) {
  const r = Number(rung) || 0;
  if (r > 0 && r < ULT_SLIP_RUNG) return `Top ${r}`;
  const n = r > ULT_SLIP_RUNG ? r - ULT_SLIP_RUNG : 1;
  return legCount < ULT_SLIP_MIN ? `Slip ${n} · SHORT` : `Slip ${n}`;
}

/**
 * Plan the day's codes from the usable legs, in rank order (one leg per match).
 * - Fewer than 5: nothing.
 * - Quiet day (fewer than 30): ONE SHORT slip of every usable leg, plus a top-10 code when there are 10 or more.
 * - 30 or more: k = floor(N / 30) slips (at most 5), cut from the ranked list in order, each 30–50 legs. Slip 1 holds
 *   the best ranks, so slip 2+ never reuses slip 1's top 10, and each match sits on one slip (the cap is 2).
 *   Ladder: a top-10 and a top-20 code from slip 1.
 * No padding, ever.
 * @returns {{ rung:number, label:string, legs:object[] }[]}
 */
export function ultimateGroups(ranked) {
  const seen = new Set();
  const legs = [];
  for (const leg of ranked || []) {
    const id = String(leg?.eventId || '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    legs.push(leg);
  }
  const n = legs.length;
  if (n < ULT_FLOOR) return [];
  const groups = [];
  if (n < ULT_SLIP_MIN) {
    groups.push({ rung: ULT_SLIP_RUNG + 1, label: ultimateLabel(ULT_SLIP_RUNG + 1, n), legs });
    if (n >= ULT_LADDER[0]) groups.push({ rung: ULT_LADDER[0], label: ultimateLabel(ULT_LADDER[0], ULT_LADDER[0]), legs: legs.slice(0, ULT_LADDER[0]) });
    return groups;
  }
  const k = Math.max(1, Math.min(ULT_MAX_SLIPS, Math.floor(n / ULT_SLIP_MIN)));
  const used = Math.min(n, k * ULT_SLIP_MAX);
  const base = Math.floor(used / k);
  let extra = used - base * k;
  let at = 0;
  for (let i = 1; i <= k; i += 1) {
    const size = Math.min(ULT_SLIP_MAX, base + (extra > 0 ? 1 : 0));
    if (extra > 0) extra -= 1;
    const slip = legs.slice(at, at + size);
    at += size;
    groups.push({ rung: ULT_SLIP_RUNG + i, label: ultimateLabel(ULT_SLIP_RUNG + i, slip.length), legs: slip });
  }
  const first = groups[0].legs;
  for (const size of ULT_LADDER) {
    if (first.length > size) groups.push({ rung: size, label: ultimateLabel(size, size), legs: first.slice(0, size) });
  }
  return groups;
}

/** Monday (YYYY-MM-DD) of the GMT week holding `ms`. */
export function mondayOf(ms) {
  const date = new Date(ms);
  const dow = date.getUTCDay();
  const delta = dow === 0 ? -6 : 1 - dow;
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + delta)).toISOString().slice(0, 10);
}

/**
 * Weekly bucket cut from settled Ultimate legs ({ day, market, league, status } with status won | lost).
 * Uses the ULT_CUT_WINDOW_DAYS days before this week's Monday, so the cut is fixed for the week.
 */
export function computeCuts(hits, { now = Date.now() } = {}) {
  const monday = mondayOf(now);
  const end = Date.parse(`${monday}T00:00:00Z`);
  const start = end - ULT_CUT_WINDOW_DAYS * 86400000;
  const markets = new Map();
  const leagues = new Map();
  const add = (map, key, won) => {
    const row = map.get(key) || { n: 0, won: 0 };
    row.n += 1;
    if (won) row.won += 1;
    map.set(key, row);
  };
  for (const hit of hits || []) {
    const kick = Date.parse(`${hit?.day || ''}T12:00:00Z`);
    if (!(kick >= start && kick < end)) continue;
    if (hit.status !== 'won' && hit.status !== 'lost') continue;
    add(markets, marketBucket(hit.market), hit.status === 'won');
    add(leagues, leagueBucket(hit.league), hit.status === 'won');
  }
  const cut = (map) => {
    const out = {};
    for (const [key, row] of map) {
      const rate = row.won / row.n;
      if (row.n >= ULT_CUT_MIN && rate < ULT_CUT_RATE - 1e-9) out[key] = { n: row.n, won: row.won, rate: Math.round(rate * 1000) / 1000 };
    }
    return out;
  };
  return { week: monday, from: new Date(start).toISOString().slice(0, 10), to: new Date(end - 86400000).toISOString().slice(0, 10), markets: cut(markets), leagues: cut(leagues) };
}

/** Rules shown on the strategy page. */
export function ultimateRules() {
  return [
    'Ra Strategies sends a vetted, ranked pool every day by 09:00 GMT; Betspapa re-checks every leg and keeps Ra’s rank order.',
    `Every leg is two-sided (both teams’ form backs it) with a verified league price fit; legs without league price comparables are dropped. Price ${ULT_ODDS_MIN.toFixed(2)}–${ULT_ODDS_MAX.toFixed(2)}.`,
    'Markets: Over 1.5, team to score (both sides back it), Over 2.5 only when it is the league’s or the teams’ profile, and 2UP only for a home favourite. No away win, no Unders, no NG, no double chance, no AH +0.5 or AH 0, no market 60180.',
    'Senior sides only: no youth, reserve/B, women’s, SRL or amateur/regional sides. No top-5 v top-5 or bottom-3 v bottom-3.',
    `A full slip has ${ULT_SLIP_MIN}+ legs (up to ${ULT_SLIP_MAX}). Busy days get several ${ULT_SLIP_MIN}+ slips; a match sits on at most 2 slips and slip 2+ never reuses slip 1’s top 10. Plus a top-10 and a top-20 code from slip 1.`,
    `Quiet day: fewer than ${ULT_SLIP_MIN} legs qualify, so one SHORT slip of what qualifies (no padding) plus a top-10 code when 10 or more qualify. Fewer than ${ULT_FLOOR}: no code.`,
    `Every leg has its reason; borderline legs are marked HIGH RISK. Each Monday, any market or league below ${Math.round(ULT_CUT_RATE * 100)}% over ${ULT_CUT_MIN}+ settled Ultimate legs (last ${ULT_CUT_WINDOW_DAYS} days) is cut automatically.`,
    'Booked once a day on SportyBet (Football.com mirror). A booked code stays; it is re-booked only when an unstarted leg becomes unavailable.',
  ];
}
