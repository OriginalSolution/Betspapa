#!/usr/bin/env node
/**
 * Betspapa results learning loop CLI. Data lives in $ENGINE_DATA_DIR/learn (VPS: /opt/betspapa/data/learn).
 *   node scripts/learn.mjs capture                 log every booked code row not yet logged (the API also does this every 5 min)
 *   node scripts/learn.mjs settle [--day YYYY-MM-DD]   grade logged codes whose games are over; append to results.jsonl
 *   (settle reads Sportradar; if it answers 403 the read retries through the WARP SOCKS proxy 127.0.0.1:41080, override with LEARN_SOCKS, empty to disable)
 *   node scripts/learn.mjs refresh-index           fold newly settled NerdyTips tips into the league index (previous file kept;
 *                                                  if fewer tips than the current model, the current model stays)
 *   node scripts/learn.mjs nightly                 capture, settle, refresh-index (run ~03:00 GMT)
 *   node scripts/learn.mjs weekly [--days 7]       write learn/reviews/weekly-<date>.md and print it. Suggestions only. Includes the table-split section
 *                                                  (positions as of match day, overall and home/away tables); first run fetches Sportradar for each settled event, later runs only new ones.
 *   node scripts/learn.mjs scorecard               print the per-strategy scorecard JSON
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { DEFAULT_SOCKS, captureBooked, learnPath, readJsonl, readScorecard, reviewMarkdown, settleBooked, weeklyReview } from '../server/learnLog.mjs';
import { refreshIndexGuarded } from '../server/ntIndex.mjs';
import { tableSplitSection } from '../server/weeklySplit.mjs';
import { tableRulesOneLine, tableRulesReport } from '../server/ntTableReport.mjs';

const dataDir = process.env.ENGINE_DATA_DIR || join(process.cwd(), 'data', 'engine');
const [cmd = 'nightly', ...rest] = process.argv.slice(2);
const arg = (name, fallback = '') => { const i = rest.indexOf(`--${name}`); return i >= 0 ? rest[i + 1] : fallback; };

function capture() {
  const file = join(dataDir, 'banker', 'state.json');
  if (!existsSync(file)) { console.log(`[learn] no banker state at ${file}`); return 0; }
  const added = captureBooked({ dataDir, state: JSON.parse(readFileSync(file, 'utf8')) });
  console.log(`[learn] capture: ${added} new codes logged`);
  return added;
}

async function settle() {
  const summary = await settleBooked({ dataDir, day: arg('day'), socks: process.env.LEARN_SOCKS ?? DEFAULT_SOCKS });
  // 15 Dec 2026 table-position rules: note how the legs they dropped or boosted did (report only).
  let note = '';
  try {
    if (existsSync(join(dataDir, 'learn', 'nt-table-rules-decisions.jsonl'))) note = ' | ' + tableRulesOneLine(await tableRulesReport({ dataDir, socks: process.env.LEARN_SOCKS ?? DEFAULT_SOCKS }));
  } catch (error) {
    note = ' | table rules 15 Dec report failed: ' + String(error?.message || error).slice(0, 120);
  }
  console.log(`[learn] settle: ${JSON.stringify(summary)}${note}`);
}

function refresh() {
  const tmp = join(dataDir, 'learn', 'tmp');
  mkdirSync(tmp, { recursive: true });
  const xlsx = join(tmp, 'allMatches.xlsx');
  const jsonl = join(tmp, 'tips.jsonl');
  const get = spawnSync('curl', ['-sS', '-m', '300', '-A', 'Mozilla/5.0', '-o', xlsx, '-w', '%{http_code}', 'https://nerdytips.com/public/downloads/allMatches.xlsx'], { encoding: 'utf8' });
  if (get.stdout.trim() !== '200') { console.log(`[learn] refresh-index: download failed (${get.stdout.trim() || get.stderr.trim()}); index unchanged`); return; }
  const here = new URL('./learn/nt_xlsx_to_jsonl.py', import.meta.url).pathname;
  const conv = spawnSync('python3', [here, xlsx, jsonl, '2026-12-04'], { encoding: 'utf8' });
  if (conv.status !== 0) { console.log(`[learn] refresh-index: conversion failed: ${conv.stderr.trim().slice(-200)}; index unchanged`); return; }
  const rows = readFileSync(jsonl, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  if (rows.length < 50) { console.log(`[learn] refresh-index: only ${rows.length} new tips, index unchanged`); return; }
  const out = refreshIndexGuarded({ dataDir, rows });
  if (out.kept) { console.log(`[learn] refresh-index: kept previous model (this run folded in ${out.added} tips, the current model has ${out.prevAdded}); index unchanged`); return; }
  console.log(`[learn] refresh-index: ${out.added} settled tips folded in, ${out.leagues} leagues; model ${out.file}; previous ${out.previous || '(bundled model)'}`);
}

async function weekly() {
  const days = Number(arg('days', '7')) || 7;
  const rows = readJsonl(learnPath(dataDir, 'results.jsonl'));
  const review = weeklyReview(rows, { days });
  // Table-split section (positions as of match day, overall and home/away tables). A failure here must not lose the rest of the review.
  try {
    review.tableSplit = await tableSplitSection({ dataDir, rows, today: review.today, days, socks: process.env.LEARN_SOCKS ?? DEFAULT_SOCKS, log: (text) => console.error('[learn] ' + text), fill: arg('skip-fill') !== '1' });
    review.suggestions.push(...review.tableSplit.suggestions.filter((s) => !/^No band or split/.test(s)).slice(0, 5).map((s) => '(table positions) ' + s));
  } catch (error) {
    review.tableSplit = null;
    review.tableSplitError = String(error?.stack || error).slice(0, 400);
    console.error('[learn] table-split section failed: ' + review.tableSplitError);
  }
  const dir = join(dataDir, 'learn', 'reviews');
  mkdirSync(dir, { recursive: true });
  const text = reviewMarkdown(review);
  writeFileSync(join(dir, 'weekly-' + review.today + '.md'), text);
  writeFileSync(join(dir, 'weekly-' + review.today + '.json'), JSON.stringify(review, null, 1));
  console.log(text);
}

if (cmd === 'capture') capture();
else if (cmd === 'settle') { capture(); await settle(); }
else if (cmd === 'refresh-index') refresh();
else if (cmd === 'nightly') { capture(); await settle(); refresh(); }
else if (cmd === 'weekly') await weekly();
else if (cmd === 'scorecard') console.log(JSON.stringify(readScorecard(dataDir), null, 1));
else { console.error(`unknown command ${cmd}`); process.exit(2); }
