/**
 * One-off repairs applied when the record loads. Both are idempotent.
 *
 * 1. Form favourite backfill. Picks recorded before 28 Nov 2026 have no
 *    `formFav`. The values in homeaway/formFavBackfill.json were computed from the
 *    Sportradar last-50 feed for each team, using only games before kick-off,
 *    with the same rule as homeAway.formFavourite.
 * 2. 2UP / 1UP legs that lost on the old rule but were full-time wins. The
 *    desk settles those as won (the share readback agreed on every case seen).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
let backfill = null;

function loadBackfill() {
  if (backfill) return backfill;
  try {
    backfill = JSON.parse(readFileSync(join(HERE, 'homeaway', 'formFavBackfill.json'), 'utf8')).events || {};
  } catch {
    backfill = {};
  }
  return backfill;
}

export function applyFormFavBackfill(record, table = loadBackfill()) {
  let filled = 0;
  for (const pick of Object.values(record?.picks || {})) {
    if (pick.formFav) continue;
    const fav = table[String(pick.eventId)];
    if (fav === 'home' || fav === 'away' || fav === 'level' || fav === 'unknown') {
      pick.formFav = fav;
      filled += 1;
    }
  }
  return filled;
}

function teamWon(market, ft) {
  const found = String(ft || '').match(/^(\d+)-(\d+)$/);
  if (!found) return false;
  const home = Number(found[1]);
  const away = Number(found[2]);
  return String(market).endsWith('away') ? away > home : home > away;
}

function codeState(record, code) {
  const states = (code.legs || []).map((key) => record.picks[key]?.status || 'open');
  if (!states.length || states.includes('open')) return 'open';
  if (states.includes('lost')) return 'lost';
  if (states.every((state) => state === 'void')) return 'void';
  return 'won';
}

export function regradeUpLegs(record) {
  const changed = new Set();
  for (const pick of Object.values(record?.picks || {})) {
    if (!pick.banker || pick.status !== 'lost') continue;
    if (!/^(2up|1up)-(home|away)$/.test(String(pick.market))) continue;
    if (!teamWon(pick.market, pick.ft)) continue;
    pick.status = 'won';
    pick.regradedAt = pick.regradedAt || new Date().toISOString();
    if (pick.mismatch && pick.bookResult === 'won') {
      pick.mismatch = false;
      pick.note = null;
    }
    changed.add(pick.key);
  }
  if (!changed.size) return 0;
  for (const code of Object.values(record.codes || {})) {
    if (!(code.legs || []).some((key) => changed.has(key))) continue;
    code.status = codeState(record, code);
  }
  return changed.size;
}
