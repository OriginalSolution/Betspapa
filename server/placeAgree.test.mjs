import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBanker } from './banker.mjs';
import { resetBookerCache } from './bookers.mjs';
import { setScoreModel } from './ntScore.mjs';

setScoreModel({ pm: { home: 0.8, over15: 0.8, 'dc-1x': 0.8, btts: 0.8, over25: 0.8 }, band: {}, bro: {}, league: {}, leagueOnly: {} });

const now = Date.parse('2026-11-29T06:00:00.000Z');
const KICK = Date.parse('2026-11-29T16:00:00.000Z');
const NAMES = ['Alpha', 'Bravo', 'Porto', 'Benfica', 'Sporting', 'Braga'];

function fixture(i) {
  return {
    eventId: `sr:match:${9100 + i}`,
    home: `Home ${NAMES[i]}`,
    away: `Away ${NAMES[i]}`,
    homeId: `sr:competitor:${i + 1}`,
    awayId: `sr:competitor:${51 + i}`,
    tournament: 'Primeira Liga',
    country: 'Portugal',
    kickoff: new Date(KICK).toISOString(),
    kickMs: KICK,
    hpos: 6,
    apos: 14,
    tableN: 18,
    odds: { home: 1.4, 'dc-1x': 1.25 },
  };
}

// A SportyBet / Football.com share desk that echoes the booked selections back on read.
function desk({ drift = new Set() } = {}) {
  const slips = new Map();
  const counts = new Map();
  const calls = [];
  const request = async (method, url, opts = {}) => {
    calls.push({ method, url: String(url).replace(/\?.*$/, '') });
    if (String(url).includes('pcUpcomingEvents')) return {};
    if (!/sportybet\.com|football\.com/.test(String(url))) return {};
    if (method === 'POST') {
      const selections = opts.body?.selections || [];
      const host = String(url).includes('football.com') ? 'football' : 'sporty';
      const n = (counts.get(host) || 0) + 1;
      counts.set(host, n);
      const code = `T${n}CODE`;
      slips.set(`${host}:${code}`, selections);
      return { bizCode: 10000, data: { shareCode: code, outcomes: selections.map(() => ({ matchStatus: 'Not start' })) } };
    }
    const code = String(url).split('/').pop().split('?')[0];
    const selections = slips.get(`${String(url).includes('football.com') ? 'football' : 'sporty'}:${code}`);
    if (!selections) return { bizCode: 19000, message: 'unknown code' };
    return {
      bizCode: 10000,
      data: {
        shareCode: code,
        outcomes: selections.map((sel) => ({
          eventId: sel.eventId,
          matchStatus: 'Not start',
          status: 0,
          estimateStartTime: KICK,
          homeTeamName: 'H',
          awayTeamName: 'A',
          markets: [{
            id: sel.marketId,
            specifier: sel.specifier || '',
            outcomes: [{ id: sel.outcomeId, odds: '1.40', isActive: drift.has(sel.eventId) ? 0 : 1, desc: 'Home' }],
          }],
        })),
      },
    };
  };
  return { request, slips, calls };
}

function nerdyFeed(events) {
  const tips = new Map(events.map((event) => [event.eventId, {
    id: event.eventId, home: event.home, away: event.away, tip: 'Home team wins', market: 'home', confidence: 9, tipOdds: 1.4, gate: null,
  }]));
  return { prepare: async () => ({ ready: true, tips, note: '', rows: tips.size, tipped: tips.size }), status: () => ({}) };
}

async function runNerdyTips(events, deskOptions) {
  resetBookerCache();
  const lines = [];
  const sim = desk(deskOptions);
  const engine = createBanker({
    dir: mkdtempSync(join(tmpdir(), 'place-agree-')),
    now: () => now,
    book: true,
    request: sim.request,
    extraBoard: async () => events,
    statsHistory: async () => [],
    nerdyFeed: nerdyFeed(events),
    log: { info: (line) => lines.push(String(line)), error: (line) => lines.push(String(line)) },
  });
  await engine.ensureExtraStrategies('2026-11-29');
  const row = engine.view().strategies.find((entry) => entry.id === 'nerdytips');
  return { parts: row?.today?.parts || [], lines, sim };
}

test('extra-strategy picks (market name only, no marketId) are booked and read back on both desks', async () => {
  const events = [0, 1, 2, 3, 4, 5].map(fixture);
  const { parts, sim } = await runNerdyTips(events);
  assert.equal(parts.length, 1, 'one NerdyTips code is published');
  assert.equal(parts[0].legs.length, 6);
  assert.match(parts[0].code, /^T\d+CODE$/);
  assert.equal(parts[0].football, true);
  assert.equal(parts[0].footballCode, parts[0].code);
  const reads = sim.calls.filter((call) => call.method === 'GET' && /orders\/share\/T\d+CODE/.test(call.url));
  assert.ok(reads.length >= 2, 'read back on SportyBet and Football.com');
});

test('NerdyTips legs priced under the normal band still book (free legs keep their flag through the desks)', async () => {
  const events = [0, 1, 2, 3, 4, 5].map(fixture);
  for (const event of events) event.odds = { home: 1.12 };
  const { parts, lines } = await runNerdyTips(events);
  assert.equal(parts.length, 1, lines.filter((line) => /drop|skip/.test(line)).join('\n'));
  assert.equal(parts[0].legs.length, 6);
});

test('a leg that is suspended on the read-back is dropped and logged, the rest still book', async () => {
  const events = [0, 1, 2, 3, 4, 5].map(fixture);
  const { parts, lines } = await runNerdyTips(events, { drift: new Set([events[5].eventId]) });
  assert.equal(parts.length, 1);
  assert.equal(parts[0].legs.length, 5);
  assert.equal(parts[0].legs.some((leg) => leg.eventId === events[5].eventId), false);
  assert.ok(lines.some((line) => /read-back drop .*Home Braga vs Away Braga.*closed or suspended/.test(line)), lines.join('\n'));
  assert.match(parts[0].code, /^T\d+CODE$/);
  assert.equal(parts[0].footballCode, parts[0].code);
});

test('per-leg drop reasons are logged when the rules remove legs', async () => {
  const events = [0, 1, 2, 3, 4, 5].map(fixture);
  events[0].odds = {};
  const { parts, lines } = await runNerdyTips(events);
  assert.equal(parts.length, 1);
  assert.equal(parts[0].legs.length, 5);
  assert.ok(lines.some((line) => /nerdytips skip Home Alpha vs Away Alpha: no SportyBet Ghana price/.test(line)), lines.join('\n'));
  assert.ok(lines.some((line) => /nerdytips 2026-11-29: 6 rows, 6 with a tip, 6 matched to a fixture, 5 pass the rules/.test(line)), lines.join('\n'));
});

// The desk returns one code for one set of selections, so S28 and a ladder rung can hold the same code.
function sharedCodeDesk() {
  const bySig = new Map();
  const slips = new Map();
  const request = async (method, url, opts = {}) => {
    if (String(url).includes('pcUpcomingEvents')) return {};
    if (!/sportybet\.com|football\.com/.test(String(url))) return {};
    if (method === 'POST') {
      const selections = opts.body?.selections || [];
      const sig = selections.map((sel) => `${sel.eventId}|${sel.marketId}|${sel.outcomeId}`).sort().join(',');
      if (!bySig.has(sig)) bySig.set(sig, `S${bySig.size + 1}SHARED`);
      const code = bySig.get(sig);
      slips.set(code, selections);
      return { bizCode: 10000, data: { shareCode: code, outcomes: selections.map(() => ({ matchStatus: 'Not start' })) } };
    }
    const selections = slips.get(String(url).split('/').pop().split('?')[0]);
    if (!selections) return { bizCode: 19000 };
    return {
      bizCode: 10000,
      data: {
        shareCode: 'x',
        outcomes: selections.map((sel) => ({
          eventId: sel.eventId, matchStatus: 'Not start', status: 0, estimateStartTime: KICK, homeTeamName: 'H', awayTeamName: 'A',
          markets: [{ id: sel.marketId, specifier: sel.specifier || '', outcomes: [{ id: sel.outcomeId, odds: '1.40', isActive: 1, desc: 'Home' }] }],
        })),
      },
    };
  };
  return request;
}

test('retiring a code for one strategy does not kill it for the strategy that shares it', async () => {
  resetBookerCache();
  const events = [0, 1, 2, 3, 4, 5].map(fixture);
  let board = events;
  const tipsOf = () => new Map(board.map((event) => [event.eventId, {
    id: event.eventId, home: event.home, away: event.away, tip: 'Home team wins', market: 'home', confidence: 9, tipOdds: 1.4, gate: null,
  }]));
  const engine = createBanker({
    dir: mkdtempSync(join(tmpdir(), 'shared-code-')),
    now: () => now,
    book: true,
    request: sharedCodeDesk(),
    extraBoard: async () => board,
    statsHistory: async () => [],
    nerdyFeed: { prepare: async () => ({ ready: true, tips: tipsOf(), note: '', rows: 6, tipped: 6 }), status: () => ({}) },
    log: { info: () => {}, error: () => {} },
  });
  const partsOf = (id) => engine.view().strategies.find((entry) => entry.id === id)?.today?.parts || [];
  await engine.ensureExtraStrategies('2026-11-29');
  const first = partsOf('nerdytips')[0]?.code;
  assert.ok(first);
  // Seven fixtures now qualify, so S28 rebooks to a new code while the ladder rung keeps the shared one or rebooks too.
  board = [...events, { ...fixture(5), eventId: 'sr:match:9999', home: 'Home Extra', away: 'Away Extra', homeId: 'sr:competitor:99', awayId: 'sr:competitor:98' }];
  await engine.ensureExtraStrategies('2026-11-29');
  board = [];
  await engine.ensureExtraStrategies('2026-11-29');
  assert.equal(partsOf('nerdytips').length >= 1, true, 'S28 keeps a code after a thin pass');
  assert.ok(partsOf('nerdytips').every((part) => part.code && part.legs.length >= 5));
});
