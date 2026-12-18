/**
 * League-table positions as of kick-off, rebuilt from Sportradar season fixtures, for Betspapa's settled legs and for NerdyTips tips.
 * For one match: its season, the season's tables (to know which clubs share the table) and the season's fixtures. Only matches between the
 * table's clubs that finished at least 2 h before this kick-off are counted, so the places are the ones standing when the match was played:
 * overall, home-only (the home club) and away-only (the away club). The same rebuild over all finished matches is compared with the official
 * table (games, points and the three places) and every season keeps that accuracy check.
 * Rows go to learn/leg-positions.jsonl (append-only; the last row per event wins). Day lists from sport_matches go to learn/tmp/sr-days.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { iterTables, uidKey } from './bankerDefence.mjs';
import { applyResult, newState, positionsFrom, rankTable } from './tableSplit.mjs';
import { goalSplitFromSeason } from './venueGoals.mjs';

const GISMO = 'https://stats.fn.sportradar.com/common/en/Europe:Berlin/gismo/';
const FILE = join('learn', 'leg-positions.jsonl');
const HOLD_MS = 2 * 3600 * 1000;
export const MIN_GAMES = 5;

const idOf = (eventId) => { const m = String(eventId || '').match(/(\d+)$/); return m ? m[1] : ''; };

export function curlJson(url, socks) {
  return new Promise((resolve) => {
    const args = ['-sS', '-m', '60', '-H', 'Accept: application/json', '-A', 'Mozilla/5.0'];
    if (socks) args.push('-x', socks);
    const child = spawn('curl', [...args, url], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (buf) => { out += buf; });
    child.on('error', () => resolve(null));
    child.on('close', () => { try { const body = JSON.parse(out); resolve(body?.doc?.[0]?.event === 'exception' ? null : body); } catch { resolve(null); } });
  });
}

export function readLegPositions(dataDir) {
  const file = join(dataDir, FILE);
  const map = new Map();
  if (!existsSync(file)) return map;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line) continue;
    try { const row = JSON.parse(line); map.set(row.eventId, row); } catch { /* torn last line */ }
  }
  return map;
}

/** Finished matches (full-time score present) of a season fixtures payload as {kickMs, hu, au, hg, ag}. */
export function finishedMatches(fixtures) {
  const body = fixtures?.doc?.[0]?.data?.matches;
  const list = Array.isArray(body) ? body : Object.values(body || {});
  const out = [];
  for (const m of list) {
    const ft = m?.periods?.ft;
    const hg = Number(ft?.home ?? m?.result?.home);
    const ag = Number(ft?.away ?? m?.result?.away);
    const uts = Number(m?.time?.uts);
    if (!ft || !Number.isFinite(hg) || !Number.isFinite(ag) || !Number.isFinite(uts) || m.canceled || m.postponed) continue;
    out.push({ tid: Number(m._tid), kickMs: uts * 1000, hu: uidKey(m.teams?.home?.uid), au: uidKey(m.teams?.away?.uid), hg, ag });
  }
  return out.filter((m) => m.hu != null && m.au != null).sort((x, y) => x.kickMs - y.kickMs);
}

/** Season tables reduced to what the rebuild needs (the raw payloads are large). */
export function reduceTables(tablePayload) {
  const out = [];
  for (const table of iterTables(tablePayload)) {
    const label = ((table.name || '') + ' ' + (table.groupname || '')).trim();
    if (label.toLowerCase().includes('half')) continue;
    out.push({ label, tid: Number(table.tournamentid), rows: (table.tablerows || []).map((r) => ({ uid: uidKey(r?.team?.uid), total: Number(r.total), pts: Number(r.pointsTotal), pos: Number(r.pos), posHome: Number(r.posHome), posAway: Number(r.posAway) })).filter((r) => r.uid != null) });
  }
  return out;
}

/** The table a fixture belongs to: the largest non-half table that lists both clubs. */
export function pickTable(tables, homeUid, awayUid) {
  const home = uidKey(homeUid);
  const away = uidKey(awayUid);
  let best = null;
  for (const table of tables) {
    const ids = table.rows.map((r) => r.uid);
    if (!ids.includes(home) || !ids.includes(away)) continue;
    if (!best || table.rows.length > best.rows.length) best = table;
  }
  return best;
}

function buildState(ids, matches, cutMs, tid) {
  const state = newState();
  for (const id of ids) state.set(id, { gp: 0, pts: 0, gf: 0, ga: 0, hp: 0, hpts: 0, hgf: 0, hga: 0, ap: 0, apts: 0, agf: 0, aga: 0 });
  for (const m of matches) {
    if (m.kickMs + HOLD_MS > cutMs) break;
    if (tid && m.tid && m.tid !== tid) continue; // another stage of the season (play-offs, a later phase) has its own table
    if (ids.has(m.hu) && ids.has(m.au)) applyResult(state, m.hu, m.au, m.hg, m.ag);
  }
  return state;
}

/** Re-adds every finished match to the official table's clubs and compares games, points and the three places. */
export function verifySeason(table, matches, nowMs) {
  const ids = new Set(table.rows.map((r) => r.uid));
  const state = buildState(ids, matches, nowMs, table.tid);
  const all = rankTable(state, 'all');
  const hm = rankTable(state, 'home');
  const aw = rankTable(state, 'away');
  let gpPts = 0; let placeAll = 0; let placeHome = 0; let placeAway = 0;
  for (const row of table.rows) {
    const t = state.get(row.uid);
    if (t.gp === row.total && t.pts === row.pts) gpPts += 1;
    if (all.get(row.uid) === row.pos) placeAll += 1;
    if (hm.get(row.uid) === row.posHome) placeHome += 1;
    if (aw.get(row.uid) === row.posAway) placeAway += 1;
  }
  const teams = table.rows.length;
  return { teams, gpPts, placeAll, placeHome, placeAway, verified: teams > 0 && gpPts / teams >= 0.9 };
}

/** One event's row. match: a Sportradar match object (match_info or sport_matches). Pure. */
export function eventPositions(eventId, match, table, matches, check) {
  const kickMs = Number(match?._dt?.uts) * 1000;
  const home = uidKey(match?.teams?.home?.uid);
  const away = uidKey(match?.teams?.away?.uid);
  const base = { eventId, kickMs, home: match?.teams?.home?.mediumname || match?.teams?.home?.name || '', away: match?.teams?.away?.mediumname || match?.teams?.away?.name || '', seasonId: String(match?._seasonid || '') };
  if (!table) return { ...base, status: 'no-table' };
  const ids = new Set(table.rows.map((r) => r.uid));
  const p = positionsFrom(buildState(ids, matches, kickMs, table.tid), home, away);
  if (!p) return { ...base, status: 'no-table' };
  const status = !check.verified ? 'unverified' : (p.gpH < MIN_GAMES || p.gpA < MIN_GAMES ? 'early' : 'ok');
  const goalSplit = check?.verified ? goalSplitFromSeason(matches, home, away, kickMs, { tid: table.tid, tableN: table.rows.length, ids }) : null;
  return { ...base, status, tableN: table.rows.length, tableName: table.label, hpos: p.hpos, apos: p.apos, hposS: p.hposS, aposS: p.aposS, gpH: p.gpH, gpA: p.gpA, homeGp: p.homeGp, awayGp: p.awayGp, ...(goalSplit ? { goalSplit } : {}), check: { teams: check.teams, gpPts: check.gpPts, placeAll: check.placeAll, placeHome: check.placeHome, placeAway: check.placeAway } };
}

/** Reduced match list of one day (sport_matches). Finished days are kept on disk. */
export async function sportradarDay(dataDir, day, { socks = '', todayStr = '' } = {}) {
  const dir = join(dataDir, 'learn', 'tmp', 'sr-days');
  const file = join(dir, day + '.json');
  if (existsSync(file)) { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { /* refetch */ } }
  const body = await curlJson(GISMO + 'sport_matches/1/' + day, socks);
  const cats = body?.doc?.[0]?.data?.sport?.realcategories;
  if (!Array.isArray(cats)) return null;
  const out = [];
  for (const cat of cats) {
    for (const t of cat.tournaments || []) {
      for (const m of t.matches || []) {
        const ft = m?.periods?.ft;
        out.push({
          id: m._id, seasonId: String(m._seasonid || ''), country: cat.name || '', tournament: t.name || '', gender: t._gender || '',
          kickMs: Number(m?._dt?.uts) * 1000, hu: m.teams?.home?.uid, au: m.teams?.away?.uid,
          hn: m.teams?.home?.name || '', hm: m.teams?.home?.mediumname || '', an: m.teams?.away?.name || '', am: m.teams?.away?.mediumname || '',
          hg: ft ? Number(ft.home) : null, ag: ft ? Number(ft.away) : null,
        });
      }
    }
  }
  if (day < todayStr || !todayStr) { mkdirSync(dir, { recursive: true }); writeFileSync(file, JSON.stringify(out)); }
  return out;
}

/** The Sportradar match object shape eventPositions reads, from a reduced day row. */
export const asMatch = (d) => ({ _seasonid: d.seasonId, _dt: { uts: d.kickMs / 1000 }, teams: { home: { uid: d.hu, name: d.hn, mediumname: d.hm }, away: { uid: d.au, name: d.an, mediumname: d.am } } });

/**
 * Fills leg-positions.jsonl for every item not there yet (rows with status 'error' are retried).
 * items: [{eventId, match?}]; without match the match_info is fetched. socks: SOCKS URL for Sportradar (the VPS needs WARP; empty reads direct).
 */
export async function fillPositions({ dataDir, items, socks = '', concurrency = 8, maxNew = 20000, now = () => Date.now(), log = () => {} }) {
  mkdirSync(join(dataDir, 'learn'), { recursive: true });
  const have = readLegPositions(dataDir);
  const seenIds = new Set();
  const todo = items.filter((it) => { if (!idOf(it.eventId) || seenIds.has(it.eventId)) return false; seenIds.add(it.eventId); return !(have.has(it.eventId) && have.get(it.eventId).status !== 'error'); }).slice(0, maxNew);
  const get = (path) => curlJson(GISMO + path, socks);
  const seasons = new Map();
  const season = (sid) => {
    if (!seasons.has(sid)) {
      seasons.set(sid, (async () => {
        const [tables, fixtures] = await Promise.all([get('stats_season_tables/' + sid), get('stats_season_fixtures2/' + sid + '/1')]);
        if (!tables || !fixtures) return null;
        const matches = finishedMatches(fixtures);
        return { tables: reduceTables(tables), matches, checks: new Map() };
      })());
    }
    return seasons.get(sid);
  };
  const summary = { asked: todo.length, ok: 0, early: 0, unverified: 0, noTable: 0, error: 0, cached: have.size };
  let cursor = 0;
  const file = join(dataDir, FILE);
  const worker = async () => {
    while (cursor < todo.length) {
      const it = todo[cursor];
      cursor += 1;
      let row;
      try {
        let match = it.match;
        if (!match) match = (await get('match_info/' + idOf(it.eventId)))?.doc?.[0]?.data?.match;
        if (!match) row = { eventId: it.eventId, status: 'error', error: 'no match_info' };
        else {
          const data = await season(String(match._seasonid || ''));
          if (!data) row = { eventId: it.eventId, status: 'error', error: 'no season data' };
          else {
            const table = pickTable(data.tables, match.teams?.home?.uid, match.teams?.away?.uid);
            let check = null;
            if (table) {
              if (!data.checks.has(table.label)) data.checks.set(table.label, verifySeason(table, data.matches, now()));
              check = data.checks.get(table.label);
            }
            row = eventPositions(it.eventId, match, table, data.matches, check);
          }
        }
      } catch (error) {
        row = { eventId: it.eventId, status: 'error', error: String(error?.message || error).slice(0, 120) };
      }
      row.fetchedAt = new Date(now()).toISOString();
      appendFileSync(file, JSON.stringify(row) + '\n');
      if (row.status === 'ok') summary.ok += 1; else if (row.status === 'early') summary.early += 1; else if (row.status === 'unverified') summary.unverified += 1; else if (row.status === 'no-table') summary.noTable += 1; else summary.error += 1;
      if (cursor % 200 === 0) log('positions ' + cursor + '/' + todo.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, worker));
  return summary;
}

/** Season-level accuracy from cached rows (one count per season). */
export function positionQuality(rows) {
  const seasons = new Map();
  for (const r of rows) { if (r.check && r.seasonId) seasons.set(r.seasonId, r.check); }
  let teams = 0; let all = 0; let home = 0; let away = 0; let verified = 0; let gpPts = 0;
  for (const c of seasons.values()) {
    teams += c.teams; all += c.placeAll; home += c.placeHome; away += c.placeAway; gpPts += c.gpPts;
    if (c.teams && c.gpPts / c.teams >= 0.9) verified += 1;
  }
  const f = (x) => (teams ? Math.round((x / teams) * 1000) / 1000 : null);
  return { seasons: seasons.size, seasonsVerified: verified, teams, gpPtsExact: f(gpPts), placeExact: teams ? Math.round(((all + home + away) / (3 * teams)) * 1000) / 1000 : null, placeExactOverall: f(all), placeExactHome: f(home), placeExactAway: f(away) };
}

/* ---------------- NerdyTips tips -> Sportradar matches ---------------- */

const WOMEN_YOUTH = /(\bW$|\(W\)|women|femenil|feminin|femmes|\bU-?\d{2}\b|youth|junior|reserve|\bII$|\bB$)/i;
const STOP = new Set(['fc', 'cf', 'sc', 'afc', 'ac', 'club', 'de', 'the', 'fk', 'sk', 'if', 'bk', 'sv', 'vfb', 'vfl', 'rb', 'ud', 'cd', 'ca', 'cs', 'fb', 'ii', 'cfr', 'as', 'us', 'ss', 'sd', 'ad', 'rc', 'rcd', 'real', 'sporting', 'atletico', 'united', 'city']);
function tokens(name) {
  return new Set(String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !STOP.has(t)));
}
function similarity(a, b) {
  const x = tokens(a); const y = tokens(b);
  if (!x.size || !y.size) return 0;
  let hit = 0;
  for (const t of x) { if (y.has(t) || [...y].some((u) => t.length >= 4 && u.length >= 4 && (t.startsWith(u) || u.startsWith(t)))) hit += 1; }
  return hit / Math.max(x.size, y.size);
}
const teamScore = (nt, d, side) => Math.max(similarity(nt, side === 'h' ? d.hn : d.an), similarity(nt, side === 'h' ? d.hm : d.am));

/**
 * Finds the Sportradar match of a NerdyTips row: same final score, kick-off day within a day, men's senior, both clubs alike by name.
 * dayLists: Map day -> reduced matches. Returns the best candidate or null.
 */
export function findSportradarMatch(row, dayLists) {
  if (WOMEN_YOUTH.test(row.h) || WOMEN_YOUTH.test(row.a)) return null;
  const shift = (day, k) => new Date(Date.parse(day + 'T00:00:00Z') + k * 86400000).toISOString().slice(0, 10);
  let best = null;
  for (const [k, penalty] of [[0, 0], [-1, 0.05], [1, 0.05]]) {
    for (const d of dayLists.get(shift(row.d, k)) || []) {
      if (d.hg !== row.hg || d.ag !== row.ag || d.gender === 'women') continue;
      const h = teamScore(row.h, d, 'h');
      const a = teamScore(row.a, d, 'a');
      if (h < 0.5 || a < 0.5) continue;
      const score = h + a - penalty;
      if (!best || score > best.score) best = { score, d };
    }
  }
  return best && best.score >= 1.1 ? best.d : null;
}
