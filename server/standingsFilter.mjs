/**
 * Standing rule for every board: no top-5 v top-5, and no bottom-3 v
 * bottom-3. A match with no usable league table is kept, and logged.
 * Tables smaller than 8 (typical cup groups) are treated as missing.
 */
import { isCupLeague, tableClash } from './bankerFilters.mjs';

export const MIN_TABLE_SIZE = 8;
export const STANDING_RULE =
  'Standing rule: no bottom-3 versus bottom-3, and no top-5 versus top-5. A match with no league table is kept.';

function leagueName(event) {
  return event?.tournament || event?.league || event?.competition || '';
}

function matchLabel(event) {
  if (event?.match) return String(event.match).replace(/\s+/g, ' ').trim();
  const home = String(event?.home || '').trim();
  const away = String(event?.away || '').trim();
  return home && away ? `${home} vs ${away}` : home || away;
}

/** Whether both sides have a place on a league-sized table. */
export function hasLeagueTable(event) {
  const home = Number(event?.hpos);
  const away = Number(event?.apos);
  const size = Number(event?.tableN);
  return Boolean(home && away && size >= MIN_TABLE_SIZE);
}

/**
 * @returns {{ drop: boolean, missing: boolean, reason: string }}
 * `missing` means the rule could not be applied, so the pick is kept.
 */
export function standingsVerdict(event) {
  if (!hasLeagueTable(event)) {
    const cup = isCupLeague(leagueName(event));
    return { drop: false, missing: true, reason: cup ? 'cup has no league table' : 'no league table' };
  }
  const reason = tableClash(event.hpos, event.apos, event.tableN);
  return { drop: Boolean(reason), missing: false, reason };
}

/** Drop clash fixtures; keep everything else, including those with no table. */
export function excludeTableClashes(events) {
  const kept = [];
  const dropped = [];
  const missing = [];
  for (const event of Array.isArray(events) ? events : []) {
    const verdict = standingsVerdict(event);
    if (verdict.drop) {
      dropped.push({ event, reason: verdict.reason });
      continue;
    }
    if (verdict.missing) missing.push({ event, reason: verdict.reason });
    kept.push(event);
  }
  return { events: kept, dropped, missing };
}

export function standingsCoverage(events) {
  const list = Array.isArray(events) ? events : [];
  let covered = 0;
  let missing = 0;
  let clashes = 0;
  for (const event of list) {
    const verdict = standingsVerdict(event);
    if (verdict.drop) clashes += 1;
    else if (verdict.missing) missing += 1;
    else covered += 1;
  }
  return { total: list.length, covered, missing, clashes };
}

export function standingsNotes(result, label = 'fixtures') {
  const notes = [];
  const dropped = result?.dropped || [];
  const missing = result?.missing || [];
  if (dropped.length) {
    notes.push(`${dropped.length} ${label} were left off because both sides are in the top 5 or both are in the bottom 3.`);
    for (const row of dropped.slice(0, 8)) {
      const event = row.event || {};
      notes.push(`${matchLabel(event)} ${row.reason} (table ${event.hpos}–${event.apos} of ${event.tableN}).`);
    }
  }
  if (missing.length) {
    notes.push(`${missing.length} ${label} had no league table, so the standing rule was not applied.`);
  }
  return notes;
}

export function logStandingsMisses(missing, log) {
  if (typeof log !== 'function' || !missing?.length) return;
  for (const row of missing.slice(0, 12)) {
    const event = row.event || row;
    log(`[standings] ${matchLabel(event)} kept: ${row.reason || 'no league table'} (${leagueName(event) || 'unknown competition'}).`);
  }
  if (missing.length > 12) log(`[standings] ${missing.length - 12} more fixtures had no league table.`);
}

/** Enrich legs from a fixture catalogue, then drop standing-rule clashes. */
export function applyStandingRule(legs, catalogue = []) {
  const byId = new Map();
  for (const event of catalogue || []) {
    const id = String(event?.eventId || event?.id || '');
    if (id) byId.set(id, event);
  }
  const enriched = (Array.isArray(legs) ? legs : []).map((leg) => {
    const event = byId.get(String(leg?.eventId || ''));
    if (!event) return leg;
    return {
      ...leg,
      hpos: leg.hpos || event.hpos,
      apos: leg.apos || event.apos,
      tableN: leg.tableN || event.tableN,
      tournament: leg.tournament || leg.league || event.tournament || event.league,
    };
  });
  return excludeTableClashes(enriched);
}
