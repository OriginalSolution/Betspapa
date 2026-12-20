import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBanker } from './banker.mjs';
import { slotKey } from './bankerConfig.mjs';

const now = Date.parse('2026-11-29T06:00:00.000Z');

function fixture(id, quote, kickoff = '2026-11-29T12:00:00.000Z') {
  return {
    id,
    home: `Home ${id.slice(-2)}`,
    away: `Away ${id.slice(-2)}`,
    homeId: 'sr:competitor:1',
    awayId: 'sr:competitor:2',
    kickoff,
    tournament: 'League One',
    league: 'League One',
    country: 'England',
    hpos: 8,
    apos: 12,
    tableN: 20,
    tableSource: 'live',
    market: { id: quote?.market || 'over15', label: 'Over 1.5', tier: '100' },
    quote,
  };
}

function banker(fixtures, booked, clock = now) {
  let calls = 0;
  const engine = createBanker({
    dir: mkdtempSync(join(tmpdir(), 'agree-book-')),
    now: () => (typeof clock === 'function' ? clock() : clock),
    book: true,
    request: async () => ({}),
    agreeBoard: async () => ({ fixtures }),
    bookAgree: async (group) => {
      calls += 1;
      const placed = await booked(group, calls);
      return placed;
    },
  });
  return { engine, calls: () => calls };
}

test('the both-agree board is booked in slips of 50, with a last slip of at least 5 tips', async () => {
  const fixtures = [
    ...Array.from({ length: 51 }, (_, index) => fixture(`sr:match:${index + 1}`, { market: 'over15', odds: 1.25 })),
    fixture('sr:match:99', null),
  ];
  const { engine, calls } = banker(fixtures, async (group, call) => [{
    code: call === 1 ? 'AGREE50' : 'AGREE01',
    football: false,
    footballCode: '',
    legs: group.map((leg) => ({
      ...leg,
      eventId: leg.eventId,
      home: leg.home,
      away: leg.away,
      marketId: '18',
      specifier: 'total=1.5',
      outcomeId: '12',
      label: leg.label,
      grade: leg.market,
      odds: leg.odds,
      kickMs: leg.kickMs,
    })),
  }]);
  await engine.ensureBothAgree('2026-11-29');
  assert.equal(calls(), 2);
  const view = engine.view();
  const strategy = view.strategies.find((row) => row.id === 'bothagree');
  assert.equal(strategy.name, 'Both teams agree');
  assert.equal(strategy.week.parts.length, 0);
  assert.match(strategy.week.empty, /dailies only/);
  assert.deepEqual(strategy.today.parts.map((part) => [part.code, part.legCount]), [['AGREE50', 46], ['AGREE01', 5]]);
  assert.equal(strategy.today.parts[0].legs[0].market, 'over15');
  assert.equal(view.record.strategies.find((row) => row.id === 'bothagree').open, 51);

  await engine.ensureBothAgree('2026-11-29');
  assert.equal(calls(), 2);
  assert.equal(engine.view().strategies.find((row) => row.id === 'bothagree').today.parts.length, 2);
});

test('new priced tips rebook an open slip instead of starting a tiny extra part', async () => {
  let fixtures = Array.from({ length: 5 }, (_, index) => fixture(`sr:match:${index + 1}`, { market: 'over15', odds: 1.25 }));
  const { engine, calls } = banker(fixtures, async (group, call) => [{
    code: `PART${call}`,
    football: false,
    footballCode: '',
    legs: group.map((leg) => ({
      ...leg,
      eventId: leg.eventId,
      home: leg.home,
      away: leg.away,
      marketId: '18',
      specifier: 'total=1.5',
      outcomeId: '12',
      label: leg.label,
      grade: leg.market,
      odds: leg.odds,
      kickMs: leg.kickMs,
    })),
  }]);
  await engine.ensureBothAgree('2026-11-29');
  fixtures.push(fixture('sr:match:6', { market: 'sh-over05', odds: 1.2 }));
  await engine.ensureBothAgree('2026-11-29');
  assert.equal(calls(), 2);
  const parts = engine.view().strategies.find((row) => row.id === 'bothagree').today.parts;
  assert.equal(parts.length, 1);
  assert.equal(parts[0].code, 'PART2');
  assert.equal(parts[0].legCount, 6);
  const events = parts[0].legs.map((leg) => leg.eventId).sort();
  assert.deepEqual(events, ['sr:match:1', 'sr:match:2', 'sr:match:3', 'sr:match:4', 'sr:match:5', 'sr:match:6']);
  assert.equal(engine.view().record.strategies.find((row) => row.id === 'bothagree').open, 6);
  assert.equal(slotKey('bothagree', 'daily', '2026-11-29'), 'bothagree:daily:2026-11-29');
});

test('a started slip is left alone and later tips go on a new slip', async () => {
  let clock = Date.parse('2026-11-29T04:00:00.000Z');
  const startedKick = '2026-11-29T05:00:00.000Z';
  let fixtures = Array.from({ length: 5 }, (_, index) => fixture(`sr:match:${index + 1}`, { market: 'over15', odds: 1.25 }, startedKick));
  const { engine, calls } = banker(fixtures, async (group, call) => [{
    code: `LIVE${call}`,
    football: false,
    footballCode: '',
    legs: group.map((leg) => ({
      ...leg,
      eventId: leg.eventId,
      home: leg.home,
      away: leg.away,
      marketId: '18',
      specifier: 'total=1.5',
      outcomeId: '12',
      label: leg.label,
      grade: leg.market,
      odds: leg.odds,
      kickMs: leg.kickMs,
    })),
  }], () => clock);
  await engine.ensureBothAgree('2026-11-29');
  assert.equal(calls(), 1);
  clock = Date.parse('2026-11-29T06:00:00.000Z');
  fixtures.push(...Array.from({ length: 5 }, (_, index) => fixture(`sr:match:${index + 11}`, { market: 'sh-over05', odds: 1.2 }, '2026-11-29T18:00:00.000Z')));
  await engine.ensureBothAgree('2026-11-29');
  assert.equal(calls(), 2);
  const parts = engine.view().strategies.find((row) => row.id === 'bothagree').today.parts;
  assert.deepEqual(parts.map((part) => [part.code, part.legCount]), [
    ['LIVE1', 5],
    ['LIVE2', 5],
  ]);
  assert.equal(parts[0].legs.some((leg) => leg.eventId === 'sr:match:1'), true);
  assert.equal(parts[1].legs.some((leg) => leg.eventId === 'sr:match:11'), true);
});

test('legs under the market floor are dropped, and the rest are packed onto one slip', async () => {
  const fixtures = Array.from({ length: 7 }, (_, index) => fixture(`sr:match:${index + 1}`, { market: 'over15', odds: 1.25 }));
  const { engine, calls } = banker(fixtures, async (group, call) => [{
    code: `KEEP${call}`,
    football: false,
    footballCode: '',
    legs: group.map((leg) => ({
      ...leg,
      eventId: leg.eventId,
      home: leg.home,
      away: leg.away,
      marketId: '18',
      specifier: 'total=1.5',
      outcomeId: '12',
      label: leg.label,
      grade: leg.market,
      odds: leg.odds,
      kickMs: leg.kickMs,
    })),
  }]);
  await engine.ensureBothAgree('2026-11-29');
  assert.equal(calls(), 1);
  for (const row of Object.values(engine.state.codes)) {
    for (const leg of row.legs || []) {
      if (leg.eventId === 'sr:match:1' || leg.eventId === 'sr:match:2') leg.odds = 1.17;
    }
  }
  fixtures[0].quote.odds = 1.17;
  fixtures[1].quote.odds = 1.17;
  await engine.ensureBothAgree('2026-11-29');
  assert.equal(calls(), 2);
  const parts = engine.view().strategies.find((row) => row.id === 'bothagree').today.parts;
  assert.equal(parts.length, 1);
  assert.equal(parts[0].code, 'KEEP2');
  assert.deepEqual(parts[0].legs.map((leg) => [leg.eventId, leg.odds]), [
    ['sr:match:3', 1.25],
    ['sr:match:4', 1.25],
    ['sr:match:5', 1.25],
    ['sr:match:6', 1.25],
    ['sr:match:7', 1.25],
  ]);
});

test('an open slip is taken off the board when every leg is outside the market band', async () => {
  const fixtures = Array.from({ length: 5 }, (_, index) => fixture(`sr:match:${index + 1}`, { market: 'over15', odds: 1.25 }));
  const { engine, calls } = banker(fixtures, async (group, call) => [{
    code: `DROP${call}`,
    football: false,
    footballCode: '',
    legs: group.map((leg) => ({
      ...leg,
      eventId: leg.eventId,
      home: leg.home,
      away: leg.away,
      marketId: '18',
      specifier: 'total=1.5',
      outcomeId: '12',
      label: leg.label,
      grade: leg.market,
      odds: leg.odds,
      kickMs: leg.kickMs,
    })),
  }]);
  await engine.ensureBothAgree('2026-11-29');
  assert.equal(calls(), 1);
  for (const row of Object.values(engine.state.codes)) {
    for (const leg of row.legs || []) leg.odds = 1.17;
  }
  fixtures[0].quote.odds = 1.17;
  await engine.ensureBothAgree('2026-11-29');
  assert.equal(calls(), 1);
  const strategy = engine.view().strategies.find((row) => row.id === 'bothagree');
  assert.equal(strategy.today.parts.length, 0);
  assert.equal(engine.state.codes.DROP1.superseded, true);
});

test('a both-agree board failure still drops out-of-band leftover slips and packs the rest', async () => {
  const fixtures = Array.from({ length: 7 }, (_, index) => fixture(`sr:match:${index + 1}`, { market: 'over15', odds: 1.25 }));
  let fail = false;
  let calls = 0;
  const engine = createBanker({
    dir: mkdtempSync(join(tmpdir(), 'agree-fail-')),
    now: () => now,
    book: true,
    request: async () => ({}),
    agreeBoard: async () => {
      if (fail) throw new Error('board down');
      return { fixtures };
    },
    bookAgree: async (group) => {
      calls += 1;
      return [{
        code: `KEEP${calls}`,
        football: false,
        footballCode: '',
        legs: group.map((leg) => ({
          ...leg,
          eventId: leg.eventId,
          home: leg.home,
          away: leg.away,
          marketId: '18',
          specifier: 'total=1.5',
          outcomeId: '12',
          label: leg.label,
          grade: leg.market,
          odds: leg.odds,
          kickMs: leg.kickMs,
        })),
      }];
    },
  });
  await engine.ensureBothAgree('2026-11-29');
  assert.equal(calls, 1);
  for (const row of Object.values(engine.state.codes)) {
    for (const leg of row.legs || []) {
      if (leg.eventId === 'sr:match:1' || leg.eventId === 'sr:match:2') leg.odds = 1.17;
    }
  }
  fixtures[0].quote.odds = 1.17;
  fixtures[1].quote.odds = 1.17;
  fail = true;
  await engine.ensureBothAgree('2026-11-29');
  assert.equal(calls, 2);
  const parts = engine.view().strategies.find((row) => row.id === 'bothagree').today.parts;
  assert.equal(parts.length, 1);
  assert.equal(parts[0].code, 'KEEP2');
  assert.deepEqual(parts[0].legs.map((leg) => [leg.eventId, leg.odds]), [
    ['sr:match:3', 1.25],
    ['sr:match:4', 1.25],
    ['sr:match:5', 1.25],
    ['sr:match:6', 1.25],
    ['sr:match:7', 1.25],
  ]);
});

test('a down both-agree board still packs leftover 1-leg slips onto one code', async () => {
  const fixtures = Array.from({ length: 5 }, (_, index) => fixture(`sr:match:${index + 1}`, { market: 'over15', odds: 1.25 }));
  let fail = false;
  let calls = 0;
  const engine = createBanker({
    dir: mkdtempSync(join(tmpdir(), 'agree-merge-')),
    now: () => now,
    book: true,
    request: async () => ({}),
    agreeBoard: async () => {
      if (fail) throw new Error('board down');
      return { fixtures };
    },
    bookAgree: async (group) => {
      calls += 1;
      return [{
        code: `TICK${calls}`,
        football: false,
        footballCode: '',
        legs: group.map((leg) => ({
          eventId: leg.eventId,
          home: leg.home,
          away: leg.away,
          marketId: '18',
          specifier: 'total=1.5',
          outcomeId: '12',
          label: leg.label,
          grade: leg.market,
          odds: leg.odds,
          ...leg,
          kickMs: Date.parse(leg.kickoff || '') || leg.kickMs,
        })),
      }];
    },
  });
  await engine.ensureBothAgree('2026-11-29');
  assert.equal(calls, 1);
  const first = engine.state.codes.TICK1;
  engine.state.codes.TICK0 = {
    ...first,
    code: 'TICK0',
    readOk: true,
    superseded: false,
    seed: false,
    frozen: false,
    firstKick: Date.parse('2026-11-29T12:00:00.000Z'),
    legs: [{
      eventId: 'sr:match:6',
      home: 'Home 06',
      away: 'Away 06',
      grade: 'over15',
      market: 'over15',
      label: 'Over 1.5',
      odds: 1.22,
      kickMs: Date.parse('2026-11-29T12:00:00.000Z'),
      kickoff: '2026-11-29T12:00:00.000Z',
      league: 'League One',
      country: 'England',
      hpos: 8,
      apos: 12,
      tableN: 20,
      tableSource: 'live',
      open: true,
    }],
  };
  const key = slotKey('bothagree', 'daily', '2026-11-29');
  engine.state.order[key] = ['TICK1', 'TICK0'];
  fail = true;
  await engine.ensureBothAgree('2026-11-29');
  assert.equal(calls, 2);
  const parts = engine.view().strategies.find((row) => row.id === 'bothagree').today.parts;
  assert.equal(parts.length, 1);
  assert.equal(parts[0].code, 'TICK2');
  assert.equal(parts[0].legCount, 6);
  const events = parts[0].legs.map((leg) => leg.eventId).sort();
  assert.deepEqual(events, ['sr:match:1', 'sr:match:2', 'sr:match:3', 'sr:match:4', 'sr:match:5', 'sr:match:6']);
});
