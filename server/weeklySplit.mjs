/**
 * The table-split section of the weekly review: positions as of match day for NerdyTips tips and for Betspapa's own settled legs.
 * NerdyTips tips come from learn/tmp/allMatches.xlsx (downloaded daily by refresh-index; fetched here when missing or older than 3 days) and are
 * matched to Sportradar matches (sport_matches per day: same final score, within a day, alike team names). Positions are rebuilt from the season
 * fixtures (legPositions.mjs) and cached in learn/leg-positions.jsonl. Suggestions only; no rule is touched.
 */
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { NT_MARKET, buildTableSplit } from './tableSplit.mjs';
import { asMatch, fillPositions, findSportradarMatch, positionQuality, readLegPositions, sportradarDay } from './legPositions.mjs';

const DAY = 86400000;
const XLSX_URL = 'https://nerdytips.com/public/downloads/allMatches.xlsx';

function readLines(file) {
  const rows = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line) continue;
    try { rows.push(JSON.parse(line)); } catch { /* skip a torn line */ }
  }
  return rows;
}

/** Every NerdyTips match with a score since minDate, from the xlsx (downloaded if missing/stale). Returns [] with a reason when it cannot. */
export function loadArchive({ dataDir, minDate, nowMs = Date.now(), log = () => {} }) {
  const tmp = join(dataDir, 'learn', 'tmp');
  mkdirSync(tmp, { recursive: true });
  const xlsx = join(tmp, 'allMatches.xlsx');
  const jsonl = join(tmp, 'nt-matches.jsonl');
  if (!existsSync(xlsx) || nowMs - statSync(xlsx).mtimeMs > 3 * DAY) {
    const got = spawnSync('curl', ['-sS', '-m', '300', '-A', 'Mozilla/5.0', '-o', xlsx, '-w', '%{http_code}', XLSX_URL], { encoding: 'utf8' });
    if (got.stdout.trim() !== '200' && !existsSync(xlsx)) return { rows: [], reason: 'download failed (' + (got.stdout.trim() || got.stderr.trim()) + ')' };
    log('archive downloaded: ' + got.stdout.trim());
  }
  if (!existsSync(jsonl) || statSync(jsonl).mtimeMs < statSync(xlsx).mtimeMs) {
    const script = new URL('../scripts/learn/nt_xlsx_matches.py', import.meta.url).pathname;
    const conv = spawnSync('python3', [script, xlsx, jsonl, minDate], { encoding: 'utf8', maxBuffer: 1 << 26 });
    if (conv.status !== 0) return { rows: [], reason: 'conversion failed: ' + String(conv.stderr).slice(-200) };
    log('archive converted: ' + conv.stdout.trim() + ' matches');
  }
  return { rows: readLines(jsonl), reason: '' };
}

export async function tableSplitSection({ dataDir, rows, today, days = 7, socks = '', log = () => {}, ledgerDays = 30, ntDays = 90, windows = [14, 30, 90], fill = true }) {
  const dayFrom = (n) => new Date(Date.parse(today + 'T00:00:00Z') - n * DAY).toISOString().slice(0, 10);
  const legs = rows.filter((r) => r.type === 'leg' && (r.outcome === 'won' || r.outcome === 'bust') && r.day >= dayFrom(ledgerDays));
  // NerdyTips tips in the window: supported market, price 1.20+, settled
  const loaded = loadArchive({ dataDir, minDate: dayFrom(ntDays + 5), log });
  const tips = loaded.rows.filter((r) => r.d >= dayFrom(ntDays) && r.d < today && r.won != null && NT_MARKET[r.tip] && (Number(r.odds) || 0) >= 1.2);
  const dayLists = new Map();
  const wantDays = new Set();
  for (const t of tips) for (const k of [-1, 0, 1]) wantDays.add(new Date(Date.parse(t.d + 'T00:00:00Z') + k * DAY).toISOString().slice(0, 10));
  const dayArr = [...wantDays].sort();
  let cursor = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (cursor < dayArr.length) {
      const day = dayArr[cursor]; cursor += 1;
      const list = await sportradarDay(dataDir, day, { socks, todayStr: today });
      if (list) dayLists.set(day, list);
    }
  }));
  log('sport_matches days loaded: ' + dayLists.size + '/' + dayArr.length);
  const matched = [];
  const items = new Map();
  for (const t of tips) {
    const d = findSportradarMatch(t, dayLists);
    if (!d) continue;
    const eventId = 'sr:match:' + d.id;
    matched.push({ tip: t, eventId });
    if (!items.has(eventId)) items.set(eventId, { eventId, match: asMatch(d) });
  }
  for (const l of legs) if (!items.has(l.eventId)) items.set(l.eventId, { eventId: l.eventId });
  let fillSummary = null;
  if (fill) fillSummary = await fillPositions({ dataDir, items: [...items.values()], socks, log });
  const positions = readLegPositions(dataDir);
  const archive = [];
  const counts = { ok: 0, early: 0, unverified: 0, noTable: 0, missing: 0 };
  for (const { tip, eventId } of matched) {
    const p = positions.get(eventId);
    if (!p || p.status === 'error') { counts.missing += 1; continue; }
    if (p.status === 'ok') counts.ok += 1; else if (p.status === 'early') counts.early += 1; else if (p.status === 'unverified') counts.unverified += 1; else counts.noTable += 1;
    if (p.status !== 'ok') continue;
    archive.push({ ...tip, hpos: p.hpos, apos: p.apos, hposS: p.hposS, aposS: p.aposS, n: p.tableN });
  }
  const seasonRows = [...positions.values()].filter((p) => items.has(p.eventId));
  const section = buildTableSplit({
    ledgerLegs: legs, positions, archive, today, days, windows,
    archiveStats: { days: ntDays, tips: tips.length, matched: matched.length, matchRate: tips.length ? matched.length / tips.length : null, unmatched: tips.length - matched.length, positioned: counts.ok, early: counts.early, unverified: counts.unverified, noTable: counts.noTable + counts.missing },
    positionStats: { ...positionQuality(seasonRows), fill: fillSummary },
  });
  if (!loaded.rows.length) section.suggestions.unshift('The NerdyTips archive was not available (' + loaded.reason + '), so only Betspapa\'s own legs are in this section.');
  return section;
}
