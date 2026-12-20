import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { Readable } from 'node:stream';
import test from 'node:test';
import { createBanker } from './banker.mjs';
import { compactRow, createSureHistoryStore, expandRow, extraMatchesFor, handleSureHistoryApi, parseSureHistory } from './sureHistory.mjs';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-11T06:00:00.000Z');
const WORDS = ['Amber', 'Basil', 'Coral', 'Dune', 'Ember', 'Fjord', 'Grove', 'Heath', 'Iris', 'Jade', 'Kelp', 'Linen', 'Maple', 'Nectar', 'Onyx', 'Pearl', 'Quartz', 'Ridge', 'Sage', 'Tide', 'Umber', 'Vale', 'Willow', 'Yarrow', 'Zephyr', 'Aspen', 'Birch', 'Cedar', 'Daisy', 'Elm', 'Fern', 'Gorse', 'Hazel', 'Ivy', 'Juniper', 'Kale', 'Laurel', 'Myrtle', 'Nettle', 'Olive'];

const row = (over = {}) => ({
  matchId: 5001, uts: Math.floor((NOW - 3 * DAY) / 1000), teamIsHome: true, neutral: false, ftHome: 2, ftAway: 1, htHome: 1, htAway: 0,
  tournament: 'Liga Test', country: 'Testland', homeId: 'sr:competitor:7', awayId: 'sr:competitor:8', home: 'Seven FC', away: 'Eight FC', seasonId: 99, oppId: 'sr:competitor:8', ...over,
});

test('a compact row round-trips and parseSureHistory drops bad rows and teams', () => {
  const back = expandRow(compactRow(row()));
  assert.equal(back.homeId, 'sr:competitor:7');
  assert.equal(back.oppId, 'sr:competitor:8');
  assert.equal(back.ftHome, 2);
  const parsed = parseSureHistory({
    teams: {
      7: [compactRow(row()), compactRow(row({ matchId: 'x' })), [1, 2, 3], compactRow(row({ ftHome: 99, matchId: 5002 })), compactRow(row({ uts: Math.floor(NOW / 1000) + 10 * 86400, matchId: 5003 }))],
      abc: [compactRow(row())],
      9: 'nope',
      11: [],
    },
  }, NOW);
  assert.equal(parsed.teams.size, 1);
  assert.equal(parsed.rows, 1);
  assert.equal(parsed.badRows, 4);
  assert.equal(parsed.badTeams, 3);
});

test('the store merges pushes, prunes old teams and serves finished matches once', () => {
  let clock = NOW;
  const store = createSureHistoryStore(mkdtempSync(join(tmpdir(), 'sh-')), { now: () => clock });
  assert.equal(store.matches(clock).length, 0);
  assert.ok(store.save(parseSureHistory({ teams: { 7: [compactRow(row()), compactRow(row({ matchId: 5002, uts: Math.floor((NOW - 6 * DAY) / 1000) }))], 8: [compactRow(row({ teamIsHome: false }))] } }, NOW)));
  const list = store.matches(clock);
  assert.equal(list.length, 2, 'the match both teams played is one match');
  assert.deepEqual(extraMatchesFor([{ matchId: 5001 }], list).map((match) => match.matchId), [5002]);
  assert.equal(store.status().teams, 2);
  // A newer push for team 7 replaces its rows; team 8 is untouched.
  clock = NOW + DAY;
  assert.ok(store.save(parseSureHistory({ teams: { 7: [compactRow(row({ matchId: 5003, uts: Math.floor((NOW - 1 * DAY) / 1000) }))] } }, clock)));
  assert.equal(store.status().rows, 2);
  // Teams not refreshed for 6+ days are dropped.
  clock = NOW + 8 * DAY;
  assert.ok(store.save(parseSureHistory({ teams: { 9: [compactRow(row({ matchId: 5009, uts: Math.floor((clock - 2 * DAY) / 1000) }))] } }, clock)));
  assert.equal(store.status().teams, 1);
});

function fakeReq(body, headers = {}) {
  const req = Readable.from([body]);
  req.headers = headers;
  req.method = 'POST';
  return req;
}
function fakeRes() {
  const out = { status: 0, body: null };
  out.writeHead = (status) => { out.status = status; };
  out.end = (data) => { out.body = JSON.parse(data); };
  return out;
}

test('POST /api/sure/history needs auth, takes gzip, stores and runs the sure booking pass', async () => {
  process.env.SURE_HISTORY_TOKEN = 'x'.repeat(20);
  try {
    const calls = [];
    const banker = {
      sureHistory: createSureHistoryStore(mkdtempSync(join(tmpdir(), 'sh-')), { now: () => NOW }),
      sureSummary: () => [],
      ensureExtraStrategies: async (day, opts) => { calls.push(opts); },
    };
    const url = new URL('http://x/api/sure/history?wait=1');
    const payload = gzipSync(JSON.stringify({ teams: { 7: [compactRow(row())] } }));
    let res = fakeRes();
    await handleSureHistoryApi(fakeReq(payload, { 'content-encoding': 'gzip' }), res, url, { banker, now: () => NOW });
    assert.equal(res.status, 401);
    res = fakeRes();
    await handleSureHistoryApi(fakeReq(payload, { 'content-encoding': 'gzip', authorization: `Bearer ${'x'.repeat(20)}` }), res, url, { banker, now: () => NOW });
    assert.equal(res.status, 200);
    assert.equal(res.body.teams, 1);
    assert.equal(res.body.booked, true);
    assert.deepEqual(calls, [{ sureOnly: true }]);
    res = fakeRes();
    await handleSureHistoryApi(fakeReq(JSON.stringify({ teams: { 7: [[1]] } }), { authorization: `Bearer ${'x'.repeat(20)}` }), res, url, { banker, now: () => NOW });
    assert.equal(res.status, 400);
  } finally {
    delete process.env.SURE_HISTORY_TOKEN;
  }
});

function teamRows(teamUid, home, n) {
  // Ten finished games in which the team scored twice and the opponent also scored (2-1) or lost 0-2 away.
  return Array.from({ length: n }, (_, g) => compactRow(row({
    matchId: 700000 + teamUid * 20 + g, uts: Math.floor((NOW - (12 - g) * 3 * DAY) / 1000), teamIsHome: home, ftHome: home ? 2 : 1, ftAway: home ? 1 : 2,
    homeId: `sr:competitor:${home ? teamUid : 40000 + g}`, awayId: `sr:competitor:${home ? 40000 + g : teamUid}`, home: home ? `${teamUid}` : `Opp ${g}`, away: home ? `Opp ${g}` : `${teamUid}`,
  })));
}

test('S35 books from box-pushed history when the server has none of its own', async () => {
  const board = Array.from({ length: 40 }, (_, i) => ({
    eventId: `sr:match:${9000 + i}`, home: `${WORDS[i]} City`, away: `${WORDS[i]} Rovers`, homeId: `sr:competitor:${1000 + i}`, awayId: `sr:competitor:${3000 + i}`,
    tournament: 'Liga Test', country: 'Testland', kickoff: '2026-12-11T18:00:00.000Z', odds: { 'home-over-05': 1.25 },
    hpos: 4, apos: 12, tableN: 18, tableSource: 'live',
  }));
  const booked = [];
  const engine = createBanker({
    dir: mkdtempSync(join(tmpdir(), 'sure-')), now: () => NOW, book: true, request: async () => ({}), extraBoard: async () => board, statsHistory: async () => [],
    bookAgree: async (group) => { booked.push(group); return [{ code: `S${booked.length}`, football: true, footballCode: `F${booked.length}`, legs: group }]; },
  });
  await engine.ensureExtraStrategies('2026-12-11', { sureOnly: true });
  assert.equal(engine.view().dailies['2026-12-11'].sure80.parts.length, 0, 'no history, no code');
  const teams = {};
  board.forEach((event, i) => { teams[1000 + i] = teamRows(1000 + i, true, 10); teams[3000 + i] = teamRows(3000 + i, false, 10); });
  assert.ok(engine.sureHistory.save(parseSureHistory({ teams }, NOW)));
  await engine.ensureExtraStrategies('2026-12-11', { sureOnly: true });
  const day = engine.view().dailies['2026-12-11'];
  assert.ok(day.sure80.parts.length >= 1, day.sure80.empty);
  assert.ok(day.sure80.parts.every((part) => part.totalOdds >= 25 && part.legCount <= 25));
  const summary = engine.sureSummary();
  assert.equal(summary.find((item) => item.id === 'sure80').codes.length, day.sure80.parts.length);
});
