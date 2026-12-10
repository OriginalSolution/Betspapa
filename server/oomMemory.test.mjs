import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { copyFileAtomic, sizeLine, writeJsonFile } from './jsonFile.mjs';
import { addToTotals, homeAwaySummary, mergeTotals, newTotals, summarizeTotals } from './homeAway.mjs';
import { createEngine } from './engine.mjs';
import { ARCHIVE_AFTER_DAYS, createResults, latestBookings } from './results.mjs';
import { CACHE_KEEP_MS, pruneSlipCache } from './slips.mjs';
import { memoryLine, startMemWatch } from './memWatch.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'oom-'));

test('writeJsonFile writes exactly what JSON.stringify writes, piece by piece', () => {
  const big = {};
  for (let i = 0; i < 3000; i += 1) big[`k${i}`] = { text: 'é€𝄞 "quoted" \n', n: i, nested: { a: [1, undefined, () => 1, { b: null }] }, gone: undefined };
  const value = {
    since: 'x',
    picks: big,
    list: [1, undefined, 'two', { a: undefined, b: new Date(0) }],
    skipped: undefined,
    fn: () => 1,
    empty: {},
    none: [],
    nul: null,
    num: 4.5,
  };
  const dir = tmp();
  const file = join(dir, 'a', 'x.json');
  const info = writeJsonFile(file, value);
  assert.equal(readFileSync(file, 'utf8'), JSON.stringify(value));
  assert.equal(info.bytes, Buffer.byteLength(JSON.stringify(value)));
  assert.ok(info.parts.picks > 100_000);
  assert.equal('skipped' in info.parts, false);
  assert.equal(existsSync(`${file}.tmp`), false);
  assert.match(sizeLine(info), /MB \(picks/);
  writeJsonFile(join(dir, 'arr.json'), [1, { a: 2 }]);
  assert.equal(readFileSync(join(dir, 'arr.json'), 'utf8'), '[1,{"a":2}]');
});

test('a failed write leaves the old file and no temp file', () => {
  const dir = tmp();
  const file = join(dir, 'x.json');
  writeJsonFile(file, { ok: true });
  const circular = {};
  circular.self = circular;
  assert.throws(() => writeJsonFile(file, { a: { b: { c: circular } } }));
  assert.equal(readFileSync(file, 'utf8'), '{"ok":true}');
  assert.equal(existsSync(`${file}.tmp`), false);
});

test('copyFileAtomic makes the backup with a file copy', () => {
  const dir = tmp();
  writeFileSync(join(dir, 'a.json'), '{"a":1}');
  copyFileAtomic(join(dir, 'a.json'), join(dir, 'a.json.bak'));
  assert.equal(readFileSync(join(dir, 'a.json.bak'), 'utf8'), '{"a":1}');
  assert.deepEqual(readdirSync(dir).sort(), ['a.json', 'a.json.bak']);
});

test('home and away totals add up to the same summary as one pass', () => {
  const markets = ['home', 'away', 'over15', 'btts', 'dc-1x', 'over25'];
  const picks = [];
  for (let i = 0; i < 2000; i += 1) {
    picks.push({ market: markets[i % 6], status: ['won', 'lost', 'void', 'open'][i % 4], odds: 1 + ((i * 7) % 90) / 100, rate: [0.8, 0.92, 1, null][i % 4], formFav: ['home', 'away', 'level', null][i % 4], banker: i % 11 === 0 });
  }
  const whole = homeAwaySummary(picks);
  const parts = mergeTotals(addToTotals(newTotals(), picks.slice(0, 700)), addToTotals(newTotals(), picks.slice(700)));
  const split = summarizeTotals(JSON.parse(JSON.stringify(parts)));
  assert.equal(split.picks, whole.picks);
  assert.deepEqual(split.markets.map((row) => [row.market, row.graded]), whole.markets.map((row) => [row.market, row.graded]));
  for (const key of Object.keys(whole.overall)) {
    assert.equal(split.overall[key].won, whole.overall[key].won);
    assert.equal(split.overall[key].lost, whole.overall[key].lost);
    assert.ok(Math.abs((split.overall[key].roi ?? 0) - (whole.overall[key].roi ?? 0)) < 1e-9);
  }
});

test('the booking cache drops selections nobody asked for lately and keeps the ones in use', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  const cache = {
    used: { books: {}, bookedAt: '2026-12-09T01:00:00.000Z', usedAt: now - 60_000 },
    fresh: { books: {}, bookedAt: new Date(now - 3_600_000).toISOString(), lastAttemptAt: now - 3_600_000 },
    stale: { books: {}, bookedAt: new Date(now - CACHE_KEEP_MS - 1000).toISOString(), lastAttemptAt: now - CACHE_KEEP_MS - 1000 },
    never: { books: {} },
  };
  assert.equal(pruneSlipCache(cache, now), 2);
  assert.deepEqual(Object.keys(cache).sort(), ['fresh', 'used']);
  assert.equal(pruneSlipCache(undefined, now), 0);
});

test('the engine trims a saved booking cache on load and reads the board file once', () => {
  const dir = tmp();
  const now = Date.parse('2026-12-10T12:00:00Z');
  const old = new Date(now - 5 * 86400000).toISOString();
  const today = new Date(now - 3600000).toISOString();
  const board = { updatedAt: today, events: [], legs: [], slipCache: { old: { bookedAt: old, books: {} }, today: { bookedAt: today, books: {} } } };
  writeFileSync(join(dir, 'engine-state.json'), JSON.stringify(board));
  const lines = [];
  const engine = createEngine({ dir, now: () => new Date(now), log: (level, line) => lines.push(line), snapshotToken: '' });
  assert.deepEqual(Object.keys(engine.getRaw().slipCache), ['today']);
  assert.ok(lines.some((line) => /Dropped 1 old booking-cache/.test(line)));
});

function pickRow(day, n, status = 'won', extra = {}) {
  const kickoff = `${day}T15:00:00.000Z`;
  return { key: `sr:match:${n}|over15`, eventId: `sr:match:${n}`, market: 'over15', odds: 1.3, rate: 0.9, slips: ['master'], home: 'A', away: 'B', kickoff, day, status, ft: status === 'open' ? null : '2-1', ht: null, settledAt: status === 'open' ? null : kickoff, note: null, formFav: 'home', ...extra };
}

function codeRow(day, slipId, desk, code, bookedAt, legs, extra = {}) {
  return { id: `${slipId}:${desk}:${code}`, slipId, slip: slipId, desk, code, link: null, totalOdds: 3, legs, firstKickoff: `${day}T15:00:00.000Z`, day, bookedAt, status: 'won', ...extra };
}

function seed(dir, picks, codes, archive) {
  mkdirSync(join(dir, 'results'), { recursive: true });
  writeFileSync(join(dir, 'results', 'record.json'), JSON.stringify({ since: '2026-10-01T00:00:00.000Z', picks: Object.fromEntries(picks.map((p) => [p.key, p])), codes: Object.fromEntries(codes.map((c) => [c.id, c])), ...(archive ? { archive } : {}) }));
}

const quiet = { log: () => {}, error: () => {} };
const noResolver = { resolveMany: async () => new Map() };

test('re-bookings on a finished day are merged into a count and the view is unchanged', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  const day = '2026-12-08';
  const picks = [pickRow(day, 1), pickRow(day, 2, 'lost'), pickRow('2026-12-10', 3, 'open')];
  const codes = [];
  for (let cycle = 0; cycle < 6; cycle += 1) {
    const at = `${day}T0${cycle}:00:00.000Z`;
    codes.push(codeRow(day, 'master', 'sportybet', `M${cycle}A`, at, [picks[0].key, picks[1].key]));
    codes.push(codeRow(day, 'master', 'sportybet', `M${cycle}B`, at, [picks[0].key]));
    codes.push(codeRow(day, 'trend', 'sportybet', `T${cycle}`, at, [picks[0].key]));
  }
  codes.push(codeRow('2026-12-10', 'master', 'sportybet', 'TODAY1', '2026-12-10T01:00:00.000Z', [picks[2].key], { status: 'open' }));
  codes.push(codeRow('2026-12-10', 'master', 'sportybet', 'TODAY2', '2026-12-10T02:00:00.000Z', [picks[2].key], { status: 'open' }));
  codes.push({ ...codeRow(day, 'banker:nerdytips', 'sportybet', 'BK1', `${day}T01:00:00.000Z`, [picks[0].key], { banker: true }) });
  codes.push({ ...codeRow(day, 'banker:nerdytips', 'sportybet', 'BK2', `${day}T05:00:00.000Z`, [picks[0].key], { banker: true }) });

  const dir = tmp();
  seed(dir, picks, codes);
  // What the record showed from every row, before any row was merged.
  const rows = codes.filter((code) => code.day === day && !code.banker);
  const expected = latestBookings(rows).map((row) => [row.id, row.earlierBookings || 0, row.legs.length]).sort();
  assert.deepEqual(expected.find((row) => row[0] === 'master:sportybet:M5A'), ['master:sportybet:M5A', 10, 2]);
  createResults({ dir, now: () => now, log: quiet, resolver: noResolver });
  const after = JSON.parse(readFileSync(join(dir, 'results', 'record.json'), 'utf8'));
  assert.ok(Object.keys(after.codes).length < codes.length, 'older bookings are gone from the file');
  const reopened = createResults({ dir, now: () => now, log: quiet, resolver: noResolver });
  const again = reopened.view(day);
  assert.deepEqual(again.codes.filter((code) => !code.banker).map((code) => [code.id, code.earlierBookings || 0, code.legCount]).sort(), expected);
  // A second pass over an already merged day changes nothing.
  assert.deepEqual(createResults({ dir, now: () => now, log: quiet, resolver: noResolver }).view(day).codes.map((code) => code.id), again.codes.map((code) => code.id));
  assert.equal(again.summary.picks, 2);
  const banker = again.codes.filter((code) => code.banker);
  assert.equal(banker.length, 1, 'banker rows are still shown through latestBookings, and never merged away');
  assert.equal(Object.keys(after.codes).filter((id) => id.startsWith('banker:')).length, 2);
  const today = again.days.find((row) => row.day === '2026-12-10');
  assert.equal(today.picks, 1);
  assert.equal(reopened.view('2026-12-10').codes.length, 1);
  assert.equal(Object.keys(after.codes).filter((id) => /TODAY/.test(id)).length, 2, 'today is left alone');
});

test('a day past the archive age leaves the live record and still opens, counts and sums', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  const oldDay = new Date(now - (ARCHIVE_AFTER_DAYS + 3) * 86400000).toISOString().slice(0, 10);
  const recentDay = '2026-12-09';
  const picks = [pickRow(oldDay, 1), pickRow(oldDay, 2, 'lost'), pickRow(oldDay, 3, 'void'), pickRow(recentDay, 4), pickRow(recentDay, 5, 'open')];
  const codes = [codeRow(oldDay, 'master', 'sportybet', 'OLD1', `${oldDay}T09:00:00.000Z`, [picks[0].key, picks[1].key]), codeRow(recentDay, 'master', 'sportybet', 'NEW1', `${recentDay}T09:00:00.000Z`, [picks[3].key])];
  const whole = tmp();
  seed(whole, picks, codes);
  const reference = createResults({ dir: whole, now: () => now, log: quiet, resolver: noResolver });
  // The reference view is taken after archiving, so compare against a record that never archives.
  const noArchive = tmp();
  seed(noArchive, picks, codes);
  const wide = createResults({ dir: noArchive, now: () => now - 15 * 86400000, log: quiet, resolver: noResolver });
  const expectedOld = wide.view(oldDay);
  const expectedRecent = wide.view(recentDay);

  assert.ok(existsSync(join(whole, 'results', 'archive', `${oldDay}.json`)));
  const saved = JSON.parse(readFileSync(join(whole, 'results', 'record.json'), 'utf8'));
  assert.deepEqual(Object.keys(saved.picks).sort(), [picks[3].key, picks[4].key].sort());
  assert.deepEqual(Object.keys(saved.archive), [oldDay]);

  const old = reference.view(oldDay);
  assert.deepEqual(old.picks, expectedOld.picks);
  assert.deepEqual(old.codes.map((code) => [code.id, code.legCount, code.settled, code.won, code.lostLegs, code.missedBy]), expectedOld.codes.map((code) => [code.id, code.legCount, code.settled, code.won, code.lostLegs, code.missedBy]));
  assert.deepEqual(old.summary, expectedOld.summary);
  assert.deepEqual(old.markets, expectedOld.markets);
  assert.deepEqual(old.days, expectedOld.days);
  assert.deepEqual(old.homeAway.overall, expectedOld.homeAway.overall);
  assert.equal(old.homeAway.picks, expectedOld.homeAway.picks);
  const recent = reference.view(recentDay);
  assert.deepEqual(recent.picks, expectedRecent.picks);
  assert.deepEqual(recent.homeAway.overall, expectedRecent.homeAway.overall);
  assert.deepEqual(reference.days().map((row) => row.day), [oldDay, recentDay]);

  // A restart reads the archived day from its file, with the live record untouched.
  const again = createResults({ dir: whole, now: () => now, log: quiet, resolver: noResolver });
  assert.deepEqual(again.view(oldDay).picks, expectedOld.picks);
  assert.equal(again.view(oldDay).summary.won, 1);
});

test('archived days are removed after KEEP_DAYS', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  const ancient = new Date(now - 130 * 86400000).toISOString().slice(0, 10);
  const dir = tmp();
  seed(dir, [pickRow('2026-12-09', 1)], [], { [ancient]: { row: { day: ancient, picks: 1, won: 1, lost: 0, open: 0, void: 0 }, away: newTotals() } });
  mkdirSync(join(dir, 'results', 'archive'), { recursive: true });
  writeFileSync(join(dir, 'results', 'archive', `${ancient}.json`), JSON.stringify({ day: ancient, picks: {}, codes: {} }));
  const results = createResults({ dir, now: () => now, log: quiet, resolver: noResolver });
  results.ingest({ events: [], legs: [], master: null, tiers: [], trends: [] });
  assert.equal(existsSync(join(dir, 'results', 'archive', `${ancient}.json`)), false);
  assert.deepEqual(results.days().map((row) => row.day), ['2026-12-09']);
});

test('the memory line reads like a log line', () => {
  assert.match(memoryLine({ rss: 800 * 1048576, heapUsed: 500 * 1048576, heapTotal: 600 * 1048576, external: 20 * 1048576, arrayBuffers: 5 * 1048576 }), /^\[mem\] rss 800 MB, heap 500\/600 MB/);
  const lines = [];
  const stop = startMemWatch({ log: (line) => lines.push(line), everyMs: 1_000_000 });
  stop();
  assert.equal(lines.length, 1);
});
