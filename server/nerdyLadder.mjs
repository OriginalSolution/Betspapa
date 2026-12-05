/**
 * NerdyTips Ladder (S29). The day's NerdyTips tips that pass the league index (server/ntScore.mjs), ranked best-first
 * and booked as nested codes: the top 10, top 15, ... top 50.
 *
 * Ranking (5 Dec 2026, owner: do our own research): the validated expected hit rate of the tip for its league, market,
 * confidence and odds band; ties by the history ROI of that market and odds band, then NerdyTips confidence, then kick-off.
 */
export const LADDER_STRATEGY = 'nerdyladder';
export const LADDER_STEP = 5;
export const LADDER_FIRST = 10;
export const LADDER_MAX = 50;
/** A ladder code is never published with fewer tips than this (same floor as every Codes slip). */
export const LADDER_MIN = 5;

function confidenceOf(pick) {
  const raw = Number(pick?.confidence);
  if (!Number.isFinite(raw)) return 0;
  return Math.round(raw * 100) / 10;
}

const scoreOf = (pick) => (Number.isFinite(Number(pick?.score)) ? Number(pick.score) : confidenceOf(pick) / 10);

export function rankLadder(picks) {
  return [...(picks || [])].sort((a, b) => (
    scoreOf(b) - scoreOf(a)
    || (Number(b.roiPrior) || 0) - (Number(a.roiPrior) || 0)
    || confidenceOf(b) - confidenceOf(a)
    || (Number(a.kickMs) || 0) - (Number(b.kickMs) || 0)
    || String(a.eventId).localeCompare(String(b.eventId))
  ));
}

/**
 * Rung sizes for K qualifying tips: 10, 15, ... up to the largest step <= K (max 50),
 * plus one final rung of K when K is not a multiple of 5. Fewer than 5 tips: no rung.
 * 5-9 tips: a single rung of K.
 */
export function ladderRungs(count) {
  const total = Math.min(LADDER_MAX, Math.max(0, Math.floor(Number(count) || 0)));
  if (total < LADDER_MIN) return [];
  const rungs = [];
  for (let n = LADDER_FIRST; n <= total; n += LADDER_STEP) rungs.push(n);
  if (!rungs.length || rungs[rungs.length - 1] !== total) {
    if (total % LADDER_STEP !== 0 || !rungs.length) rungs.push(total);
  }
  return rungs;
}

/** One entry per event, best rank first. */
export function ladderLegs(rankedLegs) {
  const seen = new Set();
  const out = [];
  for (const leg of rankedLegs || []) {
    const id = String(leg?.eventId || '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(leg);
    if (out.length >= LADDER_MAX) break;
  }
  return out;
}

/** The nested top-N groups for a ranked list. */
export function ladderGroups(rankedLegs) {
  const legs = ladderLegs(rankedLegs);
  return ladderRungs(legs.length).map((size) => ({ rung: size, legs: legs.slice(0, size) }));
}

/** The shared record key for a ladder leg: one pick per event, however many rungs hold it. */
export function ladderPickKey(row, leg) {
  return `banker:${row.strategy}:${row.day || ''}:${leg.eventId}|${leg.grade || leg.marketId}`;
}

/** Treble (S30): the 3 best-scored NerdyTips tips of the day, one code, only when 3 qualify. */
export const TREBLE_STRATEGY = 'nerdytreble';
export const TREBLE_SIZE = 3;

export function trebleGroups(legs) {
  const seen = new Set();
  const top = rankLadder(legs).filter((leg) => {
    const id = String(leg?.eventId || '');
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  return top.length >= TREBLE_SIZE ? [{ rung: TREBLE_SIZE, legs: top.slice(0, TREBLE_SIZE) }] : [];
}
