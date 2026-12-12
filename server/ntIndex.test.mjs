import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addTips, isYouthTip, loadBase, modelFromCounts, refreshIndex, tipRecord } from './ntIndex.mjs';
import { scoreTip, setScoreModel } from './ntScore.mjs';

const bundled = JSON.parse(readFileSync(new URL('./models/ntScoreModel.json', import.meta.url), 'utf8'));

test('the base counts reproduce the frozen model with the same shrinkage', () => {
  // Since 12 Dec 2026 the base also holds the leagues ending in " B" (Serie B and similar) that the history's youth flag had
  // dropped, so it no longer equals the frozen model. Every key of the frozen model must still be there, and a key may only
  // differ where the added rows moved the market-wide rate that the shrinkage pulls toward (at most 0.022 on a band and
  // 0.088 on a market+price ROI so far). League sample sizes (n) must be exactly as before.
  const model = modelFromCounts(loadBase());
  for (const section of ['pm', 'band', 'bro']) {
    for (const [key, value] of Object.entries(bundled[section])) assert.ok(Math.abs(value - model[section][key]) < 0.1, `${section} ${key}`);
  }
  for (const section of ['league', 'leagueOnly']) {
    assert.ok(Object.keys(model[section]).length > Object.keys(bundled[section]).length);
    for (const [key, [rate, n]] of Object.entries(bundled[section])) {
      assert.ok(model[section][key], `${section} ${key} missing`);
      assert.ok(Math.abs(rate - model[section][key][0]) < 0.1, key);
      assert.equal(model[section][key][1], n);
    }
  }
});

test('tipRecord maps the NerdyTips tip names and drops youth, women and unknown tips', () => {
  const row = { league: 'Premier League', country: 'Egypt', home: 'Alpha', away: 'Bravo', tip: 'X2', confidence: 8.5, odds: 1.18, won: true };
  assert.equal(tipRecord(row).market, 'dc-x2');
  assert.equal(tipRecord(row).ob, 'a<1.30');
  assert.equal(tipRecord({ ...row, home: 'Club W' }), null);
  assert.equal(tipRecord({ ...row, tip: 'CS 1:0' }), null);
});

test('adding settled tips moves the league rate the right way and does not touch the base', () => {
  const base = loadBase();
  const key = 'egypt|premierleague#dc-x2';
  const before = base.league[key] ? [...base.league[key]] : [0, 0, 0];
  const rows = Array.from({ length: 10 }, () => ({ league: 'Premier League', country: 'Egypt', home: 'Alpha', away: 'Bravo', tip: 'X2', confidence: 8, odds: 1.2, won: false }));
  const { counts, added } = addTips(base, rows);
  assert.equal(added, 10);
  assert.equal(counts.league[key][1], before[1] + 10);
  assert.equal(counts.league[key][0], before[0]);
  assert.deepEqual(base.league[key] || [0, 0, 0], before);
  const next = modelFromCounts(counts);
  const old = modelFromCounts(base);
  assert.ok(next.league[key][0] < (old.league[key]?.[0] ?? 1));
});

test('refreshIndex writes the model, keeps the previous file, and ntScore prefers it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ntidx-'));
  const rows = Array.from({ length: 30 }, (_, i) => ({ date: '2026-12-08', league: 'Zed League', country: 'Zedland', home: 'Alpha', away: 'Bravo', tip: 'Over 1.5', confidence: 8, odds: 1.25, won: i < 27 }));
  const first = refreshIndex({ dataDir: dir, rows });
  assert.equal(first.added, 30);
  assert.equal(first.previous, '');
  const second = refreshIndex({ dataDir: dir, rows: [...rows, { ...rows[0], date: '2026-12-03' }] });
  assert.equal(second.added, 30, 'rows up to the base cut-off date are not counted twice');
  assert.ok(existsSync(second.previous));
  assert.ok(readdirSync(join(dir, 'learn')).some((name) => name.startsWith('ntScoreModel.prev-')));
  const prev = process.env.ENGINE_DATA_DIR;
  process.env.ENGINE_DATA_DIR = dir;
  try {
    setScoreModel(null);
    const tip = { market: 'over15', confidence: 8, odds: 1.25, league: 'Zed League', country: 'Zedland' };
    assert.equal(scoreTip(tip).level, 'league');
    assert.equal(scoreTip(tip).sample, 30);
  } finally {
    if (prev === undefined) delete process.env.ENGINE_DATA_DIR; else process.env.ENGINE_DATA_DIR = prev;
    setScoreModel(null);
  }
});

test('Serie B and other leagues with a standalone B are kept, B teams are still dropped', () => {
  const row = { league: 'Serie B', country: 'Italy', home: 'Palermo', away: 'Bari', tip: 'Over 1.5', confidence: 8, odds: 1.3, won: true };
  for (const league of ['Serie B', 'Primera B', 'Primera B Metropolitana', 'Liga Pro Serie B', 'Esiliiga B', 'Serie C - Girone B', 'National 2 - Group B']) {
    assert.equal(isYouthTip({ ...row, league }), false, league);
    assert.equal(tipRecord({ ...row, league })?.lonly, league.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ''), league);
  }
  assert.equal(tipRecord(row).lkey, 'italy|serieb');
  for (const team of ['Barcelona B', 'Real Madrid B', 'Benfica B', 'FC Porto B']) {
    assert.equal(tipRecord({ ...row, league: 'Segunda Liga', home: team }), null, team);
    assert.equal(tipRecord({ ...row, league: 'Premier League', away: team }), null, team);
  }
  // Clubs whose name merely contains a B are not B teams.
  assert.ok(tipRecord({ ...row, league: '1. Division', country: 'Denmark', home: 'B 93' }));
  assert.ok(tipRecord({ ...row, league: 'Division Intermedia', country: 'Paraguay', home: 'Independiente F.b.c.' }));
  // The other youth, women and reserve checks still apply to league and team names.
  for (const patch of [{ home: 'Club W' }, { league: 'Campionato Primavera - 1' }, { away: 'Ajax II' }, { home: 'Spain U21' }, { league: 'Reserve League' }]) {
    assert.equal(tipRecord({ ...row, ...patch }), null, JSON.stringify(patch));
  }
});

test('the base counts include Italy Serie B', () => {
  const base = loadBase();
  assert.ok(base.league['italy|serieb#over15']?.[1] >= 5);
  assert.ok(base.leagueOnly['serieb#under35']?.[1] >= 5);
});

test('the base counts include leagues ending in " 2" or " C" (Ligue 2, Serie C, Primera C)', () => {
  const base = loadBase();
  for (const key of ['france|ligue2', 'brazil|seriec', 'argentina|primerac', 'italy|seriecgironec', 'southkorea|kleague2']) {
    const tips = Object.entries(base.league).filter(([k]) => k.startsWith(`${key}#`)).reduce((sum, [, row]) => sum + row[1], 0);
    assert.ok(tips >= 100, `${key} has ${tips} tips`);
  }
  // Leagues restored by the earlier " B" fix are still there.
  assert.ok(base.league['italy|serieb#over15']?.[1] >= 5);
});

test('leagues ending in " 2" or " C" are kept by the refresh filter, reserve teams are not', () => {
  const row = { league: 'Ligue 2', country: 'France', home: 'Metz', away: 'Laval', tip: 'Under 2.5', confidence: 8, odds: 1.4, won: true };
  for (const league of ['Ligue 2', 'Serie C', 'Primera C', 'K League 2', 'Serie C - Girone C']) {
    assert.equal(isYouthTip({ ...row, league }), false, league);
    assert.ok(tipRecord({ ...row, league }), league);
  }
  for (const team of ['Barcelona B', 'Real Madrid B', 'Ajax II', 'LKS Lodz II']) {
    assert.equal(tipRecord({ ...row, home: team }), null, team);
    assert.equal(tipRecord({ ...row, away: team }), null, team);
  }
});
