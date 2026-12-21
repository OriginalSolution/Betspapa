import assert from 'node:assert/strict';
import test from 'node:test';
import { CODES_PART, MIN_SLIP_LEGS, hasDuplicateEvents, packCleanParts, planPackedRebook, slipHasStarted, shouldPublishEmpty } from './packSlips.mjs';

const leg = (eventId, market = 'over15', kickMs = 0) => ({ eventId, market, kickMs });

test('CODES_PART is SportyBet’s 50-leg maximum, and a slip has at least 5 tips', () => {
  assert.equal(CODES_PART, 50);
  assert.equal(MIN_SLIP_LEGS, 5);
});

test('unique legs fill slips of 50, and a last slip is rebalanced to at least 5 tips', () => {
  assert.deepEqual(packCleanParts([], CODES_PART), []);
  const four = Array.from({ length: 4 }, (_, index) => leg(`sr:match:${index + 1}`));
  assert.deepEqual(packCleanParts(four, CODES_PART), []);
  const five = Array.from({ length: 5 }, (_, index) => leg(`sr:match:${index + 1}`));
  assert.deepEqual(packCleanParts(five, CODES_PART).map((part) => part.length), [5]);
  const six = Array.from({ length: 6 }, (_, index) => leg(`sr:match:${index + 1}`));
  assert.deepEqual(packCleanParts(six, CODES_PART).map((part) => part.length), [6]);
  const fifty = Array.from({ length: 50 }, (_, index) => leg(`sr:match:${index + 1}`));
  assert.deepEqual(packCleanParts(fifty, CODES_PART).map((part) => part.length), [50]);
  const fiftyOne = Array.from({ length: 51 }, (_, index) => leg(`sr:match:${index + 1}`));
  assert.deepEqual(packCleanParts(fiftyOne, CODES_PART).map((part) => part.length), [46, 5]);
  const fiftyFive = Array.from({ length: 55 }, (_, index) => leg(`sr:match:${index + 1}`));
  assert.deepEqual(packCleanParts(fiftyFive, CODES_PART).map((part) => part.length), [50, 5]);
});

test('a second market for the same match goes on a later slip, so every slip is clean', () => {
  const legs = [
    leg('sr:match:1', 'over15'),
    leg('sr:match:1', 'home-score'),
    leg('sr:match:2', 'over15'),
    leg('sr:match:3', 'btts'),
    leg('sr:match:2', 'away-score'),
  ];
  const placed = packCleanParts(legs, CODES_PART, 0);
  assert.deepEqual(placed.map((part) => part.map((row) => `${row.eventId}|${row.market}`)), [
    ['sr:match:1|over15', 'sr:match:2|over15', 'sr:match:3|btts'],
    ['sr:match:1|home-score', 'sr:match:2|away-score'],
  ]);
  const parts = packCleanParts(legs, CODES_PART);
  assert.deepEqual(parts, []);
  for (const part of parts) assert.equal(hasDuplicateEvents(part), false);
  assert.equal(hasDuplicateEvents(legs), true);
  assert.equal(hasDuplicateEvents(parts[0]), false);
});

test('a full slip of 50 unique matches will not take a second market for one of them', () => {
  const first = Array.from({ length: 50 }, (_, index) => leg(`sr:match:${index + 1}`, 'over15'));
  const extra = leg('sr:match:1', 'home-score');
  const placed = packCleanParts([...first, extra], CODES_PART, 0);
  assert.deepEqual(placed.map((part) => part.length), [50, 1]);
  assert.equal(placed[1][0].market, 'home-score');
  const parts = packCleanParts([...first, extra], CODES_PART);
  assert.deepEqual(parts.map((part) => part.length), [46, 5]);
  assert.equal(hasDuplicateEvents(parts[0]), false);
  assert.equal(hasDuplicateEvents(parts[1]), false);
  assert.equal(parts[1].some((row) => row.market === 'home-score'), true);
});

test('open leftover slips are merged to one 50-tip slip, but a started slip stays put', () => {
  const later = Date.parse('2026-12-01T18:00:00.000Z');
  const earlier = Date.parse('2026-12-01T01:00:00.000Z');
  const clock = Date.parse('2026-12-01T06:00:00.000Z');
  const started = {
    code: 'STARTED',
    readOk: true,
    firstKick: earlier,
    legs: [leg('sr:match:1', 'home', earlier)],
  };
  const leftoverA = {
    code: 'TINY-A',
    readOk: true,
    firstKick: later,
    legs: [leg('sr:match:2', 'home-over15', later), leg('sr:match:3', 'home-over15', later)],
  };
  const leftoverB = {
    code: 'TINY-B',
    readOk: true,
    firstKick: later,
    legs: [leg('sr:match:4', '2up-home', later), leg('sr:match:5', '2up-home', later), leg('sr:match:6', '2up-home', later)],
  };
  assert.equal(slipHasStarted(started, clock), true);
  assert.equal(slipHasStarted(leftoverA, clock), false);
  const plan = planPackedRebook([started, leftoverA, leftoverB], [leg('sr:match:7', 'home-over15', later)], { now: clock });
  assert.equal(plan.locked.map((row) => row.code).join(), 'STARTED');
  assert.equal(plan.unchanged, false);
  assert.equal(plan.fresh.length, 1);
  assert.deepEqual(plan.groups.map((part) => part.length), [6]);
  assert.equal(plan.groups[0].some((row) => row.eventId === 'sr:match:1'), false);
  const already = planPackedRebook([started, leftoverA, leftoverB], [leg('sr:match:2', '2up-home', later)], { now: clock });
  assert.equal(already.fresh.length, 0);
  const stable = planPackedRebook([
    { code: 'FULL', readOk: true, firstKick: later, legs: Array.from({ length: 6 }, (_, index) => leg(`sr:match:${index + 10}`, 'home', later)) },
  ], [], { now: clock });
  assert.equal(stable.unchanged, true);
});

test('fewer than 5 qualifying tips produce no slip', () => {
  const later = Date.parse('2026-12-01T18:00:00.000Z');
  const leftover = {
    code: 'TINY',
    readOk: true,
    firstKick: later,
    legs: Array.from({ length: 4 }, (_, index) => leg(`sr:match:${index + 1}`, 'home', later)),
  };
  const plan = planPackedRebook([leftover], [], { now: Date.parse('2026-12-01T06:00:00.000Z') });
  assert.deepEqual(plan.groups, []);
});


import { priceAllowed, ODDS_RANGES, MIN_ODDS } from './oddsRange.mjs';
import { filterCodesLegs } from './codesFilters.mjs';

test('listed markets use the published band; unlisted markets only need the 1.18 floor', () => {
  assert.equal(MIN_ODDS, 1.18);
  assert.equal(priceAllowed('over15', 1.25), true);
  assert.equal(priceAllowed('over15', 1.31), false);
  assert.equal(priceAllowed('home', 1.19), false);
  assert.equal(priceAllowed('home', 1.2), true);
  assert.equal(priceAllowed('home', 1.45), true);
  assert.equal(priceAllowed('home', 1.46), false);
  assert.equal(priceAllowed('home', 1.5), false);
  assert.equal(priceAllowed('dc-1x', 1.30), true);
  assert.equal(priceAllowed('dc-1x', 1.31), false);
  assert.equal(priceAllowed('2up-home', 1.18), true);
  assert.equal(priceAllowed('2up-home', 1.17), false);
  assert.equal(priceAllowed('2up-home', 1.45), true);
  assert.equal(priceAllowed('2up-home', 1.46), false);
  assert.equal(priceAllowed('2up-home', 1.5), false);
  assert.equal(priceAllowed('1up-away', 1.45), true);
  assert.equal(priceAllowed('1up-away', 1.46), false);
  assert.equal(priceAllowed('draw-or-under25', 1.5), true);
  assert.equal(priceAllowed('draw-or-under25', 1.7), false);
  assert.equal(priceAllowed('home', 1.7, { maxCap: 1.45 }), false);
  assert.equal(priceAllowed('under35', 1.18), true);
  assert.equal(priceAllowed('under35', 1.25), true);
  assert.equal(priceAllowed('under35', 1.26), false);
  assert.equal(priceAllowed('home-over15', 1.42), true);
  assert.equal(priceAllowed('home-over15', 1.43), false);
  assert.equal(priceAllowed('btts', 1.18), true);
  assert.equal(priceAllowed('btts', 1.45), true);
  assert.equal(priceAllowed('btts', 1.46), false);
  assert.equal(priceAllowed('btts-no', 1.49), true);
  assert.equal(priceAllowed('dnb-home', 1.3), true);
  assert.equal(priceAllowed('dnb-home', 1.31), false);
  assert.equal(priceAllowed('dc-1x', 1.3), true);
  assert.equal(priceAllowed('dc-x2', 1.31), false);
  assert.equal(priceAllowed('dc-12', 1.25), true);
  assert.equal(priceAllowed('dc-12', 1.26), false);

  assert.equal(Object.keys(ODDS_RANGES).length > 10, true);
});

test('the shared Codes filter drops a top-5 clash and an over-cap price', () => {
  const catalogue = [
    { eventId: 'sr:match:1', home: 'Arsenal', away: 'Chelsea', hpos: 2, apos: 3, tableN: 20 },
    { eventId: 'sr:match:2', home: 'Mid', away: 'Table', hpos: 3, apos: 18, tableN: 20 },
  ];
  const result = filterCodesLegs([
    { eventId: 'sr:match:1', market: 'over15', odds: 1.22 },
    { eventId: 'sr:match:2', market: 'over15', odds: 1.7 },
    { eventId: 'sr:match:2', market: 'over15', odds: 1.22, hpos: 3, apos: 18, tableN: 20 },
  ], { catalogue });
  assert.deepEqual(result.legs.map((leg) => `${leg.eventId}|${leg.market}`), ['sr:match:2|over15']);
  assert.equal(result.standingDropped.length, 1);
  assert.equal(result.oddsDropped.length, 1);
});

test('an open board is not emptied during a rebuild that has not finished evaluating', () => {
  assert.equal(shouldPublishEmpty({ unlockedCount: 1, filteredCount: 0, desiredCount: 0, confirmEmpty: false }), false);
  assert.equal(shouldPublishEmpty({ unlockedCount: 1, filteredCount: 0, desiredCount: 0, confirmEmpty: true }), true);
  assert.equal(shouldPublishEmpty({ unlockedCount: 1, filteredCount: 3, desiredCount: 6, confirmEmpty: false }), true);
  assert.equal(shouldPublishEmpty({ unlockedCount: 0, filteredCount: 0, desiredCount: 0, confirmEmpty: true }), true);
  assert.equal(shouldPublishEmpty({ unlockedCount: 1, filteredCount: 8, desiredCount: 8, confirmEmpty: false }), false);
});
