/**
 * Shared slip packing for every Codes board. A match appears on a slip at
 * most once; a second market for the same event goes on a later slip. Slips
 * fill to CODES_PART (50), which is SportyBet Ghana’s share-code maximum.
 * A slip is never published with fewer than MIN_SLIP_LEGS (5) tips: if fewer
 * than 5 games qualify, there is no slip, and a short last slip is rebalanced
 * so it has at least 5 tips.
 */

/** SportyBet Ghana and Football.com accept up to 50 selections on one share code. */
export const CODES_PART = 50;
/** Every published slip must have at least this many unique tips. */
export const MIN_SLIP_LEGS = 5;
export const MIN_SLIP_RULE =
  'Slips hold at least 5 picks and up to 50. If fewer than 5 games qualify, no slip is published. Each slip is filled before the next one starts, and a last slip is rebalanced so it never has fewer than 5 picks. A match never appears twice on one slip.';

export function hasDuplicateEvents(legs) {
  const seen = new Set();
  for (const leg of Array.isArray(legs) ? legs : []) {
    const eventId = String(leg?.eventId || '');
    if (!eventId) continue;
    if (seen.has(eventId)) return true;
    seen.add(eventId);
  }
  return false;
}

function eventOn(group, eventId) {
  return Boolean(eventId) && (group || []).some((row) => String(row.eventId || '') === eventId);
}

/** Move tips off a short last slip, or drop it, so no published slip is under `min`. */
export function rebalanceParts(groups, size, min = MIN_SLIP_LEGS) {
  const floor = Math.max(0, Number(min) || 0);
  const parts = (groups || []).map((group) => group.slice());
  if (floor <= 0) return parts;
  const total = parts.reduce((n, group) => n + group.length, 0);
  if (total < floor) return [];
  while (parts.length > 1 && parts[parts.length - 1].length < floor) {
    const last = parts[parts.length - 1];
    const prev = parts[parts.length - 2];
    const need = floor - last.length;
    const stolen = [];
    for (let i = prev.length - 1; i >= 0 && stolen.length < need; i -= 1) {
      if (prev.length - stolen.length - 1 < floor) break;
      const leg = prev[i];
      const eventId = String(leg?.eventId || '');
      if (eventOn(last, eventId) || stolen.some((row) => String(row.eventId || '') === eventId)) continue;
      stolen.push(leg);
      prev.splice(i, 1);
    }
    if (stolen.length < need) {
      prev.push(...stolen.reverse());
      parts.pop();
      continue;
    }
    last.push(...stolen.reverse());
  }
  if (parts.length === 1 && parts[0].length < floor) return [];
  return parts.filter((group) => group.length >= floor);
}

/** Pack legs into slips of `size` with no repeated eventId on a slip. */
export function packCleanParts(legs, size, min = MIN_SLIP_LEGS) {
  const width = Math.max(1, Number(size) || 1);
  const groups = [];
  for (const leg of Array.isArray(legs) ? legs : []) {
    const eventId = String(leg?.eventId || '');
    let placed = false;
    for (const group of groups) {
      if (group.length >= width) continue;
      if (eventOn(group, eventId)) continue;
      group.push(leg);
      placed = true;
      break;
    }
    if (!placed) groups.push([leg]);
  }
  return rebalanceParts(groups, width, min);
}

export function kickMsOfLeg(leg) {
  const n = Number(leg?.kickMs);
  if (Number.isFinite(n) && n > 0) return n;
  const parsed = Date.parse(leg?.kickoff || '');
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/** True when a booked slip already has a kicked-off (or frozen) leg. */
export function slipHasStarted(row, now = Date.now()) {
  if (row?.frozen) return true;
  const first = Number(row?.firstKick);
  if (Number.isFinite(first) && first > 0 && first <= now) return true;
  return (row?.legs || []).some((leg) => {
    const kick = kickMsOfLeg(leg);
    return kick > 0 && kick <= now;
  });
}

export function packedLegKey(leg) {
  return `${leg?.eventId || ''}|${leg?.market || leg?.grade || ''}`;
}

export function packedSignature(groups) {
  return (groups || [])
    .map((group) => (group || []).map(packedLegKey).sort().join(','))
    .sort()
    .join(';');
}

/**
 * Plan a rebook that fills open (not yet kicked-off) slips to `size` before
 * starting a new one. Started, frozen, or seeded slips stay as they are.
 * Fresh tips for an event already on a live slip are skipped.
 * `unchanged` is true when the current packing is already ideal.
 */
export function planPackedRebook(rows, freshLegs, { now = Date.now(), size = CODES_PART } = {}) {
  const live = (rows || []).filter((row) => row && row.readOk && !row.superseded);
  const locked = [];
  const unlocked = [];
  for (const row of live) {
    if (row.seed || slipHasStarted(row, now)) locked.push(row);
    else unlocked.push(row);
  }
  const taken = new Set();
  for (const row of live) {
    for (const leg of row.legs || []) {
      const id = String(leg?.eventId || '');
      if (id) taken.add(id);
    }
  }
  const fresh = (Array.isArray(freshLegs) ? freshLegs : []).filter((leg) => {
    const id = String(leg?.eventId || '');
    if (!id || taken.has(id)) return false;
    taken.add(id);
    return true;
  });
  const rebuild = [...unlocked.flatMap((row) => row.legs || []), ...fresh];
  const groups = packCleanParts(rebuild, size);
  const current = unlocked.map((row) => row.legs || []);
  const unchanged = packedSignature(groups) === packedSignature(current) && fresh.length === 0;
  return { locked, unlocked, fresh, groups, unchanged };
}

/** Keep current unstarted codes unless this pass fully evaluated and failed the 5-pick minimum. */
export function shouldPublishEmpty({ unlockedCount = 0, filteredCount = 0, desiredCount = 0, confirmEmpty = false } = {}) {
  if (filteredCount >= MIN_SLIP_LEGS) return false;
  if (unlockedCount && !confirmEmpty && desiredCount === 0) return false;
  if (desiredCount > 0 && filteredCount < MIN_SLIP_LEGS) return true;
  if (unlockedCount && confirmEmpty) return true;
  return !unlockedCount;
}
