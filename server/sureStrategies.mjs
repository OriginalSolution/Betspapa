/**
 * 80% Sure (S35) and 100-odds Sure (S36). Owner's rules, passed on by his Ra Strategies agent on 10 Dec 2026.
 * These standing rules apply to S35/S36 only; no other strategy reads this file.
 *
 * Leg rules (both):
 * - Markets: home / away team over 0.5 (two-sided: the team scores often AND the opponent concedes often), match
 *   Over 1.5, match Over 2.5, and "Win" booked as 2UP (SportyBet market 60100). No NG, no double chance, no DNB /
 *   AH 0 / AH +0.5, no market 60180, and no Unders for now.
 * - Each leg is priced 1.20–1.45 on SportyBet Ghana.
 * - Data backing: from each team's last 10 finished games (at least 6) and the head-to-head (3+ meetings), every
 *   source must reach 70% (7 of 10) and the average must be above 80%.
 * - League price fit: the price must be at most 8% above the median price of the same market in the same league on
 *   the day's board (at least 2 other priced fixtures). A league with fewer comparables is DROPPED, not capped
 *   (Ra's record, 1 won and 23 lost, traced most misses to legs without comparables).
 * - Busy day (300+ senior fixtures that day): known and capable leagues only.
 * - Hard filter: youth, reserve / B teams, women's, SRL / virtual and amateur sides (Welsh Cymru leagues,
 *   Spanish Tercera, regional tiers). Israeli leagues and Greece are a standing exclusion. Top-5 v top-5 and bottom-3 v bottom-3 are dropped.
 */
import { excludedCountryReason } from '../src/lib/excludedCountry.mjs';
import { standingsVerdict } from './standingsFilter.mjs';
import { loseMarketVerdict } from './pedigreeGate.mjs';
import { LEAGUE_HOLD, holdQualified } from './leagueBlacklist.mjs';
import { isSenior } from './bankerFilters.mjs';
import { strongerSide } from './strongerSide.mjs';
import { leagueKeyOf, displayLeague } from './leagueStats.mjs';
import { extraPriceOf, extraMarketLabel, uidKey, pairKey, attachTables } from './extraStrategies.mjs';
import { priceAllowed } from './oddsRange.mjs';
import { hasLeagueTable } from './standingsFilter.mjs';

export const SURE80 = 'sure80';
export const SURE100 = 'sure100';
export const SURE_STRATEGIES = [SURE80, SURE100];
export const SURE_BAND = [1.2, 1.45];
export const SURE_MIN = 0.8;
export const SURE_CLEAR = 0.85;
export const SURE_SIDE_MIN = 0.7;
export const SURE_LAST_N = 10;
export const SURE_TEAM_MIN_N = 6;
export const SURE_SOLID_N = 8;
export const SURE_H2H_MIN_N = 3;
export const SURE_FIT_RATIO = 1.08;
export const SURE_FIT_NEAR = 1.03;
export const SURE_FIT_MIN_N = 2;
export const SURE_CODE_MAX_LEGS = 25;
export const SURE_CODE_MIN_TOTAL = 25;
export const SURE100_TARGET = 95;
export const SURE100_MIN_ACCEPT = 90;
export const SURE_BUSY_FIXTURES = 300;
export const SURE_KICK_MARGIN_MS = 30 * 60_000;
export const SURE_MAX_CODES_PER_MATCH = 2;
/** Lean day: when the pool cannot reach the target, one SHORT code books every qualifier (never padded) if at least this many qualify. */
export const SURE_SHORT_MIN_LEGS = 2;
export const SURE_MARKETS = ['home-score', 'away-score', 'over15', 'over25', '2up-home', '2up-away'];
/** Never booked on S35/S36 (owner): NG, double chance, DNB / AH 0 / AH +0.5, market 60180, Unders. */
export const SURE_BANNED_RE = /btts-no|^dc-|dnb|ahc|hcp|60180|under/i;

const JUNK_RE = /srl|simulated|esoccer|e-?football|virtual/i;
/** Amateur and regional tiers (owner list plus the obvious regional names). */
const AMATEUR_RE = /cymru|\bliga alef\b|\bliga bet\b|tercera|\bregional|oberliga|landesliga|verbandsliga|bezirksliga|amateur|isthmian|northern premier|southern league|national league (north|south)|\bstate league|\bnpl\b|non[- ]league|\bdivision d'honneur\b/i;
const RESERVE_RE = /\bii\b|\biii\b| 2$| b$|\bjong\b|\bu-?1\d\b|\bu-?2[0-3]\b|\bw$|\breserves?\b|\bcastilla\b|\batl[eè]tic\b|\bacademy\b|\bfutures?\b/i;
const SENIOR_OK_RE = /\bwillem ii\b/i;

/** Busy-day allow list: known competitions plus capable senior top flights (from Ra's busy_day.json; Wales removed). */
const KNOWN = {
  england: ['premier league', 'championship', 'fa cup', 'efl cup', 'league cup', 'carabao cup'],
  spain: ['laliga', 'laliga hypermotion', 'laliga 2', 'copa del rey', 'supercopa*'],
  germany: ['bundesliga', '2. bundesliga', 'dfb pokal', 'dfb-pokal'],
  italy: ['serie a', 'serie b', 'coppa italia', 'supercoppa*'],
  france: ['ligue 1', 'ligue 2', 'coupe de france'],
  netherlands: ['eredivisie', 'eerste divisie', 'knvb beker'],
  portugal: ['liga portugal', 'primeira liga', 'liga portugal 2', 'taca de portugal', 'taca da liga'],
  belgium: ['pro league', 'challenger pro league', 'belgian cup', 'croky cup'],
  scotland: ['premiership', 'championship', 'scottish cup', 'league cup'],
  turkiye: ['super lig', '1. lig', 'turkiye kupasi'],
  brazil: ['brasileiro serie a', 'brasileiro serie b', 'copa do brasil'],
  argentina: ['primera lpf', 'liga profesional', 'primera nacional', 'copa argentina', 'copa de la liga*'],
  usa: ['mls', 'us open cup', 'leagues cup'],
  mexico: ['liga mx', 'copa mx'],
  'international clubs': ['uefa champions league', 'uefa europa league', 'uefa conference league', 'uefa europa conference league', 'uefa super cup', 'conmebol libertadores', 'copa libertadores', 'conmebol sudamericana', 'copa sudamericana', 'caf champions league', 'caf confederation cup', 'afc champions league*', 'concacaf champions cup', 'fifa club world cup', 'fifa intercontinental cup'],
  international: ['fifa world cup*', 'world cup*', 'uefa nations league*', 'uefa euro*', 'copa america*', 'africa cup of nations*', 'afc asian cup*', 'concacaf gold cup*'],
  austria: ['bundesliga'], switzerland: ['super league'], greece: ['super league*'], denmark: ['superliga'],
  norway: ['eliteserien'], sweden: ['allsvenskan'], finland: ['veikkausliiga'], poland: ['ekstraklasa'],
  czechia: ['1. liga'], 'czech republic': ['1. liga'], slovakia: ['superliga'], croatia: ['hnl'], serbia: ['superliga'], slovenia: ['prvaliga'],
  hungary: ['nb i'], romania: ['superliga', 'liga i'], bulgaria: ['parva liga'], ukraine: ['premier league'],
  russia: ['premier league'], cyprus: ['1st division'], israel: ['premier league', "ligat ha'al"],
  ireland: ['premier division'], 'northern ireland': ['premiership'], iceland: ['besta deild*'],
  'bosnia and herzegovina': ['premijer liga'], albania: ['kategoria superiore'], kosovo: ['superliga'],
  'north macedonia': ['1. mfl'], montenegro: ['1. cfl'], georgia: ['erovnuli liga'], armenia: ['premier league'],
  azerbaijan: ['premier league'], kazakhstan: ['premier league'], belarus: ['vysshaya liga'], moldova: ['super liga'],
  estonia: ['premium liiga'], latvia: ['virsliga'], lithuania: ['a lyga'], luxembourg: ['division nationale'],
  malta: ['premier league'], japan: ['j1 league'], 'republic of korea': ['k-league 1'], china: ['chinese super league'],
  'saudi arabia': ['saudi pro league', 'pro league'], qatar: ['stars league'], 'united arab emirates': ['arabian gulf league', 'pro league'],
  iran: ['pro league'], iraq: ['stars league'], india: ['indian super league'], australia: ['a-league*'],
  thailand: ['thai league 1'], vietnam: ['v-league 1'], indonesia: ['super league', 'liga 1'], malaysia: ['super league'],
  uzbekistan: ['superliga'], egypt: ['premier league'], morocco: ['botola pro'], algeria: ['ligue 1'], tunisia: ['ligue 1'],
  'south africa': ['premiership', 'betway premiership'], nigeria: ['premier league'], ghana: ['premier league'],
  kenya: ['premier league'], tanzania: ['premier league'], cameroon: ['elite one'], senegal: ['ligue 1'],
  'ivory coast': ['ligue 1'], mali: ['ligue 1'], angola: ['girabola'], zambia: ['super league'], uganda: ['premier league'],
  colombia: ['liga dimayor', 'primera a'], chile: ['primera division'], uruguay: ['primera division'],
  paraguay: ['division de honor', 'primera division'], ecuador: ['ligapro*'], peru: ['liga 1'],
  bolivia: ['division profesional'], venezuela: ['primera division'], 'costa rica': ['primera division'],
  honduras: ['liga nacional'], guatemala: ['liga nacional'], 'el salvador': ['primera division'], panama: ['liga panamena'],
  jamaica: ['premier league'], canada: ['canadian premier league'],
};

function norm(text) {
  return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function knownLeague(country, league) {
  const list = KNOWN[norm(country)];
  if (!list) return false;
  const name = norm(league);
  return list.some((pattern) => (pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern));
}

/** '' when the fixture may be used, else the reason it is filtered out. */
export function sureFilterReason(event) {
  const excluded = excludedCountryReason(event);
  if (excluded) return excluded;
  const country = event?.country || '';
  const league = event?.tournament || event?.league || '';
  const home = event?.home || '';
  const away = event?.away || '';
  const blob = `${country} ${league} ${home} ${away}`;
  if (JUNK_RE.test(blob)) return 'SRL / virtual';
  if (!isSenior(country, league, home, away)) return 'youth / reserve / women';
  if ([home, away].some((name) => !SENIOR_OK_RE.test(name) && RESERVE_RE.test(name))) return 'reserve / B team';
  if (AMATEUR_RE.test(`${country} ${league}`) || norm(country) === 'wales') return 'amateur / regional tier';
  return '';
}

function kickMsOf(row) {
  if (Number.isFinite(row?.kickMs) && row.kickMs > 0) return row.kickMs;
  const parsed = Date.parse(row?.kickoff || '');
  return Number.isFinite(parsed) ? parsed : 0;
}

function before(rows, cutMs) {
  return (rows || []).filter((row) => Number(row.kickMs) < cutMs && Number.isFinite(row.ftHome) && Number.isFinite(row.ftAway));
}

function lastN(rows, n) {
  const sorted = [...rows].sort((a, b) => a.kickMs - b.kickMs);
  return sorted.length <= n ? sorted : sorted.slice(sorted.length - n);
}

/** Each team's own goals for / against, newest last. */
export function teamGames(indexes, teamId, cutMs, n = SURE_LAST_N) {
  const id = uidKey(teamId);
  if (!id) return [];
  return lastN(before(indexes?.byTeam?.get(id) || [], cutMs), n).map((row) => {
    const home = uidKey(row.homeId) === id;
    return { gf: home ? row.ftHome : row.ftAway, ga: home ? row.ftAway : row.ftHome };
  });
}

/** Meetings oriented to today's home side: gf = today's home team goals. */
export function meetings(indexes, homeId, awayId, cutMs, n = 6) {
  const key = pairKey(homeId, awayId);
  if (!key) return [];
  const home = uidKey(homeId);
  return lastN(before(indexes?.byPair?.get(key) || [], cutMs), n).map((row) => {
    const isHome = uidKey(row.homeId) === home;
    return { gf: isHome ? row.ftHome : row.ftAway, ga: isHome ? row.ftAway : row.ftHome };
  });
}

function count(rows, fn) {
  return rows.filter(fn).length;
}

/**
 * Data estimate for one market, Ra's 80% Sure method: the home-side rate, the away-side rate and (3+ meetings) the
 * H2H rate. Any source under 70% gives 0. Returns { p, parts: [{label, hits, n}] } or null with too few games.
 */
export function sureEstimate(market, home, away, h2h, names = {}) {
  if (home.length < SURE_TEAM_MIN_N || away.length < SURE_TEAM_MIN_N) return null;
  const hn = names.home || 'Home';
  const an = names.away || 'Away';
  const useH2h = h2h.length >= SURE_H2H_MIN_N;
  let parts;
  if (market === 'home-score' || market === 'away-score') {
    const mine = market === 'home-score' ? home : away;
    const theirs = market === 'home-score' ? away : home;
    const me = market === 'home-score' ? hn : an;
    const them = market === 'home-score' ? an : hn;
    parts = [
      { label: `${me} scored`, hits: count(mine, (g) => g.gf > 0), n: mine.length },
      { label: `${them} conceded`, hits: count(theirs, (g) => g.ga > 0), n: theirs.length },
    ];
    if (useH2h) parts.push({ label: 'H2H', hits: count(h2h, (g) => (market === 'home-score' ? g.gf : g.ga) > 0), n: h2h.length });
  } else if (market === 'over15' || market === 'over25') {
    const line = market === 'over15' ? 1.5 : 2.5;
    const hit = (g) => g.gf + g.ga > line;
    parts = [
      { label: `${hn} games`, hits: count(home, hit), n: home.length },
      { label: `${an} games`, hits: count(away, hit), n: away.length },
    ];
    if (useH2h) parts.push({ label: 'H2H', hits: count(h2h, hit), n: h2h.length });
  } else if (market === '2up-home' || market === '2up-away') {
    const mine = market === '2up-home' ? home : away;
    const theirs = market === '2up-home' ? away : home;
    const me = market === '2up-home' ? hn : an;
    const them = market === '2up-home' ? an : hn;
    parts = [
      { label: `${me} won`, hits: count(mine, (g) => g.gf > g.ga), n: mine.length },
      { label: `${them} lost`, hits: count(theirs, (g) => g.gf < g.ga), n: theirs.length },
    ];
    if (useH2h) parts.push({ label: 'H2H', hits: count(h2h, (g) => (market === '2up-home' ? g.gf > g.ga : g.ga > g.gf)), n: h2h.length });
    const avg = (rows, key) => rows.reduce((sum, g) => sum + g[key], 0) / rows.length;
    // Goals for and against must back the pick (Ra's rule for results markets).
    if (!(avg(mine, 'gf') > avg(theirs, 'gf') && avg(mine, 'ga') < avg(theirs, 'ga'))) return { p: 0, parts, why: 'goals for / against do not back the win' };
  } else {
    return null;
  }
  const rates = parts.map((part) => part.hits / part.n);
  if (Math.min(...rates) < SURE_SIDE_MIN - 1e-9) return { p: 0, parts, why: 'a source is under 70%' };
  const p = rates.reduce((sum, rate) => sum + rate, 0) / rates.length;
  return { p: Math.round(p * 1000) / 1000, parts };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** {league|market: [{eventId, price}]} over the whole day's board. */
export function leaguePrices(board, priceOf = extraPriceOf) {
  const out = new Map();
  for (const event of board || []) {
    const league = leagueKeyOf(event);
    if (!league) continue;
    for (const market of SURE_MARKETS) {
      const price = priceOf(event, market);
      if (!(price > 1)) continue;
      const key = `${league}|${market}`;
      const rows = out.get(key) || [];
      rows.push({ eventId: event.eventId, price });
      out.set(key, rows);
    }
  }
  return out;
}

export function leagueFit(event, market, price, prices) {
  const others = (prices.get(`${leagueKeyOf(event)}|${market}`) || []).filter((row) => row.eventId !== event.eventId).map((row) => row.price);
  if (others.length < SURE_FIT_MIN_N) return { fit: false, median: null, n: others.length, why: 'no league price comparables' };
  const typical = Math.round(median(others) * 1000) / 1000;
  return { fit: price <= typical * SURE_FIT_RATIO + 1e-9, median: typical, n: others.length, near: price > typical * SURE_FIT_NEAR + 1e-9, why: 'price above the league’s typical price' };
}

export function busyDay(board, day) {
  const n = (board || []).filter((event) => {
    const kick = kickMsOf(event);
    return kick && new Date(kick).toISOString().slice(0, 10) === day && !sureFilterReason(event);
  }).length;
  return { busy: n >= SURE_BUSY_FIXTURES, fixtures: n };
}

function pct(value) {
  return `${Math.round(value * 100)}%`;
}

function marketText(market, event) {
  if (market === 'home-score') return `${event.home} to score`;
  if (market === 'away-score') return `${event.away} to score`;
  if (market === '2up-home') return `${event.home} win (2UP)`;
  if (market === '2up-away') return `${event.away} win (2UP)`;
  return extraMarketLabel(market);
}

/**
 * Best S35/S36 leg for one fixture, or { skip } with the reason.
 * ctx: { indexes, prices (leaguePrices of the whole day's board), busy, now, priceOf }.
 */
export function pickSure(event, ctx) {
  const priceOf = ctx.priceOf || extraPriceOf;
  const kick = kickMsOf(event);
  if (!kick) return { skip: 'no kick-off' };
  if (kick < (ctx.now || 0) + SURE_KICK_MARGIN_MS) return { skip: 'kicks off within 30 minutes' };
  if (!/^sr:match:\d+$/.test(String(event.eventId || ''))) return { skip: 'no sportradar id' };
  const filtered = sureFilterReason(event);
  if (filtered) return { skip: filtered };
  if (ctx.busy && !knownLeague(event.country, event.tournament || event.league)) return { skip: 'busy day: not a known or capable league' };
  const standing = standingsVerdict(event);
  if (standing.drop) return { skip: standing.reason };
  const home = teamGames(ctx.indexes, event.homeId, kick);
  const away = teamGames(ctx.indexes, event.awayId, kick);
  if (home.length < SURE_TEAM_MIN_N || away.length < SURE_TEAM_MIN_N) return { skip: `fewer than ${SURE_TEAM_MIN_N} finished games for a team` };
  const h2h = meetings(ctx.indexes, event.homeId, event.awayId, kick);
  const names = { home: event.home || 'Home', away: event.away || 'Away' };
  const misses = {};
  const miss = (why) => { misses[why] = (misses[why] || 0) + 1; };
  const cands = [];
  for (const market of SURE_MARKETS) {
    if (SURE_BANNED_RE.test(market)) continue;
    const price = priceOf(event, market);
    if (!(price >= SURE_BAND[0] - 1e-9 && price <= SURE_BAND[1] + 1e-9)) { miss('no market in 1.20–1.45'); continue; }
    if (!priceAllowed(market, price, { minFloor: SURE_BAND[0], maxCap: SURE_BAND[1] })) { miss('outside the published odds table'); continue; }
    if (market === 'home-score' || market === 'away-score') {
      if (!hasLeagueTable(event)) { miss('no official league table'); continue; }
      const stronger = strongerSide(event.hpos, event.apos);
      const want = market === 'home-score' ? 'home' : 'away';
      if (!stronger || stronger !== want) { miss('the other side is higher on the table'); continue; }
    }
    if (market.startsWith('2up')) {
      // A win needs a table with the backed side placed higher.
      const mine = market === '2up-home' ? event.hpos : event.apos;
      const theirs = market === '2up-home' ? event.apos : event.hpos;
      if (!(Number(mine) > 0 && Number(theirs) > 0 && Number(mine) < Number(theirs))) { miss('win needs the side higher on the table'); continue; }
    }
    const lose = loseMarketVerdict({ ...event, market });
    if (lose.applies && lose.drop) { miss(lose.reason); continue; }
    const fit = leagueFit(event, market, price, ctx.prices);
    if (!fit.fit) { miss(fit.why); continue; }
    const est = sureEstimate(market, home, away, h2h, names);
    if (!est || !(est.p > SURE_MIN + 1e-9)) { miss(est?.why || 'data 80% or less'); continue; }
    cands.push({ market, price, est, fit });
  }
  if (!cands.length) {
    // A priced market that failed a data or fit check says more than the markets that were not priced in band.
    const specific = Object.entries(misses).filter(([why]) => why !== 'no market in 1.20–1.45');
    const top = (specific.length ? specific : Object.entries(misses)).sort((a, b) => b[1] - a[1])[0];
    return { skip: top ? top[0] : 'no market in 1.20–1.45' };
  }
  cands.sort((a, b) => b.est.p - a.est.p || a.price - b.price);
  const best = cands[0];
  const risk = [];
  if (best.est.p < SURE_CLEAR - 1e-9) risk.push(`data ${pct(best.est.p)} is close to the 80% line`);
  if (Math.min(home.length, away.length) < SURE_SOLID_N) risk.push(`only ${Math.min(home.length, away.length)} recent games for one team`);
  if (best.est.parts.some((part) => Math.abs(part.hits / part.n - SURE_SIDE_MIN) < 1e-9)) risk.push('one source is exactly 70%');
  if (best.fit.near) risk.push(`price is near the top of the league range (typical ${best.fit.median.toFixed(2)})`);
  if (best.fit.n === SURE_FIT_MIN_N) risk.push('only 2 league comparables');
  if (holdQualified(event, best.market)) return { skip: LEAGUE_HOLD };
  const highRisk = risk.length > 0;
  const backing = best.est.parts.map((part) => `${part.label} ${part.hits}/${part.n}`).join(', ');
  const reason = `${highRisk ? 'HIGH RISK · ' : ''}${marketText(best.market, event)} @${best.price.toFixed(2)}: ${backing}${h2h.length >= SURE_H2H_MIN_N ? '' : ' (no usable H2H)'}; data ${pct(best.est.p)}; league typical ${best.fit.median.toFixed(2)} from ${best.fit.n} games.${highRisk ? ` Borderline: ${risk.join('; ')}.` : ''}`;
  return {
    leg: {
      eventId: event.eventId,
      home: event.home || '',
      away: event.away || '',
      homeId: event.homeId || '',
      awayId: event.awayId || '',
      league: displayLeague(event),
      tournament: event.tournament || event.league || '',
      country: event.country || '',
      kickoff: new Date(kick).toISOString(),
      kickMs: kick,
      market: best.market,
      grade: best.market,
      label: extraMarketLabel(best.market),
      odds: best.price,
      confidence: best.est.p,
      dataP: best.est.p,
      leagueMedian: best.fit.median,
      comparables: best.fit.n,
      highRisk,
      highRiskWhy: risk.join('; '),
      reason,
      match: `${event.home || ''} vs ${event.away || ''}`.replace(/\s+/g, ' ').trim(),
      hpos: event.hpos || null,
      apos: event.apos || null,
      tableN: event.tableN || null,
      tableSource: event.tableSource || '',
    },
  };
}

/** Best-first: solid legs before HIGH RISK ones, then data strength, then the lower price, then kick-off. */
export function rankSure(legs) {
  return [...(legs || [])].sort((a, b) => Number(a.highRisk) - Number(b.highRisk) || b.dataP - a.dataP || a.odds - b.odds || a.kickMs - b.kickMs || String(a.eventId).localeCompare(String(b.eventId)));
}

export function productOf(legs) {
  return (legs || []).reduce((total, leg) => total * Number(leg.odds || 1), 1);
}

/**
 * 80% Sure codes: walk the ranked qualifiers and close a code as soon as it reaches 25 total odds (at most 25 legs).
 * As many codes as reach 25; the remainder that cannot reach 25 is not booked (no padding).
 * Lean day (owner, 14 Dec 2026, "Lean days still publish"): with `allowShort` and no full code possible, one SHORT code
 * holds every qualifier (at least SURE_SHORT_MIN_LEGS, at most 25 legs, still never padded) and is labelled "Code N · SHORT".
 */
export function sure80Groups(ranked, { exclude = new Set(), firstRung = 1, allowShort = false } = {}) {
  const groups = [];
  const used = new Set();
  let current = [];
  for (const leg of ranked || []) {
    if (exclude.has(leg.eventId) || used.has(leg.eventId)) continue;
    used.add(leg.eventId);
    current.push(leg);
    if (productOf(current) >= SURE_CODE_MIN_TOTAL - 1e-9) {
      const rung = firstRung + groups.length;
      groups.push({ rung, label: `Code ${rung}`, legs: current });
      current = [];
    } else if (current.length >= SURE_CODE_MAX_LEGS) {
      current = [];
    }
  }
  if (!groups.length && allowShort && current.length >= SURE_SHORT_MIN_LEGS) {
    groups.push({ rung: firstRung, label: `Code ${firstRung} · SHORT`, short: true, legs: current });
  }
  return groups;
}

/**
 * 100-odds Sure: one code from the ranked qualifiers, stopping once total odds reach about 100 (95 or more),
 * at most 25 legs. Short pool: no full code, and it is never extended into the next day. With `allowShort` a short pool
 * books one SHORT code with every qualifier (at least SURE_SHORT_MIN_LEGS, at most 25 legs, never padded).
 */
export function sure100Group(ranked, { usage = new Map(), allowShort = false } = {}) {
  const legs = [];
  const used = new Set();
  for (const leg of ranked || []) {
    if (used.has(leg.eventId) || (usage.get(leg.eventId) || 0) >= SURE_MAX_CODES_PER_MATCH) continue;
    if (/under/i.test(leg.market)) continue;
    used.add(leg.eventId);
    legs.push(leg);
    if (productOf(legs) >= SURE100_TARGET - 1e-9) return [{ rung: 1, label: '~100 odds', legs }];
    if (legs.length >= SURE_CODE_MAX_LEGS) break;
  }
  if (allowShort && legs.length >= SURE_SHORT_MIN_LEGS) return [{ rung: 1, label: '~100 odds · SHORT', short: true, legs }];
  return [];
}

/** Pick every fixture of the day for S35/S36. */
export function pickSureDay(board, indexes, { day, now = 0, priceOf = extraPriceOf, dayBoard = board } = {}) {
  const prices = leaguePrices(dayBoard, priceOf);
  const { busy, fixtures } = busyDay(dayBoard, day);
  const ctx = { indexes, prices, busy, now, priceOf };
  const legs = [];
  const skipped = {};
  const withTables = indexes?.tables ? attachTables(board || [], indexes.tables) : (board || []);
  for (const event of withTables) {
    const out = pickSure(event, ctx);
    if (out.skip === LEAGUE_HOLD) continue;
    if (out.leg) legs.push(out.leg);
    else skipped[out.skip] = (skipped[out.skip] || 0) + 1;
  }
  return { legs: rankSure(legs), skipped, busy, fixtures };
}

export function sureSkipWhy(result) {
  const parts = Object.entries(result?.skipped || {}).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([why, n]) => `${n} ${why}`);
  return parts.join('; ') || 'no fixture fits';
}

export function sureRules(id) {
  const legs = 'Each leg is priced 1.20–1.45 on SportyBet Ghana and also inside the published odds table for that market, and is one of: home or away team to score (the team scores often and the opponent concedes often), match Over 1.5, match Over 2.5, or a win booked as 2UP (market 60100). No NG, no double chance, no draw no bet / AH 0 / AH +0.5, no market 60180 and no Unders.';
  const data = 'Data backing: each team’s last 10 finished games (at least 6) and the head-to-head when there are 3 or more meetings. Every source must reach 70% (7 of 10) and the average must be above 80%. A win also needs the backed side higher on the table and better goals for and against.';
  const fit = 'League price fit: the price must be at most 8% above the typical (median) price for that market in the same league on the day’s board, from at least 2 other games. A league with fewer comparables is left out rather than capped, because most misses in the first 24 codes came from such leagues.';
  const filters = 'Left out: youth, reserve and B teams, women’s, SRL / virtual, amateur or regional sides (Welsh Cymru leagues, Spanish Tercera, regional tiers), every Israeli league, and Greece. Top-5 v top-5 and bottom-3 v bottom-3 are dropped. On a busy day (300+ fixtures) only known and capable leagues are used.';
  const risk = 'A leg is marked HIGH RISK when it is borderline: data under 85%, fewer than 8 recent games for a team, a source exactly at 70%, a price near the top of the league range, or only 2 comparables. Each leg carries its reason.';
  const stable = 'A match sits on at most 2 of the 80% Sure and 100-odds Sure codes. Codes stay the same all day once booked; one is replaced only if a leg becomes unavailable before kick-off. Every code is graded the next day in the record. SportyBet and Football.com (a Football.com code with the legs it lists, shown as “N of M legs”).';
  if (id === SURE80) {
    return [
      legs, data, fit, filters,
      'Codes: the day’s qualifiers, best first, are split into as many codes as reach 25 total odds, each with at most 25 legs. What is left over and cannot reach 25 is not booked; nothing is padded. Lean day: when the day’s qualifiers cannot reach 25 in total, one SHORT code holds every qualifier (at least 2) and says how many legs and total odds it has; it is replaced by a full code if the pool later reaches 25.',
      risk, stable,
    ];
  }
  return [
    legs, data, fit, filters,
    '100-odds Sure: one code from the same qualifiers, best first, stopping once total odds reach about 100 (95 or more), with at most 25 legs. If today’s pool cannot reach that, one SHORT code holds every qualifier (at least 2, at most 25 legs) with its total odds shown; it is never padded and never extended into the next day.',
    risk, stable,
  ];
}
