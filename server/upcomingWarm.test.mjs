import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'bp-warm-'));
process.env.ENGINE_DATA_DIR = dir;
const now = Date.now();
const soon = new Date(now + 2 * 3600_000).toISOString();
const longAgo = new Date(now - 5 * 3600_000).toISOString();
writeFileSync(
  join(dir, 'fixtures-catalogue.json'),
  JSON.stringify({ savedAt: now - 20 * 60_000, events: [
    { eventId: 'sr:match:1', home: 'A', away: 'B', kickoff: soon },
    { eventId: 'sr:match:2', home: 'C', away: 'D', kickoff: longAgo },
  ] }),
);
const { abandonUpcomingLoads, loadUpcomingEvents, warmStartEvents } = await import('./upcoming.mjs');

test('warm start drops fixtures that kicked off over 3 h ago', () => {
  assert.deepEqual(warmStartEvents().map((event) => event.eventId), ['sr:match:1']);
});

test('a cold public read answers from the kept catalogue while SportyBet is slow', async () => {
  let calls = 0;
  const hanging = () => {
    calls += 1;
    return new Promise(() => {});
  };
  const started = Date.now();
  const events = await loadUpcomingEvents({ warm: true, fetchImpl: hanging });
  assert.ok(Date.now() - started < 1000);
  assert.deepEqual(events.map((event) => event.eventId), ['sr:match:1']);
  assert.ok(calls >= 1, 'a fresh catalogue starts loading in the background');
  abandonUpcomingLoads();
});
