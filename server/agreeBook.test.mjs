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
    market: { id: quote?.market || 'over15', label: 'Over 1.5', tier: '100' },
    quote,
  };
}

function banker(fixtures, booked, clock = now) {
  let calls = 0;
  const engine = createBanker({
    dir: mkdtempSync(join(tmpdir(), 'agree-book-')),
    now: () => clock,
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

test('the both-agree board is booked in slips of 25, remainder on the last slip', async () => {
  const fixtures = [
    ...Array.from({ length: 26 }, (_, index) => fixture(`sr:match:${index + 1}`, { market: 'over15', odds: 1.25 })),
    fixture('sr:match:99', null),
  ];
  const { engine, calls } = banker(fixtures, async (group, call) => [{
    code: call === 1 ? 'AGREE25' : 'AGREE01',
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
  assert.deepEqual(strategy.today.parts.map((part) => [part.code, part.legCount]), [['AGREE25', 25], ['AGREE01', 1]]);
  assert.equal(strategy.today.parts[0].legs[0].market, 'over15');
  assert.equal(view.record.strategies.find((row) => row.id === 'bothagree').open, 26);

  await engine.ensureBothAgree('2026-11-29');
  assert.equal(calls(), 2);
  assert.equal(engine.view().strategies.find((row) => row.id === 'bothagree').today.parts.length, 2);
});

test('new priced tips after the first book start a new part and keep the old code', async () => {
  let fixtures = [fixture('sr:match:1', { market: 'over15', odds: 1.25 })];
  const { engine, calls } = banker(fixtures, async (group, call) => [{
    code: `PART${call}`,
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
      kickMs: leg.kickMs,
    })),
  }]);
  engine.agreeBoard = null;
  // recreate with a mutable board by writing to the first banker's options is hard;
  // instead book once, then a second engine cannot see the first state. Use the same
  // banker and mutate fixtures in place via a shared array already bound.
  await engine.ensureBothAgree('2026-11-29');
  fixtures.push(fixture('sr:match:2', { market: 'sh-over05', odds: 1.2 }));
  await engine.ensureBothAgree('2026-11-29');
  assert.equal(calls(), 2);
  const parts = engine.view().strategies.find((row) => row.id === 'bothagree').today.parts;
  assert.deepEqual(parts.map((part) => [part.code, part.legCount, part.legs[0].eventId]), [
    ['PART1', 1, 'sr:match:1'],
    ['PART2', 1, 'sr:match:2'],
  ]);
  assert.equal(slotKey('bothagree', 'daily', '2026-11-29'), 'bothagree:daily:2026-11-29');
});
