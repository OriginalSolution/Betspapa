import assert from 'node:assert/strict';
import test from 'node:test';
import { dueWeek, weekMonday, WEEK_BOOK_HOUR, WEEK_BOOK_MINUTE } from './bankerConfig.mjs';

test('weeks run Monday 00:00 to Sunday 23:59 GMT', () => {
  assert.equal(weekMonday(Date.parse('2026-11-29T23:59:59.000Z')), '2026-11-23');
  assert.equal(weekMonday(Date.parse('2026-11-30T00:00:00.000Z')), '2026-11-30');
  assert.equal(weekMonday(Date.parse('2026-11-30T04:06:00.000Z')), '2026-11-30');
  assert.equal(weekMonday(Date.parse('2026-12-06T23:59:59.000Z')), '2026-11-30');
  assert.equal(weekMonday(Date.parse('2026-12-07T00:00:00.000Z')), '2026-12-07');
});

test('week codes become due at Monday 00:05 GMT, not Sunday or Monday 21:00', () => {
  assert.equal(WEEK_BOOK_HOUR, 0);
  assert.equal(WEEK_BOOK_MINUTE, 5);
  // Sunday 21:00 stays on the week that is ending, so a missed Monday book can still catch up.
  assert.equal(dueWeek(Date.parse('2026-11-29T21:00:00.000Z')), '2026-11-23');
  assert.equal(dueWeek(Date.parse('2026-11-30T00:00:00.000Z')), '');
  assert.equal(dueWeek(Date.parse('2026-11-30T00:04:59.000Z')), '');
  assert.equal(dueWeek(Date.parse('2026-11-30T00:05:00.000Z')), '2026-11-30');
  assert.equal(dueWeek(Date.parse('2026-11-30T04:06:00.000Z')), '2026-11-30');
  assert.equal(dueWeek(Date.parse('2026-12-02T18:00:00.000Z')), '2026-11-30');
  assert.equal(dueWeek(Date.parse('2026-12-06T23:59:59.000Z')), '2026-11-30');
  assert.equal(dueWeek(Date.parse('2026-12-07T00:04:59.000Z')), '');
  assert.equal(dueWeek(Date.parse('2026-12-07T00:05:00.000Z')), '2026-12-07');
});
