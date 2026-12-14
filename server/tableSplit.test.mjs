import test from 'node:test';
import assert from 'node:assert/strict';
import { analyse, applyResult, bandOf, bustRows, buildTableSplit, ledgerEntries, legShape, newState, positionsFrom, rankTable, tableSplitMarkdown, tippedSide, zScore } from './tableSplit.mjs';
import { eventPositions, findSportradarMatch, finishedMatches, pickTable, reduceTables, verifySeason } from './legPositions.mjs';

test('bandOf splits a 20-team table into five bands', () => {
  assert.equal(bandOf(1, 20), 'top5');
  assert.equal(bandOf(5, 20), 'top5');
  assert.equal(bandOf(6, 20), 'upper-mid');
  assert.equal(bandOf(10, 20), 'upper-mid');
  assert.equal(bandOf(11, 20), 'lower-mid');
  assert.equal(bandOf(15, 20), 'lower-mid');
  assert.equal(bandOf(16, 20), 'bot4-5');
  assert.equal(bandOf(17, 20), 'bot4-5');
  assert.equal(bandOf(18, 20), 'bot3');
  assert.equal(bandOf(3, 6), null, 'tables under 8 have no bands');
});

test('standings: overall, home-only and away-only tables', () => {
  const state = newState();
  applyResult(state, 'A', 'B', 2, 0); // A home win
  applyResult(state, 'B', 'C', 1, 1);
  applyResult(state, 'C', 'A', 0, 3); // A away win
  applyResult(state, 'B', 'A', 0, 0);
  const all = rankTable(state, 'all');
  assert.equal(all.get('A'), 1);
  const home = rankTable(state, 'home');
  assert.equal(home.get('A'), 1); // 3 home points
  const away = rankTable(state, 'away');
  assert.equal(away.get('A'), 1); // 4 away points
  const p = positionsFrom(state, 'B', 'C');
  assert.equal(p.n, 3);
  assert.equal(p.homeGp, 2);
  assert.equal(p.awayGp, 1);
  assert.equal(positionsFrom(state, 'B', 'Z'), null);
});

test('tippedSide maps backing markets to a side and leaves totals alone', () => {
  assert.equal(tippedSide('dc-1x'), 'home');
  assert.equal(tippedSide('dc-x2'), 'away');
  assert.equal(tippedSide('away-score'), 'away');
  assert.equal(tippedSide('over15'), null);
});

test('legShape: gap is positive when the tipped side is higher, on both tables', () => {
  const e = { market: 'dc-x2', n: 20, hpos: 15, apos: 4, hposS: 9, aposS: 12 };
  const s = legShape(e);
  assert.equal(s.side, 'away');
  assert.equal(s.gap, 11);
  assert.equal(s.gapS, -3);
  assert.equal(s.key, 'tipped top5 v lower-mid');
  const t = legShape({ market: 'over25', n: 20, hpos: 19, apos: 2, hposS: 3, aposS: 3 });
  assert.equal(t.key, 'top5 v bot3');
  assert.equal(t.keyS, 'top5 v top5');
});

test('analyse counts hits, flat-stake profit and the split test', () => {
  const entries = [];
  const add = (n, won, extra) => { for (let i = 0; i < n; i += 1) entries.push({ market: 'home', hit: won, odds: 1.5, league: 'X', n: 20, ...extra }); };
  add(30, true, { hpos: 2, apos: 15, hposS: 2, aposS: 14 });
  add(10, false, { hpos: 2, apos: 15, hposS: 2, aposS: 14 });
  add(10, true, { hpos: 2, apos: 15, hposS: 15, aposS: 3 });
  add(30, false, { hpos: 2, apos: 15, hposS: 15, aposS: 3 });
  const out = analyse(entries, { minN: 30 });
  const m = out.markets.home;
  assert.equal(m.n, 80);
  assert.equal(m.won, 40);
  assert.equal(m.profit, 0.5 * 40 - 40);
  const t = m.splitTest.insideOverallHigher;
  assert.equal(t.higherOnSplit.n, 40);
  assert.equal(t.notHigherOnSplit.n, 40);
  assert.equal(t.diffPts, 50);
  assert.ok(t.z > 4);
  assert.equal(zScore(0, 0, 1, 1), null);
});

test('ledger entries count one pick per event and market, and bust rows carry both positions', () => {
  const leg = (strategy, outcome, extra = {}) => ({ type: 'leg', day: '2026-12-13', strategy, code: 'C', eventId: 'sr:match:1', match: 'SK Brann v Aalesunds FK', league: 'Eliteserien', country: null, market: 'home-over15', price: 1.29, outcome, ft: '0-2', badLuck: null, ...extra });
  const legs = [leg('nerdyladder', 'bust', { badLuck: [{ kind: 'penalty-missed', minute: "88'" }] }), leg('nerdytreble', 'bust')];
  const positions = new Map([['sr:match:1', { status: 'ok', tableN: 16, hpos: 7, apos: 15, hposS: 7, aposS: 10 }]]);
  const entries = ledgerEntries(legs, positions);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].codes, 2);
  const rows = bustRows(entries, { from: '2026-12-08' });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].hpos, 7);
  assert.equal(rows[0].aposS, 10);
  assert.equal(rows[0].gap, 8);
  assert.equal(rows[0].gapS, 3);
  assert.match(rows[0].badLuck, /penalty-missed/);
});

test('buildTableSplit and the markdown render without positions', () => {
  const ts = buildTableSplit({ ledgerLegs: [], positions: new Map(), archive: [], today: '2026-12-14' });
  const lines = tableSplitMarkdown(ts);
  assert.ok(lines.some((l) => l.startsWith('## Table positions')));
  assert.deepEqual(tableSplitMarkdown(null), []);
});

const fixture = (id, hu, au, hg, ag, uts, tid = 1) => ({ _id: id, _tid: tid, time: { uts }, teams: { home: { uid: hu }, away: { uid: au } }, periods: { ft: { home: hg, away: ag } }, result: { home: hg, away: ag } });
const tablesPayload = (rows) => ({ doc: [{ data: { tables: [{ name: 'League', tournamentid: 1, tablerows: rows.map(([uid, total, pts, pos, ph, pa]) => ({ team: { uid }, total, pointsTotal: pts, pos, posHome: ph, posAway: pa })) }, { name: 'League, half', tournamentid: 1, tablerows: [] }] } }] });

test('positions are rebuilt as of kick-off from season fixtures and checked against the official table', () => {
  const day = 86400;
  const fixtures = { doc: [{ data: { matches: [
    fixture(1, 10, 20, 2, 0, 100 * day), fixture(2, 20, 10, 1, 1, 107 * day), fixture(3, 10, 20, 0, 3, 114 * day),
    fixture(4, 10, 20, 1, 0, 120 * day, 99), // another stage: ignored
    { ...fixture(5, 10, 20, null, null, 130 * day), periods: {} }, // not played
  ] } }] };
  const matches = finishedMatches(fixtures);
  assert.equal(matches.length, 4);
  const tables = reduceTables(tablesPayload([[10, 3, 4, 2, 1, 2], [20, 3, 4, 1, 2, 1]]));
  assert.equal(tables.length, 1, 'half tables are skipped');
  const table = pickTable(tables, 10, 20);
  assert.equal(table.rows.length, 2);
  assert.equal(pickTable(tables, 10, 99), null);
  const check = verifySeason(table, matches, 200 * day * 1000);
  assert.equal(check.gpPts, 2);
  assert.equal(check.verified, true);
  const row = eventPositions('sr:match:9', { _seasonid: 5, _dt: { uts: 110 * day }, teams: { home: { uid: 10 }, away: { uid: 20 } } }, table, matches, check);
  assert.equal(row.status, 'early', 'under 5 games each');
  assert.equal(row.gpH, 2);
  assert.equal(row.hpos, 1);
  assert.equal(row.hposS, 1);
  assert.equal(row.aposS, 2);
  const bad = eventPositions('sr:match:9', { _seasonid: 5, _dt: { uts: 110 * day }, teams: { home: { uid: 10 }, away: { uid: 20 } } }, table, matches, { ...check, verified: false });
  assert.equal(bad.status, 'unverified');
});

test('findSportradarMatch needs the same score, a close day and alike names', () => {
  const d = (id, hn, an, hg, ag, extra = {}) => ({ id, seasonId: '1', gender: 'men', kickMs: 0, hu: 1, au: 2, hn, hm: hn, an, am: an, hg, ag, ...extra });
  const days = new Map([['2026-12-13', [d(1, 'Manchester City', 'Chelsea FC', 2, 1), d(2, 'Manchester United', 'Liverpool', 2, 1)]]]);
  const row = { d: '2026-12-13', h: 'Man City', a: 'Chelsea', hg: 2, ag: 1 };
  assert.equal(findSportradarMatch({ ...row, h: 'Manchester City' }, days).id, 1);
  assert.equal(findSportradarMatch({ ...row, hg: 3 }, days), null);
  assert.equal(findSportradarMatch({ ...row, h: 'Brann W', a: 'Chelsea W' }, days), null);
  assert.equal(findSportradarMatch({ ...row, d: '2026-12-20', h: 'Manchester City' }, days), null);
});
