/**
 * Second live-score source for the alert watcher.
 *
 * SportyBet throttles the Render IP (bizCode 19411), and after every redeploy that blackout lasts ten minutes
 * or more. During it the watcher reads the Livescore day list (the same public CDN the results settler uses,
 * which answers Render) and updates only the matches it is already tracking, matched by team names.
 * It never starts tracking a new match: kick-offs and first sightings still come from SportyBet.
 *
 * Safety rules, so a fallback can never invent an alert:
 *  - scores only go up while Livescore is the source (a lagging feed must not look like a VAR-cancelled goal);
 *  - when SportyBet returns, a SportyBet score lower than the one Livescore gave is ignored until it catches up.
 */
import { matchByNames, parseLivescoreDay } from './scoreSources.mjs';

const LS_DAY = (ymd) => `https://prod-cdn-public-api.livescore.com/v1/api/app/date/soccer/${ymd}/0?locale=en&MD=1`;
const HEADERS = { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; Betspapa live)' };
const CACHE_MS = 20_000;

function ymd(ms) {
  return new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');
}

/** Livescore `Eps` -> status and minute. Null when the row is not a live state we understand. */
export function livescoreLive(eps) {
  const text = String(eps || '').trim();
  if (/^HT$/i.test(text)) return { status: 'halftime', minute: 45 };
  if (/^(FT|AET|AP)$/i.test(text)) return { status: 'finished', minute: null };
  const found = text.match(/^(\d{1,3})(?:\+(\d{1,2}))?'?$/);
  if (found) return { status: 'live', minute: Number(found[1]) };
  return null;
}

function count(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

/**
 * Tracked rows (the stored baseline) refreshed from Livescore rows. Returns only rows Livescore confirmed.
 * Pure: no network, so it is testable.
 */
export function refreshFromLivescore(tracked, lsRows) {
  const live = (lsRows || []).filter((row) => livescoreLive(row.raw?.Eps));
  const out = [];
  for (const row of tracked || []) {
    if (!row || (row.status !== 'live' && row.status !== 'halftime')) continue;
    const found = matchByNames(live, { home: row.home, away: row.away, kickMs: NaN });
    if (!found) continue;
    const state = livescoreLive(found.raw.Eps);
    const finished = state.status === 'finished';
    const home = count(finished ? found.raw.Tr1OR ?? found.raw.Tr1 : found.raw.Tr1);
    const away = count(finished ? found.raw.Tr2OR ?? found.raw.Tr2 : found.raw.Tr2);
    if (home == null || away == null) continue;
    const htHome = count(found.raw.Trh1);
    const htAway = count(found.raw.Trh2);
    out.push({
      ...row,
      status: state.status,
      minute: state.minute == null ? row.minute : state.minute,
      homeScore: Math.max(Number(row.homeScore) || 0, home),
      awayScore: Math.max(Number(row.awayScore) || 0, away),
      htHome: state.status !== 'live' || (state.minute ?? 0) > 45 ? (htHome ?? row.htHome ?? null) : row.htHome ?? null,
      htAway: state.status !== 'live' || (state.minute ?? 0) > 45 ? (htAway ?? row.htAway ?? null) : row.htAway ?? null,
      via: 'livescore',
      missingSince: undefined,
    });
  }
  return out;
}

/**
 * After the fallback, SportyBet may briefly show an older score than Livescore did. Keep the higher one
 * for rows the fallback touched; once SportyBet matches or passes it the row is normal again.
 */
export function reconcileAfterFallback(previous, fresh) {
  const prior = new Map((previous || []).map((row) => [row.id, row]));
  return (fresh || []).map((row) => {
    const before = prior.get(row.id);
    if (!before || before.via !== 'livescore') return row;
    const homeScore = Math.max(Number(before.homeScore) || 0, Number(row.homeScore) || 0);
    const awayScore = Math.max(Number(before.awayScore) || 0, Number(row.awayScore) || 0);
    const behind = homeScore !== row.homeScore || awayScore !== row.awayScore;
    return behind ? { ...row, homeScore, awayScore, via: 'livescore' } : row;
  });
}

export function createLivescoreReader({ fetchImpl = fetch, now = () => Date.now() } = {}) {
  let cache = null;
  async function day(ms) {
    const response = await fetchImpl(LS_DAY(ymd(ms)), { headers: HEADERS, signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`Livescore returned ${response.status}`);
    return parseLivescoreDay(await response.json());
  }
  return {
    /** Today's rows, plus yesterday's in the first hours of the UTC day (matches that cross midnight). */
    async rows() {
      const t = now();
      if (cache && t - cache.at < CACHE_MS) return cache.rows;
      const days = [t];
      if (new Date(t).getUTCHours() < 4) days.push(t - 24 * 3600_000);
      const rows = [];
      for (const ms of days) rows.push(...(await day(ms)));
      cache = { at: t, rows };
      return rows;
    },
  };
}
