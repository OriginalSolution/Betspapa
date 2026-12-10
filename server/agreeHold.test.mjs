import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.AGREE_BOARD_FILE = join(tmpdir(), `agree-board-${process.pid}.json`);
const { holdBoard } = await import('./bothAgree.mjs');
const { fetchTeamLast10 } = await import('./matchInsight.mjs');

const now = Date.parse('2026-12-10T09:00:00.000Z');
const row = (id, kickoff) => ({ id, kickoff, home: `H${id}`, away: `A${id}`, market: { id: 'over15', tier: '90' }, also: [] });

test('a refused stats call is reported as a failure, not as a team with no games', async () => {
  const refused = async () => ({ ok: false, status: 403, json: async () => ({}) });
  assert.deepEqual(await fetchTeamLast10('sr:competitor:42', refused), { side: null, failed: true });
  const offline = async () => { throw new Error('offline'); };
  assert.equal((await fetchTeamLast10('42', offline)).failed, true);
  const empty = async () => ({ ok: true, json: async () => ({ doc: [{ data: { matches: [] } }] }) });
  assert.deepEqual(await fetchTeamLast10('42', empty), { side: null, failed: false });
});

test('a throttled rebuild keeps the last board, minus fixtures that kicked off', () => {
  const previous = { fixtures: [row('1', '2026-12-10T08:00:00.000Z'), row('2', '2026-12-10T12:00:00.000Z'), row('3', '2026-12-10T18:00:00.000Z')] };
  const fresh = { fixtures: [], failedSides: 120, teams: 160 };
  const held = holdBoard(fresh, previous, now);
  assert.equal(held.held, true);
  assert.deepEqual(held.fixtures.map((r) => r.id), ['2', '3']);
});

test('a healthy rebuild replaces the board, even when it is smaller', () => {
  const previous = { fixtures: [row('2', '2026-12-10T12:00:00.000Z'), row('3', '2026-12-10T18:00:00.000Z')] };
  const fresh = { fixtures: [row('4', '2026-12-10T19:00:00.000Z')], failedSides: 0, teams: 160 };
  assert.equal(holdBoard(fresh, previous, now), fresh);
  const fewFailures = { fixtures: [row('4', '2026-12-10T19:00:00.000Z')], failedSides: 3, teams: 160 };
  assert.equal(holdBoard(fewFailures, previous, now), fewFailures);
  const genuinelyEmpty = { fixtures: [], failedSides: 0, teams: 160 };
  assert.equal(holdBoard(genuinelyEmpty, previous, now), genuinelyEmpty);
});
