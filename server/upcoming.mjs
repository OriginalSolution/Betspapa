/**
 * Real upcoming football fixtures for Betspapa, read from the public no-login
 * Ghana catalogue. This replaces the legacy API that used to answer
 * /api/sportybet/upcoming on api.betspapa.com. No demo or simulated events are
 * ever produced: if the catalogue is unreachable the caller gets an error.
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isExcludedCountryMatch } from '../src/lib/excludedCountry.mjs';
import { catalogueShape, shapeSample } from './guardianOps.mjs';

const BASE = 'https://www.sportybet.com/api/gh';
const PREMATCH = `${BASE}/factsCenter/liveOrPrematchEvents?sportId=sr%3Asport%3A1`;
const PAGE_SIZE = 100;
const MAX_PAGES = 20;
const CACHE_TTL_MS = 5 * 60_000;
const STALE_MS = 60 * 60_000;
export const CATALOGUE_MARKETS = '1,10,11,18,19,20,29,31,32,60,68,90,857,60100,60110,60200';
const EXTRA_MARKETS = '166,800063';

/** Catalogue kept on disk so a restart during an upstream outage still has the week's fixtures. */
const CATALOGUE_KEEP_MS = 6 * 60 * 60_000;
/** A kicked-off fixture stays in a kept catalogue this long, then only the live list can carry it. */
const KICKED_OFF_KEEP_MS = 3 * 60 * 60_000;
/** Smaller market groups for when the full request times out upstream. The first group carries 1X2. */
export const MARKET_GROUPS = ['1,10,11,18', '19,20,29,31', '32,60,68,90', '857,60100,60110,60200'];

const cache = { loadedAt: 0, events: [], pending: null, catalogue: null, coolUntil: 0, gen: 0 };
export const RATE_LIMIT_WAITS = [1500, 4000];
const RATE_LIMIT_COOL_MS = 90_000;
/** Shared catalogue / extra-price loads must settle. A hung fetch used to leave `pending` forever. */
export const LOAD_DEADLINE_MS = 90_000;
const deadlineTimers = new Set();

function withDeadline(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      deadlineTimers.delete(timer);
      const error = new Error(message);
      error.timedOut = true;
      reject(error);
    }, ms);
    deadlineTimers.add(timer);
  });
  return Promise.race([promise, timeout]).finally(() => {
    clearTimeout(timer);
    deadlineTimers.delete(timer);
  });
}

function abandonSlot(slot) {
  slot.gen = (slot.gen || 0) + 1;
  slot.pending = null;
}

/** Drop any in-flight catalogue or price load so the next caller starts a fresh one. */
export function abandonUpcomingLoads() {
  abandonSlot(cache);
  abandonSlot(extraCache);
  abandonSlot(handicapCache);
  for (const timer of deadlineTimers) clearTimeout(timer);
  deadlineTimers.clear();
}

/** SportyBet answers 200 with bizCode 19411 / innerMsg "Rate Limit Exceeded" when the box IP is throttled. */
export function isRateLimited(payload) {
  return Number(payload?.bizCode) === 19411 || /rate limit/i.test(String(payload?.innerMsg || payload?.message || ''));
}

function cataloguePath(env = process.env) {
  return env.ENGINE_DATA_DIR ? join(env.ENGINE_DATA_DIR, 'fixtures-catalogue.json') : '';
}

function saveCatalogue(events, now = Date.now(), env = process.env) {
  cache.catalogue = { savedAt: now, events };
  const file = cataloguePath(env);
  if (!file) return;
  try {
    mkdirSync(env.ENGINE_DATA_DIR, { recursive: true });
    writeFileSync(`${file}.tmp`, JSON.stringify({ savedAt: now, events }));
    renameSync(`${file}.tmp`, file);
  } catch (error) {
    console.error(`[fixtures] Could not keep the catalogue on disk: ${error.message}`);
  }
}

function keptCatalogue(now = Date.now(), env = process.env) {
  if (!cache.catalogue) {
    const file = cataloguePath(env);
    if (file) {
      try {
        const saved = JSON.parse(readFileSync(file, 'utf8'));
        if (Number.isFinite(saved?.savedAt) && Array.isArray(saved?.events)) cache.catalogue = saved;
      } catch {
        /* no kept catalogue yet */
      }
    }
  }
  if (!cache.catalogue || now - cache.catalogue.savedAt > CATALOGUE_KEEP_MS) return null;
  return cache.catalogue;
}

/**
 * The live list only has in-play and about-to-start rows. When the catalogue fails, lay those rows
 * over the last good catalogue instead of replacing the week's fixtures with them.
 */
export function overlayLive(catalogue, live, now = Date.now()) {
  const byId = new Map();
  for (const event of catalogue || []) {
    if (Date.parse(event.kickoff) >= now - KICKED_OFF_KEEP_MS) byId.set(event.eventId, event);
  }
  for (const event of live || []) {
    const kept = byId.get(event.eventId);
    byId.set(event.eventId, kept ? { ...kept, ...event, odds: { ...(kept.odds || {}), ...(event.odds || {}) } } : event);
  }
  return [...byId.values()].sort((a, b) => a.kickoff.localeCompare(b.kickoff));
}

/** Loads the catalogue in smaller market groups and merges the prices. The 1X2 group must load. */
async function loadSplit(fetchImpl) {
  const [base, ...rest] = MARKET_GROUPS;
  const events = await loadAll(fetchImpl, base);
  const byId = new Map(events.map((event) => [event.eventId, { ...event, odds: { ...(event.odds || {}) } }]));
  for (const markets of rest) {
    try {
      for (const extra of await loadAll(fetchImpl, markets)) {
        const row = byId.get(extra.eventId);
        if (row) Object.assign(row.odds, extra.odds || {});
      }
    } catch (error) {
      console.error(`[fixtures] Market group ${markets} failed: ${error instanceof Error ? error.message : error}`);
    }
  }
  return [...byId.values()];
}

function price(outcome) {
  if (outcome?.isActive === 0 || outcome?.isActive === false) return null;
  const value = Number(outcome?.odds);
  return Number.isFinite(value) && value > 1 ? value : null;
}

function lineSuffix(specifier) {
  const line = String(specifier || '').match(/total=([0-9.]+)/i)?.[1];
  if (!line || !line.includes('.')) return null;
  return line.replace('.', '');
}

function writeTotal(odds, prefix, specifier, outcome) {
  const suffix = lineSuffix(specifier);
  const value = price(outcome);
  if (!suffix || !value) return;
  const over = String(outcome.id) === '12' || /^over/i.test(String(outcome.desc || ''));
  odds[`${prefix ? `${prefix}-` : ''}${over ? 'over' : 'under'}-${suffix}`] = value;
}

/** Turn one catalogue event's markets into the odds keys qualify.mjs reads. */
export function parseOdds(markets = []) {
  const odds = {};
  for (const market of markets || []) {
    const id = String(market?.id);
    for (const outcome of market?.outcomes || []) {
      const value = price(outcome);
      if (!value) continue;
      const desc = String(outcome.desc || '').toLowerCase();
      const oid = String(outcome.id);
      if (id === '1') {
        if (oid === '1' || desc === 'home') odds.home = value;
        if (oid === '2' || desc === 'draw') odds.draw = value;
        if (oid === '3' || desc === 'away') odds.away = value;
      } else if (id === '18') writeTotal(odds, '', market.specifier, outcome);
      else if (id === '19') writeTotal(odds, 'home', market.specifier, outcome);
      else if (id === '20') writeTotal(odds, 'away', market.specifier, outcome);
      else if (id === '11') {
        if (oid === '4' || desc === 'home') odds['home-dnb'] = value;
        if (oid === '5' || desc === 'away') odds['away-dnb'] = value;
      } else if (id === '29') {
        if (oid === '74' || desc === 'yes') odds['btts-yes'] = value;
        if (oid === '76' || desc === 'no') odds['btts-no'] = value;
      } else if (id === '10') {
        if (oid === '9') odds['dc-1x'] = value;
        if (oid === '10') odds['dc-12'] = value;
        if (oid === '11') odds['dc-x2'] = value;
      } else if (id === '60') {
        if (oid === '1' || desc === 'home') odds['fh-home'] = value;
        if (oid === '2' || desc === 'draw') odds['fh-draw'] = value;
        if (oid === '3' || desc === 'away') odds['fh-away'] = value;
      } else if (id === '68') writeTotal(odds, 'fh', market.specifier, outcome);
      else if (id === '90') writeTotal(odds, 'sh', market.specifier, outcome);
      else if (id === '31' && (oid === '74' || desc === 'yes')) odds['home-clean'] = value;
      else if (id === '32' && (oid === '74' || desc === 'yes')) odds['away-clean'] = value;
      else if (id === '166') writeTotal(odds, 'corners', market.specifier, outcome);
      else if (id === '857') {
        const line = String(market.specifier || '');
        if (line.includes('2.5') && (oid === '74' || desc === 'yes')) odds['draw-or-under-25'] = value;
      }
      else if (id === '14') {
        // European handicap. Home (1:0) and Away (0:1) are read for Handicap balance (S27).
        const spec = String(market.specifier || '').replace(/\s+/g, '');
        if (spec === 'hcp=1:0' && (oid === '1711' || desc.startsWith('home'))) odds['hcp10-home'] = value;
        if (spec === 'hcp=0:1' && (oid === '1713' || desc.startsWith('away'))) odds['hcp01-away'] = value;
      }
      else if (id === '60100') {
        if (oid === '1' || desc === 'home' || desc.startsWith('home')) odds['2up-home'] = value;
        if (oid === '3' || desc === 'away' || desc.startsWith('away')) odds['2up-away'] = value;
      }
      else if (id === '60200') {
        if (oid === '1' || desc === 'home' || desc.startsWith('home')) odds['1up-home'] = value;
        if (oid === '3' || desc === 'away' || desc.startsWith('away')) odds['1up-away'] = value;
      }
      else if (id === '60110') {
        if (oid === '9') odds['dc1up-1x'] = value;
        if (oid === '11') odds['dc1up-x2'] = value;
      }
      else if (id === '800063') {
        if (desc === '4+' || oid.endsWith('00000004')) odds['cards-over-35'] = value;
        if (desc === '5+' || oid.endsWith('00000005')) odds['cards-over-45'] = value;
      }
      const marketName = String(market?.name || market?.desc || '').toLowerCase();
      if (/draw (?:in |at )?either half/.test(marketName) && (oid === '74' || desc === 'yes')) {
        odds['draw-either-half'] = value;
      }
    }
  }
  return odds;
}

/** Simulated, virtual and e-sport fixtures are never shown or booked. */
export function isSimulated(event) {
  const where = `${event?.country || ''} | ${event?.tournament || ''}`.toLowerCase();
  return /simulated|virtual|e-?soccer|esports|cyber|\bsrl$/.test(where) || /\bsrl\b/.test(String(event?.tournament || '').toLowerCase());
}

/** Catalogue rows without a real Sportradar id use a 11111111 placeholder. */
export function isDummyId(eventId) {
  const value = String(eventId || '').trim();
  if (!value || /dummy|placeholder|virtual|simulated/i.test(value)) return true;
  const numeric = value.split(':').pop() || '';
  return numeric.startsWith('11111111');
}

/**
 * Fixtures the bookable catalogue leaves out (Vietnam, Indonesian leagues, Israeli leagues, Greece) are kept
 * here so an unstarted booked leg can still be matched to its country. Not served or booked.
 */
const excludedLive = new Map();

function rememberExcludedFixture(record) {
  if (!record?.eventId || !isExcludedCountryMatch(record)) return;
  excludedLive.set(String(record.eventId), record);
  while (excludedLive.size > 4000) {
    const oldest = excludedLive.keys().next().value;
    excludedLive.delete(oldest);
  }
}

/** Indonesian, Israeli, Vietnam, and Greece fixtures seen on the live list, for standing-rule matching only. */
export function excludedLiveFixtures() {
  return [...excludedLive.values()];
}

export function clearExcludedLiveFixtures() {
  excludedLive.clear();
}

function catalogueRecord(event, tournament) {
  const kickoffMs = Number(event?.estimateStartTime);
  if (!event?.eventId || !event?.homeTeamName || !event?.awayTeamName || !Number.isFinite(kickoffMs)) return null;
  return {
    eventId: String(event.eventId),
    home: String(event.homeTeamName),
    away: String(event.awayTeamName),
    kickoff: new Date(kickoffMs).toISOString(),
    kickMs: kickoffMs,
    homeId: event.homeTeamId ? String(event.homeTeamId) : null,
    awayId: event.awayTeamId ? String(event.awayTeamId) : null,
    tournament: tournament?.name || event.sport?.category?.tournament?.name || 'Fixture',
    league: tournament?.name || event.sport?.category?.tournament?.name || '',
    country: event.sport?.category?.name || '',
    odds: parseOdds(event.markets),
  };
}

/** Flatten one catalogue page into Betspapa fixture events. */
export function flattenPage(payload) {
  const events = [];
  for (const tournament of payload?.data?.tournaments || []) {
    for (const event of tournament?.events || []) {
      const record = catalogueRecord(event, tournament);
      if (!record || isDummyId(record.eventId) || isSimulated(record)) continue;
      if (isExcludedCountryMatch(record)) {
        rememberExcludedFixture(record);
        continue;
      }
      events.push(record);
    }
  }
  return events;
}

const FEED_HEADERS = {
  Accept: 'application/json',
  OperId: '3',
  Platform: 'web',
  Referer: 'https://www.sportybet.com/gh/sport/football',
  Origin: 'https://www.sportybet.com',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36',
};

async function pause(ms) {
  if (!ms) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchPage(pageNum, fetchImpl, markets = CATALOGUE_MARKETS, delays = [200, 800]) {
  const url = `${BASE}/factsCenter/pcUpcomingEvents?sportId=sr%3Asport%3A1&marketId=${encodeURIComponent(markets)}&pageSize=${PAGE_SIZE}&pageNum=${pageNum}`;
  let last = new Error('Fixture page failed');
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    try {
      const response = await fetchImpl(url, { headers: FEED_HEADERS, signal: AbortSignal.timeout(20_000) });
      if (!response.ok) throw new Error(`Fixture page ${pageNum} returned ${response.status}`);
      const payload = await response.json();
      if (isRateLimited(payload)) {
        const limited = new Error(`Fixture page ${pageNum} was rate limited`);
        limited.rateLimited = true;
        throw limited;
      }
      if (!catalogueShape(payload)) {
        console.error(`[fixtures] Catalogue schema changed: ${shapeSample(payload)}`);
        throw new Error('Fixture catalogue schema changed');
      }
      if (Number(payload?.bizCode) !== 10000) throw new Error(`Fixture page ${pageNum} was rejected`);
      return { events: flattenPage(payload), total: Number(payload?.data?.totalNum) || 0 };
    } catch (error) {
      last = error instanceof Error ? error : new Error(String(error));
      if (attempt < delays.length) await pause(last.rateLimited ? RATE_LIMIT_WAITS[Math.min(attempt, RATE_LIMIT_WAITS.length - 1)] : delays[attempt]);
    }
  }
  throw last;
}

/** Prematch rows from the live list, used only when the catalogue page changes shape or fails. */
export function flattenPrematch(payload) {
  if (catalogueShape(payload)) return flattenPage(payload);
  const events = [];
  const groups = Array.isArray(payload?.data) ? payload.data : [];
  for (const group of groups) {
    for (const event of group?.events || []) {
      const kickoffMs = Number(event?.estimateStartTime);
      if (!event?.eventId || !event?.homeTeamName || !event?.awayTeamName || !Number.isFinite(kickoffMs)) continue;
      const record = catalogueRecord({
        ...event,
        estimateStartTime: kickoffMs,
      }, { name: group.name || event.sport?.category?.tournament?.name || 'Fixture' });
      if (!record || isDummyId(record.eventId) || isSimulated(record)) continue;
      if (isExcludedCountryMatch(record)) {
        rememberExcludedFixture(record);
        continue;
      }
      events.push(record);
    }
  }
  return events;
}

async function fetchPrematch(fetchImpl) {
  const response = await fetchImpl(PREMATCH, { headers: FEED_HEADERS, signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`Prematch list returned ${response.status}`);
  const payload = await response.json();
  const events = flattenPrematch(payload);
  if (!events.length) {
    console.error(`[fixtures] Prematch schema changed: ${shapeSample(payload)}`);
    throw new Error('Prematch list schema changed');
  }
  return events;
}

async function loadAll(fetchImpl, markets = CATALOGUE_MARKETS) {
  let first;
  try {
    first = await fetchPage(1, fetchImpl, markets);
  } catch (error) {
    if (error?.rateLimited) cache.coolUntil = Date.now() + RATE_LIMIT_COOL_MS;
    throw error;
  }
  const pages = Math.min(MAX_PAGES, Math.max(1, Math.ceil(first.total / PAGE_SIZE)));
  let events = [...first.events];
  let failed = 0;
  for (let start = 2; start <= pages; start += 2) {
    const batch = [];
    for (let page = start; page < start + 2 && page <= pages; page += 1) batch.push(fetchPage(page, fetchImpl, markets));
    for (const result of await Promise.allSettled(batch)) {
      if (result.status === 'fulfilled') events.push(...result.value.events);
      else {
        failed += 1;
        if (result.reason?.rateLimited) cache.coolUntil = Date.now() + RATE_LIMIT_COOL_MS;
        console.error(`[fixtures] ${result.reason?.message || result.reason}`);
      }
    }
  }
  // A partial load must not shrink the board: keep the earlier catalogue's not-yet-started fixtures for the missing pages.
  if (failed && markets === CATALOGUE_MARKETS) {
    const earlier = cache.events.length ? cache.events : (keptCatalogue()?.events || []);
    if (earlier.length) {
      events = overlayLive(earlier, events);
      console.error(`[fixtures] ${failed} catalogue page(s) failed; kept earlier fixtures for them (${events.length} in all).`);
    }
  }
  const seen = new Set();
  return events
    .filter((event) => (seen.has(event.eventId) ? false : (seen.add(event.eventId), true)))
    .sort((a, b) => a.kickoff.localeCompare(b.kickoff));
}

function refresh(fetchImpl, deadlineMs = LOAD_DEADLINE_MS) {
  if (cache.pending) return cache.pending;
  const gen = (cache.gen = (cache.gen || 0) + 1);
  const work = loadAll(fetchImpl)
    .catch(async (error) => {
      if (error?.rateLimited) throw error;
      console.error(`[fixtures] Catalogue failed (${error instanceof Error ? error.message : error}). Trying smaller market groups.`);
      return loadSplit(fetchImpl);
    })
    .then((events) => {
      if (events.length) saveCatalogue(events);
      return events;
    })
    .catch(async (error) => {
      console.error(`[fixtures] Catalogue failed (${error instanceof Error ? error.message : error}). Trying the prematch list.`);
      const live = await fetchPrematch(fetchImpl);
      const kept = keptCatalogue();
      if (!kept) return live;
      const merged = overlayLive(kept.events, live);
      console.error(`[fixtures] Kept the last catalogue from ${new Date(kept.savedAt).toISOString()} with ${live.length} live-list rows on top (${merged.length} fixtures).`);
      return merged;
    })
    .then((events) => {
      if (!events.length) throw new Error('Fixture catalogue returned no events');
      if (gen !== cache.gen) return events;
      cache.events = events;
      cache.loadedAt = Date.now();
      return events;
    });
  work.catch(() => {});
  let pending;
  pending = withDeadline(work, deadlineMs, 'Fixture catalogue load timed out')
    .catch((error) => {
      if (error?.timedOut && gen === cache.gen) {
        cache.gen += 1;
        if (cache.pending === pending) cache.pending = null;
        console.error(`[fixtures] Catalogue load timed out after ${deadlineMs}ms.`);
      }
      throw error;
    })
    .finally(() => {
      if (cache.pending === pending) cache.pending = null;
    });
  cache.pending = pending;
  return cache.pending;
}

/**
 * Cached real fixture list. A stale list (under an hour old) is returned at once
 * while a fresh one loads in the background. Throws when nothing real is available.
 */
const extraCache = { loadedAt: 0, prices: new Map(), pending: null, gen: 0 };

/** Corner and card prices are omitted when requested together with the main lines, so they load on their own. */
export async function loadExtraPrices({ fetchImpl = fetch, deadlineMs = LOAD_DEADLINE_MS } = {}) {
  if (extraCache.prices.size && Date.now() - extraCache.loadedAt < CACHE_TTL_MS) return extraCache.prices;
  if (extraCache.pending) return extraCache.pending;
  const gen = (extraCache.gen = (extraCache.gen || 0) + 1);
  const work = loadAll(fetchImpl, EXTRA_MARKETS).then((events) => {
    const prices = new Map(events.filter((event) => event.odds && Object.keys(event.odds).length).map((event) => [event.eventId, event.odds]));
    if (gen !== extraCache.gen) return prices;
    extraCache.prices = prices;
    extraCache.loadedAt = Date.now();
    return prices;
  });
  work.catch(() => {});
  let pending;
  pending = withDeadline(work, deadlineMs, 'Corner and card prices timed out')
    .catch((error) => {
      if (error?.timedOut && gen === extraCache.gen) {
        extraCache.gen += 1;
        if (extraCache.pending === pending) extraCache.pending = null;
        console.error(`[fixtures] Corner and card prices timed out after ${deadlineMs}ms.`);
      }
      throw error;
    })
    .finally(() => {
      if (extraCache.pending === pending) extraCache.pending = null;
    });
  extraCache.pending = pending;
  return extraCache.pending;
}

const HANDICAP_MARKETS = '14';
const handicapCache = { loadedAt: 0, prices: new Map(), pending: null, gen: 0 };

/** European handicap prices (market 14), loaded on their own so the main catalogue stays light. */
export async function loadHandicapPrices({ fetchImpl = fetch, deadlineMs = LOAD_DEADLINE_MS } = {}) {
  if (handicapCache.prices.size && Date.now() - handicapCache.loadedAt < CACHE_TTL_MS) return handicapCache.prices;
  if (handicapCache.pending) return handicapCache.pending;
  const gen = (handicapCache.gen = (handicapCache.gen || 0) + 1);
  const work = loadAll(fetchImpl, HANDICAP_MARKETS)
    .then((events) => {
      const prices = new Map();
      for (const event of events) {
        const odds = {};
        if (event.odds?.['hcp10-home']) odds['hcp10-home'] = event.odds['hcp10-home'];
        if (event.odds?.['hcp01-away']) odds['hcp01-away'] = event.odds['hcp01-away'];
        if (Object.keys(odds).length) prices.set(event.eventId, odds);
      }
      if (gen !== handicapCache.gen) return prices;
      handicapCache.prices = prices;
      handicapCache.loadedAt = Date.now();
      return prices;
    })
    .catch((error) => {
      console.error(`[fixtures] Handicap prices failed: ${error instanceof Error ? error.message : error}`);
      return handicapCache.prices;
    });
  let pending;
  pending = withDeadline(work, deadlineMs, 'Handicap prices timed out')
    .catch((error) => {
      if (error?.timedOut && gen === handicapCache.gen) {
        handicapCache.gen += 1;
        if (handicapCache.pending === pending) handicapCache.pending = null;
        console.error(`[fixtures] Handicap prices timed out after ${deadlineMs}ms.`);
      }
      console.error(`[fixtures] Handicap prices failed: ${error instanceof Error ? error.message : error}`);
      return handicapCache.prices;
    })
    .finally(() => {
      if (handicapCache.pending === pending) handicapCache.pending = null;
    });
  handicapCache.pending = pending;
  return handicapCache.pending;
}

export function mergePrices(events, extra) {
  if (!extra) return events;
  return (events || []).map((event) => {
    const more = extra instanceof Map ? extra.get(event.eventId) : extra[event.eventId];
    if (!more) return event;
    return { ...event, odds: { ...(event.odds || {}), ...more } };
  });
}

/**
 * Cold start: the catalogue kept on disk (under 6 h old, kicked-off rows over 3 h dropped) so the app's fixture
 * calls answer at once after a restart instead of waiting minutes on a throttled SportyBet. A fresh catalogue
 * loads in the background. Only the public read endpoints ask for this (warm: true); booking waits for fresh odds.
 */
export function warmStartEvents(now = Date.now(), env = process.env) {
  const kept = keptCatalogue(now, env);
  if (!kept) return [];
  return overlayLive(kept.events, [], now);
}

export async function loadUpcomingEvents({ force = false, fetchImpl = fetch, warm = false, deadlineMs = LOAD_DEADLINE_MS } = {}) {
  if (warm && !force && !cache.events.length) {
    const kept = warmStartEvents();
    if (kept.length) {
      refresh(fetchImpl, deadlineMs).catch((error) => console.error(`[fixtures] Cold-start refresh failed: ${error.message}`));
      return kept;
    }
  }
  const age = Date.now() - cache.loadedAt;
  if (!force && cache.events.length && age < CACHE_TTL_MS) return cache.events;
  if (!force && cache.events.length && age < STALE_MS && Date.now() < cache.coolUntil) return cache.events;
  if (!force && cache.events.length && age < STALE_MS) {
    refresh(fetchImpl, deadlineMs).catch((error) => console.error(`[fixtures] Background refresh failed: ${error.message}`));
    return cache.events;
  }
  return refresh(fetchImpl, deadlineMs);
}
