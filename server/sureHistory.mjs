/**
 * Team last-10 history for 80% Sure / 100-odds Sure, fed from the build box.
 *
 * Sportradar refuses Render (403), so the server cannot read each team's last games itself. A box job reads
 * `stats_team_lastx` (scripts/sure-history-push.mjs), compacts it and POSTs it to /api/sure/history (admin).
 * The server keeps it in one small file under $ENGINE_DATA_DIR/sure-history/ and hands S35/S36 (only) the extra
 * finished matches. Other strategies never see it, so their codes do not change.
 *
 * Wire row (one finished match for one team), all numbers:
 *   [matchId, uts, teamIsHome 0|1, neutral 0|1, ftHome, ftAway, htHome|null, htAway|null,
 *    homeUid, awayUid, seasonId, tournament, country, homeName, awayName]
 * Memory: the file is read on demand and the derived matches are cached for a few minutes only.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { collectMatches } from './leagueStats.mjs';
import { safeWriteFile } from './safeWrite.mjs';
import { hasSession } from './adminAuth.mjs';

export const SURE_HISTORY_MAX_TEAMS = 6000;
export const SURE_HISTORY_MAX_ROWS = 15;
const KEEP_TEAM_MS = 6 * 86400000;
const KEEP_ROW_MS = 120 * 86400000;
const CACHE_MS = 3 * 60 * 1000;
const BODY_LIMIT = 12_000_000;

const text = (value) => String(value ?? '').trim().slice(0, 60);
const int = (value, lo, hi) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= lo && n <= hi ? n : null;
};

export function compactRow(row) {
  const uid = (id) => {
    const m = String(id || '').match(/(\d+)\s*$/);
    return m ? Number(m[1]) : 0;
  };
  return [
    row.matchId, row.uts, row.teamIsHome ? 1 : 0, row.neutral ? 1 : 0, row.ftHome, row.ftAway,
    Number.isFinite(row.htHome) ? row.htHome : null, Number.isFinite(row.htAway) ? row.htAway : null,
    uid(row.homeId), uid(row.awayId), row.seasonId || 0, row.tournament || '', row.country || '', row.home || '', row.away || '',
  ];
}

export function expandRow(wire) {
  const [matchId, uts, isHome, neutral, ftHome, ftAway, htHome, htAway, homeUid, awayUid, seasonId, tournament, country, home, away] = wire;
  const homeId = homeUid ? `sr:competitor:${homeUid}` : '';
  const awayId = awayUid ? `sr:competitor:${awayUid}` : '';
  return {
    matchId, uts, teamIsHome: Boolean(isHome), neutral: Boolean(neutral), ftHome, ftAway, htHome, htAway,
    tournament, country, homeId, awayId, home, away, seasonId, oppId: isHome ? awayId : homeId,
  };
}

function validRow(wire, nowMs) {
  if (!Array.isArray(wire) || wire.length < 15) return null;
  const matchId = int(wire[0], 1, 1e12);
  const uts = int(wire[1], 1.4e9, Math.floor(nowMs / 1000) + 86400);
  const ftHome = int(wire[4], 0, 30);
  const ftAway = int(wire[5], 0, 30);
  if (matchId == null || uts == null || ftHome == null || ftAway == null) return null;
  const half = (value) => (value == null ? null : int(value, 0, 30));
  const htHome = half(wire[6]);
  const htAway = half(wire[7]);
  return [
    matchId, uts, wire[2] ? 1 : 0, wire[3] ? 1 : 0, ftHome, ftAway, htHome, htAway,
    int(wire[8], 0, 1e9) || 0, int(wire[9], 0, 1e9) || 0, int(wire[10], 0, 1e9) || 0,
    text(wire[11]), text(wire[12]), text(wire[13]), text(wire[14]),
  ];
}

/** Validate a POST body. Returns { teams: Map(uid -> wire rows), rows, badRows, badTeams }. */
export function parseSureHistory(body, nowMs = Date.now()) {
  const teams = new Map();
  let rows = 0;
  let badRows = 0;
  let badTeams = 0;
  const source = body?.teams && typeof body.teams === 'object' ? body.teams : {};
  for (const [key, list] of Object.entries(source)) {
    if (teams.size >= SURE_HISTORY_MAX_TEAMS) {
      badTeams += 1;
      continue;
    }
    const uid = int(key, 1, 1e9);
    if (uid == null || !Array.isArray(list)) {
      badTeams += 1;
      continue;
    }
    const good = [];
    for (const wire of list.slice(0, SURE_HISTORY_MAX_ROWS)) {
      const row = validRow(wire, nowMs);
      if (row) good.push(row);
      else badRows += 1;
    }
    if (!good.length) {
      badTeams += 1;
      continue;
    }
    good.sort((a, b) => b[1] - a[1]);
    teams.set(uid, good);
    rows += good.length;
  }
  return { teams, rows, badRows, badTeams };
}

export function createSureHistoryStore(baseDir, { now = () => Date.now(), log = console } = {}) {
  const file = join(baseDir, 'sure-history', 'teams.json');
  let cache = null;

  function read() {
    try {
      const data = JSON.parse(readFileSync(file, 'utf8'));
      return data && typeof data === 'object' && data.teams ? data : { updatedAt: 0, teams: {} };
    } catch {
      return { updatedAt: 0, teams: {} };
    }
  }

  /** Merge a parsed push into the stored file (teams in the push replace their old rows). */
  function save(parsed) {
    const clock = now();
    const data = read();
    for (const [uid, rows] of parsed.teams) data.teams[uid] = { at: clock, rows };
    for (const [uid, entry] of Object.entries(data.teams)) {
      const fresh = (entry.rows || []).filter((row) => row[1] * 1000 > clock - KEEP_ROW_MS);
      if (!fresh.length || clock - (entry.at || 0) > KEEP_TEAM_MS) delete data.teams[uid];
      else entry.rows = fresh;
    }
    const keys = Object.keys(data.teams);
    if (keys.length > SURE_HISTORY_MAX_TEAMS) {
      keys.sort((a, b) => (data.teams[a].at || 0) - (data.teams[b].at || 0));
      for (const uid of keys.slice(0, keys.length - SURE_HISTORY_MAX_TEAMS)) delete data.teams[uid];
    }
    data.updatedAt = clock;
    try {
      safeWriteFile(file, JSON.stringify(data));
    } catch (error) {
      log.error?.(`[sure-history] could not write ${file}: ${error instanceof Error ? error.message : error}`);
      return false;
    }
    cache = null;
    return true;
  }

  /** Finished matches (collectMatches shape) from every stored team, cached for a few minutes. */
  function matches(clock = now()) {
    if (cache && clock - cache.at < CACHE_MS) return cache.matches;
    const data = read();
    const histories = new Map();
    for (const [uid, entry] of Object.entries(data.teams)) histories.set(Number(uid), (entry.rows || []).map(expandRow));
    const list = histories.size ? collectMatches({ events: [], histories, now: clock }) : [];
    cache = { at: clock, matches: list, teams: histories.size, updatedAt: data.updatedAt || 0 };
    return list;
  }

  function status() {
    const data = read();
    const entries = Object.values(data.teams);
    return {
      teams: entries.length,
      rows: entries.reduce((sum, entry) => sum + (entry.rows?.length || 0), 0),
      updatedAt: data.updatedAt ? new Date(data.updatedAt).toISOString() : null,
      oldestTeamAt: entries.length ? new Date(Math.min(...entries.map((entry) => entry.at || 0))).toISOString() : null,
    };
  }

  return { save, matches, status, file };
}

/** Matches the store holds that the server's own history lacks, so S35/S36 can index them without double counting. */
export function extraMatchesFor(serverHistory, storeMatches) {
  if (!storeMatches?.length) return [];
  const seen = new Set((serverHistory || []).map((match) => String(match.matchId)));
  return storeMatches.filter((match) => !seen.has(String(match.matchId)));
}

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(data) });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        reject(Object.assign(new Error('The history push is too large (12 MB limit).'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        let buffer = Buffer.concat(chunks);
        if (String(req.headers?.['content-encoding'] || '').toLowerCase() === 'gzip') buffer = gunzipSync(buffer, { maxOutputLength: BODY_LIMIT * 3 });
        resolve(JSON.parse(buffer.toString('utf8') || '{}'));
      } catch {
        reject(Object.assign(new Error('The history push is not valid (gzip) JSON.'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

export function sureHistoryAuthorized(req, env = process.env) {
  const header = String(req.headers?.authorization || '');
  for (const name of ['SURE_HISTORY_TOKEN', 'ULTIMATE_POOL_TOKEN', 'ENGINE_RUN_TOKEN']) {
    const token = String(env[name] || '');
    if (token.length >= 16 && header === `Bearer ${token}`) return true;
  }
  return hasSession(req, env);
}

/**
 *   POST /api/sure/history        store a push (admin), then re-run the extra strategies so S35/S36 can book
 *        ?book=0                  store only
 *        ?wait=1                  answer after the booking pass (up to 5 minutes)
 *   GET  /api/sure/history        what is stored (admin)
 */
export async function handleSureHistoryApi(req, res, url, { banker, now = () => Date.now() }) {
  if (url.pathname !== '/api/sure/history') return false;
  if (!banker?.sureHistory) {
    sendJson(res, 503, { error: 'Sure history is not available on this server.' });
    return true;
  }
  if (!sureHistoryAuthorized(req)) {
    sendJson(res, 401, { error: 'Admin session or token required.' });
    return true;
  }
  try {
    if (req.method === 'GET') {
      sendJson(res, 200, { ok: true, ...banker.sureHistory.status(), sure: banker.sureSummary?.() || null });
      return true;
    }
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return true;
    }
    const parsed = parseSureHistory(await readBody(req), now());
    if (!parsed.teams.size) {
      sendJson(res, 400, { error: 'No valid team history in the push.', badRows: parsed.badRows, badTeams: parsed.badTeams });
      return true;
    }
    if (!banker.sureHistory.save(parsed)) {
      sendJson(res, 500, { error: 'The history could not be saved on the server disk.' });
      return true;
    }
    const out = { ok: true, stored: true, teams: parsed.teams.size, rows: parsed.rows, badRows: parsed.badRows, badTeams: parsed.badTeams, ...banker.sureHistory.status() };
    if (url.searchParams.get('book') === '0') {
      sendJson(res, 200, out);
      return true;
    }
    const run = banker.ensureExtraStrategies(undefined, { sureOnly: true });
    if (['1', 'true', 'yes'].includes(String(url.searchParams.get('wait') || '').toLowerCase())) {
      let timer;
      await Promise.race([run, new Promise((resolve) => { timer = setTimeout(resolve, 5 * 60 * 1000); })]);
      clearTimeout(timer);
      sendJson(res, 200, { ...out, booked: true, sure: banker.sureSummary?.() || null });
      return true;
    }
    void run.catch(() => {});
    sendJson(res, 202, { ...out, booked: false, note: 'Booking pass started; read GET /api/sure/history or /api/codes.' });
  } catch (error) {
    sendJson(res, error?.status || 500, { error: error instanceof Error ? error.message : 'Request failed' });
  }
  return true;
}
