import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBanker } from './banker.mjs';

const NOW = Date.parse('2026-12-18T12:00:00.000Z');
const DAY = '2026-12-18';
const FUTURE = Date.parse('2026-12-18T18:00:00.000Z');
const PAST = Date.parse('2026-12-18T09:00:00.000Z');

function storedLeg(id, patch = {}) {
  const kick = patch.kickMs || FUTURE;
  return {
    eventId: `sr:match:${id}`,
    home: `Home ${id}`,
    away: `Away ${id}`,
    country: 'England',
    league: 'Premier League',
    market: 'over15',
    grade: 'over15',
    label: 'Over 1.5',
    odds: 1.25,
    marketId: '18',
    outcomeId: '12',
    specifier: 'total=1.5',
    gradeStatus: '',
    status: 'Not start',
    kickMs: kick,
    estimateStartTime: kick,
    startTime: kick,
    open: true,
    hpos: 8,
    apos: 12,
    tableN: 20,
    tableSource: 'live',
    ...patch,
  };
}

function vietnam(kick = FUTURE) {
  return storedLeg(90, {
    home: 'Hanoi FC',
    away: 'Hai Phong',
    country: 'Vietnam',
    league: 'V.League 1',
    kickMs: kick,
    estimateStartTime: kick,
    startTime: kick,
  });
}

function slip(code, strategy, legs, patch = {}) {
  const kicks = legs.map((leg) => Number(leg.kickMs) || 0).filter(Boolean);
  return {
    code,
    strategy,
    slot: 'daily',
    day: DAY,
    week: '2026-12-14',
    readOk: true,
    superseded: false,
    seed: false,
    frozen: false,
    legs,
    totalOdds: 4,
    firstKick: kicks.length ? Math.min(...kicks) : 0,
    lastKick: kicks.length ? Math.max(...kicks) : 0,
    ...patch,
  };
}

function writeBank(dir, codes, order) {
  mkdirSync(join(dir, 'banker'), { recursive: true });
  writeFileSync(join(dir, 'banker', 'state.json'), JSON.stringify({
    version: 1,
    since: '2026-12-18T08:00:00.000Z',
    ready: true,
    readAt: '2026-12-18T11:00:00.000Z',
    codes,
    order,
    empty: {},
    notices: [],
    pending: [],
    sent: {},
  }));
}

test('an unstarted stored slip is hidden until rebook, a short one is retired, and a started or settled one is not rebooked', () => {
  const dir = mkdtempSync(join(tmpdir(), 'excluded-rebook-view-'));
  const open = slip('9EV0BL', 'classic', [1, 2, 3, 4, 5].map((id) => storedLeg(id)).concat(vietnam()));
  const short = slip('DYNC83', 'gold', [6, 7, 8, 9].map((id) => storedLeg(id)).concat(vietnam()));
  const started = slip('ASEGMZ', 'shield', [11, 12, 13, 14, 15].map((id) => storedLeg(id, { kickMs: PAST, estimateStartTime: PAST, startTime: PAST })).concat(vietnam(PAST)));
  const settled = slip('DYD3VC', 'ladder', [21, 22, 23, 24, 25].map((id) => storedLeg(id, { gradeStatus: 'won', status: 'Ended' })).concat(vietnam()));
  settled.legs[0].gradeStatus = 'lost';
  writeBank(dir, { '9EV0BL': open, DYNC83: short, ASEGMZ: started, DYD3VC: settled }, {
    [`classic:daily:${DAY}`]: ['9EV0BL'],
    [`gold:daily:${DAY}`]: ['DYNC83'],
    [`shield:daily:${DAY}`]: ['ASEGMZ'],
    [`ladder:daily:${DAY}`]: ['DYD3VC'],
  });
  const banker = createBanker({ dir, now: () => NOW, book: false, request: async () => ({}) });
  const view = banker.view();
  const parts = (id) => view.strategies.find((row) => row.id === id).today.parts;
  assert.deepEqual(parts('classic'), [], 'the old share code is not served');
  assert.deepEqual(parts('gold'), []);
  assert.deepEqual(parts('shield'), []);
  assert.deepEqual(parts('ladder'), []);
  const saved = JSON.parse(readFileSync(join(dir, 'banker', 'state.json'), 'utf8'));
  assert.equal(saved.codes['9EV0BL'].superseded, false, 'five clean unstarted legs stay available to rebook');
  assert.equal(saved.codes['9EV0BL'].readOk, true);
  assert.equal(saved.codes.DYNC83.superseded, true, 'fewer than 5 clean legs is retired');
  assert.equal(saved.codes.ASEGMZ.superseded, false, 'a kicked-off code is locked, not retired');
  assert.equal(saved.codes.DYD3VC.superseded, true, 'a settled slip is retired rather than rebooked');
  assert.equal(parts('classic').some((part) => part.code === '9EV0BL'), false);
  assert.equal(JSON.stringify(view.strategies).includes('Hanoi FC'), false);
});

test('a slip retired today for a Vietnam leg is rebooked from its unstarted clean legs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'excluded-rebook-book-'));
  const retired = slip('B0KV3Y', 'nerdytips', [31, 32, 33, 34, 35].map((id) => storedLeg(id)).concat(vietnam()), {
    superseded: true,
    readOk: false,
  });
  writeBank(dir, { B0KV3Y: retired }, { [`nerdytips:daily:${DAY}`]: [] });
  const booked = [];
  const banker = createBanker({
    dir,
    now: () => NOW,
    book: true,
    request: async () => ({}),
    bookAgree: async (group) => {
      booked.push(group);
      return [{ code: 'CLEAN9', football: false, footballCode: '', legs: group }];
    },
  });
  await banker.ensureExtraStrategies(DAY);
  assert.equal(booked.length, 1);
  assert.equal(booked[0].length, 5);
  assert.equal(booked[0].some((leg) => leg.home === 'Hanoi FC'), false);
  const view = banker.view();
  const parts = view.strategies.find((row) => row.id === 'nerdytips').today.parts;
  assert.equal(parts.length, 1);
  assert.equal(parts[0].code, 'CLEAN9');
  assert.equal(parts[0].legCount, 5);
  assert.equal(parts[0].legs.some((leg) => leg.home === 'Hanoi FC'), false);
  const saved = JSON.parse(readFileSync(join(dir, 'banker', 'state.json'), 'utf8'));
  assert.equal(saved.codes.B0KV3Y.superseded, true);
  assert.deepEqual(saved.order[`nerdytips:daily:${DAY}`], ['CLEAN9']);
  assert.equal(parts.some((part) => part.code === 'B0KV3Y'), false);
  assert.equal(JSON.stringify(parts).includes('Hanoi FC'), false);
  assert.equal(JSON.stringify(view.dailies[DAY].nerdytips.parts).includes('B0KV3Y'), false);
});
