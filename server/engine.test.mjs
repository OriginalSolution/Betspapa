import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { boardHasCodes, createEngine, holdMasterCodes, preserveBoard } from './engine.mjs';
import { publishEngineSnapshot } from './engineSnapshot.mjs';
import { abandonUpcomingLoads, loadUpcomingEvents } from './upcoming.mjs';

const now = new Date('2026-11-10T12:00:00.000Z');
const events = [
  {
    eventId: 'sr:match:10',
    home: 'Alpha',
    away: 'Beta',
    homeId: 'sr:competitor:4716',
    awayId: 'sr:competitor:4708',
    kickoff: '2026-11-10T18:00:00.000Z',
    tournament: 'Premier League',
    country: 'England',
    hpos: 3,
    apos: 18,
    tableN: 20,
    tableSource: 'live',
    odds: { home: 1.4, draw: 3.4, away: 4.2, 'over-15': 1.22, 'over-25': 1.08 },
  },
];

function recentWins() {
  return Array.from({ length: 10 }, (_, index) => ({
    matchId: index + 1,
    uts: 1_000_000 - index,
    teamIsHome: true,
    neutral: false,
    ftHome: 2,
    ftAway: 1,
    htHome: 1,
    htAway: 0,
    cornersHome: null,
    cornersAway: null,
    cardsHome: null,
    cardsAway: null,
  }));
}

function harness(fetchImpl, request) {
  const logs = [];
  const engine = createEngine({
    dir: mkdtempSync(join(tmpdir(), 'betspapa-engine-')),
    fetchImpl,
    request,
    loadHistories: async () => new Map([[4716, recentWins()], [4708, []]]),
    now: () => now,
    retryMs: 0,
    log: (level, message) => logs.push(`${level}:${message}`),
  });
  return { engine, logs };
}

test('books a qualifying leg, keeps the code, and does not mint one when the desk refuses', async () => {
  let down = true;
  const calls = [];
  const { engine, logs } = harness(
    async () => {
      if (down) throw new Error('timeout');
      return { ok: true, json: async () => ({ events }) };
    },
    async (method, url) => {
      calls.push(url);
      if (url.includes('pcUpcomingEvents')) return {};
      if (url.includes('sportybet.com')) return { bizCode: 10000, data: { shareCode: 'SB1001', outcomes: [{ matchStatus: 'Not start' }] } };
      return {};
    },
  );

  const first = await engine.run();
  assert.equal(first.feedError, 'timeout');
  assert.equal(first.legCount, 0);
  assert.equal(calls.length, 0);
  assert.match(logs.join('\n'), /Fixture attempt 1 failed: timeout/);
  down = false;

  const second = await engine.run();
  assert.equal(second.feedError, null);
  assert.equal(second.legCount, 1);
  assert.equal(second.master.legs[0].market, 'home');
  assert.equal(second.master.legs[0].occurrence, 100);
  assert.equal(second.master.legs[0].sample, '10/10');
  assert.equal(second.master.label, '80%+ Master Slip');
  assert.ok(second.trends.some((trend) => trend.id === '80:over15' && trend.label === '80%+ Over 1.5 goals'));
  assert.equal(second.books.sportybet.parts[0].code, 'SB1001');
  assert.equal(second.books.footballcom.parts.length, 0);
  assert.equal(second.books.betway, undefined);

  const before = calls.length;
  const third = await engine.run();
  assert.equal(third.books.sportybet.parts[0].code, 'SB1001');
  assert.ok(calls.length > before);
  const rebooked = calls.slice(before).filter((url) => url.includes('/orders/share') || url.includes('/share'));
  assert.equal(rebooked.some((url) => url.includes('sportybet.com')), false);
  assert.ok(rebooked.some((url) => url.includes('football.com')));
});

test('an empty cycle keeps the last booked board until those legs kick off', () => {
  const previous = {
    books: { sportybet: { parts: [{ code: 'KEEP1' }] } },
    master: {
      id: 'master',
      legCount: 1,
      legs: [{ eventId: 'sr:match:1', kickoff: '2026-11-10T18:00:00.000Z', odds: 1.4 }],
      books: { sportybet: { parts: [{ code: 'KEEP1' }] } },
    },
    trends: [],
    legs: [{ eventId: 'sr:match:1', kickoff: '2026-11-10T18:00:00.000Z' }],
  };
  const empty = { books: {}, master: { legs: [] }, trends: [], legs: [], issues: [] };
  const kept = preserveBoard(previous, empty, new Date('2026-11-10T12:00:00.000Z'));
  assert.equal(kept.books.sportybet.parts[0].code, 'KEEP1');
  assert.match(kept.issues[0], /last booked board/);
  const afterKick = preserveBoard(previous, empty, new Date('2026-11-10T19:00:00.000Z'));
  assert.equal(boardHasCodes(afterKick), false);
  const atKick = preserveBoard(previous, empty, new Date('2026-11-10T18:00:00.000Z'));
  assert.equal(boardHasCodes(atKick), false);
  const fresh = { books: { sportybet: { parts: [{ code: 'NEW1' }] } }, master: null, trends: [], legs: [] };
  assert.equal(preserveBoard(previous, fresh, new Date('2026-11-10T12:00:00.000Z')).books.sportybet.parts[0].code, 'NEW1');
  const many = {
    ...previous,
    legs: Array.from({ length: 10 }, (_, index) => ({ eventId: `sr:match:${index}`, kickoff: '2026-11-10T18:00:00.000Z' })),
  };
  const thin = {
    books: { sportybet: { parts: [{ code: 'THIN' }] } },
    master: { legs: [{ eventId: 'sr:match:1', kickoff: '2026-11-10T18:00:00.000Z' }, { eventId: 'sr:match:2', kickoff: '2026-11-10T18:00:00.000Z' }] },
    trends: [],
    legs: [{ eventId: 'sr:match:1', kickoff: '2026-11-10T18:00:00.000Z' }, { eventId: 'sr:match:2', kickoff: '2026-11-10T18:00:00.000Z' }],
  };
  const held = preserveBoard(many, thin, new Date('2026-11-10T12:00:00.000Z'));
  assert.equal(held.books.sportybet.parts[0].code, 'KEEP1');
  assert.match(held.issues[0], /30%/);
});

test('a cycle with no master codes keeps the previous master codes', () => {
  const previous = {
    books: { sportybet: { parts: [{ code: 'MASTER1' }] } },
    master: {
      id: 'master',
      legs: [{ eventId: 'sr:match:1', kickoff: '2026-11-10T18:00:00.000Z', odds: 1.4 }],
      books: { sportybet: { parts: [{ code: 'MASTER1', matches: ['sr:match:1'] }] } },
    },
    trends: [],
  };
  const partial = {
    books: { sportybet: { parts: [], error: 'No valid share code.' } },
    master: { id: 'master', legs: [{ eventId: 'sr:match:1', kickoff: '2026-11-10T18:00:00.000Z', odds: 1.4 }], books: {} },
    trends: [{ id: '80:over15', books: { sportybet: { parts: [{ code: 'TREND1' }] } }, legs: [] }],
    issues: [],
  };
  const held = holdMasterCodes(previous, partial, new Date('2026-11-10T12:00:00.000Z'));
  assert.equal(held.master.books.sportybet.parts[0].code, 'MASTER1');
  assert.equal(held.books.sportybet.parts[0].code, 'MASTER1');
  assert.match(held.issues[0], /last master codes/);
  const booked = holdMasterCodes(previous, {
    ...partial,
    master: { ...partial.master, books: { sportybet: { parts: [{ code: 'NEW1' }] } } },
  }, new Date('2026-11-10T12:00:00.000Z'));
  assert.equal(booked.master.books.sportybet.parts[0].code, 'NEW1');
  const started = holdMasterCodes(previous, {
    ...partial,
    master: { id: 'master', legs: [], books: {} },
  }, new Date('2026-11-10T18:00:00.000Z'));
  assert.notEqual(started.master?.books?.sportybet?.parts?.[0]?.code, 'MASTER1');
  assert.equal((started.master?.legs || []).length, 0);
});

test('a missing snapshot token is logged once and the booked board stays on disk', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'betspapa-engine-'));
  const logs = [];
  let fetches = 0;
  const quiet = createEngine({
    dir,
    fetchImpl: async () => ({ ok: true, json: async () => ({ events }) }),
    request: async (method, url) => {
      if (url.includes('pcUpcomingEvents')) return {};
      if (url.includes('sportybet.com')) return { bizCode: 10000, data: { shareCode: 'SB1001', outcomes: [{ matchStatus: 'Not start' }] } };
      return {};
    },
    loadHistories: async () => new Map([[4716, recentWins()], [4708, []]]),
    now: () => now,
    retryMs: 0,
    snapshotToken: '',
    diskGapMs: 0,
    log: (level, message) => logs.push(`${level}:${message}`),
  });
  const board = await quiet.run();
  assert.equal(board.books.sportybet.parts[0].code, 'SB1001');
  const skips = logs.filter((line) => line.includes('No snapshot token'));
  assert.equal(skips.length, 1);
  assert.equal(logs.filter((line) => line.includes('Could not store the booked board: no snapshot token')).length, 0);
  const stored = JSON.parse(readFileSync(join(dir, 'engine-state.json'), 'utf8'));
  assert.equal(stored.books.sportybet.parts[0].code, 'SB1001');
  const blocked = await publishEngineSnapshot({ updatedAt: 'x' }, async () => {
    fetches += 1;
    return { ok: false, status: 500, text: async () => '', json: async () => ({}) };
  }, '');
  assert.equal(fetches, 0);
  assert.deepEqual(blocked, { ok: false, error: 'no snapshot token' });
});

test('a hung fixture feed times out so the cycle can finish', async () => {
  const logs = [];
  const engine = createEngine({
    dir: mkdtempSync(join(tmpdir(), 'betspapa-engine-')),
    loadEvents: () => new Promise(() => {}),
    loadHistories: async () => new Map(),
    now: () => now,
    retryMs: 0,
    feedTimeoutMs: 40,
    log: (level, message) => logs.push(`${level}:${message}`),
  });
  const started = Date.now();
  const board = await engine.run();
  assert.ok(Date.now() - started < 1000);
  assert.equal(board.feedError, 'Fixture feed timed out');
  assert.match(logs.join('\n'), /Fixture feed timed out/);
});

test('an abandoned engine cycle clears the shared upcoming load', async () => {
  abandonUpcomingLoads();
  let calls = 0;
  const stuck = loadUpcomingEvents({
    force: true,
    fetchImpl: () => {
      calls += 1;
      return new Promise(() => {});
    },
    deadlineMs: 5_000,
  });
  stuck.catch(() => {});
  const waitCalls = Date.now();
  while (calls < 1 && Date.now() - waitCalls < 500) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(calls >= 1);

  const engine = createEngine({
    dir: mkdtempSync(join(tmpdir(), 'betspapa-engine-')),
    loadEvents: () => new Promise(() => {}),
    loadHistories: async () => new Map(),
    now: () => now,
    retryMs: 0,
    hangMs: 40,
    feedTimeoutMs: 80,
    log: () => {},
  });
  const hungCycle = engine.run();
  hungCycle.catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(engine.restartIfHung(), true);

  const kickoff = Date.now() + 4 * 3_600_000;
  const page = {
    bizCode: 10000,
    data: {
      totalNum: 1,
      tournaments: [{
        name: 'Premier League',
        events: [{
          eventId: 'sr:match:fresh',
          homeTeamName: 'Fresh Home',
          awayTeamName: 'Fresh Away',
          estimateStartTime: kickoff,
          sport: { category: { name: 'England' } },
          markets: [{ id: '1', outcomes: [{ id: '1', odds: '1.40' }, { id: '2', odds: '4.5' }, { id: '3', odds: '7.0' }] }],
        }],
      }],
    },
  };
  const started = Date.now();
  const events = await loadUpcomingEvents({
    force: true,
    fetchImpl: async () => ({ ok: true, json: async () => page }),
    deadlineMs: 1000,
  });
  assert.ok(Date.now() - started < 1000);
  assert.equal(events[0].eventId, 'sr:match:fresh');
});

test('boot restores a booked snapshot and a failed cycle does not clear it', async () => {
  const engine = createEngine({
    dir: mkdtempSync(join(tmpdir(), 'betspapa-engine-')),
    fetchImpl: async () => {
      throw new Error('down');
    },
    loadHistories: async () => new Map(),
    loadSnapshot: async () => ({
      books: { sportybet: { parts: [{ code: 'KEEP1' }] } },
      master: {
        id: 'master',
        legCount: 1,
        legs: [{ eventId: 'sr:match:1', market: 'home', kickoff: '2026-11-10T18:00:00.000Z', odds: 1.4 }],
        books: { sportybet: { parts: [{ code: 'KEEP1' }] } },
      },
      trends: [],
    }),
    publishSnapshot: async () => false,
    now: () => now,
    retryMs: 0,
    log: () => {},
  });
  assert.equal(await engine.restore(), true);
  assert.equal(engine.getState().books.sportybet.parts[0].code, 'KEEP1');
  const finished = createEngine({
    dir: mkdtempSync(join(tmpdir(), 'betspapa-engine-')),
    fetchImpl: async () => { throw new Error('down'); },
    loadHistories: async () => new Map(),
    loadSnapshot: async () => ({
      books: { sportybet: { parts: [{ code: 'OLD1' }] } },
      master: { id: 'master', legs: [{ eventId: 'sr:match:9', market: 'home', kickoff: '2026-11-09T18:00:00.000Z', odds: 1.4 }], books: { sportybet: { parts: [{ code: 'OLD1' }] } } },
      trends: [],
      tiers: [],
    }),
    now: () => now,
    log: () => {},
  });
  assert.equal(await finished.restore(), false);
  assert.equal(finished.getState().books.sportybet, undefined);
  const after = await engine.run();
  assert.equal(after.books.sportybet.parts[0].code, 'KEEP1');
});
