import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBanker } from './banker.mjs';
import { collectMatches } from './leagueStats.mjs';
import { rulesFor } from './bankerConfig.mjs';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-11T06:00:00.000Z');
const KICK = '2026-12-11T18:00:00.000Z';
const WORDS = ['Amber', 'Basil', 'Coral', 'Dune', 'Ember', 'Fjord', 'Grove', 'Heath', 'Iris', 'Jade', 'Kelp', 'Linen', 'Maple', 'Nectar', 'Onyx', 'Pearl', 'Quartz', 'Ridge', 'Sage', 'Tide', 'Umber', 'Vale', 'Willow', 'Yarrow', 'Zephyr', 'Aspen', 'Birch', 'Cedar', 'Daisy', 'Elm', 'Fern', 'Gorse', 'Hazel', 'Ivy', 'Juniper', 'Kale', 'Laurel', 'Myrtle', 'Nettle', 'Olive'];

function history(n) {
  const events = [];
  for (let i = 0; i < n; i += 1) {
    for (let g = 0; g < 10; g += 1) {
      const kickoff = new Date(NOW - (12 - g) * 3 * DAY).toISOString();
      // Home side scores in every game; the visitor concedes in every game.
      events.push({ eventId: `sr:match:${100000 + i * 40 + g}`, kickoff, status: 'finished', home: `${WORDS[i]} City`, away: `Opp ${i}x${g}`,
        homeId: `sr:competitor:${1000 + i}`, awayId: `sr:competitor:${50000 + i * 40 + g}`, homeScore: 2, awayScore: 1, tournament: 'Liga Test', country: 'Testland' });
      events.push({ eventId: `sr:match:${200000 + i * 40 + g}`, kickoff, status: 'finished', home: `Host ${i}x${g}`, away: `${WORDS[i]} Rovers`,
        homeId: `sr:competitor:${60000 + i * 40 + g}`, awayId: `sr:competitor:${3000 + i}`, homeScore: 2, awayScore: 0, tournament: 'Liga Test', country: 'Testland' });
    }
  }
  return collectMatches({ events, now: NOW });
}

function fixture(i) {
  return {
    eventId: `sr:match:${9000 + i}`, home: `${WORDS[i]} City`, away: `${WORDS[i]} Rovers`, homeId: `sr:competitor:${1000 + i}`, awayId: `sr:competitor:${3000 + i}`,
    tournament: 'Liga Test', country: 'Testland', kickoff: KICK, odds: { 'home-over-05': 1.25 },
    hpos: 3, apos: 16, tableN: 18, tableSource: 'live',
  };
}

function engineFor(board, booked) {
  return createBanker({
    dir: mkdtempSync(join(tmpdir(), 'sure-')),
    now: () => NOW,
    book: true,
    request: async () => ({}),
    extraBoard: async () => board,
    statsHistory: async () => history(board.length),
    bookAgree: async (group) => {
      booked.push(group);
      const n = booked.length;
      return [{ code: `S${String(n).padStart(3, '0')}`, football: true, footballCode: `F${String(n).padStart(3, '0')}`, legs: group }];
    },
  });
}

test('S35 splits the day into codes of 25+ odds and S36 books one ~100 code; both stay fixed on the next pass', async () => {
  const board = Array.from({ length: 40 }, (_, i) => fixture(i));
  const booked = [];
  const engine = engineFor(board, booked);
  await engine.ensureExtraStrategies('2026-12-11');
  const view = engine.view();
  const s80 = view.dailies['2026-12-11'].sure80.parts;
  const s100 = view.dailies['2026-12-11'].sure100.parts;
  assert.equal(view.strategies.find((row) => row.id === 'sure80').code, 'S35');
  assert.equal(view.strategies.find((row) => row.id === 'sure100').code, 'S36');
  assert.equal(s80.length, 2);
  for (const part of s80) {
    assert.ok(part.totalOdds >= 25, `total ${part.totalOdds}`);
    assert.ok(part.legCount <= 25);
    assert.ok(part.legs.every((leg) => /scored 10\/10/.test(leg.reason)));
  }
  const a = new Set(s80[0].legs.map((leg) => leg.eventId));
  assert.ok(!s80[1].legs.some((leg) => a.has(leg.eventId)), 'S35 codes never share a match');
  assert.equal(s100.length, 1);
  assert.ok(s100[0].totalOdds >= 95 && s100[0].totalOdds < 130);
  // A match is on at most 2 of the S35/S36 codes.
  const counts = new Map();
  for (const part of [...s80, ...s100]) for (const leg of part.legs) counts.set(leg.eventId, (counts.get(leg.eventId) || 0) + 1);
  assert.ok([...counts.values()].every((n) => n <= 2));
  const before = booked.length;
  await engine.ensureExtraStrategies('2026-12-11');
  const again = engine.view().dailies['2026-12-11'];
  assert.deepEqual(again.sure80.parts.map((part) => part.code), s80.map((part) => part.code));
  assert.deepEqual(again.sure100.parts.map((part) => part.code), s100.map((part) => part.code));
  assert.equal(booked.length, before, 'nothing is rebooked on an unchanged pass');
  assert.ok(rulesFor('sure80').join(' ').includes('25 total odds'));
});

test('lean day: a short pool books one SHORT S35 code and one SHORT S36 code with every qualifier, never padded', async () => {
  const board = Array.from({ length: 10 }, (_, i) => fixture(i));
  const engine = engineFor(board, []);
  await engine.ensureExtraStrategies('2026-12-11');
  const day = engine.view().dailies['2026-12-11'];
  assert.equal(day.sure80.parts.length, 1);
  // S36 would book the very same legs (one SportyBet code), so it points at S35's SHORT code instead of a twin.
  assert.equal(day.sure100.parts.length, 0);
  assert.match(day.sure100.empty, /^Same legs as 80% Sure Code 1 · SHORT \(S001\): 10 legs at 9\.\d\d total odds/);
  for (const part of [day.sure80.parts[0]]) {
    assert.equal(part.short, true);
    assert.match(part.label, /SHORT/);
    assert.equal(part.legCount, 10, 'every qualifier, nothing added');
    assert.ok(part.totalOdds < 25, 'below the target');
    assert.match(part.highRiskWhy, /SHORT code: only 10 legs qualified \(9\.\d\d total odds, below the/);
  }
  assert.equal(day.sure80.empty, '');
  // An unchanged pass keeps the same codes.
  const codes = [day.sure80.parts[0].code];
  await engine.ensureExtraStrategies('2026-12-11');
  const again = engine.view().dailies['2026-12-11'];
  assert.deepEqual([again.sure80.parts[0].code], codes);
  assert.equal(again.sure100.parts.length, 0);
  const summary = engine.sureSummary();
  assert.equal(summary.find((row) => row.id === 'sure80').codes[0].short, true);
});

test('lean day: fewer than 2 qualifiers publishes nothing', async () => {
  const engine = engineFor([fixture(0)], []);
  await engine.ensureExtraStrategies('2026-12-11');
  const day = engine.view().dailies['2026-12-11'];
  assert.equal(day.sure80.parts.length, 0);
  assert.equal(day.sure100.parts.length, 0);
  assert.match(day.sure80.empty, /SHORT code needs at least 2|0 qualified/);
});

test('a SHORT S35 code is replaced by a full code when the pool later reaches 25 odds', async () => {
  const board = Array.from({ length: 10 }, (_, i) => fixture(i));
  const engine = engineFor(board, []);
  await engine.ensureExtraStrategies('2026-12-11');
  const shortCode = engine.view().dailies['2026-12-11'].sure80.parts[0];
  assert.equal(shortCode.short, true);
  board.push(...Array.from({ length: 20 }, (_, i) => fixture(10 + i)));
  await engine.ensureExtraStrategies('2026-12-11');
  const parts = engine.view().dailies['2026-12-11'].sure80.parts;
  assert.ok(parts.length >= 1);
  assert.ok(parts.every((part) => !part.short && part.totalOdds >= 25), 'only full codes remain');
  assert.ok(!parts.some((part) => part.code === shortCode.code));
});

test('S35 leftover legs after a full code are not published as a SHORT code', async () => {
  const board = Array.from({ length: 26 }, (_, i) => fixture(i));
  const engine = engineFor(board, []);
  await engine.ensureExtraStrategies('2026-12-11');
  const parts = engine.view().dailies['2026-12-11'].sure80.parts;
  assert.equal(parts.length, 1);
  assert.ok(!parts[0].short);
});

test('S35 adds a new code beside the booked ones when more qualifiers arrive, without touching them', async () => {
  const board = Array.from({ length: 26 }, (_, i) => fixture(i));
  const booked = [];
  const engine = engineFor(board, booked);
  await engine.ensureExtraStrategies('2026-12-11');
  const first = engine.view().dailies['2026-12-11'].sure80.parts.map((part) => part.code);
  assert.equal(first.length, 1);
  board.push(...Array.from({ length: 14 }, (_, i) => fixture(26 + i)));
  await engine.ensureExtraStrategies('2026-12-11');
  const parts = engine.view().dailies['2026-12-11'].sure80.parts;
  assert.deepEqual(parts.slice(0, 1).map((part) => part.code), first);
  assert.equal(parts.length, 2);
  assert.ok(parts[1].totalOdds >= 25);
  const seen = new Set();
  for (const part of parts) for (const leg of part.legs) { assert.ok(!seen.has(leg.eventId)); seen.add(leg.eventId); }
});

test('same legs give the same SportyBet code: S36 never takes over S35\'s SHORT code, and an old shared row heals', async () => {
  const board = Array.from({ length: 10 }, (_, i) => fixture(i));
  const engine = createBanker({
    dir: mkdtempSync(join(tmpdir(), 'sure-')),
    now: () => NOW,
    book: true,
    request: async () => ({}),
    extraBoard: async () => board,
    statsHistory: async () => history(board.length),
    // The same legs always come back with the same code, as on SportyBet.
    bookAgree: async (group) => {
      const code = 'Z' + group.map((leg) => leg.eventId.slice(-3)).sort().join('').slice(0, 5);
      return [{ code, football: true, footballCode: code, legs: group }];
    },
  });
  await engine.ensureExtraStrategies('2026-12-11');
  const day = engine.view().dailies['2026-12-11'];
  assert.equal(day.sure80.parts.length, 1);
  assert.equal(engine.state.codes[day.sure80.parts[0].code].strategy, 'sure80');
  assert.equal(day.sure100.parts.length, 0);
  assert.match(day.sure100.empty, /Same legs as 80% Sure/);
  // Old state: the shared code was owned by S36 and listed under both strategies.
  const code = day.sure80.parts[0].code;
  engine.state.codes[code].strategy = 'sure100';
  engine.state.order['sure100:daily:2026-12-11'] = [code];
  await engine.ensureExtraStrategies('2026-12-11');
  const healed = engine.view().dailies['2026-12-11'];
  assert.equal(healed.sure80.parts.length, 1);
  assert.equal(engine.state.codes[code].strategy, 'sure80');
  assert.equal(healed.sure100.parts.length, 0);
});
