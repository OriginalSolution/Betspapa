import assert from 'node:assert/strict';
import test from 'node:test';
import { hasDuplicateEvents, packCleanParts } from './packSlips.mjs';

const leg = (eventId, market = 'over15') => ({ eventId, market });

test('unique legs fill slips of 25, and the last slip holds the remainder', () => {
  assert.deepEqual(packCleanParts([], 25), []);
  const six = Array.from({ length: 6 }, (_, index) => leg(`sr:match:${index + 1}`));
  assert.deepEqual(packCleanParts(six, 25).map((part) => part.length), [6]);
  const fifty = Array.from({ length: 50 }, (_, index) => leg(`sr:match:${index + 1}`));
  assert.deepEqual(packCleanParts(fifty, 25).map((part) => part.length), [25, 25]);
  const fiftyOne = Array.from({ length: 51 }, (_, index) => leg(`sr:match:${index + 1}`));
  assert.deepEqual(packCleanParts(fiftyOne, 25).map((part) => part.length), [25, 25, 1]);
});

test('a second market for the same match goes on a later slip, so every slip is clean', () => {
  const legs = [
    leg('sr:match:1', 'over15'),
    leg('sr:match:1', 'home-score'),
    leg('sr:match:2', 'over15'),
    leg('sr:match:3', 'btts'),
    leg('sr:match:2', 'away-score'),
  ];
  const parts = packCleanParts(legs, 25);
  assert.deepEqual(parts.map((part) => part.map((row) => `${row.eventId}|${row.market}`)), [
    ['sr:match:1|over15', 'sr:match:2|over15', 'sr:match:3|btts'],
    ['sr:match:1|home-score', 'sr:match:2|away-score'],
  ]);
  for (const part of parts) assert.equal(hasDuplicateEvents(part), false);
  assert.equal(hasDuplicateEvents(legs), true);
  assert.equal(hasDuplicateEvents(parts[0]), false);
});

test('a full slip of 25 unique matches will not take a second market for one of them', () => {
  const first = Array.from({ length: 25 }, (_, index) => leg(`sr:match:${index + 1}`, 'over15'));
  const extra = leg('sr:match:1', 'home-score');
  const parts = packCleanParts([...first, extra], 25);
  assert.deepEqual(parts.map((part) => part.length), [25, 1]);
  assert.equal(parts[1][0].market, 'home-score');
  assert.equal(hasDuplicateEvents(parts[0]), false);
});
