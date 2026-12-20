import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBanker, pruneSupersededCodes, restoreEligibleRetired } from './banker.mjs';
import { pruneHistoryCache } from './history.mjs';

const NOW = Date.parse('2026-12-18T12:00:00.000Z');
const DAY = '2026-12-18';
const YESTERDAY = '2026-12-17';
const FUTURE = Date.parse('2026-12-18T18:00:00.000Z');
const PAST = Date.parse('2026-12-18T09:00:00.000Z');

function legs(kick = FUTURE) {
  return [1, 2, 3, 4, 5].map((id) => ({
    eventId: `sr:match:${id}`,
    home: `Home ${id}`,
    away: `Away ${id}`,
    kickMs: kick,
    gradeStatus: '',
    status: 'Not start',
  }));
}

function row(code, patch = {}) {
  const kick = patch.firstKick ?? FUTURE;
  return {
    code,
    strategy: 'classic',
    slot: 'daily',
    day: DAY,
    week: '2026-12-14',
    readOk: false,
    superseded: true,
    seed: false,
    frozen: false,
    legs: legs(kick > NOW ? FUTURE : PAST),
    firstKick: kick,
    lastKick: kick,
    ...patch,
  };
}

test('pruneSupersededCodes drops old, replaced, frozen, and started retired rows and keeps live codes', () => {
  const state = {
    codes: {
      LIVE1: row('LIVE1', { superseded: false, readOk: true }),
      KEEP1: row('KEEP1'),
      OLD1: row('OLD1', { day: YESTERDAY }),
      REPL1: row('REPL1', { replaced: 'NEW11' }),
      FRZ1: row('FRZ1', { frozen: true }),
      START1: row('START1', { firstKick: PAST, legs: legs(PAST) }),
      WEEK1: row('WEEK1', { slot: 'week', day: '' }),
      SETTLED: row('SETTLED', { superseded: false, readOk: true, day: YESTERDAY, legs: legs(PAST).map((leg) => ({ ...leg, gradeStatus: 'won' })) }),
    },
    order: {
      [`classic:daily:${DAY}`]: ['LIVE1', 'KEEP1', 'REPL1', 'FRZ1', 'START1'],
      [`classic:daily:${YESTERDAY}`]: ['OLD1', 'SETTLED'],
      'classic:week:2026-12-14': ['WEEK1'],
    },
  };

  assert.equal(restoreEligibleRetired(state.codes.KEEP1, NOW), true);
  assert.equal(restoreEligibleRetired(state.codes.OLD1, NOW), false);
  assert.equal(restoreEligibleRetired(state.codes.REPL1, NOW), false);
  assert.equal(pruneSupersededCodes(state, NOW), 5);
  assert.deepEqual(Object.keys(state.codes).sort(), ['KEEP1', 'LIVE1', 'SETTLED']);
  assert.equal(state.codes.LIVE1.superseded, false);
  assert.equal(state.codes.SETTLED.superseded, false);
  assert.equal(state.codes.KEEP1.superseded, true);
  assert.deepEqual(state.order[`classic:daily:${DAY}`], ['LIVE1', 'KEEP1']);
  assert.deepEqual(state.order[`classic:daily:${YESTERDAY}`], ['SETTLED']);
  assert.deepEqual(state.order['classic:week:2026-12-14'], []);
});

test('boot prune writes the smaller banker store and leaves today unstarted retired rows', () => {
  const dir = mkdtempSync(join(tmpdir(), 'prune-boot-'));
  mkdirSync(join(dir, 'banker'), { recursive: true });
  writeFileSync(join(dir, 'banker', 'state.json'), JSON.stringify({
    version: 1,
    since: '2026-12-18T08:00:00.000Z',
    ready: true,
    readAt: '2026-12-18T11:00:00.000Z',
    codes: {
      LIVE1: row('LIVE1', { superseded: false, readOk: true }),
      KEEP1: row('KEEP1'),
      OLD1: row('OLD1', { day: YESTERDAY }),
      REPL1: row('REPL1', { replaced: 'LIVE1' }),
    },
    order: {
      [`classic:daily:${DAY}`]: ['LIVE1', 'KEEP1', 'REPL1'],
      [`classic:daily:${YESTERDAY}`]: ['OLD1'],
    },
    empty: {},
    notices: [],
    pending: [],
    sent: {},
  }));
  createBanker({ dir, now: () => NOW, book: false, request: async () => ({}) });
  const saved = JSON.parse(readFileSync(join(dir, 'banker', 'state.json'), 'utf8'));
  assert.equal(saved.codes.OLD1, undefined);
  assert.equal(saved.codes.REPL1, undefined);
  assert.equal(saved.codes.LIVE1.superseded, false);
  assert.equal(saved.codes.KEEP1.superseded, true);
  assert.deepEqual(saved.order[`classic:daily:${DAY}`], ['LIVE1', 'KEEP1']);
  assert.deepEqual(saved.order[`classic:daily:${YESTERDAY}`], []);
});

test('a banker pass prunes replaced retired rows after the retirement has been saved', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'prune-tick-'));
  mkdirSync(join(dir, 'banker'), { recursive: true });
  writeFileSync(join(dir, 'banker', 'state.json'), JSON.stringify({
    version: 1,
    since: '2026-12-18T08:00:00.000Z',
    ready: true,
    readAt: '2026-12-18T11:00:00.000Z',
    codes: {
      LIVE1: row('LIVE1', { superseded: false, readOk: true }),
      KEEP1: row('KEEP1'),
      REPL1: row('REPL1', { replaced: 'LIVE1' }),
    },
    order: { [`classic:daily:${DAY}`]: ['LIVE1', 'KEEP1'] },
    empty: {},
    notices: [],
    pending: [],
    sent: {},
  }));
  const banker = createBanker({ dir, now: () => NOW, book: false, request: async () => ({}) });
  assert.equal(banker.state.codes.REPL1, undefined, 'boot already drops a replaced retired row');
  banker.state.codes.REPL2 = row('REPL2', { replaced: 'LIVE1' });
  banker.state.order[`classic:daily:${DAY}`] = ['LIVE1', 'KEEP1', 'REPL2'];
  await banker.tick();
  const saved = JSON.parse(readFileSync(join(dir, 'banker', 'state.json'), 'utf8'));
  assert.equal(saved.codes.REPL2, undefined);
  assert.equal(saved.codes.KEEP1.superseded, true);
  assert.equal(saved.codes.LIVE1.superseded, false);
  assert.equal(saved.order[`classic:daily:${DAY}`].includes('REPL2'), false);
});

test('form history cache drops unused and stale teams', () => {
  const cache = {
    teams: new Map([
      [1, { at: NOW, rows: [{ matchId: 1 }] }],
      [2, { at: NOW - 3 * 60 * 60 * 1000, rows: [{ matchId: 2 }] }],
      [3, { at: NOW, rows: [{ matchId: 3 }] }],
    ]),
    stats: new Map(),
  };
  assert.equal(pruneHistoryCache(cache, { keepIds: [1], now: NOW }), 2);
  assert.deepEqual([...cache.teams.keys()], [1]);
});
