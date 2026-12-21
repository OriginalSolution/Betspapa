/**
 * Books a caller's own selection list. Codes come only from the share endpoints.
 * The same legs reuse a cached code. A burst of different lists is refused.
 */
import { bookAll } from './bookers.mjs';
import { selectionKey } from './selection.mjs';
import { legOpen, priceInRange } from './oddsRange.mjs';
import { isDc12 } from './dc12.mjs';
import { sideAllowed } from './strongerSide.mjs';
import { standingsVerdict } from './standingsFilter.mjs';
import { loseMarketVerdict } from './pedigreeGate.mjs';
import { lastFiveVerdict } from './lastFiveFilter.mjs';

const MAX_LEGS = 50;
const MAX_GROUPS = 12;
const CACHE_MS = 6 * 60 * 60 * 1000;
const WINDOW_MS = 60 * 1000;
const MAX_REQUESTS = 8;
const ON_DEMAND_MS = 40_000;
/** A single slow desk must not hold the whole Book + track response for the full 40s. */
const DESK_MS = 15_000;

const cache = new Map();
const hits = new Map();

export function resetBookingLimits() {
  cache.clear();
  hits.clear();
}

export function prepareLegs(rows, now = new Date(), opts = {}) {
  const out = [];
  const seen = new Set();
  const clock = now instanceof Date ? now.getTime() : new Date(now).getTime();
  for (const row of Array.isArray(rows) ? rows : []) {
    const eventId = String(row?.eventId || '');
    const market = String(row?.market || '');
    const odds = Number(row?.odds);
    const kick = Date.parse(row?.kickoff || '');
    if (!/^sr:match:\d+$/.test(eventId) || !market || isDc12(market)) continue;
    if (!Number.isFinite(odds) || !priceInRange(market, odds, row)) continue;
    if (!sideAllowed(market, row?.hpos, row?.apos, { greenlit: row?.greenlit === true }).keep) continue;
    if (standingsVerdict(row).drop) continue;
    const lose = loseMarketVerdict(row);
    if (lose.applies && lose.drop) continue;
    if (lastFiveVerdict(row, opts.histories, clock).drop) continue;
    if (!legOpen({ kickoff: row?.kickoff }, clock)) continue;
    const key = `${eventId}|${market}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      eventId,
      market,
      odds,
      kickoff: new Date(kick).toISOString(),
      match: String(row?.match || '').replace(/\s+/g, ' ').trim().slice(0, 80),
      home: row?.home || '',
      away: row?.away || '',
      homeId: row?.homeId || '',
      awayId: row?.awayId || '',
      league: row?.league || row?.tournament || '',
      tournament: row?.tournament || row?.league || '',
      country: row?.country || '',
      hpos: row?.hpos,
      apos: row?.apos,
      tableN: row?.tableN,
      tableSource: row?.tableSource,
    });
    if (out.length >= MAX_LEGS) break;
  }
  return out;
}

export function emptyBookReason(rows, now = new Date()) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return 'No open follows to book.';
  const clock = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const open = list.filter((row) => legOpen({ kickoff: row?.kickoff }, clock));
  if (!open.length) return 'Every follow has kicked off, so nothing is on the code.';
  const priced = open.filter((row) => priceInRange(row?.market, row?.odds, row));
  if (!priced.length) return 'None of these follows are inside the odds range.';
  return 'No open follows left to book.';
}

export function allowBooking(ip, now = Date.now()) {
  const key = String(ip || 'local');
  const recent = (hits.get(key) || []).filter((at) => now - at < WINDOW_MS);
  if (recent.length >= MAX_REQUESTS) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  return true;
}

function remember(key, value) {
  cache.set(key, { value, expires: Date.now() + CACHE_MS });
  return value;
}

export async function bookGroups(groups, request, now = new Date(), ip = 'local', opts = {}) {
  const rows = (Array.isArray(groups) ? groups : []).slice(0, MAX_GROUPS);
  const booked = [];
  for (const group of rows) {
    const source = Array.isArray(opts.catalogue) && opts.catalogue.length
      ? (group?.legs || []).map((leg) => {
        const hit = opts.catalogue.find((event) => String(event?.eventId || event?.id || '') === String(leg?.eventId || ''));
        return hit ? { ...hit, ...leg, homeId: leg.homeId || hit.homeId, awayId: leg.awayId || hit.awayId, league: leg.league || hit.league || hit.tournament, tournament: leg.tournament || hit.tournament || hit.league, country: leg.country || hit.country, hpos: leg.hpos || hit.hpos, apos: leg.apos || hit.apos, tableN: leg.tableN || hit.tableN, tableSource: leg.tableSource || hit.tableSource } : leg;
      })
      : group?.legs;
    const legs = prepareLegs(source, now, opts);
    const key = selectionKey(legs);
    if (!key) {
      booked.push({
        id: String(group?.id || ''),
        key: '',
        books: {},
        bookedAt: null,
        legCount: 0,
        reason: emptyBookReason(group?.legs, now),
      });
      continue;
    }
    const hit = cache.get(key);
    if (hit && hit.expires > Date.now()) {
      booked.push({ ...hit.value, id: String(group?.id || '') });
      continue;
    }
    const clock = now instanceof Date ? now.getTime() : Date.now();
    if (!allowBooking(ip, clock)) {
      const error = new Error('Too many booking requests. Try again in a minute.');
      error.status = 429;
      throw error;
    }
    const started = Date.now();
    const budget = Number(opts.deadlineMs);
    const deadlineMs = Number.isFinite(budget) && budget >= 0 ? budget : ON_DEMAND_MS;
    console.log(`[book] on-demand ${legs.length} legs`);
    const books = await bookAll(legs, request, undefined, undefined, {
      interactive: true,
      deadline: started + deadlineMs,
      deskMs: Number(opts.deskMs) > 0 ? Number(opts.deskMs) : DESK_MS,
      catalogue: opts.catalogue,
      histories: opts.histories,
      now: clock,
    });
    const ok = Object.entries(books).filter(([, book]) => book?.parts?.length).map(([name]) => name);
    const failed = Object.entries(books)
      .filter(([, book]) => book?.error && !book?.parts?.length)
      .map(([name, book]) => `${name}: ${book.error}`);
    console.log(
      `[book] on-demand done in ${Date.now() - started}ms legs=${legs.length} ok=${ok.join(',') || 'none'}`
        + (failed.length ? ` fail=${failed.join('; ')}` : ''),
    );
    const row = { id: String(group?.id || ''), key, books, bookedAt: new Date().toISOString(), legCount: legs.length };
    const timedOut = Object.values(books).some((book) => /took too long/i.test(String(book?.error || '')));
    booked.push(timedOut ? row : remember(key, row));
  }
  return { groups: booked };
}
