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
    odds: { home: 1.4, 'dc-1x': 1.25, '1up-home': 1.22, 'dc1up-1x': 1.22 },
  };
}

function formHistory(events, kickMs = KICK) {
  const ids = new Set(['sr:competitor:99', 'sr:competitor:98']);
  for (const event of events || []) {
    if (event?.homeId) ids.add(event.homeId);
    if (event?.awayId) ids.add(event.awayId);
  }
  const rows = [];
  let n = 0;
  for (const id of ids) {
    for (let i = 1; i <= 5; i += 1) {
      n += 1;
      rows.push({
        matchId: 80000 + n,
        eventId: `sr:match:${80000 + n}`,
        kickMs: kickMs - i * 86_400_000,
        ftHome: 2,
        ftAway: 0,
        homeId: id,
        awayId: `sr:competitor:${90000 + n}`,
        home: 'Form',
        away: 'Opp',
        tournament: 'Primeira Liga',
        country: 'Portugal',
      });
    }
  }
  return rows;
}

// A SportyBet / Football.com share desk that echoes the booked selections back on read.
// The two sites share one code space (identical selections give the same code, and a SportyBet code
// reads on Football.com). `absent` events are not listed on Football.com: a Football.com POST that
// holds one is refused, and a Football.com read leaves them out (or refuses the whole read with
// `footballRead: 'refuse'`).
function desk({ drift = new Set(), absent = new Set(), footballRead = 'partial', ctl = {} } = {}) {
  const slips = new Map();
  const bySig = new Map();
  let counter = 0;
  const calls = [];
  const request = async (method, url, opts = {}) => {
    calls.push({ method, url: String(url).replace(/\?.*$/, '') });
    if (String(url).includes('pcUpcomingEvents')) return {};
    if (!/sportybet\.com|football\.com/.test(String(url))) return {};
    const football = String(url).includes('football.com');
    if (method === 'POST') {
      const selections = opts.body?.selections || [];
      if (football && selections.some((sel) => absent.has(sel.eventId))) return { bizCode: 4200, message: 'event not available' };
      const sig = selections.map((sel) => `${sel.eventId}|${sel.marketId}|${sel.outcomeId}`).sort().join(',');
      let code = bySig.get(sig);
      if (!code) {
        counter += 1;
        code = `T${counter}CODE`;
        bySig.set(sig, code);
        slips.set(code, selections);
      }
      return { bizCode: 10000, data: { shareCode: code, outcomes: selections.map(() => ({ matchStatus: 'Not start' })) } };
    }
    if (ctl.failReads) return ctl.failReads;
    const code = String(url).split('/').pop().split('?')[0];
    let selections = slips.get(code);
    if (!selections) return { bizCode: 19000, message: 'unknown code' };
    if (football && selections.some((sel) => absent.has(sel.eventId))) {
      if (footballRead === 'refuse') return { bizCode: 4200, message: 'event not available' };
      selections = selections.filter((sel) => !absent.has(sel.eventId));
    }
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
            outcomes: [{ id: sel.outcomeId, odds: '1.22', isActive: drift.has(sel.eventId) ? 0 : 1, desc: 'Home' }],
          }],
        })),
      },
    };
  };
  return { request, slips, calls };
}

function nerdyFeed(events) {
  const tipsOf = () => new Map(events.map((event) => [event.eventId, {
    id: event.eventId, home: event.home, away: event.away, tip: 'Home team wins', market: 'home', confidence: 9, tipOdds: 1.4, gate: null,
  }]));
  return { prepare: async () => { const tips = tipsOf(); return { ready: true, tips, note: '', rows: tips.size, tipped: tips.size }; }, status: () => ({}) };
}

async function runNerdyTips(events, deskOptions, strategy = 'nerdytips') {
  resetBookerCache();
  const lines = [];
  const sim = desk(deskOptions);
  const engine = createBanker({
    dir: mkdtempSync(join(tmpdir(), 'place-agree-')),
    now: () => now,
    book: true,
    request: sim.request,
    extraBoard: async () => events,
    statsHistory: async () => formHistory(events),
    nerdyFeed: nerdyFeed(events),
    log: { info: (line) => lines.push(String(line)), error: (line) => lines.push(String(line)) },
  });
  await engine.ensureExtraStrategies('2026-11-29');
  const row = engine.view().strategies.find((entry) => entry.id === strategy);
  return { parts: row?.today?.parts || [], lines, sim, engine };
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

test('a NerdyTips home tip books as 1UP only when that price is under 1.31', async () => {
  const events = [0, 1, 2, 3, 4, 5].map(fixture);
  for (const event of events) event.odds = { home: 1.12, '1up-home': 1.12 };
  const low = await runNerdyTips(events);
  assert.equal(low.parts.length, 0, low.lines.filter((line) => /drop|skip/.test(line)).join('\n'));
  const priced = [0, 1, 2, 3, 4, 5].map(fixture);
  const booked = await runNerdyTips(priced);
  assert.equal(booked.parts.length, 1, booked.lines.filter((line) => /drop|skip/.test(line)).join('\n'));
  assert.equal(booked.parts[0].legs.length, 6);
  assert.equal(booked.parts[0].legs.every((leg) => leg.market === '1up-home' && leg.odds < 1.31), true);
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
  assert.ok(lines.some((line) => /nerdytips skip Home Alpha vs Away Alpha: no SportyBet 1UP price/.test(line)), lines.join('\n'));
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
    statsHistory: async () => formHistory(board),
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

test('a leg Football.com does not list no longer blanks the Football.com code: the slip gets one for the other legs', async () => {
  const events = [0, 1, 2, 3, 4, 5].map(fixture);
  const { parts, lines } = await runNerdyTips(events, { absent: new Set([events[2].eventId]) });
  assert.equal(parts.length, 1);
  assert.equal(parts[0].legs.length, 6, 'the SportyBet code keeps every leg');
  assert.equal(parts[0].football, true, lines.join('\n'));
  assert.notEqual(parts[0].footballCode, parts[0].code);
  assert.match(parts[0].footballCode, /^T\d+CODE$/);
  assert.equal(parts[0].footballLegs, 5);
  assert.deepEqual(parts[0].footballMissing, ['Home Porto vs Away Porto']);
  assert.match(parts[0].footballLink, new RegExp(parts[0].footballCode));
});

test('when Football.com refuses to read a SportyBet code, the legs are probed one by one and a Football.com code still books', async () => {
  const events = [0, 1, 2, 3, 4, 5].map(fixture);
  const { parts, lines } = await runNerdyTips(events, { absent: new Set([events[4].eventId]), footballRead: 'refuse' });
  assert.equal(parts.length, 1);
  assert.equal(parts[0].football, true, lines.join('\n'));
  assert.equal(parts[0].footballLegs, 5);
  assert.deepEqual(parts[0].footballMissing, ['Home Sporting vs Away Sporting']);
});

test('a Football.com code needs at least 5 of the legs; otherwise the SportyBet code stands alone', async () => {
  const events = [0, 1, 2, 3, 4, 5].map(fixture);
  const { parts } = await runNerdyTips(events, { absent: new Set([events[0].eventId, events[1].eventId]) });
  assert.equal(parts.length, 1);
  assert.equal(parts[0].football, false);
  assert.equal(parts[0].footballCode, '');
});

test('a separate Football.com code survives the next read of the SportyBet code', async () => {
  const events = [0, 1, 2, 3, 4, 5].map(fixture);
  const { engine } = await runNerdyTips(events, { absent: new Set([events[2].eventId]) });
  await engine.refresh();
  const part = engine.view().strategies.find((entry) => entry.id === 'nerdytips')?.today?.parts?.[0];
  assert.equal(part.football, true);
  assert.equal(part.footballLegs, 5);
});

test('a booked NerdyTips code stays the day\'s code when new tips arrive; only an unavailable leg re-books it', async () => {
  const events = [0, 1, 2, 3, 4, 5].map(fixture);
  const drift = new Set();
  const board = events.slice(0, 5);
  const { parts, sim, engine } = await runNerdyTips(board, { drift });
  assert.equal(parts.length, 1);
  assert.equal(parts[0].legs.length, 5);
  const first = parts[0].code;
  const posts = sim.calls.filter((call) => call.method === 'POST').length;
  // A later pull with one more qualifying tip: no re-book.
  board.push(events[5]);
  await engine.ensureExtraStrategies('2026-11-29', { force: false });
  const again = engine.view().strategies.find((entry) => entry.id === 'nerdytips').today.parts;
  assert.equal(again[0].code, first);
  // 1UP early is not a one-per-day code, so the extra qualifying match rebooks that slip. NerdyTips 50 does not.
  assert.equal(sim.calls.filter((call) => call.method === 'POST').length, posts + 1, 'NerdyTips 50 was not booked again');
  // A leg is suspended on the read-back: the code is replaced.
  drift.add(events[1].eventId);
  await engine.refresh();
  await engine.ensureExtraStrategies('2026-11-29', { force: false });
  const after = engine.view().strategies.find((entry) => entry.id === 'nerdytips').today.parts;
  assert.equal(after.length, 1);
  assert.notEqual(after[0].code, first);
  assert.equal(after[0].legs.some((leg) => leg.eventId === events[1].eventId), false);
});

test('a failed or rate-limited read-back never hides an unstarted booked code', async () => {
  const events = [0, 1, 2, 3, 4, 5].map(fixture);
  const ctl = {};
  const { parts, engine } = await runNerdyTips(events, { ctl });
  assert.equal(parts.length, 1);
  for (const answer of [{}, { bizCode: 19411, message: 'Rate Limit' }, { bizCode: 19000, message: 'unknown code' }]) {
    ctl.failReads = answer;
    engine.state.readAt = '';
    await engine.refresh();
    const shown = engine.view().strategies.find((entry) => entry.id === 'nerdytips').today.parts;
    assert.equal(shown.length, 1, `still shown after ${JSON.stringify(answer)}`);
    assert.equal(shown[0].code, parts[0].code);
  }
});

test('a code with a BTTS leg reads back (it used to fail as "market not in the Banker list")', async () => {
  const { parseShare } = await import('./bankerRead.mjs');
  const body = { bizCode: 10000, data: { shareCode: 'ABC123', outcomes: [{ eventId: 'sr:match:1', matchStatus: 'Not start', markets: [{ id: '29', outcomes: [{ id: '74', odds: '1.40', isActive: 1, desc: 'Yes' }] }] }] } };
  assert.equal(parseShare('ABC123', body).ok, true);
});
