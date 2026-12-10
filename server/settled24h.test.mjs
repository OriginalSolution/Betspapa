import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createResults } from './results.mjs';

test('settled in 24 h and last settled time come from the saved picks, so a restart keeps them', () => {
  const now = Date.parse('2026-12-10T10:00:00.000Z');
  const dir = mkdtempSync(join(tmpdir(), 'settled24h-'));
  mkdirSync(join(dir, 'results'), { recursive: true });
  const pick = (key, status, settledAt) => ({
    key, eventId: `sr:match:${key}`, market: 'over15', kickoff: '2026-12-09T15:00:00.000Z', day: '2026-12-09',
    home: 'A', away: 'B', status, settledAt,
  });
  const picks = {
    1: pick('1', 'won', '2026-12-10T09:35:57.000Z'),
    2: pick('2', 'lost', '2026-12-09T12:00:00.000Z'),
    3: pick('3', 'void', '2026-12-08T09:00:00.000Z'),
    4: pick('4', 'open', null),
  };
  writeFileSync(join(dir, 'results', 'record.json'), JSON.stringify({ version: 1, since: "2026-12-01T00:00:00.000Z", picks, codes: {} }));
  // A fresh store, as after a redeploy: nothing has been graded in this process yet.
  const store = createResults({ dir, now: () => now, log: { log() {}, error() {} } });
  const health = store.health();
  assert.equal(health.settled24h, 2);
  assert.equal(health.lastSettledAt, '2026-12-10T09:35:57.000Z');
});
