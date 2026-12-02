import assert from 'node:assert/strict';
import test from 'node:test';
import { AGREE_PART, AGREE_STRATEGY, agreeBookableLegs, agreeLegKey, codesFromView, freshAgreeLegs, packAgreeParts } from './agreeCodes.mjs';

const now = Date.parse('2026-11-29T06:00:00.000Z');

function row(id, quote, kickoff = '2026-11-29T10:00:00.000Z', extras = {}) {
  return {
    id,
    home: 'Home',
    away: 'Away',
    homeId: 'sr:competitor:1',
    awayId: 'sr:competitor:2',
    kickoff,
    market: { id: quote?.market || 'over15', label: 'Over 1.5', tier: '100' },
    quote,
    ...extras,
  };
}

test('only open priced fixtures become legs, in board order', () => {
  const legs = agreeBookableLegs([
    row('sr:match:1', { market: 'over15', odds: 1.25 }, '2026-11-29T07:00:00.000Z'),
    row('sr:match:2', null, '2026-11-29T08:00:00.000Z'),
    row('sr:match:3', { market: 'sh-over05', odds: 1.2 }, '2026-11-28T10:00:00.000Z'),
    row('not-a-match', { market: 'over15', odds: 1.22 }),
    row('sr:match:4', { market: 'home-score', odds: 1.22 }, '2026-11-29T11:00:00.000Z'),
  ], now);
  assert.deepEqual(legs.map((leg) => `${leg.eventId}|${leg.market}|${leg.odds}`), [
    'sr:match:1|over15|1.25',
    'sr:match:4|home-score|1.22',
  ]);
  assert.equal(legs[0].match, 'Home vs Away');
  assert.equal(agreeLegKey(legs[0]), 'sr:match:1|over15');
});

test('slips are 50 tips each and a last slip is rebalanced to at least 5 tips', () => {
  assert.equal(AGREE_PART, 50);
  assert.equal(AGREE_STRATEGY, 'bothagree');
  assert.deepEqual(packAgreeParts([]), []);
  const six = Array.from({ length: 6 }, (_, index) => ({ eventId: `sr:match:${index + 1}` }));
  assert.deepEqual(packAgreeParts(six).map((part) => part.length), [6]);
  const fifty = Array.from({ length: 50 }, (_, index) => ({ eventId: `sr:match:${index + 1}` }));
  assert.deepEqual(packAgreeParts(fifty).map((part) => part.length), [50]);
  const fiftyOne = Array.from({ length: 51 }, (_, index) => ({ eventId: `sr:match:${index + 1}` }));
  const parts = packAgreeParts(fiftyOne);
  assert.deepEqual(parts.map((part) => part.length), [46, 5]);
  assert.equal(parts[1].some((leg) => leg.eventId === 'sr:match:51'), true);
});

test('already booked legs stay off a new slip', () => {
  const legs = [
    { eventId: 'sr:match:1', market: 'over15' },
    { eventId: 'sr:match:2', market: 'over15' },
    { eventId: 'sr:match:3', market: 'sh-over05' },
  ];
  const fresh = freshAgreeLegs(legs, new Set(['sr:match:1|over15', 'sr:match:3|sh-over05']));
  assert.deepEqual(fresh.map(agreeLegKey), ['sr:match:2|over15']);
});

test('codesFromView reads the both-agree daily parts', () => {
  const view = {
    strategies: [
      { id: 'ladder', today: { parts: [{ code: 'NOPE', legCount: 3, legs: [], link: '', readAt: '' }] } },
      {
        id: 'bothagree',
        today: {
          parts: [
            { code: 'AAA111', legCount: 25, totalOdds: 12, legs: [{ eventId: 'sr:match:1' }], link: 'https://www.sportybet.com/gh/?shareCode=AAA111', footballCode: 'FB1', footballLink: '', readAt: '2026-11-29T06:10:00.000Z' },
            { code: 'BBB222', legCount: 6, totalOdds: 3, legs: [], link: '', footballCode: '', footballLink: '', readAt: '2026-11-29T06:11:00.000Z' },
          ],
        },
      },
    ],
  };
  const codes = codesFromView(view);
  assert.equal(codes.length, 2);
  assert.equal(codes[0].code, 'AAA111');
  assert.equal(codes[0].legs, 25);
  assert.equal(codes[0].index, 1);
  assert.equal(codes[0].total, 2);
  assert.equal(codes[1].legs, 6);
  assert.equal(codesFromView({}).length, 0);
});

test('a second market for the same match is packed onto the next agree slip', () => {
  const legs = [
    { eventId: 'sr:match:1', market: 'over15' },
    { eventId: 'sr:match:1', market: 'home-score' },
    ...Array.from({ length: 24 }, (_, index) => ({ eventId: `sr:match:${index + 2}`, market: 'over15' })),
  ];
  const parts = packAgreeParts(legs);
  assert.deepEqual(parts.map((part) => part.length), [21, 5]);
  assert.equal(parts[0].some((leg) => leg.eventId === 'sr:match:1' && leg.market === 'over15'), true);
  assert.equal(parts[0].some((leg) => leg.eventId === 'sr:match:1' && leg.market === 'home-score'), false);
  assert.equal(parts[1].some((leg) => leg.eventId === 'sr:match:1' && leg.market === 'home-score'), true);
});
