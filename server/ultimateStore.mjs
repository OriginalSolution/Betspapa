/**
 * Ultimate files under $ENGINE_DATA_DIR/ultimate/ (the persistent disk on Render):
 *   pool-YYYY-MM-DD.json  the parsed pool as received (last 14 days kept)
 *   hits.json             settled Ultimate legs, one per day+match+market (last 60 days), for the weekly cut
 *   cuts.json             this week's bucket cut
 *   status.json           last booking result per day and a short event log (last 200 lines)
 * Every write is temp-file + rename (safeWrite). Files are small; nothing is held in memory between calls
 * except the parsed JSON of one file at a time.
 */
import { readdirSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { safeWriteFile } from './safeWrite.mjs';
import { computeCuts, mondayOf } from './ultimate.mjs';

const POOL_KEEP_DAYS = 14;
const HIT_KEEP_DAYS = 60;
const LOG_KEEP = 200;

function readJsonFile(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export function createUltimateStore(baseDir, { now = () => Date.now(), log = console } = {}) {
  const dir = join(baseDir, 'ultimate');
  const poolFile = (day) => join(dir, `pool-${day}.json`);
  const hitsFile = join(dir, 'hits.json');
  const cutsFile = join(dir, 'cuts.json');
  const statusFile = join(dir, 'status.json');

  function write(file, value) {
    try {
      safeWriteFile(file, JSON.stringify(value));
      return true;
    } catch (error) {
      log.error?.(`[ultimate] could not write ${file}: ${error instanceof Error ? error.message : error}`);
      return false;
    }
  }

  function prunePools() {
    let names = [];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    const oldest = new Date(now() - POOL_KEEP_DAYS * 86400000).toISOString().slice(0, 10);
    for (const name of names) {
      const day = name.match(/^pool-(\d{4}-\d{2}-\d{2})\.json$/)?.[1];
      if (day && day < oldest) {
        try { unlinkSync(join(dir, name)); } catch { /* already gone */ }
      }
    }
  }

  function savePool(parsed) {
    const row = { ...parsed, receivedAt: new Date(now()).toISOString() };
    const ok = write(poolFile(parsed.meta.date), row);
    prunePools();
    return ok ? row : null;
  }

  function readPool(day) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day || ''))) return null;
    const row = readJsonFile(poolFile(day), null);
    return row?.meta && Array.isArray(row.legs) ? row : null;
  }

  function hasPool(day) {
    return Boolean(readPool(day));
  }

  function deletePool(day) {
    try {
      unlinkSync(poolFile(day));
      return true;
    } catch {
      return false;
    }
  }

  function readStatus() {
    const row = readJsonFile(statusFile, null);
    return row && typeof row === 'object' ? { days: row.days || {}, log: Array.isArray(row.log) ? row.log : [] } : { days: {}, log: [] };
  }

  function note(line) {
    const status = readStatus();
    status.log = [`${new Date(now()).toISOString()} ${line}`, ...status.log].slice(0, LOG_KEEP);
    write(statusFile, status);
    log.error?.(`[codes] ultimate: ${line}`);
  }

  function setDay(day, patch) {
    const status = readStatus();
    status.days[day] = { ...(status.days[day] || {}), ...patch, at: new Date(now()).toISOString() };
    const keys = Object.keys(status.days).sort();
    while (keys.length > POOL_KEEP_DAYS) delete status.days[keys.shift()];
    write(statusFile, status);
    return status.days[day];
  }

  function dayStatus(day) {
    return readStatus().days[day] || null;
  }

  /** Merge settled legs ({ key, day, market, league, status }); returns how many were new or changed. */
  function addHits(rows) {
    const hits = readJsonFile(hitsFile, {}) || {};
    let changed = 0;
    for (const row of rows || []) {
      if (!row?.key || (row.status !== 'won' && row.status !== 'lost' && row.status !== 'void')) continue;
      const prior = hits[row.key];
      if (prior && prior.s === row.status) continue;
      hits[row.key] = { d: row.day, m: row.market, l: row.league, s: row.status };
      changed += 1;
    }
    if (!changed) return 0;
    const oldest = new Date(now() - HIT_KEEP_DAYS * 86400000).toISOString().slice(0, 10);
    for (const [key, row] of Object.entries(hits)) if (!row?.d || row.d < oldest) delete hits[key];
    write(hitsFile, hits);
    return changed;
  }

  function hits() {
    const raw = readJsonFile(hitsFile, {}) || {};
    return Object.values(raw).map((row) => ({ day: row.d, market: row.m, league: row.l, status: row.s }));
  }

  /** This week's cut; computed (and logged) once per Monday-to-Sunday week. */
  function cuts() {
    const week = mondayOf(now());
    const saved = readJsonFile(cutsFile, null);
    if (saved?.week === week) return saved;
    const next = computeCuts(hits(), { now: now() });
    next.computedAt = new Date(now()).toISOString();
    write(cutsFile, next);
    const m = Object.entries(next.markets).map(([key, row]) => `${key} ${Math.round(row.rate * 100)}% of ${row.n}`);
    const l = Object.entries(next.leagues).map(([key, row]) => `${key} ${Math.round(row.rate * 100)}% of ${row.n}`);
    note(`weekly bucket cut for week of ${week} (settled legs ${next.from} to ${next.to}): markets cut [${m.join(', ') || 'none'}], leagues cut [${l.join(', ') || 'none'}]`);
    return next;
  }

  return { dir, savePool, readPool, hasPool, deletePool, note, setDay, dayStatus, readStatus, addHits, hits, cuts };
}
