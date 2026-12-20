import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIndexes } from './extraStrategies.mjs';
import {
  pickSure, pickSureDay, sure80Groups, sure100Group, productOf, sureFilterReason, leaguePrices, knownLeague, sureEstimate,
  SURE_CODE_MAX_LEGS, SURE_BANNED_RE, SURE_MARKETS, sureRules,
} from './sureStrategies.mjs';

const DAY = '2026-12-11';
const NAMES = ['', 'Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'];
const KICK = Date.parse(`${DAY}T18:00:00Z`);

function history(teamId, rows) {
  // rows: [gf, ga] newest last; team plays at home against opponents 9000+
  return rows.map(([gf, ga], index) => ({
    matchId: Number(`${teamId}${index}`),
    homeId: `sr:competitor:${teamId}`,
    awayId: `sr:competitor:${9000 + index}`,
    ftHome: gf,
    ftAway: ga,
    kickMs: KICK - (rows.length - index) * 7 * 86400000,
    country: 'Testland',
    tournament: 'Test League',
  }));
}

function fixture(id, home, away, odds, extra = {}) {
  return {
    eventId: `sr:match:${id}`,
    home: `Club ${NAMES[home]}`,
    away: `Club ${NAMES[away]}`,
    homeId: `sr:competitor:${home}`,
    awayId: `sr:competitor:${away}`,
    country: 'Testland',
    tournament: 'Test League',
    kickoff: new Date(KICK).toISOString(),
    kickMs: KICK,
    odds,
    hpos: 6,
    apos: 12,
    tableN: 18,
    tableSource: 'live',
    ...extra,
  };
}

const scoring = Array.from({ length: 10 }, (_, i) => [i < 9 ? 2 : 0, 1]);
const leaky = Array.from({ length: 10 }, (_, i) => [1, i < 9 ? 2 : 0]);
const indexes = buildIndexes([...history(1, scoring), ...history(2, leaky), ...history(3, scoring), ...history(4, leaky)]);

test('sure80 picks the team-to-score leg backed on both sides, with a reason', () => {
  const board = [
    fixture(11, 1, 2, { 'home-over-05': 1.25, 'over-15': 1.6 }),
    fixture(12, 3, 4, { 'home-over-05': 1.24, 'over-15': 1.6 }),
    fixture(13, 5, 6, { 'home-over-05': 1.26 }),
  ];
  const out = pickSure(board[0], { indexes, prices: leaguePrices(board), busy: false, now: KICK - 3600000 });
  assert.ok(out.leg, out.skip);
  assert.equal(out.leg.market, 'home-score');
  assert.equal(out.leg.free, undefined);
  assert.match(out.leg.reason, /Club Alpha scored 9\/10, Club Bravo conceded 9\/10/);
  assert.match(out.leg.reason, /league typical/);
});

test('legs from a league without price comparables are dropped, not capped', () => {
  const board = [fixture(11, 1, 2, { 'home-over-05': 1.25 })];
  const out = pickSure(board[0], { indexes, prices: leaguePrices(board), busy: false, now: KICK - 3600000 });
  assert.equal(out.leg, undefined);
  assert.equal(out.skip, 'no league price comparables');
});

test('price outside 1.20-1.45 or above the league fit is skipped', () => {
  const board = [
    fixture(11, 1, 2, { 'home-over-05': 1.4 }),
    fixture(12, 3, 4, { 'home-over-05': 1.21 }),
    fixture(13, 5, 6, { 'home-over-05': 1.22 }),
  ];
  const out = pickSure(board[0], { indexes, prices: leaguePrices(board), busy: false, now: KICK - 3600000 });
  assert.equal(out.leg, undefined);
  assert.match(out.skip, /published odds table|typical price|1\.20/);
});

test('filters youth, reserve, women, SRL and amateur tiers', () => {
  assert.equal(sureFilterReason({ country: 'Wales', tournament: 'Cymru Premier', home: 'A', away: 'B' }), 'amateur / regional tier');
  assert.equal(sureFilterReason({ country: 'Israel', tournament: 'Liga Alef', home: 'A', away: 'B' }), 'Israel');
  assert.equal(sureFilterReason({ country: 'Greece', tournament: 'Super League', home: 'Olympiacos', away: 'PAOK' }), 'Greece');
  assert.equal(sureFilterReason({ country: 'Spain', tournament: 'Tercera Federacion', home: 'A', away: 'B' }), 'amateur / regional tier');
  assert.equal(sureFilterReason({ country: 'Germany', tournament: 'Regionalliga West', home: 'A', away: 'B' }), 'amateur / regional tier');
  assert.equal(sureFilterReason({ country: 'Spain', tournament: 'Segunda', home: 'Real Madrid Castilla', away: 'B' }), 'reserve / B team');
  assert.equal(sureFilterReason({ country: 'England', tournament: 'Premier League 2', home: 'Arsenal U21', away: 'Chelsea U21' }), 'youth / reserve / women');
  assert.equal(sureFilterReason({ country: 'England', tournament: 'WSL', home: 'Arsenal', away: 'Chelsea' }), 'youth / reserve / women');
  assert.equal(sureFilterReason({ country: 'England', tournament: 'Premier League', home: 'Arsenal', away: 'Chelsea' }), '');
});

test('top-5 v top-5 is dropped', () => {
  const board = [
    fixture(11, 1, 2, { 'home-over-05': 1.25 }, { hpos: 2, apos: 4, tableN: 18 }),
    fixture(12, 3, 4, { 'home-over-05': 1.24 }),
    fixture(13, 5, 6, { 'home-over-05': 1.26 }),
  ];
  const out = pickSure(board[0], { indexes, prices: leaguePrices(board), busy: false, now: KICK - 3600000 });
  assert.equal(out.skip, 'top-5 v top-5');
});

test('busy day keeps known and capable leagues only', () => {
  assert.equal(knownLeague('England', 'Premier League'), true);
  assert.equal(knownLeague('Wales', 'Cymru Premier'), false);
  const board = [fixture(11, 1, 2, { 'home-over-05': 1.25 }), fixture(12, 3, 4, { 'home-over-05': 1.24 }), fixture(13, 5, 6, { 'home-over-05': 1.26 })];
  const out = pickSure(board[0], { indexes, prices: leaguePrices(board), busy: true, now: KICK - 3600000 });
  assert.equal(out.skip, 'busy day: not a known or capable league');
});

test('banned markets are never in the market list', () => {
  for (const market of SURE_MARKETS) assert.equal(SURE_BANNED_RE.test(market), false, market);
  for (const market of ['btts-no', 'dc-1x', 'dnb-home', 'under25', 'under35']) assert.equal(SURE_BANNED_RE.test(market), true, market);
});

test('estimate needs every source at 70% and the average above 80%', () => {
  const ten = (hits) => Array.from({ length: 10 }, (_, i) => ({ gf: i < hits ? 1 : 0, ga: 1 }));
  assert.equal(sureEstimate('home-score', ten(6), ten(10), []).p, 0);
  assert.equal(sureEstimate('home-score', ten(9), ten(10), []).p, 0.95);
  assert.equal(sureEstimate('home-score', ten(5).slice(0, 5), ten(10), []), null);
});

function legs(n, odds = 1.25) {
  return Array.from({ length: n }, (_, i) => ({ eventId: `sr:match:${100 + i}`, market: 'over15', odds, dataP: 0.9, kickMs: KICK }));
}

test('80% Sure codes close at 25 total odds, at most 25 legs, no padding', () => {
  const groups = sure80Groups(legs(40));
  // 1.25^15 = 28.4, so 15 legs per code; 40 legs give 2 codes and 10 left over.
  assert.equal(groups.length, 2);
  for (const group of groups) {
    assert.ok(productOf(group.legs) >= 25);
    assert.ok(group.legs.length <= SURE_CODE_MAX_LEGS);
  }
  assert.deepEqual(groups.map((group) => group.label), ['Code 1', 'Code 2']);
  assert.equal(sure80Groups(legs(10)).length, 0);
  // Lean day: allowShort books every qualifier as one SHORT code (at least 2), never padded; full codes win when possible.
  const lean = sure80Groups(legs(10), { allowShort: true });
  assert.equal(lean.length, 1);
  assert.equal(lean[0].short, true);
  assert.equal(lean[0].label, 'Code 1 · SHORT');
  assert.equal(lean[0].legs.length, 10);
  assert.equal(sure80Groups(legs(1), { allowShort: true }).length, 0);
  assert.equal(sure80Groups(legs(2), { allowShort: true })[0].legs.length, 2);
  assert.ok(!sure80Groups(legs(40), { allowShort: true }).some((group) => group.short));
  // A leftover after full codes is not a SHORT code.
  assert.equal(sure80Groups(legs(18), { allowShort: true }).length, 1);
  assert.ok(!sure80Groups(legs(18), { allowShort: true })[0].short);
  const more = sure80Groups(legs(40), { exclude: new Set(groups[0].legs.map((leg) => leg.eventId)), firstRung: 3 });
  assert.equal(more[0].rung, 3);
  assert.ok(!more[0].legs.some((leg) => groups[0].legs.includes(leg)));
});

test('100-odds Sure stops near 100, and skips a short pool', () => {
  const [group] = sure100Group(legs(30));
  assert.ok(productOf(group.legs) >= 95 && productOf(group.legs) < 125);
  assert.equal(sure100Group(legs(12)).length, 0);
  const lean = sure100Group(legs(12), { allowShort: true });
  assert.equal(lean.length, 1);
  assert.equal(lean[0].short, true);
  assert.equal(lean[0].legs.length, 12);
  assert.equal(sure100Group(legs(1), { allowShort: true }).length, 0);
  assert.ok(!sure100Group(legs(30), { allowShort: true })[0].short);
  const usage = new Map([['sr:match:100', 2]]);
  const [again] = sure100Group(legs(30), { usage });
  assert.ok(!again.legs.some((leg) => leg.eventId === 'sr:match:100'));
});

test('pickSureDay ranks solid legs before HIGH RISK ones and reports skips', () => {
  const board = [
    fixture(11, 1, 2, { 'home-over-05': 1.25 }),
    fixture(12, 3, 4, { 'home-over-05': 1.24 }),
    fixture(13, 5, 6, { 'home-over-05': 1.26 }),
  ];
  const out = pickSureDay(board, indexes, { day: DAY, now: KICK - 3600000 });
  assert.equal(out.legs.length, 2);
  assert.ok(out.skipped['fewer than 6 finished games for a team'] >= 1);
  assert.ok(sureRules('sure80').some((line) => /25 total odds/.test(line)));
  assert.ok(sureRules('sure100').some((line) => /about 100/.test(line)));
});
