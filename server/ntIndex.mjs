/**
 * NerdyTips league index refresh. The frozen model (server/models/ntScoreModel.json) was fitted on the NerdyTips history up to
 * 2026-12-03 (163,734 tips). ntCounts.base.json holds that history as sufficient statistics [won, n, profit] so newly settled
 * tips can be added and the SAME shrinkage re-applied (K_BAND 40, K_LEAGUE 25, leagues kept at n >= 5). The result is written to
 * $ENGINE_DATA_DIR/learn/ntScoreModel.json; ntScore.mjs prefers it. Earlier files are kept for rollback.
 * This is data, not a rule: SCORE_MIN and the standing rules are never touched here.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { confBucket, foldName, oddsBand } from './ntScore.mjs';

export const K_BAND = 40;
export const K_LEAGUE = 25;
export const BASE_URL = new URL('./models/ntCounts.base.json', import.meta.url);

export const TIP_MARKETS = {
  '1': 'home', '2': 'away', '1X': 'dc-1x', X2: 'dc-x2', '12': 'dc-12', GG: 'btts', NG: 'btts-no', HS: 'home-score', AS: 'away-score',
  'HS2+': 'home-over15', 'AS2+': 'away-over15', 'Over 1.5': 'over15', 'Over 2.5': 'over25', 'Over 3.5': 'over35',
  'Under 1.5': 'under15', 'Under 2.5': 'under25', 'Under 3.5': 'under35',
};
// Youth, women, reserve and B teams. A B team is a side whose name ends in " B" ("Barcelona B", "Real Madrid B"), checked on the
// team names only. A standalone "B" in a league name is a league or group ("Serie B", "Primera B", "Esiliiga B", "Girone B",
// "Group B"), so league names are not tested for it; the old /\bB\b/ dropped Italy's and Brazil's Serie B and similar leagues.
const YOUTH = /(\bU\d{2}\b|women|\bW\b|reserve|\bII\b|youth|akatemia|primavera)/i;
const B_TEAM = /\sB\s*$/i;

/** True when a tip row is youth, women, reserve or a B team and must stay out of the index. */
export function isYouthTip(row) {
  if (YOUTH.test(`${row.league} ${row.home} ${row.away}`)) return true;
  return B_TEAM.test(String(row.home ?? '')) || B_TEAM.test(String(row.away ?? ''));
}

export function loadBase() {
  return JSON.parse(readFileSync(BASE_URL, 'utf8'));
}

function bump(table, key, won, profit) {
  const row = table[key] || (table[key] = [0, 0, 0]);
  row[0] += won;
  row[1] += 1;
  row[2] += profit;
}

/** One settled tip row {league, country, home, away, tip, confidence (0-10), odds, won (bool)} to a counts record, or null. */
export function tipRecord(row) {
  const market = TIP_MARKETS[row?.tip];
  const odds = Number(row?.odds);
  const conf = Number(row?.confidence);
  if (!market || !Number.isFinite(odds) || odds <= 1 || !Number.isFinite(conf)) return null;
  if (isYouthTip(row)) return null;
  const lonly = foldName(row.league);
  return { market, won: row.won ? 1 : 0, odds, cb: confBucket(conf), ob: oddsBand(odds), lkey: `${foldName(row.country)}|${lonly}`, lonly };
}

/** Add settled tip rows to a deep copy of the base counts. */
export function addTips(base, rows) {
  const out = JSON.parse(JSON.stringify(base));
  let added = 0;
  for (const row of rows) {
    const rec = tipRecord(row);
    if (!rec) continue;
    const profit = rec.won ? rec.odds - 1 : -1;
    bump(out.pm, rec.market, rec.won, profit);
    bump(out.band, `${rec.market}|${rec.cb}|${rec.ob}`, rec.won, profit);
    bump(out.bro, `${rec.market}|${rec.ob}`, rec.won, profit);
    bump(out.league, `${rec.lkey}#${rec.market}`, rec.won, profit);
    bump(out.leagueOnly, `${rec.lonly}#${rec.market}`, rec.won, profit);
    added += 1;
  }
  return { counts: out, added };
}

const r4 = (x) => Math.round(x * 1e4) / 1e4;

/** Same fit as build_index.py: hierarchical shrinkage toward the level above. */
export function modelFromCounts(counts) {
  const pm = {};
  for (const [k, [s, n]] of Object.entries(counts.pm)) pm[k] = s / n;
  const band = {};
  for (const [k, [s, n]] of Object.entries(counts.band)) band[k] = r4((s + K_BAND * pm[k.split('|')[0]]) / (n + K_BAND));
  const bro = {};
  for (const [k, [, n, p]] of Object.entries(counts.bro)) bro[k] = r4(p / n);
  const league = {};
  for (const [k, [s, n]] of Object.entries(counts.league)) {
    if (n >= 5) league[k] = [r4((s + K_LEAGUE * pm[k.split('#')[1]]) / (n + K_LEAGUE)), n];
  }
  const leagueOnly = {};
  for (const [k, [s, n]] of Object.entries(counts.leagueOnly)) {
    if (n >= 5) leagueOnly[k] = [r4((s + K_LEAGUE * pm[k.split('#')[1]]) / (n + K_LEAGUE)), n];
  }
  const pmOut = {};
  for (const [k, v] of Object.entries(pm)) pmOut[k] = r4(v);
  return { k_band: K_BAND, k_league: K_LEAGUE, pm: pmOut, band, bro, league, leagueOnly };
}

export function modelPath(dataDir) {
  return join(dataDir, 'learn', 'ntScoreModel.json');
}

/** Write the refreshed model, keeping the previous file as ntScoreModel.prev-<stamp>.json. Returns the paths. */
export function writeModel(dataDir, model, meta, stamp = new Date().toISOString().replace(/[:.]/g, '-')) {
  const dir = join(dataDir, 'learn');
  mkdirSync(dir, { recursive: true });
  const file = modelPath(dataDir);
  let previous = '';
  if (existsSync(file)) {
    previous = join(dir, `ntScoreModel.prev-${stamp}.json`);
    copyFileSync(file, previous);
  }
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(model));
  renameSync(tmp, file);
  writeFileSync(join(dir, 'ntScoreModel.meta.json'), JSON.stringify({ ...meta, writtenAt: new Date().toISOString(), previous }, null, 1));
  return { file, previous };
}

/** settledRows: tips settled after base.through (the caller filters by date). */
export function refreshIndex({ dataDir, rows, through }) {
  const base = loadBase();
  const fresh = rows.filter((row) => row.date > base.through && (!through || row.date <= through));
  const { counts, added } = addTips(base, fresh);
  const model = modelFromCounts(counts);
  const out = writeModel(dataDir, model, { baseThrough: base.through, through: through || '', tipsAdded: added, baseRows: base.rows });
  return { added, ...out, leagues: Object.keys(model.league).length };
}

/**
 * refreshIndex, but never go backwards: when the new run folded in fewer settled tips than the model it replaces
 * (meta.tipsAdded), the previous model is copied back and the meta records the rejected run. Used by learn.mjs.
 */
export function refreshIndexGuarded({ dataDir, rows, through }) {
  const metaFile = join(dataDir, 'learn', 'ntScoreModel.meta.json');
  let prevMeta = null;
  try {
    prevMeta = JSON.parse(readFileSync(metaFile, 'utf8'));
  } catch {
    prevMeta = null;
  }
  const prevAdded = Number(prevMeta?.tipsAdded);
  const out = refreshIndex({ dataDir, rows, through });
  if (prevMeta && Number.isFinite(prevAdded) && out.added < prevAdded && out.previous) {
    copyFileSync(out.previous, out.file);
    writeFileSync(metaFile, JSON.stringify({ ...prevMeta, keptAt: new Date().toISOString(), rejected: { tipsAdded: out.added, restoredFrom: out.previous } }, null, 1));
    return { ...out, kept: true, prevAdded };
  }
  return { ...out, kept: false, prevAdded: Number.isFinite(prevAdded) ? prevAdded : null };
}
