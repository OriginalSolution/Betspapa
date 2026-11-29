/**
 * Shared slip packing for every board. A match appears on a slip at most
 * once; a second market for the same event goes on a later slip. Slips fill
 * to `size` (25 on dailies and Both teams agree, 50 on week / master / Under 4.5).
 */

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
