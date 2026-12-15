import test from 'node:test';
import assert from 'node:assert/strict';
import { ntTableBoost, ntTableRuleDrop, ntTableRulesActive, ntTableUsable } from './ntRules.mjs';
import { gradeMarket } from './ntTableReport.mjs';

const KICK = Date.parse('2026-12-15T18:00:00Z');
const pos = (o) => ({ status: 'ok', tableN: 20, tableName: 'League 26/27', hpos: 3, apos: 18, hposS: 4, aposS: 17, ...o });

test('table rules only on 15 Dec 2026 GMT', () => {
  assert.equal(ntTableRulesActive(KICK), true);
  assert.equal(ntTableRulesActive(Date.parse('2026-12-16T00:10:00Z')), false);
  assert.equal(ntTableRulesActive(Date.parse('2026-12-14T20:00:00Z')), false);
});

test('no usable table or cup: left as is', () => {
  assert.equal(ntTableUsable({ status: 'no-table' }, 'League'), null);
  assert.equal(ntTableUsable(pos({ status: 'early' }), 'League'), null);
  assert.equal(ntTableUsable(pos(), 'FA Cup'), null);
  assert.equal(ntTableRuleDrop({ market: 'home', pos: pos({ status: 'no-table', hposS: 10, aposS: 2 }), league: 'League', kickMs: KICK }), null);
  assert.equal(ntTableRuleDrop({ market: 'home', pos: pos({ hposS: 10, aposS: 2 }), league: 'Copa del Rey', kickMs: KICK }), null);
});

test('rule 1: home tip needs home team higher on the home table', () => {
  assert.equal(ntTableRuleDrop({ market: 'home', pos: pos({ hposS: 3, aposS: 9 }), league: 'L', kickMs: KICK }), null);
  assert.equal(ntTableRuleDrop({ market: 'home', pos: pos({ hposS: 9, aposS: 9 }), league: 'L', kickMs: KICK })?.rule, 'T1');
  assert.equal(ntTableRuleDrop({ market: 'home', pos: pos({ hposS: 12, aposS: 3 }), league: 'L', kickMs: KICK })?.rule, 'T1');
  assert.equal(ntTableRuleDrop({ market: 'away', pos: pos({ hposS: 12, aposS: 3 }), league: 'L', kickMs: KICK }), null);
  assert.equal(ntTableRuleDrop({ market: 'home', pos: pos({ hposS: 12, aposS: 3 }), league: 'L', kickMs: Date.parse('2026-12-16T18:00:00Z') }), null);
});

test('rule 2: boost for home top-5 v bottom-3 on the overall table', () => {
  assert.equal(ntTableBoost({ market: 'home', pos: pos({ hpos: 3, apos: 18 }), league: 'L', kickMs: KICK }), 0.015);
  assert.equal(ntTableBoost({ market: 'home', pos: pos({ hpos: 3, apos: 12 }), league: 'L', kickMs: KICK }), 0);
  assert.equal(ntTableBoost({ market: 'away', pos: pos({ hpos: 3, apos: 18 }), league: 'L', kickMs: KICK }), 0);
});

test('rule 3: under 3.5 top-5 v bottom-3 on split tables needs 80% and 8.0', () => {
  const p = pos({ hposS: 2, aposS: 19 });
  assert.equal(ntTableRuleDrop({ market: 'under35', pos: p, league: 'L', expected: 0.85, confidence: 8.5, kickMs: KICK }), null);
  assert.equal(ntTableRuleDrop({ market: 'under35', pos: p, league: 'L', expected: 0.75, confidence: 9, kickMs: KICK })?.rule, 'T3');
  assert.equal(ntTableRuleDrop({ market: 'under35', pos: p, league: 'L', expected: 0.85, confidence: 7, kickMs: KICK })?.rule, 'T3');
  assert.equal(ntTableRuleDrop({ market: 'under35', pos: pos({ hposS: 2, aposS: 9 }), league: 'L', expected: 0.7, confidence: 5, kickMs: KICK }), null);
});

test('rule 4: 1X/X2 tipped lower-mid v lower-mid or bottom-3 needs 80% and 8.0', () => {
  // n=20: lower-mid is the lower half of places 6..15 -> 11..15; bot3 = 18..20
  const x2 = pos({ apos: 12, hpos: 19 });
  assert.equal(ntTableRuleDrop({ market: 'dc-x2', pos: x2, league: 'L', expected: 0.7, confidence: 9, kickMs: KICK })?.rule, 'T4');
  assert.equal(ntTableRuleDrop({ market: 'dc-x2', pos: x2, league: 'L', expected: 0.82, confidence: 8, kickMs: KICK }), null);
  const x1 = pos({ hpos: 12, apos: 13 });
  assert.equal(ntTableRuleDrop({ market: 'dc-1x', pos: x1, league: 'L', expected: 0.82, confidence: 7.5, kickMs: KICK })?.rule, 'T4');
  assert.equal(ntTableRuleDrop({ market: 'dc-1x', pos: pos({ hpos: 3, apos: 19 }), league: 'L', expected: 0.6, confidence: 5, kickMs: KICK }), null);
});

test('gradeMarket', () => {
  assert.equal(gradeMarket('home', 2, 1), 'won');
  assert.equal(gradeMarket('dc-x2', 1, 1), 'won');
  assert.equal(gradeMarket('under35', 2, 1), 'won');
  assert.equal(gradeMarket('over25', 1, 1), 'bust');
});

test('re-book strips a stored leg that has kickMs but no kickoff string', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'ntleg-'));
  mkdirSync(join(dir, 'learn'), { recursive: true });
  writeFileSync(join(dir, 'learn', 'nt-table-positions.jsonl'), JSON.stringify({ eventId: 'sr:match:1', status: 'ok', tableN: 22, hpos: 15, apos: 11, hposS: 14, aposS: 3, cup: false }) + '\n');
  const prev = process.env.ENGINE_DATA_DIR;
  process.env.ENGINE_DATA_DIR = dir;
  try {
    const { ntLegRuleReason } = await import('./extraStrategies.mjs');
    const leg = { eventId: 'sr:match:1', home: 'Cray Wanderers', away: 'Leatherhead FC', market: 'home', odds: 1.51, confidence: 0.62, league: 'Isthmian League, Pr. Div', kickMs: KICK };
    assert.match(ntLegRuleReason(leg), /table rule 15 Dec \(1\)/);
    assert.equal(ntLegRuleReason({ ...leg, kickMs: Date.parse('2026-12-16T18:00:00Z') }), '');
  } finally {
    if (prev === undefined) delete process.env.ENGINE_DATA_DIR; else process.env.ENGINE_DATA_DIR = prev;
  }
});
