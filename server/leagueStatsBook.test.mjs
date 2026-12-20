import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBanker } from './banker.mjs';
import { collectMatches } from './leagueStats.mjs';
import { hasDuplicateEvents } from './packSlips.mjs';
import { rulesFor, STRATEGIES } from './bankerConfig.mjs';

const START = Date.parse('2026-09-01T15:00:00.000Z');
const DAY = 86_400_000;
const now = Date.parse('2026-11-29T06:00:00.000Z');

function finished({ id, day, hs, as, homeId, awayId, tournament = 'Ligue 2', country = 'France' }) {
  const kickMs = START + day * DAY;
  return {
    eventId: `sr:match:${id}`,
    kickoff: new Date(kickMs).toISOString(),
    status: 'finished',
    home: 'H',
    away: 'A',
    homeId,
    awayId,
    homeScore: hs,
    awayScore: as,
    tournament,
    country,
  };
}

function history() {
  const rows = [];
  for (let i = 0; i < 36; i += 1) {
    rows.push(finished({
      id: 1000 + i,
      day: i,
      hs: 2,
      as: 1,
      homeId: `sr:competitor:${300 + (i % 10)}`,
      awayId: `sr:competitor:${400 + (i % 10)}`,
    }));
  }
  return collectMatches({ events: rows, now });
}

function fixture(index, odds = { 'over-15': 1.22 }) {
  return {
    eventId: `sr:match:${8000 + index}`,
    home: `Guingamp`,
    away: `Pau`,
    homeId: `sr:competitor:${300 + (index % 10)}`,
    awayId: `sr:competitor:${400 + (index % 10)}`,
    tournament: 'Ligue 2',
    country: 'France',
    kickoff: '2026-11-29T15:00:00.000Z',
    hpos: 6,
    apos: 14,
    tableN: 18,
    odds,
  };
}

function banker(board, booked) {
  let calls = 0;
  const engine = createBanker({
    dir: mkdtempSync(join(tmpdir(), 'league-stats-book-')),
    now: () => now,
    book: true,
    request: async () => ({}),
    statsBoard: async () => board,
    statsHistory: async () => history(),
    bookAgree: async (group) => {
      calls += 1;
      return booked(group, calls);
    },
  });
  return { engine, calls: () => calls };
}

function placed(group, call) {
  return [{
    code: `LS${String(call).padStart(2, '0')}`,
    football: true,
    footballCode: `FL${String(call).padStart(2, '0')}`,
    legs: group.map((leg) => ({
      ...leg,
      eventId: leg.eventId,
      home: leg.home,
      away: leg.away,
      homeId: leg.homeId,
      awayId: leg.awayId,
      marketId: '18',
      specifier: 'total=1.5',
      outcomeId: '12',
      label: leg.label,
      grade: leg.market,
      odds: leg.odds,
      kickMs: leg.kickMs,
      reason: leg.reason,
      league: leg.league,
    })),
  }];
}

test('League Stats is S10, daily only, with rules that name the league benchmark', () => {
  const row = STRATEGIES.find((item) => item.id === 'leaguestats');
  assert.equal(row.code, 'S10');
  assert.equal(row.name, 'League Stats');
  assert.equal(row.week, false);
  const rules = rulesFor('leaguestats').join(' ');
  assert.match(rules, /banker/);
  assert.match(rules, /30 matches/);
  assert.match(rules, /stronger side/);
  assert.match(rules, /at least 5/);
  assert.match(rules, /50/);
  assert.match(rules, /no bottom-3 versus bottom-3/i);
});

test('League Stats books slips of 50, keeps a reason on each leg, and does not rebook the same tips', async () => {
  const board = [
    ...Array.from({ length: 51 }, (_, index) => fixture(index)),
    fixture(90, {}),
    { ...fixture(91), hpos: 2, apos: 3, tableN: 18 },
  ];
  const { engine, calls } = banker(board, placed);
  await engine.ensureLeagueStats('2026-11-29');
  assert.equal(calls(), 2);
  const view = engine.view();
  const strategy = view.strategies.find((row) => row.id === 'leaguestats');
  assert.equal(strategy.name, 'League Stats');
  assert.equal(strategy.code, 'S10');
  assert.equal(strategy.week.parts.length, 0);
  assert.match(strategy.week.empty, /dailies only/);
  assert.deepEqual(strategy.today.parts.map((part) => [part.code, part.legCount]), [['LS01', 46], ['LS02', 5]]);
  assert.equal(strategy.today.parts[0].football, true);
  const legs = strategy.today.parts.flatMap((part) => part.legs);
  assert.equal(legs.length, 51);
  assert.equal(hasDuplicateEvents(strategy.today.parts[0].legs), false);
  assert.equal(legs[0].market, 'over15');
  assert.match(legs[0].reason, /Ligue 2: Over 1\.5 goals hits \d+%/);
  assert.equal(legs.some((leg) => leg.eventId === 'sr:match:8090' || leg.eventId === 'sr:match:8091'), false);
  assert.equal(view.record.strategies.find((row) => row.id === 'leaguestats').open, 51);

  await engine.ensureLeagueStats('2026-11-29');
  assert.equal(calls(), 2);
  assert.equal(engine.view().strategies.find((row) => row.id === 'leaguestats').today.parts.length, 2);
});


test('League Stats does not list the same share code twice after a later book of the same slip', async () => {
  const board = Array.from({ length: 8 }, (_, index) => fixture(index));
  const { engine, calls } = banker(board, (group) => [{
    code: 'F416ZS',
    football: true,
    footballCode: 'F416ZS',
    legs: group.map((leg) => ({
      eventId: leg.eventId,
      home: leg.home,
      away: leg.away,
      marketId: '18',
      specifier: 'total=1.5',
      label: leg.label,
      grade: leg.market,
      market: leg.market,
      odds: leg.odds,
      kickMs: leg.kickMs,
      reason: leg.reason,
      hpos: leg.hpos,
      apos: leg.apos,
      tableN: leg.tableN,
    })),
  }]);
  await engine.ensureLeagueStats('2026-11-29');
  await engine.ensureLeagueStats('2026-11-29');
  assert.equal(calls(), 1);
  const parts = engine.view().strategies.find((row) => row.id === 'leaguestats').today.parts;
  assert.deepEqual(parts.map((part) => part.code), ['F416ZS']);
});

test('League Stats keeps one card when a readback changes the grade key, and it keeps the reason', async () => {
  const board = Array.from({ length: 5 }, (_, index) => fixture(index, { 'home-over-05': 1.3 }));
  const { engine, calls } = banker(board, (group) => [{
    code: 'F416ZS',
    football: true,
    footballCode: 'F416ZS',
    legs: group.map((leg) => ({
      ...leg,
      eventId: leg.eventId,
      home: leg.home,
      away: leg.away,
      marketId: '19',
      specifier: 'total=0.5',
      label: leg.label,
      grade: leg.market,
      odds: leg.odds,
      kickMs: leg.kickMs,
      reason: leg.reason,
    })),
  }]);
  await engine.ensureLeagueStats('2026-11-29');
  const row = Object.values(engine.state.codes).find((item) => item.code === 'F416ZS');
  assert.ok(row);
  const reason = row.legs[0].reason;
  assert.match(reason, /Home team to score hits/);
  for (const leg of row.legs) leg.grade = leg.market;
  await engine.ensureLeagueStats('2026-11-29');
  assert.equal(calls(), 1);
  const parts = engine.view().strategies.find((row) => row.id === 'leaguestats').today.parts;
  assert.equal(parts.length, 1);
  assert.equal(parts[0].code, 'F416ZS');
  assert.match(parts[0].legs[0].reason, /Home team to score hits/);
});
