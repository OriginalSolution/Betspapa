/**
 * Shared slip packing for every Codes board. A match appears on a slip at
 * most once; a second market for the same event goes on a later slip. Slips
 * fill to CODES_PART (50), which is SportyBet Ghana’s share-code maximum.
 */

/** SportyBet Ghana and Football.com accept up to 50 selections on one share code. */
export const CODES_PART = 50;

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

/** Pack legs into slips of `size` with no repeated eventId on a slip. */
export function packCleanParts(legs, size) {
  const width = Math.max(1, Number(size) || 1);
  const groups = [];
  for (const leg of Array.isArray(legs) ? legs : []) {
    const eventId = String(leg?.eventId || '');
    let placed = false;
    for (const group of groups) {
      if (group.length >= width) continue;
      if (eventId && group.some((row) => String(row.eventId || '') === eventId)) continue;
      group.push(leg);
      placed = true;
      break;
    }
    if (!placed) groups.push([leg]);
  }
  return groups;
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
