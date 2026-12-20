/**
 * Daily SportyBet Code Hub sort for the website.
 *
 * Reads the public Ghana Code Hub feed (popularity and follower count only).
 * A pick is booked only when it is on that feed and it passes the same
 * standing checks as other Codes slips. Popularity is not a stake count and
 * is not a win probability. No code, price, popularity figure, or result is
 * invented. Play and iOS clients do not read this payload.
 */
import { isExcludedCountryMatch } from '../src/lib/excludedCountry.mjs';
import { holdQualified, isBlockedLeague, standingShareVerdict } from './leagueBlacklist.mjs';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { gradeKey, marketLabel, sideOf } from './bankerMarkets.mjs';
import { isSenior } from './bankerFilters.mjs';
import { priceAllowed } from './oddsRange.mjs';
import { filterCodesLegs } from './codesFilters.mjs';
import { guardPublishedLegs } from './slipValidator.mjs';
import { hasDuplicateEvents, packCleanParts, MIN_SLIP_LEGS, CODES_PART } from './packSlips.mjs';
import { MASTER_MARKET_FAMILIES, familyOfMarket } from './masterSlips.mjs';
import { teamUid } from './occurrence.mjs';
import { isLowerLeagueException, knownStandingBreach } from './standingsFilter.mjs';
import { lastFiveVerdict } from './lastFiveFilter.mjs';
import { BOOKING_MAP_VERSION } from './bookers.mjs';

export const CODE_HUB_LABEL = 'Code Hub';
/** Desks the rest of Betspapa books. A desk is shown only when it returns a real code. */
export const CODE_HUB_DESKS = ['sportybet', 'footballcom', 'msport', 'betika', 'betpawa'];
/** Daily slips book from 2 picks. Week slips and strategy slips stay at 5. One pick is not a slip. */
export const DAILY_MIN_LEGS = 2;
export const DAILY_ATTEMPTS = 4;
const DESK_LINKS = {
  sportybet: (code) => `https://www.sportybet.com/gh/?shareCode=${encodeURIComponent(code)}`,
  footballcom: (code) => `https://www.football.com/gh/?shareCode=${encodeURIComponent(code)}`,
  msport: (code) => `https://www.msport.com/gh/?shareCode=${encodeURIComponent(code)}`,
  betika: (code) => `https://betika.com/en-gh/share/${encodeURIComponent(code)}`,
  betpawa: (code) => `https://www.betpawa.com.gh/share-betslip/${encodeURIComponent(code)}`,
};
export const FEED_URL = 'https://www.sportybet.com/api/gh/social/booking-codes/feed';
export const MASTER_GROUP_SIZE = 30;
export const PAGE_SIZE = 20;
/** One daily read stays small. A leftover cursor is reported, not filled in. */
export const MAX_PAGES = 25;
export const PAGE_GAP_MS = 1500;
const BOOK_GAP_MS = 1200;
const RETRY_GAP_MS = 10 * 60 * 1000;
const CATALOGUE_WAIT_MS = 6 * 60 * 60 * 1000;
const REAL_CODE = /^[A-Za-z0-9]{4,16}$/;
const EVENT_ID = /^sr:match:\d+$/;
const FOOTBALL = 'sr:sport:1';

function finiteNonNegative(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return value;
}

function quotedPrice(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^\d+(\.\d+)?$/.test(value.trim())) {
    const number = Number(value);
    if (Number.isFinite(number)) return number;
  }
  return null;
}

/** A code with no popularity or followers still counts once. Those figures only add a boost when the feed actually sent them. */
export function signalWeight({ popularity, followers } = {}) {
  let weight = 1;
  if (popularity != null) weight += Math.log1p(popularity);
  if (followers != null) weight += Math.log1p(followers) * 0.25;
  return weight;
}

export function realBookingCode(value) {
  const code = String(value || '').trim();
  return REAL_CODE.test(code) ? code : '';
}

function gmtDay(now) {
  return new Date(now).toISOString().slice(0, 10);
}

function product(values) {
  const total = values.reduce((acc, value) => acc * (Number(value) || 1), 1);
  return Math.round(total * 100) / 100;
}

function legFromDetail(detail) {
  if (!detail || typeof detail !== 'object') return null;
  if (detail.sportId && String(detail.sportId) !== FOOTBALL) return null;
  const eventId = String(detail.eventId || '');
  if (!EVENT_ID.test(eventId)) return null;
  const kickMs = Number(detail.startTime);
  if (!Number.isFinite(kickMs) || kickMs <= 0) return null;
  const odds = quotedPrice(detail.odds);
  if (odds == null || odds <= 1) return null;
  const desc = String(detail.outcomeDescription || '');
  const specifier = detail.marketSpecifiers == null ? '' : String(detail.marketSpecifiers);
  const side = sideOf(desc, detail.outcomeId);
  const market = gradeKey(detail.marketId, side, specifier, desc);
  if (!market || market === 'draw' || market === 'dc-12') return null;
  const family = familyOfMarket(market);
  if (!family) return null;
  const home = String(detail.homeTeamName || '').trim();
  const away = String(detail.awayTeamName || '').trim();
  if (!home || !away) return null;
  const legPreview = {
    home,
    away,
    country: detail.categoryName || detail.country || detail.sport?.category?.name || '',
    tournament: detail.tournamentName || detail.tournament || detail.league || '',
    category: detail.categoryName || '',
  };
  if (isExcludedCountryMatch(legPreview)) return null;
  return {
    eventId,
    market,
    marketId: String(detail.marketId),
    outcomeId: String(detail.outcomeId),
    specifier: specifier || null,
    odds,
    home,
    away,
    kickMs,
    kickoff: new Date(kickMs).toISOString(),
    match: `${home} vs ${away}`,
    label: marketLabel(detail.marketId, desc, side, specifier) || family.name,
    league: String(legPreview.tournament || ''),
    tournament: String(legPreview.tournament || ''),
    country: String(legPreview.country || ''),
  };
}

function detailIsBlocked(detail) {
  if (!detail || typeof detail !== 'object') return false;
  if (detail.sportId && String(detail.sportId) !== FOOTBALL) return false;
  return isBlockedLeague({
    home: detail.homeTeamName,
    away: detail.awayTeamName,
    country: detail.categoryName || detail.country || detail.sport?.category?.name || '',
    tournament: detail.tournamentName || detail.tournament || detail.league || '',
    category: detail.categoryName || '',
    eventId: detail.eventId,
  });
}

function detailIsVietnam(detail) {
  if (!detail || typeof detail !== 'object') return false;
  if (detail.sportId && String(detail.sportId) !== FOOTBALL) return false;
  const home = String(detail.homeTeamName || '').trim();
  const away = String(detail.awayTeamName || '').trim();
  if (!home && !away) return false;
  return isExcludedCountryMatch({
    home,
    away,
    country: detail.categoryName || detail.country || detail.sport?.category?.name || '',
    tournament: detail.tournamentName || detail.tournament || detail.league || '',
    category: detail.categoryName || '',
  });
}

/** One public feed item. Bet-builder cards and non-football cards are skipped. */
export function codeFromFeedItem(item) {
  const code = item?.code || item;
  if (!code || code.isBetBuilder) return null;
  if (code.sportId && String(code.sportId) !== FOOTBALL) return null;
  const shareCode = realBookingCode(code.shareCode);
  if (!shareCode) return null;
  const details = code.shareCodeDetail || [];
  if (details.some((detail) => detailIsVietnam(detail))) return null;
  const blockedLeague = details.some((detail) => detailIsBlocked(detail));
  const legs = [];
  const seen = new Set();
  for (const detail of details) {
    const leg = legFromDetail(detail);
    if (!leg) continue;
    if (isBlockedLeague(leg)) {
      if (isSenior(leg.country, leg.league || leg.tournament, leg.home, leg.away) && priceAllowed(leg.market, leg.odds)) {
        holdQualified(leg, leg.market);
      }
      continue;
    }
    const key = `${leg.eventId}|${leg.market}|${leg.outcomeId}|${leg.specifier || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    legs.push(leg);
  }
  if (blockedLeague || !legs.length) return null;
  const author = item?.author || {};
  return {
    shareCode,
    popularity: finiteNonNegative(code.popularity),
    followers: finiteNonNegative(author.followersCount),
    legs,
  };
}

export function parseFeedPage(body) {
  if (!body || body.bizCode !== 10000 || !body.data || !Array.isArray(body.data.items)) {
    return { ok: false, items: [], nextCursor: null };
  }
  const items = [];
  for (const item of body.data.items) {
    const code = codeFromFeedItem(item);
    if (code) items.push(code);
  }
  const nextCursor = body.data.nextCursor == null || body.data.nextCursor === '' ? null : String(body.data.nextCursor);
  return { ok: true, items, nextCursor };
}

/**
 * Crowd interest is how often a pick appears, plus a boost from real popularity
 * and follower figures. It is only a sort key. It does not change the pass/fail checks.
 */
export function rankCrowdPicks(codes) {
  const map = new Map();
  for (const code of codes || []) {
    const popularity = finiteNonNegative(code?.popularity);
    const followers = finiteNonNegative(code?.followers);
    const weight = signalWeight({ popularity, followers });
    const seen = new Set();
    for (const leg of code?.legs || []) {
      const key = `${leg.eventId}|${leg.market}|${leg.outcomeId}|${leg.specifier || ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const current = map.get(key);
      const observation = { odds: leg.odds, weight };
      if (!current) {
        map.set(key, {
          ...leg,
          sharedOn: 1,
          interest: weight,
          popularitySum: popularity == null ? 0 : popularity,
          popularitySamples: popularity == null ? 0 : 1,
          followerSum: followers == null ? 0 : followers,
          followerSamples: followers == null ? 0 : 1,
          observations: [observation],
        });
        continue;
      }
      current.sharedOn += 1;
      current.interest += weight;
      if (popularity != null) {
        current.popularitySum += popularity;
        current.popularitySamples += 1;
      }
      if (followers != null) {
        current.followerSum += followers;
        current.followerSamples += 1;
      }
      current.observations.push(observation);
    }
  }
  const picks = [];
  for (const pick of map.values()) {
    const legal = pick.observations.filter((row) => priceAllowed(pick.market, row.odds));
    const pool = (legal.length ? legal : pick.observations).slice().sort((a, b) => a.odds - b.odds || b.weight - a.weight);
    const chosen = pool[0];
    picks.push({
      ...pick,
      odds: chosen.odds,
      observations: undefined,
    });
  }
  picks.sort((a, b) => b.interest - a.interest || a.odds - b.odds || a.kickMs - b.kickMs || a.eventId.localeCompare(b.eventId));
  return picks;
}

function catalogueMap(events) {
  const map = new Map();
  for (const event of events || []) {
    const id = String(event?.eventId || event?.id || '');
    if (id && !map.has(id)) map.set(id, event);
  }
  return map;
}

function enrich(pick, event) {
  if (!event) return pick;
  const league = pick.league || event.league || event.tournament || '';
  return {
    ...pick,
    home: pick.home || event.home || '',
    away: pick.away || event.away || '',
    homeId: pick.homeId || event.homeId || '',
    awayId: pick.awayId || event.awayId || '',
    league,
    tournament: league,
    country: pick.country || event.country || '',
    hpos: event.hpos ?? pick.hpos,
    apos: event.apos ?? pick.apos,
    tableN: event.tableN ?? pick.tableN,
    tableSource: event.tableSource || pick.tableSource || '',
    kickMs: pick.kickMs || Number(event.kickMs) || Date.parse(event.kickoff || '') || pick.kickMs,
  };
}

function onePerMatch(picks) {
  const best = new Map();
  for (const pick of picks) {
    const current = best.get(pick.eventId);
    if (!current || pick.interest > current.interest || (pick.interest === current.interest && pick.odds < current.odds)) {
      best.set(pick.eventId, pick);
    }
  }
  return [...best.values()];
}

function publicLeg(pick) {
  return {
    eventId: pick.eventId,
    home: pick.home,
    away: pick.away,
    label: pick.label,
    market: pick.market,
    odds: pick.odds,
    kickoff: pick.kickoff,
    ...(isLowerLeagueException(pick) ? { lowerLeague: true } : {}),
  };
}

function slipFrom(family, index, legs) {
  return {
    id: `${family.id}-${index + 1}`,
    marketId: family.id,
    marketName: family.name,
    books: [],
    legCount: legs.length,
    totalOdds: product(legs.map((leg) => leg.odds)),
    legs: legs.map(publicLeg),
    bookingLegs: legs,
  };
}

function kickoffDay(leg) {
  const ms = Number(leg?.kickMs) || Date.parse(String(leg?.kickoff || ''));
  if (!Number.isFinite(ms) || ms <= 0) return '';
  return new Date(ms).toISOString().slice(0, 10);
}

/** Monday–Sunday GMT dates for the week that contains `iso`. */
export function gmtWeekDays(iso) {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(iso || '')) ? String(iso) : '';
  if (!day) return [];
  const [year, month, date] = day.split('-').map(Number);
  const utc = new Date(Date.UTC(year, month - 1, date));
  const dow = utc.getUTCDay();
  const delta = dow === 0 ? -6 : 1 - dow;
  const monday = new Date(Date.UTC(year, month - 1, date + delta));
  return Array.from({ length: 7 }, (_, index) => new Date(Date.UTC(
    monday.getUTCFullYear(),
    monday.getUTCMonth(),
    monday.getUTCDate() + index,
  )).toISOString().slice(0, 10));
}

/**
 * Split the picks already on the week slips into one slip per market per kickoff day.
 * Only days inside `weekDays` (the current Monday–Sunday GMT week) are kept.
 * Two picks are enough. One pick is left off. A match stays on a slip once.
 * The week slips themselves are not changed.
 */
export function dailySlipsFromWeekSlips(weekSlips, { weekDays } = {}) {
  const allowed = Array.isArray(weekDays) && weekDays.length ? new Set(weekDays) : null;
  const buckets = new Map();
  for (const slip of weekSlips || []) {
    const booking = Array.isArray(slip?.bookingLegs) && slip.bookingLegs.length ? slip.bookingLegs : (slip?.legs || []);
    const flags = new Map((slip?.legs || []).map((leg) => [`${leg.eventId}|${leg.market}`, leg.lowerLeague === true]));
    for (const leg of booking) {
      const day = kickoffDay(leg);
      const family = familyOfMarket(leg?.market);
      if (!day || !family || isExcludedCountryMatch(leg) || isBlockedLeague(leg)) continue;
      if (allowed && !allowed.has(day)) continue;
      const key = `${day}|${family.id}`;
      const row = {
        ...leg,
        lowerLeague: flags.get(`${leg.eventId}|${leg.market}`) === true || leg.lowerLeague === true,
      };
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(row);
    }
  }
  const dailies = [];
  const keys = [...buckets.keys()].sort((a, b) => a.localeCompare(b));
  for (const key of keys) {
    const [day, marketId] = key.split('|');
    const family = MASTER_MARKET_FAMILIES.find((item) => item.id === marketId);
    if (!family) continue;
    const mine = onePerMatch(buckets.get(key)).sort((a, b) => (b.interest || 0) - (a.interest || 0) || a.odds - b.odds || (a.kickMs || 0) - (b.kickMs || 0));
    const packed = packCleanParts(mine, CODES_PART, DAILY_MIN_LEGS);
    packed.forEach((group, index) => {
      if (group.length < DAILY_MIN_LEGS || group.length > CODES_PART || hasDuplicateEvents(group)) return;
      const slip = slipFrom(family, index, group);
      slip.id = `daily-${day}-${family.id}-${index + 1}`;
      slip.day = day;
      slip.bookAttempts = 0;
      slip.bookMapVersion = BOOKING_MAP_VERSION;
      slip.legs = slip.legs.map((leg, legIndex) => (
        group[legIndex]?.lowerLeague ? { ...leg, lowerLeague: true } : leg
      ));
      dailies.push(slip);
    });
  }
  return dailies;
}

function attemptCount(slip, prior = 0) {
  const stored = Number(slip?.bookAttempts);
  return Number.isFinite(stored) && stored >= 0 ? stored : prior;
}

/** Desks whose map changed in this version. A slip that already used its 4 asks is asked again for these desks only. */
const FRESH_DESKS = new Set(['msport', 'betpawa']);

function attemptsUsed(slip, desk, state) {
  const version = Number(slip?.bookMapVersion || state?.bookMapVersion || 1);
  const counts = slip?.deskAttempts;
  if (version === BOOKING_MAP_VERSION && counts && Number.isFinite(Number(counts[desk]))) return Number(counts[desk]);
  if (FRESH_DESKS.has(desk) && version !== BOOKING_MAP_VERSION) return 0;
  if (slip?.day) return attemptCount(slip, state?.dailyAttempts || 0);
  const globalAttempts = Number(state?.attempts);
  if (Number.isFinite(globalAttempts) && globalAttempts > 0) return globalAttempts;
  return attemptCount(slip, 0);
}

function desksToAsk(slip, state) {
  const have = bookedDesks(slip);
  return CODE_HUB_DESKS.filter((desk) => !have.has(desk) && attemptsUsed(slip, desk, state) < DAILY_ATTEMPTS);
}

/**
 * Keep a daily slip that already has a booking code. Do not replace its code.
 * A new market/day starts at zero attempts, even when older slips have already used the cap.
 * Days outside the current week are left out of the list.
 */
export function ensureDailySlips(weekSlips, existing, { weekDays, priorAttempts = 0 } = {}) {
  const fresh = dailySlipsFromWeekSlips(weekSlips, { weekDays });
  const kept = new Map((existing || []).filter((slip) => (slip?.books || []).some((row) => realBookingCode(row?.code))).map((slip) => [slip.id, slip]));
  return fresh.map((slip) => {
    const old = kept.get(slip.id);
    if (!old) return { ...slip, bookAttempts: 0 };
    return { ...old, day: old.day || slip.day, bookAttempts: attemptCount(old, priorAttempts) };
  });
}

/**
 * Keep picks that pass the standing checks, pack each market into slips of
 * 5 to 50, and group those slips into sets of 30. A market under 5 picks
 * publishes nothing. A short last group is kept as it is.
 */
export function assembleCodeHub(codes, { catalogue = [], histories, now = Date.now() } = {}) {
  const ranked = rankCrowdPicks(codes);
  const byEvent = catalogueMap(catalogue);
  const dropped = { started: 0, senior: 0, odds: 0, standings: 0, form: 0, short: 0 };
  const open = [];
  for (const pick of ranked) {
    const leg = enrich(pick, byEvent.get(pick.eventId));
    if (!(leg.kickMs > now)) {
      dropped.started += 1;
      continue;
    }
    if (isExcludedCountryMatch(leg)) {
      dropped.standings += 1;
      continue;
    }
    if (!isSenior(leg.country, leg.league, leg.home, leg.away)) {
      dropped.senior += 1;
      continue;
    }
    if (!priceAllowed(leg.market, leg.odds)) {
      dropped.odds += 1;
      continue;
    }
    open.push(leg);
  }
  const filtered = filterCodesLegs(open, { catalogue, histories, now });
  dropped.standings += (filtered.standingDropped || []).length;
  dropped.form += (filtered.formDropped || []).length;
  dropped.odds += (filtered.oddsDropped || []).length;
  const kept = (filtered.legs || []).filter((leg) => {
    if (!isBlockedLeague(leg)) return true;
    if (isSenior(leg.country, leg.league || leg.tournament, leg.home, leg.away) && priceAllowed(leg.market, leg.odds)) holdQualified(leg, leg.market);
    return false;
  });
  const slips = [];
  for (const family of MASTER_MARKET_FAMILIES) {
    const mine = onePerMatch(kept.filter((leg) => familyOfMarket(leg.market)?.id === family.id));
    mine.sort((a, b) => b.interest - a.interest || a.odds - b.odds || a.kickMs - b.kickMs);
    const packed = packCleanParts(mine, CODES_PART, MIN_SLIP_LEGS);
    if (!packed.length && mine.length) dropped.short += 1;
    packed.forEach((group, index) => {
      const guarded = guardPublishedLegs(group, { kind: 'codes', catalogue, histories, now });
      if (guarded.length < MIN_SLIP_LEGS || guarded.length > CODES_PART || hasDuplicateEvents(guarded)) {
        dropped.short += 1;
        return;
      }
      slips.push(slipFrom(family, slips.filter((row) => row.marketId === family.id).length || index, guarded));
    });
  }
  return {
    picksSeen: ranked.length,
    picksKept: kept.length,
    dropped,
    slips,
    dailies: dailySlipsFromWeekSlips(slips, { weekDays: gmtWeekDays(new Date(now).toISOString().slice(0, 10)) }),
    masters: groupSlipCodes(slips, MASTER_GROUP_SIZE),
  };
}

export function groupSlipCodes(slips, size = MASTER_GROUP_SIZE) {
  const width = Math.max(1, Number(size) || MASTER_GROUP_SIZE);
  const groups = [];
  const list = Array.isArray(slips) ? slips : [];
  for (let index = 0; index < list.length; index += width) {
    const part = list.slice(index, index + width);
    groups.push({
      index: groups.length + 1,
      label: `Master ${groups.length + 1}`,
      full: part.length === width,
      slipIds: part.map((slip) => slip.id),
    });
  }
  return groups;
}

function deskLink(desk, code, given) {
  if (typeof given === 'string' && given.startsWith('https://')) return given;
  const build = DESK_LINKS[desk];
  return build ? build(code) : '';
}

/** Keep every part that came back with a real code. A desk that returns nothing is left off. */
export function codesFromDesk(desk, book) {
  const out = [];
  for (const part of book?.parts || []) {
    const code = realBookingCode(part?.code);
    const legs = Number(part?.legs);
    if (!code || !(legs > 0)) continue;
    out.push({ desk, code, link: deskLink(desk, code, part?.link), legs });
  }
  return out;
}

function bookedDesks(slip) {
  return new Set((slip?.books || []).filter((row) => realBookingCode(row?.code)).map((row) => row.desk));
}

function deskMissReason(book) {
  const error = String(book?.error || '').trim();
  if (error && error !== 'No open selections on this bookmaker.') return error;
  const reasons = [...new Set((book?.dropped || []).map((row) => String(row?.reason || '').trim()).filter(Boolean))];
  return reasons.slice(0, 3).join('; ') || error || 'no code';
}

async function bookSlip(slip, book, gap, log = () => {}, state = null, opts = {}) {
  const kept = (slip.books || []).filter((row) => realBookingCode(row?.code));
  const missing = desksToAsk(slip, state);
  if (!missing.length || typeof book !== 'function' || !slip.bookingLegs?.length) return { ...slip, books: kept };
  const books = await book(slip.bookingLegs, missing, opts);
  const next = [...kept];
  const deskAttempts = { ...(slip.deskAttempts || {}) };
  for (const desk of missing) {
    const got = codesFromDesk(desk, books?.[desk]);
    if (!got.length) {
      log(`[code-hub] ${slip.id} ${desk}: ${deskMissReason(books?.[desk])}`);
      deskAttempts[desk] = attemptsUsed(slip, desk, state) + 1;
    }
    next.push(...got);
  }
  if (gap) await gap();
  return { ...slip, books: next, deskAttempts, bookMapVersion: BOOKING_MAP_VERSION };
}

function bookingSource(slip, leg) {
  const id = String(leg?.eventId || '');
  if (!id) return null;
  return (slip?.bookingLegs || []).find((row) => String(row?.eventId || '') === id) || null;
}

/** Saved public legs from 16 Dec have no league fields. The booking leg still does. */
function markedLowerLeague(slip, leg) {
  const booking = slip?.bookingLegs;
  if (Array.isArray(booking) && booking.length) {
    const source = bookingSource(slip, leg);
    return Boolean(source && isLowerLeagueException(source));
  }
  return leg?.lowerLeague === true;
}

function toPublicLeg(slip, leg) {
  return {
    eventId: leg?.eventId,
    home: leg?.home,
    away: leg?.away,
    label: leg?.label,
    market: leg?.market,
    odds: leg?.odds,
    kickoff: leg?.kickoff,
    ...(markedLowerLeague(slip, leg) ? { lowerLeague: true } : {}),
  };
}

function toPublicBooks(books) {
  return (books || []).filter((row) => realBookingCode(row?.code) && CODE_HUB_DESKS.includes(row.desk)).map((row) => ({
    desk: row.desk,
    code: row.code,
    link: row.link || deskLink(row.desk, row.code),
  }));
}

function toPublicSlip(slip) {
  const legs = (slip.legs || []).map((leg) => toPublicLeg(slip, leg));
  const lowerLeague = legs.some((leg) => leg.lowerLeague);
  return {
    id: slip.id,
    marketId: slip.marketId,
    marketName: slip.marketName,
    legCount: slip.legCount,
    totalOdds: slip.totalOdds,
    legs,
    books: toPublicBooks(slip.books),
    ...(lowerLeague ? { lowerLeague: true } : {}),
  };
}

function slipStarted(legs, now) {
  return (legs || []).some((leg) => {
    const kick = Number(leg?.kickMs) || Date.parse(leg?.kickoff || '');
    return Number.isFinite(kick) && kick <= now;
  });
}

function sameLegSet(left, right) {
  if ((left || []).length !== (right || []).length) return false;
  return (left || []).every((leg, i) => leg.eventId === right[i]?.eventId && String(leg.market || leg.grade || '') === String(right[i]?.market || right[i]?.grade || ''));
}

export function reviseCodeHubSlips(slips, { now = Date.now(), minLegs = MIN_SLIP_LEGS, catalogue = [], histories } = {}) {
  const serve = [];
  let changed = false;
  for (const slip of slips || []) {
    const booking = Array.isArray(slip?.bookingLegs) && slip.bookingLegs.length ? slip.bookingLegs : (slip?.legs || []);
    if (slipStarted(booking, now)) {
      serve.push(slip);
      continue;
    }
    const ruled = filterCodesLegs(booking, { catalogue: catalogue.length ? catalogue : booking, histories, now }).legs.filter((leg) => (
      priceAllowed(leg.market || leg.grade, leg.odds, { leg })
      && !knownStandingBreach(leg, catalogue)
      && !lastFiveVerdict(leg, histories, now).drop
    ));
    const verdict = standingShareVerdict({ ...slip, legs: ruled }, { minLegs, now });
    const clean = verdict.action === 'drop' ? [] : (verdict.clean || ruled);
    if (sameLegSet(clean, booking) && verdict.action === 'keep') {
      serve.push(slip);
      continue;
    }
    changed = true;
    if (clean.length < minLegs) continue;
    serve.push({
      ...slip,
      legs: clean,
      bookingLegs: clean,
      books: [],
      bookAttempts: 0,
      deskAttempts: {},
      legCount: clean.length,
      totalOdds: product(clean.map((leg) => leg.odds)),
    });
  }
  return { slips: serve, changed };
}

function slipKeepsExcluded(slip) {
  const booking = Array.isArray(slip?.bookingLegs) && slip.bookingLegs.length ? slip.bookingLegs : (slip?.legs || []);
  const minLegs = slip?.day ? DAILY_MIN_LEGS : MIN_SLIP_LEGS;
  return standingShareVerdict({ legs: booking }, { minLegs }).action !== 'keep';
}

export function publicCodeHub(state) {
  const slips = (state?.slips || []).filter((slip) => !slipKeepsExcluded(slip)).map(toPublicSlip);
  const byMarket = new Map();
  for (const family of MASTER_MARKET_FAMILIES) byMarket.set(family.id, { id: family.id, name: family.name, slips: [] });
  for (const slip of slips) {
    const bucket = byMarket.get(slip.marketId);
    if (bucket) bucket.slips.push(slip);
  }
  const markets = [...byMarket.values()].filter((market) => market.slips.length);
  const masters = (state?.masters || []).map((group) => ({
    index: group.index,
    label: group.label,
    full: Boolean(group.full),
    size: MASTER_GROUP_SIZE,
    slips: (group.slipIds || []).map((id) => slips.find((slip) => slip.id === id)).filter(Boolean).map((slip) => ({
      id: slip.id,
      marketId: slip.marketId,
      marketName: slip.marketName,
      legCount: slip.legCount,
      totalOdds: slip.totalOdds,
      books: slip.books,
      ...(slip.lowerLeague ? { lowerLeague: true } : {}),
    })),
  }));
  const week = new Set(gmtWeekDays(state?.day || ''));
  const dailySlips = (state?.dailies || [])
    .filter((slip) => !slipKeepsExcluded(slip))
    .map((slip) => ({ ...toPublicSlip(slip), day: slip.day || kickoffDay(slip.legs?.[0]) }))
    .filter((slip) => week.has(slip.day));
  const dailyDays = [];
  const dailyMap = new Map();
  for (const slip of dailySlips) {
    const day = String(slip.day || '');
    if (!day) continue;
    if (!dailyMap.has(day)) {
      dailyMap.set(day, []);
      dailyDays.push(day);
    }
    dailyMap.get(day).push(slip);
  }
  dailyDays.sort((a, b) => a.localeCompare(b));
  return {
    label: CODE_HUB_LABEL,
    day: state?.day || '',
    days: gmtWeekDays(state?.day || ''),
    markets,
    masters,
    dailies: dailyDays.map((day) => ({ day, slips: dailyMap.get(day) })),
  };
}

function blankState() {
  return {
    day: '',
    collectedAt: '',
    codesRead: 0,
    truncated: false,
    picksSeen: 0,
    picksKept: 0,
    dropped: {},
    slips: [],
    dailies: [],
    masters: [],
    error: '',
    lastTry: 0,
    attempts: 0,
    dailyAttempts: 0,
  };
}

function readState(file) {
  try {
    if (!existsSync(file)) return blankState();
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return {
      ...blankState(),
      ...parsed,
      slips: Array.isArray(parsed.slips) ? parsed.slips : [],
      dailies: Array.isArray(parsed.dailies) ? parsed.dailies : [],
    };
  } catch {
    return blankState();
  }
}

function writeState(file, state) {
  mkdirSync(join(file, '..'), { recursive: true });
  const tmp = `${file}.tmp`;
  writeStateBody(tmp, state);
  writeFileSync(file, readFileSync(tmp));
}

function writeStateBody(file, state) {
  const keepLegs = (slip) => {
    const { bookingLegs, ...rest } = slip;
    return { ...rest, bookingLegs };
  };
  const copy = {
    ...state,
    slips: (state.slips || []).map(keepLegs),
    dailies: (state.dailies || []).map(keepLegs),
  };
  writeFileSync(file, JSON.stringify(copy));
}

export function createCodeHub({
  dir,
  request,
  book = null,
  catalogue = () => [],
  attachTables = async (events) => events,
  loadHistories = async () => ({ histories: new Map() }),
  now = () => Date.now(),
  gapMs = PAGE_GAP_MS,
  maxPages = MAX_PAGES,
  log = () => {},
} = {}) {
  const file = join(dir || join(process.cwd(), 'data', 'engine'), 'code-hub.json');
  let state = readState(file);
  let running = false;
  const started = now();
  let lastCatalogue = [];
  let lastHistories = new Map();

  function save(next) {
    state = next;
    try {
      writeState(file, state);
    } catch (error) {
      log(`[code-hub] could not save: ${error instanceof Error ? error.message : error}`);
    }
  }

  async function pause() {
    if (gapMs > 0) await new Promise((resolve) => setTimeout(resolve, gapMs));
  }

  async function collect(clock) {
    const codes = [];
    let cursor = null;
    let truncated = false;
    const seenCursors = new Set();
    for (let page = 0; page < maxPages; page += 1) {
      if (cursor && seenCursors.has(cursor)) break;
      if (cursor) seenCursors.add(cursor);
      const body = await request('POST', FEED_URL, { body: { cursor, size: PAGE_SIZE, market: 'ALL' } });
      const parsed = parseFeedPage(body);
      if (!parsed.ok) {
        if (!codes.length) {
          const message = body?.bizCode && body.bizCode !== 10000 ? `Code Hub refused the read (${body.bizCode}).` : 'The Code Hub list could not be read.';
          return { ok: false, error: `${message} Nothing was added.` };
        }
        truncated = true;
        break;
      }
      codes.push(...parsed.items);
      if (!parsed.nextCursor) {
        cursor = null;
        break;
      }
      cursor = parsed.nextCursor;
      if (page === maxPages - 1) truncated = true;
      else await pause();
    }
    if (cursor) truncated = true;
    const known = catalogueMap(typeof catalogue === 'function' ? catalogue() : catalogue);
    const events = uniqueEvents(codes).map((event) => enrich(event, known.get(event.eventId)));
    let tables = events;
    try {
      tables = await attachTables(events.map((event) => ({ ...event }))) || events;
    } catch (error) {
      log(`[code-hub] tables: ${error instanceof Error ? error.message : error}`);
    }
    let histories = new Map();
    try {
      const ids = [];
      for (const event of tables) {
        const home = teamUid(event.homeId);
        const away = teamUid(event.awayId);
        if (home != null) ids.push(home);
        if (away != null) ids.push(away);
      }
      const loaded = ids.length ? await loadHistories(ids, { now: clock, scoresOnly: true }) : null;
      if (loaded?.histories instanceof Map) histories = loaded.histories;
    } catch (error) {
      log(`[code-hub] form: ${error instanceof Error ? error.message : error}`);
    }
    lastCatalogue = tables;
    lastHistories = histories;
    const board = assembleCodeHub(codes, { catalogue: tables, histories, now: clock });
    let slips = [];
    for (const slip of board.slips) {
      slips.push(await bookSlip(slip, book === false ? null : book, () => pause(), log, null, { catalogue: tables, histories }));
    }
    const dailies = [];
    for (const slip of dailySlipsFromWeekSlips(slips, { weekDays: gmtWeekDays(gmtDay(clock)) })) {
      const booked = await bookSlip(slip, book === false ? null : book, () => pause(), log, null, { catalogue: tables, histories });
      dailies.push({ ...booked, day: slip.day, bookAttempts: 1 });
    }
    const booked = slips.reduce((sum, slip) => sum + (slip.books || []).length, 0);
    const dailyBooked = dailies.reduce((sum, slip) => sum + (slip.books || []).length, 0);
    log(`[code-hub] ${gmtDay(clock)} read ${codes.length} codes, kept ${board.picksKept} picks, ${slips.length} slips, ${booked} booking codes, ${dailies.length} daily slips, ${dailyBooked} daily booking codes.`);
    return {
      ok: true,
      error: '',
      day: gmtDay(clock),
      collectedAt: new Date(clock).toISOString(),
      codesRead: codes.length,
      truncated,
      picksSeen: board.picksSeen,
      picksKept: board.picksKept,
      dropped: board.dropped,
      slips,
      dailies,
      masters: groupSlipCodes(slips),
      lastTry: clock,
      attempts: 1,
      dailyAttempts: 1,
    };
  }

  async function fillDailies(clock, planned) {
    const next = [];
    for (const slip of planned) {
      if (!desksToAsk(slip, state).length) {
        next.push(slip);
        continue;
      }
      const booked = await bookSlip(slip, book === false ? null : book, () => pause(), log, state, { catalogue: lastCatalogue, histories: lastHistories });
      next.push({ ...booked, day: slip.day, bookAttempts: attemptCount(slip, 0) + 1 });
    }
    save({
      ...state,
      dailies: next,
      lastTry: clock,
      dailyAttempts: (state.dailyAttempts || 0) + 1,
    });
  }

  async function rebook(clock) {
    const slips = [];
    for (const slip of state.slips || []) {
      if (!desksToAsk(slip, state).length) {
        slips.push(slip);
        continue;
      }
      slips.push(await bookSlip(slip, book === false ? null : book, () => pause(), log, state, { catalogue: lastCatalogue, histories: lastHistories }));
    }
    save({
      ...state,
      slips,
      masters: groupSlipCodes(slips),
      lastTry: clock,
      attempts: (state.attempts || 0) + 1,
    });
  }

  async function tick() {
    if (running) return state;
    const clock = now();
    const today = gmtDay(clock);
    const ready = (catalogue() || []).length > 0 || clock - started >= CATALOGUE_WAIT_MS;
    if (state.day === today && !state.error) {
      const weekAsk = (state.slips || []).some((slip) => desksToAsk(slip, state).length > 0);
      const planned = ensureDailySlips(state.slips, state.dailies, {
        weekDays: gmtWeekDays(today),
        priorAttempts: state.dailyAttempts || 0,
      });
      const dailyIds = (list) => (list || []).map((slip) => `${slip.id}:${slip.day || ''}`).sort().join('|');
      const dailyShapeChanged = dailyIds(planned) !== dailyIds(state.dailies);
      const dailyNeedsBook = planned.some((slip) => desksToAsk(slip, state).length > 0);
      if (!weekAsk && !dailyNeedsBook && !dailyShapeChanged) return state;
      if (typeof book !== 'function') {
        if (dailyShapeChanged) save({ ...state, dailies: planned });
        return state;
      }
      const due = clock - (state.lastTry || 0) >= RETRY_GAP_MS;
      const weekRetry = weekAsk && due;
      const dailyRetry = (dailyNeedsBook || dailyShapeChanged) && due;
      if (!weekRetry && !dailyRetry) {
        if (dailyShapeChanged) save({ ...state, dailies: planned });
        return state;
      }
      running = true;
      try {
        if (weekRetry) await rebook(clock);
        if (dailyRetry) await fillDailies(clock, planned);
      } finally {
        running = false;
      }
      return state;
    }
    if (!ready) return state;
    if (state.day === today && state.error && (state.attempts || 0) >= 6) return state;
    if (state.error && clock - (state.lastTry || 0) < RETRY_GAP_MS) return state;
    if (typeof request !== 'function') return state;
    running = true;
    try {
      const next = await collect(clock);
      save({ ...blankState(), ...state, ...next, lastTry: clock });
    } catch (error) {
      save({
        ...state,
        day: gmtDay(clock),
        error: 'The Code Hub list could not be read. Nothing was added.',
        lastTry: clock,
        attempts: state.day === gmtDay(clock) ? (state.attempts || 0) + 1 : 1,
      });
      log(`[code-hub] ${error instanceof Error ? error.message : error}`);
    } finally {
      running = false;
    }
    return state;
  }

  async function loadStoredHistories(clock) {
    if (lastHistories.size) return lastHistories;
    const ids = [];
    for (const slip of [...(state.slips || []), ...(state.dailies || [])]) {
      for (const leg of slip.bookingLegs || slip.legs || []) {
        const home = teamUid(leg.homeId);
        const away = teamUid(leg.awayId);
        if (home != null) ids.push(home);
        if (away != null) ids.push(away);
      }
    }
    if (!ids.length) return lastHistories;
    try {
      const loaded = await loadHistories(ids, { now: clock, scoresOnly: true });
      if (loaded?.histories instanceof Map) lastHistories = loaded.histories;
    } catch (error) {
      log(`[code-hub] form: ${error instanceof Error ? error.message : error}`);
    }
    return lastHistories;
  }

  async function scrubStored(clock) {
    const board = typeof catalogue === 'function' ? (catalogue() || []) : [];
    const tables = lastCatalogue.length ? lastCatalogue : board;
    const histories = await loadStoredHistories(clock);
    const weeks = reviseCodeHubSlips(state.slips, { now: clock, minLegs: MIN_SLIP_LEGS, catalogue: tables, histories });
    const dailies = reviseCodeHubSlips(state.dailies, { now: clock, minLegs: DAILY_MIN_LEGS, catalogue: tables, histories });
    if (!weeks.changed && !dailies.changed) return false;
    save({ ...state, slips: weeks.slips, dailies: dailies.slips, masters: groupSlipCodes(weeks.slips) });
    return true;
  }

  return {
    tick: async () => {
      await scrubStored(now());
      return tick();
    },
    view: () => {
      void scrubStored(now());
      return publicCodeHub(state);
    },
    state: () => state,
  };
}

function uniqueEvents(codes) {
  const map = new Map();
  for (const code of codes) {
    for (const leg of code.legs) {
      if (!map.has(leg.eventId)) {
        map.set(leg.eventId, {
          eventId: leg.eventId,
          home: leg.home,
          away: leg.away,
          kickMs: leg.kickMs,
          kickoff: leg.kickoff,
          league: leg.league,
          tournament: leg.league,
          country: leg.country,
        });
      }
    }
  }
  return [...map.values()];
}
