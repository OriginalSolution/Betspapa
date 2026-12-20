/**
 * Final fail-closed check immediately before any slip is booked or published.
 * Every Codes path, Both-teams-agree, League Stats, Master slips, leftovers,
 * sweeps, and desk share must go through guardPublishedLegs.
 */
import { filterCodesLegs } from './codesFilters.mjs';
import { hasDuplicateEvents, MIN_SLIP_LEGS, CODES_PART } from './packSlips.mjs';
import { priceAllowed, rangeReason } from './oddsRange.mjs';

export const SLIP_VALIDATOR = 'guardPublishedLegs';

let calls = 0;

export function validatorCallCount() {
  return calls;
}

export function resetValidatorCallCount() {
  calls = 0;
}

function eventKey(leg) {
  return String(leg?.eventId || leg?.id || '').trim();
}

function marketOf(leg) {
  return String(leg?.market || leg?.grade || '').trim();
}

/**
 * Inspect a slip. `kind: 'codes'` also enforces the 5–50 pick rule.
 * `kind: 'share'` (on-demand / desk share) still applies odds, matchups,
 * last-5, and no duplicate match, but does not require 5 picks.
 */
export function inspectSlip(legs, {
  kind = 'share',
  catalogue = [],
  histories,
  now,
  minFloor,
  maxCap,
  minLegs = MIN_SLIP_LEGS,
} = {}) {
  const source = Array.isArray(legs) ? legs : [];
  const violations = [];
  const filtered = filterCodesLegs(source, { catalogue: catalogue.length ? catalogue : source, minFloor, maxCap, histories, now });
  // `free: true` never skips standings or last-5. Missing domestic tables and unverified last-5 form are violations.
  function asLeg(row) {
    return row?.event && typeof row.event === 'object' ? row.event : row;
  }
  for (const row of filtered.oddsDropped || []) {
    const leg = asLeg(row);
    violations.push({ rule: 'odds', reason: rangeReason(marketOf(leg), leg?.odds, leg), leg });
  }
  for (const row of filtered.standingDropped || []) {
    const leg = asLeg(row);
    violations.push({ rule: 'standings', reason: row?.reason || leg?.drop || 'standing rule', leg });
  }
  for (const row of filtered.formDropped || []) {
    const leg = asLeg(row);
    violations.push({ rule: 'last-5', reason: row?.reason || 'lost 3 or more of the last 5', leg });
  }
  const kept = [];
  const seen = new Set();
  const checkParts = kind === 'codes' || kind === 'share';
  for (const leg of filtered.legs || []) {
    const eventId = eventKey(leg);
    if (!eventId) {
      violations.push({ rule: 'match', reason: 'missing event', leg });
      continue;
    }
    if (checkParts && seen.has(eventId)) {
      violations.push({ rule: 'duplicate', reason: 'a match appears twice on this slip', leg });
      continue;
    }
    seen.add(eventId);
    if (!priceAllowed(marketOf(leg), leg?.odds, { minFloor, maxCap, leg })) {
      violations.push({ rule: 'odds', reason: rangeReason(marketOf(leg), leg?.odds, leg), leg });
      continue;
    }
    kept.push(leg);
  }
  if (checkParts && hasDuplicateEvents(kept)) {
    violations.push({ rule: 'duplicate', reason: 'a match appears twice on this slip', leg: null });
  }
  let emptyReason = '';
  if (kind === 'codes') {
    if (kept.length && kept.length < minLegs) {
      emptyReason = `not enough qualifying games (minimum ${minLegs} picks)`;
      violations.push({ rule: 'size', reason: emptyReason, leg: null });
    } else if (kept.length > CODES_PART) {
      emptyReason = `more than ${CODES_PART} picks on one slip`;
      violations.push({ rule: 'size', reason: emptyReason, leg: null });
    } else if (!kept.length && source.length) {
      emptyReason = `not enough qualifying games (minimum ${minLegs} picks)`;
    }
  }
  const sizeOk = kind !== 'codes' || !source.length || (kept.length >= minLegs && kept.length <= CODES_PART);
  return {
    ok: violations.length === 0 && sizeOk,
    legs: kept,
    violations,
    emptyReason,
    standingDropped: filtered.standingDropped || [],
    formDropped: filtered.formDropped || [],
    oddsDropped: filtered.oddsDropped || [],
  };
}

/**
 * The last gate before a desk is called. Marks that the validator ran.
 * `kind: 'pool'` filters a candidate list before packing (no 5–50 or
 * per-slip duplicate check, because a later slip may still use the match).
 * `kind: 'codes'` is one packed slip about to be published.
 * `kind: 'share'` is an on-demand or desk share.
 */
export function guardPublishedLegs(legs, opts = {}) {
  calls += 1;
  const result = inspectSlip(legs, opts);
  if (opts.kind === 'codes' && result.legs.length && result.legs.length < (opts.minLegs ?? MIN_SLIP_LEGS)) return [];
  if (opts.kind === 'codes' && result.legs.length > CODES_PART) return [];
  return result.legs;
}

export function assertPublishableSlip(legs, opts = {}) {
  const result = inspectSlip(legs, opts);
  if (result.ok) return result.legs;
  const sample = result.violations.slice(0, 6).map((row) => `${row.rule}: ${row.reason}`).join('; ');
  const error = new Error(`Standing-rule check blocked booking. ${result.violations.length} violation(s) (${sample}).`);
  error.violations = result.violations;
  throw error;
}
