import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
process.env.AGREE_BOARD_FILE = join(tmpdir(), `agree-board-${process.pid}.json`);
const { holdBoard, filterAgreeBoard, cachedBothAgree, clearAgreeCache } = await import('./bothAgree.mjs');
const { fetchTeamLast10 } = await import('./matchInsight.mjs');

const now = Date.parse('2026-12-10T09:00:00.000Z');
const row = (id, kickoff, patch = {}) => ({
  id,
  kickoff,
  home: `H${id}`,
  away: `A${id}`,
  country: 'England',
  league: 'League One',
  competition: 'League One',
  hpos: 3,
  apos: 18,
  tableN: 20,
  tableSource: 'live',
  market: { id: 'over15', tier: '90' },
  also: [],
  ...patch,
});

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
  assert.deepEqual(holdBoard(fresh, previous, now).fixtures.map((item) => item.id), ['4']);
  const fewFailures = { fixtures: [row('4', '2026-12-10T19:00:00.000Z')], failedSides: 3, teams: 160 };
  assert.deepEqual(holdBoard(fewFailures, previous, now).fixtures.map((item) => item.id), ['4']);
  const genuinelyEmpty = { fixtures: [], failedSides: 0, teams: 160 };
  assert.deepEqual(holdBoard(genuinelyEmpty, previous, now).fixtures, []);
});

test('a cached fallback board drops pedigree, country, odds, and DC 12 breaches', () => {
  const cached = {
    fixtures: [
      row('sr:match:1', '2026-12-10T12:00:00.000Z'),
      row('sr:match:2', '2026-12-10T13:00:00.000Z', { hpos: 8, apos: 12 }),
      row('sr:match:3', '2026-12-10T14:00:00.000Z', { market: { id: 'home', tier: '90' }, quote: { market: 'home', odds: 1.3 }, apos: 10 }),
      row('sr:match:4', '2026-12-10T15:00:00.000Z', { country: 'Vietnam', league: 'V League', competition: 'V League' }),
      row('sr:match:5', '2026-12-10T16:00:00.000Z', { quote: { market: 'over15', odds: 1.51 } }),
      row('sr:match:6', '2026-12-10T17:00:00.000Z', { quote: { market: 'dc-12', odds: 1.22 } }),
      row('sr:match:7', '2026-12-10T08:00:00.000Z'),
    ],
  };
  const filtered = filterAgreeBoard(cached, { now });
  assert.deepEqual(filtered.fixtures.map((item) => item.id), ['sr:match:1', 'sr:match:5', 'sr:match:6']);
  assert.equal(filtered.fixtures[1].quote, null);
  assert.equal(filtered.fixtures[2].quote, null);

  const previous = cached;
  const fresh = { fixtures: [], failedSides: 160, teams: 160 };
  const held = holdBoard(fresh, previous, now);
  assert.equal(held.held, true);
  assert.deepEqual(held.fixtures.map((item) => item.id), ['sr:match:1', 'sr:match:5', 'sr:match:6']);
});

test('a pre-deploy agree-board.json is filtered when the stats feed refuses every team', async () => {
  clearAgreeCache();
  const saved = {
    fixtures: [
      row('sr:match:11', '2026-12-10T12:00:00.000Z', { homeId: 'sr:competitor:11', awayId: 'sr:competitor:12' }),
      row('sr:match:12', '2026-12-10T13:00:00.000Z', { homeId: 'sr:competitor:13', awayId: 'sr:competitor:14', hpos: 8, apos: 12 }),
      row('sr:match:13', '2026-12-10T14:00:00.000Z', {
        homeId: 'sr:competitor:15',
        awayId: 'sr:competitor:16',
        country: 'Greece',
        league: 'Super League',
        competition: 'Super League',
        home: 'Olympiacos',
        away: 'PAOK',
      }),
    ],
  };
  writeFileSync(process.env.AGREE_BOARD_FILE, JSON.stringify(saved));
  const events = saved.fixtures.map((fixture, index) => ({
    eventId: fixture.id,
    home: fixture.home,
    away: fixture.away,
    homeId: fixture.homeId,
    awayId: fixture.awayId,
    kickoff: fixture.kickoff,
    tournament: fixture.competition,
    league: fixture.league,
    country: fixture.country,
    hpos: fixture.hpos,
    apos: fixture.apos,
    tableN: fixture.tableN,
    tableSource: 'live',
    odds: { 'over-15': 1.25 },
    n: index,
  }));
  const refused = async () => ({ ok: false, status: 403, json: async () => ({}) });
  const body = await cachedBothAgree({ events, fetchImpl: refused }, now);
  assert.equal(body.held, true);
  assert.deepEqual(body.fixtures.map((item) => item.id), ['sr:match:11']);
  clearAgreeCache();
});
