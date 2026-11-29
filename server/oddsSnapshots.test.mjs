import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { maybeSaveOddsSnapshot, snapshotFromEvents, loadDaySnapshots } from './oddsSnapshots.mjs';

test('records a morning odds snapshot once per tag, and skips a second write', () => {
  const dir = mkdtempSync(join(tmpdir(), 'odds-snap-'));
  const events = [{ eventId: 'sr:match:1', home: 'A', away: 'B', kickoff: '2026-11-29T15:00:00.000Z', odds: { 'over-15': 1.25, home: 1.8 } }];
  const morning = Date.parse('2026-11-29T08:10:00.000Z');
  const first = maybeSaveOddsSnapshot(dir, events, morning);
  assert.equal(first.saved, true);
  assert.equal(first.count, 1);
  const second = maybeSaveOddsSnapshot(dir, events, Date.parse('2026-11-29T09:00:00.000Z'));
  assert.equal(second.saved, false);
  const snaps = loadDaySnapshots(dir, '2026-11-29');
  assert.equal(snaps.length, 1);
  assert.equal(snaps[0].events[0].odds['over-15'], 1.25);
});

test('snapshotFromEvents drops unpriced fixtures', () => {
  const body = snapshotFromEvents([
    { eventId: 'sr:match:1', odds: null },
    { eventId: 'sr:match:2', odds: { 'over-15': 1.3 } },
  ]);
  assert.equal(body.events.length, 1);
  assert.equal(body.events[0].eventId, 'sr:match:2');
});
