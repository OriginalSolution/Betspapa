/**
 * Match-day table positions (overall, home-only, away-only) for UPCOMING NerdyTips fixtures, for the 15 Dec 2026 table rules
 * (server/ntRules.mjs, NT_TABLE_RULES). Reuses the weekly-review rebuild (server/legPositions.mjs, PR #341): the season's tables
 * (stats_season_tables) and fixtures (stats_season_fixtures2/<seasonId>/1), counting only matches finished 2 h+ before kick-off.
 *
 * Kept apart from learn/leg-positions.jsonl on purpose: a row computed before kick-off would otherwise be reused later by the
 * weekly review as if it were final. Rows go to learn/nt-table-positions.jsonl (append-only, last row per event wins).
 * Sportradar answers 403 to the VPS, so reads go through the WARP SOCKS proxy (read-only), like settle.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { curlJson, eventPositions, finishedMatches, pickTable, reduceTables, verifySeason } from './legPositions.mjs';

const GISMO = 'https://stats.fn.sportradar.com/common/en/Europe:Berlin/gismo/';
const FILE = join('learn', 'nt-table-positions.jsonl');
export const DEFAULT_TABLE_SOCKS = 'socks5h://127.0.0.1:41080';

const idOf = (eventId) => { const m = String(eventId || '').match(/(\d+)$/); return m ? m[1] : ''; };

export function readTablePositions(dataDir) {
  const file = join(dataDir, FILE);
  const map = new Map();
  if (!existsSync(file)) return map;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line) continue;
    try { const row = JSON.parse(line); map.set(row.eventId, row); } catch { /* torn last line */ }
  }
  return map;
}

let memo = { file: '', mtime: -1, map: new Map() };
/** Season tables and fixtures, reused across booking passes so a new batch does not refetch leagues already read. Failures are not kept. */
const seasonMemo = new Map();
const SEASON_MEMO_MS = 30 * 60 * 1000;

function rememberedSeason(sid, get) {
  const now = Date.now();
  const hit = seasonMemo.get(sid);
  if (hit && now - hit.at < SEASON_MEMO_MS) return hit.promise;
  const promise = (async () => {
    const [tables, fixtures] = await Promise.all([get('stats_season_tables/' + sid), get('stats_season_fixtures2/' + sid + '/1')]);
    if (!tables || !fixtures) {
      if (seasonMemo.get(sid)?.promise === promise) seasonMemo.delete(sid);
      return null;
    }
    return { tables: reduceTables(tables), matches: finishedMatches(fixtures), checks: new Map() };
  })();
  seasonMemo.set(sid, { at: now, promise });
  return promise;
}
/** Cached read for the selection path (re-reads only when the file changed). */
export function tablePositionsCached(dataDir) {
  const file = join(dataDir, FILE);
  let mtime = -1;
  try { mtime = statSync(file).mtimeMs; } catch { mtime = -1; }
  if (memo.file === file && memo.mtime === mtime) return memo.map;
  memo = { file, mtime, map: readTablePositions(dataDir) };
  return memo.map;
}

/**
 * Computes positions for the given events (eventId list) whose row is missing, errored, or older than maxAgeMs while the match
 * has not kicked off yet. Season tables and fixtures are remembered for 30 minutes, so a later batch does not fetch the same league again.
 */
export async function refreshTablePositions({ dataDir, eventIds, socks = DEFAULT_TABLE_SOCKS, maxAgeMs = 3 * 3600_000, concurrency = 6, now = () => Date.now(), log = () => {}, fetchJson = curlJson, label = 'nerdytips' }) {
  mkdirSync(join(dataDir, 'learn'), { recursive: true });
  const have = readTablePositions(dataDir);
  const t = now();
  const todo = [...new Set(eventIds)].filter((id) => {
    if (!idOf(id)) return false;
    const row = have.get(id);
    if (!row || row.status === 'error') return true;
    const kick = Number(row.kickMs) || 0;
    if (kick && kick <= t) return false; // started: keep the positions as they were at kick-off
    return t - Date.parse(row.fetchedAt || 0) > maxAgeMs;
  });
  const get = async (path) => {
    let body = await fetchJson(GISMO + path, socks);
    if (!body && socks) body = await fetchJson(GISMO + path, '');
    return body;
  };
  const season = (sid) => rememberedSeason(sid, get);
  const summary = { asked: todo.length, ok: 0, early: 0, unverified: 0, noTable: 0, error: 0 };
  let cursor = 0;
  const file = join(dataDir, FILE);
  const worker = async () => {
    while (cursor < todo.length) {
      const eventId = todo[cursor];
      cursor += 1;
      let row;
      try {
        const match = (await get('match_info/' + idOf(eventId)))?.doc?.[0]?.data?.match;
        if (!match) row = { eventId, status: 'error', error: 'no match_info' };
        else {
          const data = await season(String(match._seasonid || ''));
          if (!data) row = { eventId, status: 'error', error: 'no season data' };
          else {
            const table = pickTable(data.tables, match.teams?.home?.uid, match.teams?.away?.uid);
            let check = null;
            if (table) {
              if (!data.checks.has(table.label)) data.checks.set(table.label, verifySeason(table, data.matches, now()));
              check = data.checks.get(table.label);
            }
            row = eventPositions(eventId, match, table, data.matches, check);
            row.tournament = match?._utid ? String(match._utid) : '';
            row.cup = Boolean(match?._cup) || /cup|copa|pokal/i.test(String(match?._rcname || ''));
          }
        }
      } catch (error) {
        row = { eventId, status: 'error', error: String(error?.message || error).slice(0, 120) };
      }
      row.fetchedAt = new Date(now()).toISOString();
      appendFileSync(file, JSON.stringify(row) + '\n');
      if (row.status === 'ok') summary.ok += 1; else if (row.status === 'early') summary.early += 1; else if (row.status === 'unverified') summary.unverified += 1; else if (row.status === 'no-table') summary.noTable += 1; else summary.error += 1;
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, worker));
  if (todo.length) log(`[codes] ${label} table positions: ${JSON.stringify(summary)}`);
  return summary;
}
