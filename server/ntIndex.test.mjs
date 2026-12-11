import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addTips, loadBase, modelFromCounts, refreshIndex, tipRecord } from './ntIndex.mjs';
import { scoreTip, setScoreModel } from './ntScore.mjs';

const bundled = JSON.parse(readFileSync(new URL('./models/ntScoreModel.json', import.meta.url), 'utf8'));

test('the base counts reproduce the frozen model with the same shrinkage', () => {
  const model = modelFromCounts(loadBase());
  for (const section of ['pm', 'band', 'bro']) {
    for (const [key, value] of Object.entries(bundled[section])) assert.ok(Math.abs(value - model[section][key]) < 2.5e-4, `${section} ${key}`);
  }
  for (const section of ['league', 'leagueOnly']) {
    assert.equal(Object.keys(model[section]).length, Object.keys(bundled[section]).length);
    for (const [key, [rate, n]] of Object.entries(bundled[section])) {
      assert.ok(Math.abs(rate - model[section][key][0]) < 2.5e-4, key);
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
