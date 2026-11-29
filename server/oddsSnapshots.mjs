/**
 * Morning-to-kickoff SportyBet odds snapshots for the Market movers
 * strategy. There is not yet a historical series to backtest, so this
 * only records. Keep 30 Accra days.
 */
import { mkdirSync, readdirSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { safeWriteFile } from './safeWrite.mjs';
import { accraDay } from './pastFixtures.mjs';

export const SNAPSHOT_KEEP_DAYS = 30;
export const MORNING_HOUR = 8;

function folder(dir) {
  return dir ? join(dir, 'odds-snapshots') : '';
}

export function snapshotFromEvents(events, { at = Date.now(), tag = 'tick' } = {}) {
  const rows = [];
  for (const event of events || []) {
    const odds = event?.odds;
    if (!odds || typeof odds !== 'object') continue;
    const priced = {};
    for (const [key, value] of Object.entries(odds)) {
      const number = Number(value);
      if (Number.isFinite(number) && number > 1) priced[key] = number;
    }
    if (!Object.keys(priced).length) continue;
    rows.push({
      eventId: event.eventId || '',
      home: event.home || '',
      away: event.away || '',
      kickoff: event.kickoff || '',
      odds: priced,
    });
  }
  return { at: new Date(at).toISOString(), tag, day: accraDay(at), events: rows };
}

export function maybeSaveOddsSnapshot(dir, events, now = Date.now()) {
  const root = folder(dir);
  if (!root) return null;
  const clock = typeof now === 'number' ? now : Date.parse(now);
  const day = accraDay(clock);
  const hour = new Date(clock).getUTCHours();
  const tag = hour < MORNING_HOUR ? 'pre-morning' : hour < 12 ? 'morning' : 'later';
  const file = join(root, `${day}-${tag}.json`);
  try {
    mkdirSync(root, { recursive: true });
    const existing = readFileSync(file, 'utf8');
    if (existing) return { file, saved: false, reason: 'already recorded' };
  } catch {
    /* write below */
  }
  const body = snapshotFromEvents(events, { at: clock, tag });
  if (!body.events.length) return { file, saved: false, reason: 'no priced fixtures' };
  safeWriteFile(file, JSON.stringify(body));
  pruneSnapshots(root, day);
  return { file, saved: true, tag, count: body.events.length };
}

export function pruneSnapshots(root, today, keep = SNAPSHOT_KEEP_DAYS) {
  const cutoff = accraDay(Date.parse(`${today}T12:00:00.000Z`) - keep * 86_400_000);
  try {
    for (const name of readdirSync(root)) {
      const day = name.slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}/.test(name)) continue;
      if (day < cutoff) {
        try { unlinkSync(join(root, name)); } catch { /* leftover */ }
      }
    }
  } catch {
    /* folder may not exist */
  }
}

export function loadDaySnapshots(dir, day) {
  const root = folder(dir);
  if (!root) return [];
  const rows = [];
  try {
    for (const name of readdirSync(root).filter((file) => file.startsWith(day) && file.endsWith('.json')).sort()) {
      try {
        rows.push(JSON.parse(readFileSync(join(root, name), 'utf8')));
      } catch { /* skip bad file */ }
    }
  } catch {
    return [];
  }
  return rows;
}
