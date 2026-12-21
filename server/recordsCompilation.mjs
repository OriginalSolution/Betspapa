/**
 * Records compilations. Yesterday's settled record, last week's settled record,
 * and a blend of both, each rank today's open strategy legs and publish up to
 * 50 distinct slips. A lean day publishes only the distinct valid slips that
 * qualify. Nothing is padded.
 *
 * Booking is paced and resumable: each booked slip is written to disk at once,
 * share requests wait with jitter, and a 429 / bizCode 19411 backs off.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { writeJsonFile } from './jsonFile.mjs';
import { isExcludedCountryMatch, storedKickMs, storedLegOpen } from '../src/lib/excludedCountry.mjs';
import { isBlockedLeague } from './leagueBlacklist.mjs';
import { isDc12 } from './dc12.mjs';
import { filterCodesLegs } from './codesFilters.mjs';
import { guardPublishedLegs } from './slipValidator.mjs';
import { priceAllowed } from './oddsRange.mjs';
import { ntBlockedReason, ntBoost, ntDcx2StrictReason } from './ntRules.mjs';
import { marketFromLeg } from './masterSlips.mjs';
import { MIN_SLIP_LEGS, slipHasStarted } from './packSlips.mjs';
import { pedigreeLegVerdict } from './pedigreeGate.mjs';

export const RECORDS_YESTERDAY = 'records-yesterday';
export const RECORDS_WEEK = 'records-week';
export const RECORDS_COMBINED = 'records-combined';

export const RECORDS_COMPILATIONS = Object.freeze([
  { id: RECORDS_YESTERDAY, code: 'RY', name: "Yesterday's Records" },
  { id: RECORDS_WEEK, code: 'RW', name: "Last Week's Records" },
  { id: RECORDS_COMBINED, code: 'RC', name: 'Combined Records' },
]);

export const RECORDS_IDS = RECORDS_COMPILATIONS.map((row) => row.id);
export const MAX_RECORDS_SLIPS = 50;
export const RECORDS_SLIP_MIN = MIN_SLIP_LEGS;
export const RECORDS_SLIP_MAX = 10;
export const RECORDS_PAGE = 10;
export const BOOK_GAP_MS = 1600;
export const BOOK_JITTER_MS = 500;
export const BOOK_PASS_BUDGET = 6;
export const RATE_BACKOFF_MS = 20_000;
export const RATE_BACKOFF_MAX_MS = 5 * 60_000;

const NT_SOURCE = /^(nerdy|nt)/i;
const SKIP_SOURCE = new Set(['sure80', 'sure100', 'ultimate']);

export function isRecordsStrategy(id) {
  return RECORDS_IDS.includes(String(id || ''));
}

export function addDaysIso(iso, days) {
  const ms = Date.parse(`${iso}T00:00:00.000Z`);
  if (!Number.isFinite(ms)) return '';
  return new Date(ms + days * 86_400_000).toISOString().slice(0, 10);
}

export function slipSignature(legs) {
  return (Array.isArray(legs) ? legs : [])
    .map((leg) => `${String(leg?.eventId || '')}|${String(leg?.market || leg?.grade || '')}`)
    .filter((key) => !key.startsWith('|') && !key.endsWith('|'))
    .sort()
    .join(',');
}

export function productOdds(legs) {
  return (Array.isArray(legs) ? legs : []).reduce((total, leg) => {
    const odds = Number(leg?.odds);
    return total * (Number.isFinite(odds) && odds > 1 ? odds : 1);
  }, 1);
}

function dayOf(leg) {
  if (leg?.day && /^\d{4}-\d{2}-\d{2}$/.test(leg.day)) return leg.day;
  const kick = Number(leg?.kickMs) || Date.parse(leg?.kickoff || '');
  return Number.isFinite(kick) && kick > 0 ? new Date(kick).toISOString().slice(0, 10) : '';
}

function leagueOf(leg) {
  return String(leg?.league || leg?.tournament || '').trim();
}

function marketOf(leg) {
  return marketFromLeg(leg) || String(leg?.market || leg?.grade || '').trim();
}

function statusOf(leg) {
  // Banker settlement lives on gradeStatus. SportyBet match status ("Not start")
  // is not a grade; an empty grade is still open, same as banker.mjs.
  return String(leg?.gradeStatus || 'open');
}

function stripFree(leg) {
  const next = { ...leg };
  delete next.free;
  delete next.freeCap;
  delete next.freeFloor;
  return next;
}

function emptyTally() {
  return { won: 0, lost: 0, settled: 0, rate: null };
}

function addResult(map, key, won) {
  if (!key) return;
  const row = map.get(key) || emptyTally();
  if (won) row.won += 1;
  else row.lost += 1;
  row.settled = row.won + row.lost;
  row.rate = row.settled ? row.won / row.settled : null;
  map.set(key, row);
}

function tallyMap(map) {
  return [...map.entries()]
    .map(([id, row]) => ({ id, ...row }))
    .sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1) || b.settled - a.settled || a.id.localeCompare(b.id));
}

/** Settled banker legs with strategy, market, league, and GMT day. Voids are left out of the hit rate. */
export function collectSettledLegs(rows, results) {
  const picks = results?.record?.picks || results?.picks || {};
  const out = [];
  const seen = new Set();
  for (const row of Array.isArray(rows) ? rows : Object.values(rows || {})) {
    if (!row || row.seed || row.superseded) continue;
    if (isRecordsStrategy(row.strategy) || String(row.strategy || '').startsWith('master-')) continue;
    for (const leg of row.legs || []) {
      const eventId = String(leg?.eventId || '');
      const market = marketOf(leg);
      if (!eventId || !market) continue;
      const key = `${row.strategy || ''}|${eventId}|${market}|${row.code || ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      let status = statusOf(leg);
      if (status === 'open') {
        const pickKey = `banker:${row.code}:${eventId}|${leg.grade || leg.marketId || market}`;
        const pick = picks[pickKey] || picks[`${eventId}|${market}`];
        if (pick?.status) status = pick.status;
      }
      if (status !== 'won' && status !== 'lost') continue;
      out.push({
        eventId,
        market,
        strategy: row.strategy || '',
        league: leagueOf(leg),
        country: leg.country || '',
        day: dayOf(leg),
        status,
        odds: Number(leg.odds) || 0,
      });
    }
  }
  return out.filter((leg) => leg.day);
}

export function windowInsights(settled, days) {
  const want = new Set((days || []).filter(Boolean));
  const strategies = new Map();
  const markets = new Map();
  const leagues = new Map();
  let won = 0;
  let lost = 0;
  for (const leg of settled || []) {
    if (!want.has(leg.day)) continue;
    const hit = leg.status === 'won';
    if (hit) won += 1;
    else lost += 1;
    addResult(strategies, leg.strategy, hit);
    addResult(markets, leg.market, hit);
    addResult(leagues, leg.league || 'Unknown', hit);
  }
  const settledCount = won + lost;
  return {
    days: [...want].sort(),
    won,
    lost,
    settled: settledCount,
    rate: settledCount ? won / settledCount : null,
    strategies: tallyMap(strategies),
    markets: tallyMap(markets),
    leagues: tallyMap(leagues),
  };
}

/** Yesterday, or the most recent earlier day that actually settled a leg. */
export function resolveYesterdayWindow(settled, today) {
  const yesterday = addDaysIso(today, -1);
  const onYesterday = (settled || []).filter((leg) => leg.day === yesterday);
  if (onYesterday.length) {
    return { day: yesterday, fallback: false, days: [yesterday] };
  }
  const earlier = [...new Set((settled || []).map((leg) => leg.day).filter((day) => day && day < today))].sort();
  const day = earlier.at(-1) || yesterday;
  return { day, fallback: day !== yesterday, days: [day] };
}

export function lastWeekDays(today) {
  return Array.from({ length: 7 }, (_, i) => addDaysIso(today, -(i + 1))).filter(Boolean);
}

function lookup(list, id) {
  return (list || []).find((row) => row.id === id) || emptyTally();
}

/** Hit rate shrunk toward 50% until the sample is large, then lifted by volume. */
export function windowWeight(tally) {
  const settled = Number(tally?.settled) || 0;
  if (settled <= 0) return 0.5;
  const rate = Number(tally.rate);
  const hit = Number.isFinite(rate) ? rate : 0.5;
  const shrunk = (hit * settled + 0.5 * 4) / (settled + 4);
  const volume = Math.log(1 + settled) / Math.log(1 + 20);
  return shrunk * (0.65 + 0.35 * Math.min(1, volume));
}

function modeWeight(leg, insight) {
  const strategy = windowWeight(lookup(insight.strategies, leg.source || leg.strategy));
  const market = windowWeight(lookup(insight.markets, marketOf(leg)));
  const league = windowWeight(lookup(insight.leagues, leagueOf(leg) || 'Unknown'));
  return strategy * 0.45 + market * 0.3 + league * 0.25;
}

function bothWon(yesterday, week, id, field) {
  const a = lookup(yesterday[field], id);
  const b = lookup(week[field], id);
  return (a.settled >= 3 && (a.rate || 0) >= 0.7) && (b.settled >= 3 && (b.rate || 0) >= 0.7);
}

export function scoreLeg(leg, { mode, yesterday, week }) {
  const clean = stripFree(leg);
  const y = modeWeight(clean, yesterday);
  const w = modeWeight(clean, week);
  let score = mode === RECORDS_WEEK ? w : mode === RECORDS_COMBINED ? y * 0.5 + w * 0.5 : y;
  if (mode === RECORDS_COMBINED) {
    const strategy = clean.source || clean.strategy || '';
    const market = marketOf(clean);
    const league = leagueOf(clean) || 'Unknown';
    if (bothWon(yesterday, week, strategy, 'strategies')) score += 0.08;
    if (bothWon(yesterday, week, market, 'markets')) score += 0.06;
    if (bothWon(yesterday, week, league, 'leagues')) score += 0.04;
  }
  score += ntBoost({ market: marketOf(clean), league: leagueOf(clean), country: clean.country || '' });
  const odds = Number(clean.odds);
  if (Number.isFinite(odds) && odds > 1) score += Math.max(0, 1.5 - odds) * 0.04;
  return score;
}

function isNerdyLeg(leg) {
  return NT_SOURCE.test(String(leg?.source || leg?.strategy || ''));
}

function ntDropReason(leg) {
  const tip = { market: marketOf(leg), league: leagueOf(leg), country: leg?.country || '' };
  const blocked = ntBlockedReason(tip);
  if (blocked) return blocked;
  if (!isNerdyLeg(leg) && leg?.expected == null && leg?.ntExpected == null && leg?.confidence == null) return '';
  return ntDcx2StrictReason({
    market: tip.market,
    price: leg?.odds,
    expected: leg?.expected ?? leg?.ntExpected,
    confidence: leg?.confidence ?? leg?.ntConfidence,
  });
}

/** Standing rules, odds table, country blacklist, DC 12, and the 14 Dec NerdyTips rules. Never marks a leg free. */
export function qualifyRecordsLegs(legs, { catalogue = [], histories, now } = {}) {
  const cleaned = (Array.isArray(legs) ? legs : []).map(stripFree).filter((leg) => {
    if (!leg?.eventId) return false;
    if (isExcludedCountryMatch(leg) || isBlockedLeague(leg)) return false;
    if (isDc12(marketOf(leg))) return false;
    if (ntDropReason(leg)) return false;
    return true;
  });
  const filtered = filterCodesLegs(cleaned, { catalogue: catalogue.length ? catalogue : cleaned, histories, now });
  const kept = [];
  for (const leg of filtered.legs || []) {
    const market = marketOf(leg);
    if (!priceAllowed(market, leg.odds, { leg: stripFree(leg) })) continue;
    kept.push({ ...stripFree(leg), market });
  }
  return kept;
}

export function collectOpenRecordsLegs(rows, { day, now } = {}) {
  const clock = Number(now) || 0;
  const out = [];
  for (const row of Array.isArray(rows) ? rows : Object.values(rows || {})) {
    if (!row?.readOk || row.superseded || row.seed) continue;
    if (isRecordsStrategy(row.strategy) || String(row.strategy || '').startsWith('master-')) continue;
    if (SKIP_SOURCE.has(row.strategy)) continue;
    for (const leg of row.legs || []) {
      const kick = storedKickMs(leg) || Number(leg?.kickMs) || Date.parse(leg?.kickoff || '');
      if (!(kick > clock)) continue;
      if (leg.open === false) continue;
      // Same unstarted check as stored banker shares: gradeStatus "" with
      // status "Not start" is still open. Settled grades and live/in-play
      // statuses stay out, as does a kick-off that has already arrived.
      if (!storedLegOpen({ ...leg, kickMs: kick }, clock)) continue;
      if (day && dayOf({ ...leg, kickMs: kick }) !== day) continue;
      if (isExcludedCountryMatch(leg) || isBlockedLeague(leg)) continue;
      out.push(stripFree({
        ...leg,
        eventId: String(leg.eventId || ''),
        market: marketOf(leg),
        kickMs: kick,
        source: row.strategy,
        sourceCode: row.code,
      }));
    }
  }
  return out;
}

function oneBestPerMatch(legs) {
  const best = new Map();
  for (const leg of legs || []) {
    const eventId = String(leg.eventId || '');
    if (!eventId) continue;
    const current = best.get(eventId);
    if (!current || leg.recordsScore > current.recordsScore + 1e-12
      || (Math.abs(leg.recordsScore - current.recordsScore) <= 1e-12 && Number(leg.odds) < Number(current.odds))) {
      best.set(eventId, leg);
    }
  }
  return [...best.values()].sort((a, b) => b.recordsScore - a.recordsScore || Number(a.odds) - Number(b.odds) || String(a.eventId).localeCompare(String(b.eventId)));
}

function* combinations(items, size) {
  const n = items.length;
  if (size <= 0 || size > n) return;
  const idx = Array.from({ length: size }, (_, i) => i);
  while (true) {
    yield idx.map((i) => items[i]);
    let i = size - 1;
    while (i >= 0 && idx[i] === n - size + i) i -= 1;
    if (i < 0) return;
    idx[i] += 1;
    for (let j = i + 1; j < size; j += 1) idx[j] = idx[j - 1] + 1;
  }
}

function slipScore(legs) {
  const list = legs || [];
  if (!list.length) return 0;
  const avg = list.reduce((sum, leg) => sum + (Number(leg.recordsScore) || 0), 0) / list.length;
  const odds = productOdds(list);
  return avg + Math.max(0, 8 - Math.log(Math.max(odds, 1.01))) * 0.01;
}

/**
 * Up to 50 distinct slips of 5–10 legs. One match per slip. No two slips share
 * the same leg set. A thin pool returns every distinct valid slip and never pads.
 */
export function buildDistinctSlips(legs, { maxSlips = MAX_RECORDS_SLIPS, minLegs = RECORDS_SLIP_MIN, maxLegs = RECORDS_SLIP_MAX, catalogue = [], histories, now, excludeSigs = [] } = {}) {
  const ranked = oneBestPerMatch(legs);
  if (ranked.length < minLegs) return [];
  const cap = Math.max(0, Math.min(MAX_RECORDS_SLIPS, Number.isFinite(Number(maxSlips)) ? Number(maxSlips) : MAX_RECORDS_SLIPS));
  if (!cap) return [];
  const hi = Math.min(maxLegs, ranked.length);
  const seen = new Set((excludeSigs || []).filter(Boolean));
  const candidates = [];
  const consider = (group) => {
    const guarded = guardPublishedLegs(group.map(stripFree), { kind: 'codes', minLegs, catalogue, histories, now });
    if (guarded.length < minLegs || guarded.length > maxLegs) return;
    const sig = slipSignature(guarded);
    if (!sig || seen.has(sig)) return;
    seen.add(sig);
    candidates.push({
      sig,
      legs: guarded.map(stripFree),
      score: slipScore(guarded),
      totalOdds: productOdds(guarded),
    });
  };

  for (let size = minLegs; size <= hi; size += 1) {
    for (const group of combinations(ranked, size)) {
      consider(group);
      if (candidates.length >= cap * 4) break;
    }
    if (candidates.length >= cap * 4) break;
  }

  candidates.sort((a, b) => b.score - a.score || a.totalOdds - b.totalOdds || a.sig.localeCompare(b.sig));
  return candidates.slice(0, cap).map((row, index) => ({
    index: index + 1,
    sig: row.sig,
    legs: row.legs,
    legCount: row.legs.length,
    totalOdds: row.totalOdds,
    score: row.score,
  }));
}

function insightSummary(insight, label) {
  const tops = (insight.strategies || []).filter((row) => row.settled > 0).slice(0, 3);
  if (!tops.length) return `${label}: no settled legs in this window.`;
  const bits = tops.map((row) => `${row.id} ${row.won}/${row.settled} (${Math.round((row.rate || 0) * 100)}%)`);
  return `${label}: ${bits.join(', ')}.`;
}

export function planRecordsCompilations({
  today,
  settled = [],
  openLegs = [],
  catalogue = [],
  histories,
  now,
} = {}) {
  const day = String(today || '');
  const yesterdayWindow = resolveYesterdayWindow(settled, day);
  const weekDays = lastWeekDays(day);
  const yesterday = windowInsights(settled, yesterdayWindow.days);
  const week = windowInsights(settled, weekDays);
  const qualified = qualifyRecordsLegs(openLegs, { catalogue, histories, now });
  const windows = {
    [RECORDS_YESTERDAY]: { insight: yesterday, label: yesterdayWindow.fallback ? `Most recent settled day ${yesterdayWindow.day}` : `Yesterday ${yesterdayWindow.day}`, window: yesterdayWindow },
    [RECORDS_WEEK]: { insight: week, label: `Last 7 days ${weekDays.at(-1)}–${weekDays[0]}`, window: { days: weekDays, fallback: false } },
    [RECORDS_COMBINED]: { insight: yesterday, label: 'Yesterday and last 7 days', window: { yesterday: yesterdayWindow, week: weekDays } },
  };

  return RECORDS_COMPILATIONS.map((meta) => {
    const spec = windows[meta.id];
    const scored = qualified.map((leg) => ({
      ...leg,
      recordsScore: scoreLeg(leg, { mode: meta.id, yesterday, week }),
    }));
    const slips = buildDistinctSlips(scored, { catalogue, histories, now });
    const insight = meta.id === RECORDS_COMBINED
      ? {
        yesterday,
        week,
        topStrategies: [...yesterday.strategies, ...week.strategies].slice(0, 6),
        summary: `${insightSummary(yesterday, yesterdayWindow.fallback ? `Settled ${yesterdayWindow.day}` : 'Yesterday')} ${insightSummary(week, 'Last 7 days')}`,
      }
      : {
        ...spec.insight,
        topStrategies: spec.insight.strategies.slice(0, 5),
        topMarkets: spec.insight.markets.slice(0, 5),
        topLeagues: spec.insight.leagues.slice(0, 5),
        summary: insightSummary(spec.insight, spec.label),
      };
    return {
      id: meta.id,
      code: meta.code,
      name: meta.name,
      day,
      window: spec.window,
      insight,
      slipCount: slips.length,
      slips,
      empty: slips.length ? '' : (qualified.length < RECORDS_SLIP_MIN
        ? 'No Records slips yet. Need at least 5 qualifying open games.'
        : 'No distinct Records slips from today’s qualifying games.'),
    };
  });
}

export function emptyRecordsState(day = '') {
  return {
    version: 1,
    day,
    plannedAt: '',
    compilations: {},
    booking: { backoffUntil: 0, backoffMs: RATE_BACKOFF_MS, lastError: '' },
  };
}

export function recordsFile(dir) {
  return join(dir || join(process.cwd(), 'data', 'engine'), 'banker', 'records-compilations.json');
}

export function readRecordsState(file, day = '') {
  try {
    if (!existsSync(file)) return emptyRecordsState(day);
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return emptyRecordsState(day);
    return { ...emptyRecordsState(day), ...parsed, booking: { ...emptyRecordsState(day).booking, ...(parsed.booking || {}) } };
  } catch {
    return emptyRecordsState(day);
  }
}

export function writeRecordsState(file, state) {
  mkdirSync(dirname(file), { recursive: true });
  return writeJsonFile(file, state);
}

export function isRateLimited(result) {
  if (!result) return false;
  if (result.rateLimited) return true;
  if (Number(result.bizCode) === 19411 || Number(result.status) === 429) return true;
  return /19411|rate limit/i.test(String(result.error || result.message || result.innerMsg || ''));
}

export function nextDelayMs(random = Math.random) {
  return BOOK_GAP_MS + Math.floor(Math.max(0, Math.min(1, random())) * BOOK_JITTER_MS);
}

function storedSlip(plan, booked) {
  return {
    index: plan.index,
    sig: plan.sig,
    legs: booked?.legs || plan.legs,
    legCount: (booked?.legs || plan.legs || []).length,
    totalOdds: booked?.totalOdds || plan.totalOdds,
    code: booked?.code || '',
    football: Boolean(booked?.football),
    footballCode: booked?.footballCode || '',
    footballLink: booked?.footballLink || '',
    link: booked?.link || '',
    firstKick: booked?.firstKick || '',
    lastKick: booked?.lastKick || '',
    status: booked?.status || 'open',
  };
}

function recordsLegStandingDrop(leg) {
  if (!leg || typeof leg !== 'object') return true;
  if (isExcludedCountryMatch(leg) || isBlockedLeague(leg)) return true;
  if (isDc12(marketOf(leg))) return true;
  if (!priceAllowed(marketOf(leg), leg.odds, { leg: stripFree(leg) })) return true;
  return pedigreeLegVerdict({ ...leg, market: marketOf(leg) }).drop;
}

/** Unstarted booked slip that still fails the current standing rules. Started slips stay locked. */
export function unstartedRecordsSlipBreaches(slip, { now = Date.now(), catalogue = [], histories } = {}) {
  const clock = typeof now === 'function' ? now() : now;
  if (!slip || slipHasStarted(slip, clock) || slipStarted(slip, clock)) return false;
  if ((slip.legs || []).some((leg) => recordsLegStandingDrop(leg))) return true;
  const historyCount = histories instanceof Map ? histories.size : (histories && typeof histories === 'object' ? Object.keys(histories).length : 0);
  // Last-5 needs a loaded history map. An empty map must not churn clean booked slips.
  if (!historyCount) return false;
  const clean = qualifyRecordsLegs(slip.legs || [], { catalogue, histories, now: clock });
  const guarded = guardPublishedLegs(clean, { kind: 'codes', catalogue, histories, now: clock });
  if (guarded.length < RECORDS_SLIP_MIN) return true;
  return slipSignature(guarded) !== slip.sig;
}

export function publicRecordsView(state, { day, now = Date.now() } = {}) {
  const clock = typeof now === 'function' ? now() : now;
  const current = state && (!day || state.day === day) ? state : emptyRecordsState(day);
  const compilations = RECORDS_COMPILATIONS.map((meta) => {
    const row = current.compilations?.[meta.id] || {};
    const booked = (row.booked || []).filter((slip) => {
      if (!slip?.code) return false;
      if (slipHasStarted(slip, clock) || slipStarted(slip, clock)) return true;
      return !(slip.legs || []).some((leg) => recordsLegStandingDrop(leg));
    });
    const bookedSigs = new Set(booked.map((slip) => slip.sig).filter(Boolean));
    const extras = (row.planned || []).filter((slip) => slip?.sig && !bookedSigs.has(slip.sig));
    const source = [...booked, ...extras].slice(0, MAX_RECORDS_SLIPS);
    const slips = source.map((slip, index) => ({
      ...slip,
      index: slip.index || index + 1,
      legs: slip.legs || [],
      legCount: slip.legCount || (slip.legs || []).length,
      code: slip.code || '',
      link: slip.link || '',
      football: Boolean(slip.football),
      footballCode: slip.footballCode || '',
      footballLink: slip.footballLink || '',
    }));
    const coded = slips.filter((slip) => slip.code).length;
    return {
      id: meta.id,
      code: meta.code,
      name: meta.name,
      insight: row.insight || { summary: '', topStrategies: [] },
      slipCount: slips.length,
      bookedCount: coded,
      planned: Number(row.slipCount) || slips.length,
      slips,
      empty: slips.length ? '' : (row.empty || 'Records slips appear after today’s strategies book.'),
    };
  });
  return { day: current.day || day || '', compilations };
}

/**
 * Plan today's compilations, keep already booked slips, and book the next
 * budget of missing slips. `bookSlip(legs)` returns `{ code, ... }` or a
 * rate-limit marker. Each success is written before the next share request.
 */
export async function runRecordsPass({
  state,
  file,
  day,
  settled,
  openLegs,
  catalogue,
  histories,
  now = Date.now(),
  bookSlip,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  random = Math.random,
  budget = BOOK_PASS_BUDGET,
  coreReady = true,
} = {}) {
  const clock = typeof now === 'function' ? now() : now;
  let next = state && state.day === day ? state : emptyRecordsState(day);
  // Recheck before any early return. A deploy that tightens standing rules
  // must drop unstarted booked slips even when booking is waiting on core
  // strategies or a rate-limit backoff. Started slips stay locked.
  next = recheckRecordsState(next, { now: clock, catalogue, histories });
  if (!coreReady) {
    if (file) writeRecordsState(file, next);
    return next;
  }
  if (clock < Number(next.booking?.backoffUntil || 0)) {
    if (file) writeRecordsState(file, next);
    return next;
  }

  const planned = planRecordsCompilations({ today: day, settled, openLegs, catalogue, histories, now: clock });
  next.day = day;
  next.plannedAt = new Date(clock).toISOString();
  for (const compilation of planned) {
    const prior = next.compilations[compilation.id] || { booked: [] };
    // Booked slips stay for the day. A later open-leg pool or a fresh combination
    // plan must not drop a code the customer may already have copied.
    const booked = (prior.booked || [])
      .filter((row) => row?.sig && row?.code)
      .slice(0, MAX_RECORDS_SLIPS)
      .map((row, index) => ({ ...row, index: row.index || index + 1 }));
    const room = Math.max(0, MAX_RECORDS_SLIPS - booked.length);
    const have = new Set(booked.map((row) => row.sig));
    const extras = room
      ? (compilation.slips || [])
        .filter((slip) => slip?.sig && !have.has(slip.sig))
        .slice(0, room)
        .map((slip, index) => ({ ...slip, index: booked.length + index + 1 }))
      : [];
    next.compilations[compilation.id] = {
      id: compilation.id,
      name: compilation.name,
      insight: compilation.insight,
      window: compilation.window,
      slipCount: booked.length + extras.length,
      empty: booked.length || extras.length ? '' : compilation.empty,
      planned: extras,
      booked,
    };
  }
  if (file) writeRecordsState(file, next);

  if (typeof bookSlip !== 'function') return next;

  let bookedNow = 0;
  for (const meta of RECORDS_COMPILATIONS) {
    const row = next.compilations[meta.id];
    if (!row) continue;
    const have = new Set((row.booked || []).map((slip) => slip.sig));
    if ((row.booked || []).length >= MAX_RECORDS_SLIPS) continue;
    for (const slip of row.planned || []) {
      if (bookedNow >= budget) break;
      if ((row.booked || []).length >= MAX_RECORDS_SLIPS) break;
      if (have.has(slip.sig)) continue;
      if (bookedNow > 0) await sleep(nextDelayMs(random));
      let placed;
      try {
        placed = await bookSlip(slip.legs, { compilation: meta.id, index: slip.index });
      } catch (error) {
        placed = { error: error instanceof Error ? error.message : String(error) };
      }
      if (isRateLimited(placed)) {
        const wait = Math.min(RATE_BACKOFF_MAX_MS, Math.max(RATE_BACKOFF_MS, Number(next.booking.backoffMs) || RATE_BACKOFF_MS));
        next.booking = { backoffUntil: clock + wait, backoffMs: Math.min(RATE_BACKOFF_MAX_MS, wait * 2), lastError: 'rate-limit' };
        if (file) writeRecordsState(file, next);
        return next;
      }
      if (!placed?.code) continue;
      const stored = storedSlip(slip, {
        ...placed,
        legs: placed.legs || slip.legs,
        totalOdds: placed.totalOdds || slip.totalOdds,
      });
      row.booked = [...(row.booked || []).filter((item) => item.sig !== slip.sig), stored].sort((a, b) => a.index - b.index);
      have.add(slip.sig);
      bookedNow += 1;
      next.booking = { ...next.booking, backoffMs: RATE_BACKOFF_MS, lastError: '' };
      if (file) writeRecordsState(file, next);
    }
    if (bookedNow >= budget) break;
  }
  return next;
}

function slipStarted(slip, clock) {
  if (slipHasStarted(slip, clock)) return true;
  const first = Math.min(...(slip?.legs || []).map((leg) => storedKickMs(leg) || Number(leg.kickMs) || Date.parse(leg.kickoff || '')).filter((ms) => ms > 0));
  return Number.isFinite(first) && first <= clock;
}

/** Drop an unstarted Records slip that fails the standing recheck. A slip with any kicked-off leg stays locked. */
export function recheckRecordsState(state, { now = Date.now(), catalogue = [], histories } = {}) {
  const clock = typeof now === 'function' ? now() : now;
  if (!state?.compilations) return state;
  for (const row of Object.values(state.compilations)) {
    const kept = [];
    for (const slip of row.booked || []) {
      if (slipStarted(slip, clock)) {
        kept.push(slip);
        continue;
      }
      if (unstartedRecordsSlipBreaches(slip, { now: clock, catalogue, histories })) continue;
      kept.push(slip);
    }
    row.booked = kept.filter((slip) => slip.code);
  }
  return state;
}
