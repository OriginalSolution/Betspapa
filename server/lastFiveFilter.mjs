/**
 * Standing form rule for every Codes booking path: a team we back must not
 * have lost 3 or more (60%) of its last 5 finished games, in all competitions.
 *
 * Team-backed markets (win, DC 1X/X2, DNB, 2UP, 1UP, team to score / 2+,
 * team overs) are checked on that side. Match-level markets (totals, GG/NG,
 * half totals, DC 12, Draw or Under 2.5, Draw in either half) are not checked
 * unless the strategy has already named a stronger or favourite side on the
 * leg (`backedSide` or banker `side` H/A). A backed-team market with no team
 * id, fewer than 5 finished games, or no history is dropped — the rule cannot
 * be verified. `free: true` does not skip this check.
 */
import { teamUid } from './occurrence.mjs';

export const LAST_FIVE_N = 5;
export const LAST_FIVE_MAX_LOSSES = 2;
export const LAST_FIVE_RULE =
  'Form rule: the team we back must not have lost 3 or more of its last 5 finished games, in all competitions. A backed-team market with no team id, fewer than 5 finished games, or no history is dropped. Totals, both teams to score, and draw-type markets are only checked when the strategy has already named a stronger team.';

/** Markets that back one named side. */
const HOME_MARKETS = new Set([
  'home', 'dc-1x', 'dnb-home', 'home-dnb',
  '2up-home', '1up-home', 'dc1up-1x',
  'home-over05', 'home-over15', 'home-over25', 'home-under15', 'home-under25',
  'home-score',
]);
const AWAY_MARKETS = new Set([
  'away', 'dc-x2', 'dnb-away', 'away-dnb',
  '2up-away', '1up-away', 'dc1up-x2',
  'away-over05', 'away-over15', 'away-over25', 'away-under15', 'away-under25',
  'away-score',
]);

export function marketBackedSide(market) {
  const id = String(market || '');
  if (HOME_MARKETS.has(id)) return 'home';
  if (AWAY_MARKETS.has(id)) return 'away';
  if (/^(2up|1up|dnb|dc-1x|home-)/.test(id) && !id.startsWith('home-away')) {
    if (id.includes('away')) return 'away';
    if (id.startsWith('home') || id.endsWith('-home') || id === 'dc-1x') return 'home';
  }
  if (id.startsWith('away-') || id.endsWith('-away') || id === 'dc-x2') return 'away';
  return '';
}

function namedSide(value) {
  const text = String(value || '').trim().toLowerCase();
  if (text === 'home' || text === 'h') return 'home';
  if (text === 'away' || text === 'a') return 'away';
  return '';
}

/**
 * The side this leg actually backs. Match-level markets return '' unless the
 * strategy named a stronger team on the leg.
 */
export function backedSideOf(leg) {
  const named = namedSide(leg?.backedSide) || namedSide(leg?.backed);
  if (named) return named;
  const fromMarket = marketBackedSide(leg?.market || leg?.grade || '');
  if (fromMarket) return fromMarket;
  return namedSide(leg?.side);
}

export function rowsOf(histories, teamId) {
  const uid = teamUid(teamId);
  if (uid == null) return [];
  if (histories instanceof Map) {
    return histories.get(uid) || histories.get(String(uid)) || histories.get(teamId) || [];
  }
  if (histories && typeof histories === 'object') {
    return histories[uid] || histories[String(uid)] || histories[teamId] || [];
  }
  return [];
}

export function lostRow(row) {
  if (!row) return false;
  const home = Number(row.ftHome);
  const away = Number(row.ftAway);
  if (!Number.isFinite(home) || !Number.isFinite(away)) return false;
  return row.teamIsHome ? home < away : away < home;
}

function rowTimeMs(row) {
  const uts = Number(row?.uts);
  if (Number.isFinite(uts) && uts > 0) return uts < 1e12 ? uts * 1000 : uts;
  const kick = Number(row?.kickMs) || Date.parse(row?.kickoff || '') || 0;
  return kick || 0;
}

function sameMatch(row, eventId) {
  if (!eventId) return false;
  const id = String(eventId);
  const rowId = Number(row?.matchId);
  if (Number.isFinite(rowId) && (id === String(rowId) || id.endsWith(`:${rowId}`))) return true;
  return String(row?.eventId || '') === id;
}

/** Last N finished games strictly before kick, excluding the current match. */
export function lastFinished(rows, { beforeMs, eventId, n = LAST_FIVE_N } = {}) {
  const cut = Number(beforeMs);
  const list = (Array.isArray(rows) ? rows : [])
    .filter((row) => {
      const when = rowTimeMs(row);
      if (Number.isFinite(cut) && cut > 0 && when && when >= cut) return false;
      if (sameMatch(row, eventId)) return false;
      const home = Number(row?.ftHome);
      const away = Number(row?.ftAway);
      return Number.isFinite(home) && Number.isFinite(away);
    })
    .sort((a, b) => rowTimeMs(b) - rowTimeMs(a) || Number(b.matchId || 0) - Number(a.matchId || 0));
  return list.slice(0, n);
}

export function lastFiveRecord(rows, options = {}) {
  const recent = lastFinished(rows, options);
  let losses = 0;
  for (const row of recent) if (lostRow(row)) losses += 1;
  return { sample: recent.length, losses, recent };
}

/**
 * @returns {{ drop: boolean, missing: boolean, reason: string, sample: number, losses: number, side: string }}
 * `missing` means the rule could not be applied. A backed-team market is
 * dropped in that case. A match-level market with no named side is kept.
 * `free: true` is ignored.
 */
export function lastFiveVerdict(leg, histories, now = Date.now()) {
  const side = backedSideOf(leg);
  if (!side) {
    return { drop: false, missing: false, reason: 'match-level market has no named side', sample: 0, losses: 0, side: '' };
  }
  const teamId = side === 'home' ? (leg?.homeId || '') : (leg?.awayId || '');
  if (teamUid(teamId) == null) {
    return { drop: true, missing: true, reason: 'no team id, so last-5 form was not verified', sample: 0, losses: 0, side };
  }
  const kick = Number(leg?.kickMs) || Date.parse(leg?.kickoff || '') || Number(now) || Date.now();
  const record = lastFiveRecord(rowsOf(histories, teamId), { beforeMs: kick, eventId: leg?.eventId });
  if (record.sample < LAST_FIVE_N) {
    return {
      drop: true,
      missing: true,
      reason: record.sample ? `only ${record.sample} finished games, so last-5 form was not verified` : 'no recent results, so last-5 form was not verified',
      sample: record.sample,
      losses: record.losses,
      side,
    };
  }
  if (record.losses > LAST_FIVE_MAX_LOSSES) {
    const name = side === 'home' ? (leg?.home || 'Home') : (leg?.away || 'Away');
    return {
      drop: true,
      missing: false,
      reason: `${name} lost ${record.losses} of their last ${LAST_FIVE_N}`,
      sample: record.sample,
      losses: record.losses,
      side,
    };
  }
  return { drop: false, missing: false, reason: '', sample: record.sample, losses: record.losses, side };
}

/** Drop sides that lost 3+ of their last 5, and backed-team markets whose last-5 form cannot be verified. */
export function applyLastFiveRule(legs, { catalogue = [], histories, now } = {}) {
  const byId = new Map();
  for (const event of catalogue || []) {
    const id = String(event?.eventId || event?.id || '');
    if (id) byId.set(id, event);
  }
  const kept = [];
  const dropped = [];
  const missing = [];
  for (const raw of Array.isArray(legs) ? legs : []) {
    const event = byId.get(String(raw?.eventId || ''));
    const leg = event
      ? {
        ...raw,
        homeId: raw.homeId || event.homeId,
        awayId: raw.awayId || event.awayId,
        home: raw.home || event.home,
        away: raw.away || event.away,
        kickMs: raw.kickMs || event.kickMs || Date.parse(raw.kickoff || event.kickoff || '') || 0,
        market: raw.market || raw.grade || '',
        side: raw.side || event.side,
        backedSide: raw.backedSide || event.backedSide,
      }
      : { ...raw, market: raw?.market || raw?.grade || '' };
    const verdict = lastFiveVerdict(leg, histories, now);
    if (verdict.drop) {
      dropped.push({ event: leg, reason: verdict.reason, sample: verdict.sample, losses: verdict.losses });
      continue;
    }
    if (verdict.missing) missing.push({ event: leg, reason: verdict.reason, sample: verdict.sample, losses: verdict.losses });
    kept.push(raw);
  }
  return { events: kept, dropped, missing };
}
