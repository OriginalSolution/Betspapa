/**
 * NerdyTips league index score. Built from the NerdyTips per-match history (198k settled matches, Jan 2024 to 3 Dec 2026,
 * NerdyTips listed prices): the hit rate of a market at a confidence and odds band, shifted by how that league has done with
 * that market. Script and CSVs: /workspace/nt1204/league_index/ (build_index.py). Validated with a 2024-25 fit on the 2026 games.
 *
 * score = sigmoid( logit(P[market, confidence, odds band]) + logit(P[league, market]) - logit(P[market]) ), each rate shrunk
 * toward the level above it. The NerdyTips codes (S28, S29, S30) rank by this score and take a tip only at or above SCORE_MIN.
 */
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const SCORE_MIN = 0.68;

let model = null;
let modelCheckedAt = 0;
let modelFile = '';
let modelMtime = 0;
const RECHECK_MS = 10 * 60 * 1000;

/** The nightly refresh (server/ntIndex.mjs) writes $ENGINE_DATA_DIR/learn/ntScoreModel.json; it wins over the bundled model. Delete it to roll back. */
function overridePath() {
  const dir = process.env.ENGINE_DATA_DIR;
  return dir ? join(dir, 'learn', 'ntScoreModel.json') : '';
}

function loadModel() {
  const now = Date.now();
  if (model && now - modelCheckedAt < RECHECK_MS) return model;
  modelCheckedAt = now;
  const file = overridePath();
  let mtime = 0;
  if (file) {
    try { mtime = statSync(file).mtimeMs; } catch { mtime = 0; }
  }
  if (model && file === modelFile && mtime === modelMtime) return model;
  if (mtime) {
    try {
      const next = JSON.parse(readFileSync(file, 'utf8'));
      if (next?.pm && next?.band) {
        model = next;
        modelFile = file;
        modelMtime = mtime;
        return model;
      }
    } catch { /* fall back to the bundled model */ }
  }
  try {
    model = JSON.parse(readFileSync(new URL('./models/ntScoreModel.json', import.meta.url), 'utf8'));
  } catch {
    model = { pm: {}, band: {}, bro: {}, league: {}, leagueOnly: {} };
  }
  modelFile = file;
  modelMtime = mtime;
  return model;
}

export function setScoreModel(next) { model = next; modelCheckedAt = Date.now(); modelFile = overridePath(); modelMtime = 0; }

/** Same folding as the index script: ASCII, lower case, letters and digits only. */
export function foldName(text) {
  return String(text || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

export function confBucket(conf) {
  const c = Number(conf) || 0;
  if (c >= 9.995) return '10';
  if (c >= 9) return '9';
  if (c >= 8) return '8';
  if (c >= 7) return '7';
  return 'lt7';
}

export function oddsBand(odds) {
  const o = Number(odds) || 0;
  if (o < 1.3) return 'a<1.30';
  if (o < 1.5) return 'b1.30-1.50';
  if (o < 1.8) return 'c1.50-1.80';
  if (o < 2.2) return 'd1.80-2.20';
  return 'e2.20+';
}

const logit = (p) => { const x = Math.min(1 - 1e-4, Math.max(1e-4, p)); return Math.log(x / (1 - x)); };
const sigmoid = (x) => 1 / (1 + Math.exp(-x));

/** Is this market one the index has seen? Unknown markets are never scored (so never booked). */
export function scoredMarket(market) {
  return Object.prototype.hasOwnProperty.call(loadModel().pm || {}, String(market || ''));
}

/**
 * Expected hit rate for one tip. `league`/`country` are the NerdyTips league name and the fixture's country.
 * Returns { p, roi, sample, level } or null for an unscored market.
 */
export function scoreTip({ market, confidence, odds, league, country } = {}) {
  const m = loadModel();
  const pm = m.pm?.[market];
  if (pm == null) return null;
  const band = oddsBand(odds);
  const pb = m.band?.[`${market}|${confBucket(confidence)}|${band}`] ?? pm;
  const lname = foldName(league);
  const keyed = m.league?.[`${foldName(country)}|${lname}#${market}`];
  const only = m.leagueOnly?.[`${lname}#${market}`];
  const hit = keyed || only || null;
  const pl = hit ? hit[0] : pm;
  const p = sigmoid(logit(pb) + logit(pl) - logit(pm));
  const roi = m.bro?.[`${market}|${band}`] ?? 0;
  return { p: Math.round(p * 10000) / 10000, roi, sample: hit ? hit[1] : 0, level: keyed ? 'league' : only ? 'league-name' : 'market' };
}
