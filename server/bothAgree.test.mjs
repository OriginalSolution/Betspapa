import assert from 'node:assert/strict';
import test from 'node:test';
import { agreeFixture, buildAgreeBoard, cachedBothAgree, clearAgreeCache, competitorUid, selectFixtures } from './bothAgree.mjs';

const now = Date.parse('2026-11-28T00:00:00.000Z');

function event(id, homeId, awayId, kickoff) {
  return {
    eventId: id,
    home: 'Home',
    away: 'Away',
    homeId,
    awayId,
    kickoff,
    tournament: 'League One',
    league: 'League One',
    country: 'England',
  };
}

function side(name, markets) {
  return { name, n: 10, markets };
}

test('competitor ids are the sportradar number and placeholders are skipped', () => {
  assert.equal(competitorUid('sr:competitor:43734'), '43734');
  assert.equal(competitorUid('2504'), '2504');
  assert.equal(competitorUid('sr:team:1'), '');
  const events = [
    event('sr:match:1', 'sr:competitor:1', 'sr:competitor:2', '2026-11-28T10:00:00.000Z'),
    event('sr:match:2', '', 'sr:competitor:2', '2026-11-28T11:00:00.000Z'),
    event('sr:match:3', 'sr:competitor:3', 'sr:competitor:4', '2026-11-26T10:00:00.000Z'),
    event('sr:match:4', 'sr:competitor:5', 'sr:competitor:6', '2026-11-30T12:00:00.000Z'),
  ];
  assert.deepEqual(selectFixtures(events, now).map((row) => row.eventId), ['sr:match:1']);
});

test('a fixture is listed from real last-10 samples and a short sample does not agree', () => {
  const home = side('Freiburg', [
    { id: 'over15', label: 'Over 1.5', hit: 10, n: 10 },
    { id: 'team15', label: 'Team over 1.5', hit: 9, n: 10 },
    { id: '1h15', label: '1st half over 1.5', hit: 9, n: 10 },
    { id: 's1h', label: 'Scored in 1st half', hit: 4, n: 4 },
  ]);
  const away = side('Heidenheim', [
    { id: 'over15', label: 'Over 1.5', hit: 10, n: 10 },
    { id: 'team15', label: 'Team over 1.5', hit: 8, n: 10 },
    { id: '1h15', label: '1st half over 1.5', hit: 5, n: 10 },
    { id: 's1h', label: 'Scored in 1st half', hit: 4, n: 4 },
  ]);
  const row = agreeFixture(event('sr:match:9', 'sr:competitor:9', 'sr:competitor:8', '2026-11-28T10:00:00.000Z'), home, away);
  assert.equal(row.market.id, 'over15');
  assert.equal(row.market.tier, '100');
  assert.equal(row.also.some((market) => market.id === 'team15'), false);
  const placed = agreeFixture(
    { ...event('sr:match:9', 'sr:competitor:9', 'sr:competitor:8', '2026-11-28T10:00:00.000Z'), hpos: 1, apos: 8 },
    home,
    away,
  );
  assert.equal(placed.also.find((market) => market.id === 'team15')?.label, 'Home over 1.5');
  const flipped = agreeFixture(
    { ...event('sr:match:9', 'sr:competitor:9', 'sr:competitor:8', '2026-11-28T10:00:00.000Z'), hpos: 8, apos: 1 },
    home,
    away,
  );
  assert.equal(flipped.also.find((market) => market.id === 'team15')?.label, 'Away over 1.5');
  assert.equal(row.also.some((market) => market.id === '1h15' || market.id === 's1h'), false);
  assert.equal(row.miss.id, '1h15');
  assert.equal(row.miss.away.hit, 5);
  const sides = new Map([
    ['9', home],
    ['8', away],
  ]);
  const board = buildAgreeBoard([{ ...event('sr:match:9', 'sr:competitor:9', 'sr:competitor:8', '2026-11-28T10:00:00.000Z'), hpos: 3, apos: 18, tableN: 20, tableSource: 'live' }], sides, now);
  assert.equal(board.length, 1);
  assert.equal(board[0].home, 'Freiburg');
  assert.equal(board[0].quote, null);
  const priced = agreeFixture(
    { ...event('sr:match:9', 'sr:competitor:9', 'sr:competitor:8', '2026-11-28T10:00:00.000Z'), odds: { 'over-15': 1.25, 'over-25': 1.9 } },
    home,
    away,
  );
  assert.deepEqual(priced.quote, { market: 'over15', odds: 1.25 });
  const secondHalf = agreeFixture(
    { ...event('sr:match:10', 'sr:competitor:9', 'sr:competitor:8', '2026-11-28T10:00:00.000Z'), odds: { 'sh-over-05': 1.22 } },
    side('Home', [{ id: '2h05', label: '2nd half over 0.5', hit: 10, n: 10 }]),
    side('Away', [{ id: '2h05', label: '2nd half over 0.5', hit: 9, n: 10 }]),
  );
  assert.equal(secondHalf.market.id, '2h05');
  assert.deepEqual(secondHalf.quote, { market: 'sh-over05', odds: 1.22 });
  const wide = agreeFixture(
    { ...event('sr:match:11', 'sr:competitor:9', 'sr:competitor:8', '2026-11-28T10:00:00.000Z'), odds: { 'over-15': 1.08 } },
    home,
    away,
  );
  assert.equal(wide.quote, null);
  const fallback = agreeFixture(
    { ...event('sr:match:12', 'sr:competitor:9', 'sr:competitor:8', '2026-11-28T10:00:00.000Z'), odds: { 'over-15': 1.22, 'sh-over-05': 1.19 } },
    side('Home', [
      { id: 'conceded', label: 'Conceded', hit: 10, n: 10 },
      { id: 'over15', label: 'Over 1.5', hit: 9, n: 10 },
      { id: '2h05', label: '2nd half over 0.5', hit: 8, n: 10 },
    ]),
    side('Away', [
      { id: 'conceded', label: 'Conceded', hit: 10, n: 10 },
      { id: 'over15', label: 'Over 1.5', hit: 9, n: 10 },
      { id: '2h05', label: '2nd half over 0.5', hit: 8, n: 10 },
    ]),
  );
  assert.equal(fallback.market.id, 'conceded');
  assert.deepEqual(fallback.quote, { market: 'over15', odds: 1.22 });
});

test('an expired board is served at once while a fresh one builds', async () => {
  clearAgreeCache();
  const noFetch = async () => { throw new Error('offline'); };
  const first = await cachedBothAgree({ events: [], fetchImpl: noFetch }, now);
  const stale = cachedBothAgree({ events: [], fetchImpl: noFetch }, now + 4 * 60_000);
  assert.deepEqual((await stale).fixtures.map((row) => row.id), first.fixtures.map((row) => row.id));
  await new Promise((resolve) => setTimeout(resolve, 10));
  const fresh = await cachedBothAgree({ events: [], fetchImpl: noFetch }, now + 4 * 60_000 + 1000);
  assert.equal(Array.isArray(fresh.fixtures), true);
  const tooOld = await cachedBothAgree({ events: [], fetchImpl: noFetch }, now + 60 * 60_000);
  assert.equal(Array.isArray(tooOld.fixtures), true);
  clearAgreeCache();
});

test('the standing rule leaves a top-5 clash and a missing Bundesliga table off the both-agree board', () => {
  const home = side('Freiburg', [{ id: 'over15', label: 'Over 1.5', hit: 10, n: 10 }]);
  const away = side('Heidenheim', [{ id: 'over15', label: 'Over 1.5', hit: 10, n: 10 }]);
  const sides = new Map([['9', home], ['8', away]]);
  const clash = {
    ...event('sr:match:9', 'sr:competitor:9', 'sr:competitor:8', '2026-11-28T10:00:00.000Z'),
    home: 'Freiburg',
    away: 'Heidenheim',
    tournament: 'Bundesliga',
    hpos: 2,
    apos: 4,
    tableN: 18,
  };
  const missingTop = {
    ...event('sr:match:10', 'sr:competitor:9', 'sr:competitor:8', '2026-11-28T12:00:00.000Z'),
    home: 'Freiburg',
    away: 'Heidenheim',
    tournament: 'Bundesliga',
  };
  const kept = {
    ...event('sr:match:11', 'sr:competitor:9', 'sr:competitor:8', '2026-11-28T14:00:00.000Z'),
    home: 'Freiburg',
    away: 'Heidenheim',
    tournament: '3. Liga',
    hpos: 3, apos: 18, tableN: 20,
    tableSource: 'live',
  };
  const board = buildAgreeBoard([clash, missingTop, kept], sides, now);
  assert.deepEqual(board.map((row) => row.id), ['sr:match:11']);
  assert.equal(board.standings.dropped.length, 2);
  assert.equal(board.standings.dropped[0].reason, 'top-5 v top-5');
  assert.equal(board.standings.dropped[1].reason, 'no official league table');
  assert.equal(board.standings.missing.length, 1);
});

