/**
 * One odds table for every pick, tip, slip, flyer, notification, and booked leg.
 * Ranges are inclusive. A market that is not listed is not shown and not booked.
 * The board and the codes use this band. A price outside the published cap is never booked. There is no 10/10 exception that raises a ceiling.
 * MARKET_RULES_PATH or ENGINE_DATA_DIR/market-rules.json can replace one market's band.
 */
import { meetsConfidence } from './thresholds.mjs';

let rangeOverrides = {};

/** Per-market min/max from the owner's rules file. Known markets only. */
export function setRangeOverrides(map) {
  rangeOverrides = map && typeof map === 'object' ? map : {};
}

export function rangeFor(market) {
  const id = String(market || '');
  const base = ODDS_RANGES[id];
  if (!base) return null;
  const extra = rangeOverrides[id];
  const min = extra && Number.isFinite(Number(extra.min)) ? Number(extra.min) : base.min;
  const published = base.max == null ? HARD_CAP : base.max;
  let max = extra && Number.isFinite(Number(extra.max)) ? Number(extra.max) : published;
  // Standing caps must not be raised, and nothing may exceed the 1.50 hard cap.
  if (max > published + 1e-12) max = published;
  if (max > HARD_CAP + 1e-12) max = HARD_CAP;
  if (!(max + 1e-9 >= min)) return clampRange(base);
  const wantExclusive = extra && extra.maxExclusive != null ? Boolean(extra.maxExclusive) : Boolean(base.maxExclusive);
  const maxExclusive = wantExclusive && max + 1e-12 < HARD_CAP;
  return { min, max, maxExclusive };
}

function clampRange(range) {
  if (!range) return null;
  const max = range.max == null ? HARD_CAP : Math.min(range.max, HARD_CAP);
  const maxExclusive = Boolean(range.maxExclusive) && max + 1e-12 < HARD_CAP;
  return { min: range.min, max, maxExclusive };
}


export const PERFECT_CEILING = 1.6;
/** Hard ceiling for every market, every strategy, and every Master slip. Tighter per-market caps stay. */
export const HARD_CAP = 1.5;
/** Kept for older callers. The 10/10 pair no longer raises any ceiling. */
export const NO_PERFECT_RAISE = new Set();

function allowsPerfectRaise(_market) {
  return false;
}

/** How far a catalogue price may sit outside the band before other books are not asked. */
const NEAR_SLACK = 0.12;

export const DESKS = ['sportybet', 'footballcom', 'msport', 'betika', 'betpawa'];

/** Catalogue desks quote the same price the engine already stored on the leg. */
const CATALOGUE_DESKS = new Set(['sportybet', 'footballcom']);

export const ODDS_RANGES = {
  home: { min: 1.2, max: 1.45 },
  away: { min: 1.2, max: 1.45 },
  'home-over15': { min: 1.2, max: 1.42 },
  'away-over15': { min: 1.2, max: 1.42 },
  'dnb-home': { min: 1.2, max: 1.3 },
  'dnb-away': { min: 1.2, max: 1.3 },
  'dc-1x': { min: 1.2, max: 1.3 },
  'dc-x2': { min: 1.2, max: 1.3 },
  over15: { min: 1.2, max: 1.3 },
  under15: { min: 1.2, max: 1.3 },
  over25: { min: 1.2, max: 1.49 },
  under25: { min: 1.2, max: 1.49 },
  over35: { min: 1.2, max: 1.5 },
  under35: { min: 1.18, max: 1.25 },
  btts: { min: 1.18, max: 1.45 },
  'btts-no': { min: 1.2, max: 1.49 },
  'home-score': { min: 1.18, max: 1.3 },
  'away-score': { min: 1.18, max: 1.3 },
  'fh-over05': { min: 1.18, max: 1.25 },
  'fh-over15': { min: 1.2, max: 1.5 },
  'sh-over05': { min: 1.18, max: 1.25 },
  'dc-12': { min: 1.18, max: 1.25 },
  '2up-home': { min: 1.18, max: 1.5 },
  '2up-away': { min: 1.18, max: 1.5 },
  '1up-home': { min: 1.18, max: 1.5 },
  '1up-away': { min: 1.18, max: 1.5 },
  'dc1up-1x': { min: 1.2, max: 1.3 },
  'dc1up-x2': { min: 1.2, max: 1.3 },
  'draw-or-under25': { min: 1.18, max: 1.5 },
  'draw-either-half': { min: 1.18, max: 1.5 },
};

/** Lowest listed floor. */
export const MIN_ODDS = Math.min(...Object.values(ODDS_RANGES).map((range) => range.min));

export function listedMarket(market) {
  return Object.prototype.hasOwnProperty.call(ODDS_RANGES, String(market || ''));
}

function sampleText(value) {
  return String(value || '').replace(/\s/g, '');
}

/**
 * The 1.60 ceiling needs a 10/10 record on this exact market and a 10/10
 * mirrored record from the opponent. An 80% "held" flag is not enough.
 */
export function validException(leg) {
  return sampleText(leg?.sample) === '10/10' && sampleText(leg?.opponentSample) === '10/10';
}

export function perfectRecord(leg) {
  return validException(leg);
}

/** Legs that must not be shown or booked. The published cap is never raised. */
export function rangeViolations(legs) {
  return (Array.isArray(legs) ? legs : []).filter((leg) => !strictInRange(leg?.market, leg?.odds));
}

/** Refuse the booking set when any leg is outside the published table. */
export function assertBookingRanges(legs) {
  const bad = rangeViolations(legs);
  if (!bad.length) return;
  const sample = bad.slice(0, 6).map((leg) => `${leg.market} ${leg.odds}${leg.match ? ` ${leg.match}` : ''}`).join('; ');
  const error = new Error(`Range check blocked booking. ${bad.length} legs are outside the published odds table (${sample}).`);
  error.violations = bad;
  throw error;
}

function ceiling(range, _leg, _market) {
  if (!range || range.max == null) return { max: HARD_CAP, exclusive: false };
  const max = range.max > HARD_CAP + 1e-12 ? HARD_CAP : range.max;
  if (max + 1e-12 >= HARD_CAP) return { max: HARD_CAP, exclusive: false };
  return { max: range.max, exclusive: Boolean(range.maxExclusive) };
}

/** The published band, with no 1.60 exception. */
export function strictInRange(market, price) {
  return priceInRange(market, price, null);
}

/**
 * Legs of the NerdyTips codes (S28, S29, S30) are picked by the league index (server/ntScore.mjs), not by the Betspapa odds
 * bands. They carry `free: true`; only the bookmaker price must exist (above 1.01). Every other leg is unaffected.
 */
export function isFreeLeg(leg) {
  return Boolean(leg) && leg.free === true;
}

/** A free leg needs a real price. `freeCap` is its ceiling. `freeFloor`, when set, is its own floor. */
export function freePriceOk(leg, price) {
  const value = Number(price);
  if (!Number.isFinite(value) || value <= 1.01) return false;
  const floor = Number(leg?.freeFloor);
  if (Number.isFinite(floor) && floor > 1 && value + 1e-9 < floor) return false;
  const cap = Number(leg?.freeCap);
  return !(Number.isFinite(cap) && cap > 1 && value > cap + 1e-9);
}

function exclusiveCap(leg) {
  const cap = Number(leg?.oddsCapExclusive);
  return Number.isFinite(cap) && cap > 1 ? cap : 0;
}

export function priceInRange(market, price, leg) {
  if (isFreeLeg(leg)) return freePriceOk(leg, price);
  const range = rangeFor(market);
  if (!range) return false;
  const value = Number(price);
  if (!Number.isFinite(value) || value <= 1) return false;
  if (value > HARD_CAP + 1e-9) return false;
  if (value + 1e-9 < range.min) return false;
  const tighter = exclusiveCap(leg);
  if (tighter && !(value < tighter - 1e-9)) return false;
  const cap = ceiling(range, leg, market);
  if (cap.max == null) return value <= HARD_CAP + 1e-9;
  if (cap.exclusive) return value < cap.max - 1e-9;
  return value <= cap.max + 1e-9;
}

/** Close enough that another book might still price the leg inside the band. */
export function priceNearRange(market, price, leg) {
  if (priceInRange(market, price, leg)) return false;
  const range = rangeFor(market);
  if (!range) return false;
  const value = Number(price);
  if (!Number.isFinite(value) || value <= 1) return false;
  const cap = ceiling(range, leg, market);
  const max = (cap.max ?? range.max) + NEAR_SLACK;
  return value + 1e-9 >= range.min - NEAR_SLACK && value <= max + 1e-9;
}

export function rangeReason(market, price, leg) {
  if (isFreeLeg(leg)) {
    const cap = Number(leg?.freeCap);
    const floor = Number(leg?.freeFloor);
    const shown = Number.isFinite(Number(price)) ? Number(price).toFixed(2) : 'missing';
    if (floor > 1 && cap > 1) return `${shown} is outside ${floor.toFixed(2)}–${cap.toFixed(2)}.`;
    if (cap > 1) return `${shown} is outside 1.01–${cap.toFixed(2)}.`;
    return `${shown} is not a bookable price.`;
  }
  const range = rangeFor(market);
  const value = Number(price);
  const shown = Number.isFinite(value) ? value.toFixed(2) : 'missing';
  if (Number.isFinite(value) && value > HARD_CAP + 1e-9) return `${shown} is above the 1.50 cap.`;
  if (!range) return `${shown} is on a market that is not priced.`;
  const top = range.maxExclusive ? `under ${range.max.toFixed(2)}` : range.max.toFixed(2);
  return `${shown} is outside ${range.min.toFixed(2)}–${top}.`;
}

export function legOpen(leg, now = Date.now()) {
  const clock = now instanceof Date ? now.getTime() : Number(now);
  const kick = Date.parse(leg?.kickoff || '');
  // Kickoff itself is already started. A leg is bookable only while kickoff is still ahead.
  return Number.isFinite(kick) && kick > clock;
}

function keptPrices(slip, leg) {
  const rows = [];
  for (const desk of DESKS) {
    const book = slip?.books?.[desk];
    const kept = (book?.kept || []).find((item) => item?.eventId === leg.eventId && item?.market === leg.market);
    const price = Number(kept?.odds);
    if (Number.isFinite(price) && strictInRange(leg.market, price)) rows.push({ desk, odds: Math.round(price * 100) / 100 });
  }
  return rows;
}

function shownLeg(slip, leg) {
  const kept = keptPrices(slip, leg);
  if (priceInRange(leg.market, leg.odds, leg)) {
    const dropped = new Set();
    for (const desk of DESKS) {
      const book = slip?.books?.[desk];
      if ((book?.dropped || []).some((item) => item?.eventId === leg.eventId && (item.market == null || item.market === leg.market))) dropped.add(desk);
    }
    const desks = DESKS.filter((desk) => {
      if (dropped.has(desk)) return false;
      if (kept.some((row) => row.desk === desk)) return true;
      return CATALOGUE_DESKS.has(desk);
    });
    return { ...leg, odds: Math.round(Number(leg.odds) * 100) / 100, inRangeDesks: desks };
  }
  if (!kept.length) return null;
  return { ...leg, odds: kept[0].odds, inRangeDesks: kept.map((row) => row.desk) };
}

/** Legs and codes a reader is allowed to see at this moment. */
export function projectSlip(slip, now = Date.now()) {
  if (!slip) return slip;
  const clock = now instanceof Date ? now.getTime() : Number(now);
  const legs = [];
  for (const leg of slip.legs || []) {
    if (!legOpen(leg, clock) || !meetsConfidence(leg)) continue;
    const shown = shownLeg(slip, leg);
    if (shown) legs.push(shown);
  }
  const openIds = new Set(legs.map((leg) => leg.eventId));
  const removed = legs.length !== (slip.legs || []).length;
  const books = {};
  for (const [desk, book] of Object.entries(slip.books || {})) {
    if (!book || typeof book !== 'object') continue;
    const parts = [];
    for (const part of book.parts || []) {
      const listed = Array.isArray(part?.matches) ? part.matches : [];
      if (listed.length) {
        const matches = listed.filter((id) => openIds.has(id));
        if (!matches.length) continue;
        parts.push({ ...part, matches, legs: matches.length });
        continue;
      }
      const count = Number(part?.legs);
      if (Number.isFinite(count) && count > legs.length) continue;
      if (removed || !part?.code) continue;
      parts.push(part);
    }
    books[desk] = {
      ...book,
      parts,
      error: parts.length ? null : book.error || null,
      dropped: Array.isArray(book.dropped) ? book.dropped : [],
      kept: Array.isArray(book.kept) ? book.kept : [],
    };
  }
  return { ...slip, legs, legCount: legs.length, books };
}

export function projectBoard(state, now = Date.now()) {
  if (!state) return state;
  const clock = now instanceof Date ? now.getTime() : Number(now);
  return {
    ...state,
    master: projectSlip(state.master, clock),
    trends: (state.trends || []).map((slip) => projectSlip(slip, clock)),
    tiers: (state.tiers || []).map((slip) => projectSlip(slip, clock)),
  };
}

const FINISHED_NOTE = 'No open picks. Finished matches are not shown.';

function openIdsOf(state) {
  const ids = new Set();
  for (const slip of slipList(state)) {
    for (const leg of slip?.legs || []) ids.add(leg.eventId);
  }
  return ids;
}

function booksForOpen(books, openIds) {
  const next = {};
  for (const [desk, book] of Object.entries(books || {})) {
    if (!book || typeof book !== 'object') continue;
    const parts = (book.parts || []).filter((part) => {
      const matches = Array.isArray(part?.matches) ? part.matches : [];
      if (!matches.length) return true;
      return matches.every((id) => openIds.has(id));
    });
    const dropped = (book.dropped || []).filter((row) => !row?.eventId || openIds.has(row.eventId));
    next[desk] = { ...book, parts, dropped };
  }
  return next;
}

/**
 * What readers see. A stored board whose matches have all kicked off is not served.
 * Codes, drops, and yesterday's notes go with it.
 */
export function serveBoard(state, now = Date.now()) {
  const view = projectBoard(state, now);
  const openIds = openIdsOf(view);
  if (!openIds.size) {
    return {
      ...view,
      books: {},
      master: view.master ? { ...view.master, legs: [], legCount: 0, books: {} } : null,
      trends: [],
      tiers: [],
      issues: [FINISHED_NOTE],
      cycleNotes: [FINISHED_NOTE],
    };
  }
  return { ...view, books: booksForOpen(view.books, openIds) };
}

function slipList(state) {
  return [state?.master, ...(state?.trends || []), ...(state?.tiers || [])].filter(Boolean);
}

/** True when the stored board still has a kicked-off or out-of-range leg, or a code that contains one. */
export function boardDirty(state, now = Date.now()) {
  const clock = now instanceof Date ? now.getTime() : Number(now);
  for (const slip of slipList(state)) {
    const next = projectSlip(slip, clock);
    if ((next?.legs || []).length !== (slip.legs || []).length) return true;
    for (const desk of DESKS) {
      const before = slip.books?.[desk]?.parts?.length || 0;
      const after = next?.books?.[desk]?.parts?.length || 0;
      if (before !== after) return true;
    }
  }
  return false;
}

/**
 * Central odds check for every Codes strategy. Listed markets use the
 * published band. Unlisted markets (2UP, Draw or Under 2.5, and so on)
 * only have to clear the lowest existing floor, currently 1.18. A caller
 * may pass a tighter strategy floor or cap, never a looser one.
 */
export function priceAllowed(market, price, { minFloor, maxCap, leg } = {}) {
  const value = Number(price);
  if (!Number.isFinite(value) || value <= 1) return false;
  if (isFreeLeg(leg)) return freePriceOk(leg, value);
  if (value > HARD_CAP + 1e-9) return false;
  const tighter = exclusiveCap(leg);
  if (tighter && !(value < tighter - 1e-9)) return false;
  const range = rangeFor(market);
  let min = range ? range.min : MIN_ODDS;
  if (Number.isFinite(Number(minFloor)) && Number(minFloor) > 1) min = Math.max(min, Number(minFloor));
  if (value + 1e-9 < min) return false;
  let max = range ? range.max : HARD_CAP;
  let exclusive = Boolean(range?.maxExclusive);
  if (max == null || max > HARD_CAP + 1e-12) {
    max = HARD_CAP;
    exclusive = false;
  }
  if (Number.isFinite(Number(maxCap)) && Number(maxCap) > 1) {
    const cap = Math.min(Number(maxCap), HARD_CAP);
    if (max == null || cap < max - 1e-12) {
      max = cap;
      exclusive = false;
    }
  }
  return exclusive ? value + 1e-9 < max : value <= max + 1e-9;
}
