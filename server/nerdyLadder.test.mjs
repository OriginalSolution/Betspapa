import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBanker } from './banker.mjs';
import { collectMatches } from './leagueStats.mjs';
import { rulesFor, strategyById } from './bankerConfig.mjs';
import {
  ladderGroups, ladderPickKey, ladderRungs, rankLadder, LADDER_STRATEGY, TREBLE_STRATEGY, trebleGroups,
} from './nerdyLadder.mjs';
import { guardPublishedLegs } from './slipValidator.mjs';
import { setScoreModel } from './ntScore.mjs';

// Every synthetic tip scores 0.80 (market rate), so ranking falls to ROI, confidence and kick-off in these fixtures.
setScoreModel({ pm: { home: 0.8, 'dc-1x': 0.8 }, band: {}, bro: {}, league: {}, leagueOnly: {} });

const DAY = 86_400_000;
const START = Date.parse('2026-09-01T15:00:00.000Z');
const NOW = Date.parse('2026-12-05T06:00:00.000Z');
const KICK = '2026-12-05T16:00:00.000Z';
const NAMES = ['Alpha', 'Bravo', 'Cedar', 'Delta', 'Ember', 'Falcon', 'Garnet', 'Harbor', 'Indigo', 'Juniper', 'Kestrel', 'Lagoon', 'Meadow'];

test('rungs: 10, 15, ... up to the largest step that fits, plus the full count when it is not a multiple of 5', () => {
  assert.deepEqual(ladderRungs(0), []);
  assert.deepEqual(ladderRungs(4), []);
  assert.deepEqual(ladderRungs(5), [5]);
  assert.deepEqual(ladderRungs(9), [9]);
  assert.deepEqual(ladderRungs(10), [10]);
  assert.deepEqual(ladderRungs(13), [10, 13]);
  assert.deepEqual(ladderRungs(35), [10, 15, 20, 25, 30, 35]);
  assert.deepEqual(ladderRungs(47), [10, 15, 20, 25, 30, 35, 40, 45, 47]);
  assert.deepEqual(ladderRungs(50), [10, 15, 20, 25, 30, 35, 40, 45, 50]);
  assert.deepEqual(ladderRungs(120), [10, 15, 20, 25, 30, 35, 40, 45, 50]);
});

test('ranking: league-index score first, then history ROI, then confidence, then kick-off', () => {
  const leg = (eventId, score, roiPrior, confidence, kickMs = 1) => ({ eventId, score, roiPrior, confidence: confidence / 10, odds: 1.3, kickMs });
  const ranked = rankLadder([
    leg('lowscore', 0.7, 0.5, 10),
    leg('top', 0.9, -0.1, 7),
    leg('roi', 0.8, 0.02, 7),
    leg('conf', 0.8, -0.02, 9),
    leg('late', 0.8, -0.02, 8, 9),
    leg('early', 0.8, -0.02, 8, 2),
  ]);
  assert.deepEqual(ranked.map((row) => row.eventId), ['top', 'roi', 'conf', 'early', 'late', 'lowscore']);
  const groups = ladderGroups(ranked);
  assert.deepEqual(groups.map((g) => g.rung), [6]);
  assert.equal(groups[0].legs.length, 6);
});

test('ladder pick keys are shared across rungs so the record counts a tip once', () => {
  const a = { strategy: LADDER_STRATEGY, day: '2026-12-05', code: 'AAA' };
  const b = { strategy: LADDER_STRATEGY, day: '2026-12-05', code: 'BBB' };
  const leg = { eventId: 'sr:match:1', grade: 'home' };
  assert.equal(ladderPickKey(a, leg), ladderPickKey(b, leg));
});

test('S29 is registered after S28 with rules, and rulesFor names the ranking and the no-padding rule', () => {
  const row = strategyById(LADDER_STRATEGY);
  assert.equal(row.code, 'S29');
  assert.equal(row.name, 'Expert Ladder');
  assert.equal(row.id, 'nerdyladder');
  const text = rulesFor(LADDER_STRATEGY).join(' ');
  assert.match(text, /top 10/);
  assert.match(text, /expected hit rate/);
  assert.match(text, /Nothing else fills a gap/);
  assert.match(text, /bottom-3 v bottom-3|bottom-3 versus bottom-3/);
});

function history(count) {
  const events = [];
  for (let i = 0; i < count; i += 1) {
    for (let g = 0; g < 8; g += 1) {
      events.push({
        eventId: `sr:match:${5000 + i * 20 + g}`, kickoff: new Date(START + (20 + g) * DAY).toISOString(), status: 'finished',
        home: `Club ${NAMES[i]}`, away: `Opp ${NAMES[i]} ${NAMES[g]}`, homeId: `sr:competitor:${100 + i}`, awayId: `sr:competitor:${700 + i * 10 + g}`,
        homeScore: 2, awayScore: 0, htHome: 1, htAway: 0, tournament: 'Primeira Liga', country: 'Portugal',
      });
    }
  }
  return collectMatches({ events, now: NOW });
}

function fixture(i, kickoff = KICK, odds = 1.4) {
  return {
    eventId: `sr:match:${9000 + i}`, home: `Club ${NAMES[i]}`, away: `Visitors ${NAMES[i]}`, homeId: `sr:competitor:${100 + i}`, awayId: `sr:competitor:${300 + i}`,
    tournament: 'Primeira Liga', country: 'Portugal', kickoff, hpos: 6, apos: 14, tableN: 18, odds: { home: odds, '1up-home': 1.22 },
  };
}

function feedFor(boardRows, conf) {
  return {
    prepare: async () => ({
      ready: true,
      tips: new Map(boardRows.map((event, i) => [event.eventId, { market: 'home', tip: 'home team wins', confidence: conf(i), row: i }])),
    }),
    status: () => ({}),
  };
}

function engineFor(boardRows, conf, { booked, clock = () => NOW, failFor = () => false } = {}) {
  return createBanker({
    dir: mkdtempSync(join(tmpdir(), 'ladder-')),
    now: clock,
    book: true,
    request: async () => ({}),
    extraBoard: async () => boardRows,
    statsHistory: async () => history(boardRows.length),
    nerdyFeed: feedFor(boardRows, conf),
    bookAgree: async (group) => {
      if (failFor(group)) return [];
      booked.push(group);
      const n = booked.length;
      return [{ code: `L${String(n).padStart(3, '0')}`, football: true, footballCode: `F${String(n).padStart(3, '0')}`, legs: group }];
    },
  });
}

test('the ladder books nested top-N codes from the same qualifying NerdyTips legs and does not rebook when nothing changed', async () => {
  const boardRows = Array.from({ length: 13 }, (_, i) => fixture(i, KICK, i < 3 ? 1.25 : 1.4));
  const booked = [];
  // Rows 0-2 are 10/10 at 1.25; rows 3-5 are 9/10; the rest are 7/10.
  const engine = engineFor(boardRows, (i) => (i < 3 ? 10 : i < 6 ? 9 : 7), { booked });
  await engine.ensureExtraStrategies('2026-12-05');
  const view = engine.view();
  const ladder = view.strategies.find((row) => row.id === LADDER_STRATEGY);
  const parts = view.dailies['2026-12-05'][LADDER_STRATEGY].parts;
  assert.equal(ladder.code, 'S29');
  assert.deepEqual(parts.map((part) => part.rung), [10, 13]);
  assert.deepEqual(parts.map((part) => part.legCount), [10, 13]);
  const small = new Set(parts[0].legs.map((leg) => leg.eventId));
  const big = new Set(parts[1].legs.map((leg) => leg.eventId));
  for (const id of small) assert.ok(big.has(id), 'smaller code is inside the bigger one');
  assert.deepEqual(parts[0].legs.slice(0, 3).map((leg) => leg.eventId).sort(), ['sr:match:9000', 'sr:match:9001', 'sr:match:9002']);
  assert.ok(parts.every((part) => part.code && part.football && part.footballCode && part.totalOdds > 1));
  const before = booked.length;
  await engine.ensureExtraStrategies('2026-12-05');
  const again = engine.view().dailies['2026-12-05'][LADDER_STRATEGY].parts;
  assert.deepEqual(again.map((part) => part.code), parts.map((part) => part.code));
  const ladderRebooks = booked.slice(before).filter((group) => group.length === 10 || group.length === 13);
  assert.equal(ladderRebooks.length, 0, 'no rebook when the top N is unchanged');
  // S28 stays separate: one code of all 13.
  const s28 = view.dailies['2026-12-05'].nerdytips.parts;
  assert.equal(s28.length, 1);
  assert.equal(s28[0].legCount, 13);
});

test('fewer than 5 qualifying tips book no ladder and no padding', async () => {
  const boardRows = Array.from({ length: 4 }, (_, i) => fixture(i));
  const booked = [];
  const engine = engineFor(boardRows, () => 9, { booked });
  await engine.ensureExtraStrategies('2026-12-05');
  const slot = engine.view().dailies['2026-12-05'][LADDER_STRATEGY];
  assert.equal(slot.parts.length, 0);
  assert.match(slot.empty, /0 qualified/);
});

test('a rung that cannot be booked is left out, and the record counts a nested tip once', async () => {
  const boardRows = Array.from({ length: 12 }, (_, i) => fixture(i));
  const booked = [];
  const engine = engineFor(boardRows, () => 9, { booked, failFor: (group) => group.length === 12 });
  await engine.ensureExtraStrategies('2026-12-05');
  const slot = engine.view().dailies['2026-12-05'][LADDER_STRATEGY];
  assert.deepEqual(slot.parts.map((part) => part.rung), [10]);
  const record = engine.view().record.strategies.find((row) => row.id === LADDER_STRATEGY);
  assert.equal(record.today.open, 10);
});

test('a rung whose first game has kicked off stays as booked while unstarted rungs are not touched', async () => {
  const early = '2026-12-05T08:00:00.000Z';
  const boardRows = Array.from({ length: 12 }, (_, i) => fixture(i, i === 0 ? early : KICK));
  const booked = [];
  let clock = NOW;
  const engine = engineFor(boardRows, (i) => (i === 0 ? 10 : 8), { booked, clock: () => clock });
  await engine.ensureExtraStrategies('2026-12-05');
  const first = engine.view().dailies['2026-12-05'][LADDER_STRATEGY].parts.map((part) => part.code);
  assert.equal(first.length, 2);
  clock = Date.parse('2026-12-05T09:00:00.000Z');
  await engine.ensureExtraStrategies('2026-12-05');
  const second = engine.view().dailies['2026-12-05'][LADDER_STRATEGY].parts.map((part) => part.code);
  assert.deepEqual(second, first, 'both rungs hold the early game, so both stay as booked');
});

test('treble: the 3 best league-index scores, and nothing when fewer than 3 qualify', () => {
  const leg = (eventId, score, confidence = 8, odds = 1.3) => ({ eventId, score, confidence: confidence / 10, odds, kickMs: 1 });
  const pool = [leg('a', 0.7), leg('b', 0.9), leg('c', 0.85), leg('d', 0.6), leg('e', 0.8), leg('c', 0.85)];
  const [group] = trebleGroups(pool);
  assert.deepEqual(group.legs.map((row) => row.eventId), ['b', 'c', 'e']);
  assert.equal(group.rung, 3);
  assert.deepEqual(trebleGroups([leg('a', 0.9), leg('b', 0.8)]), []);
});

test('a 3-leg code passes the code guard only when the caller allows 3 as the minimum', () => {
  const kick = Date.parse('2026-12-05T16:00:00Z');
  const legs = ['a', 'b', 'c'].map((id, i) => ({ eventId: `sr:match:${i}`, market: 'home', odds: 1.3, home: id, away: `${id}2`, kickMs: kick, tournament: 'Primeira Liga', country: 'Portugal', hpos: 6, apos: 14, tableN: 18, tableSource: 'live', homeId: `sr:competitor:${i + 1}`, awayId: `sr:competitor:${i + 51}` }));
  const histories = new Map();
  for (const leg of legs) {
    for (const id of [leg.homeId, leg.awayId]) {
      const uid = Number(String(id).replace(/\D/g, ''));
      histories.set(uid, [1, 2, 3, 4, 5].map((n) => ({ teamIsHome: true, ftHome: 2, ftAway: 0, uts: Math.floor(kick / 1000) - n * 86400, matchId: uid * 10 + n })));
    }
  }
  assert.equal(guardPublishedLegs(legs, { kind: 'codes', histories }).length, 0);
  assert.equal(guardPublishedLegs(legs, { kind: 'codes', minLegs: 3, histories }).length, 3);
});

test('the Treble books exactly 3 tips as one code and stays empty with fewer than 3', async () => {
  const boardRows = Array.from({ length: 12 }, (_, i) => fixture(i, KICK, 1.3));
  const booked = [];
  const engine = engineFor(boardRows, (i) => (i < 4 ? 9 : 7), { booked });
  await engine.ensureExtraStrategies('2026-12-05');
  const view = engine.view();
  const parts = view.dailies['2026-12-05'][TREBLE_STRATEGY].parts;
  assert.equal(view.strategies.find((row) => row.id === TREBLE_STRATEGY).code, 'S30');
  assert.equal(parts.length, 1);
  assert.equal(parts[0].legCount, 3);
  assert.ok(parts[0].code && parts[0].footballCode && parts[0].totalOdds > 1);
  assert.equal(parts[0].rung, undefined);
  // fewer than 3 Bankers: nothing published, and the reason says so
  const few = engineFor(boardRows.slice(0, 2), () => 9, { booked: [] });
  await few.ensureExtraStrategies('2026-12-05');
  const slot = few.view().dailies['2026-12-05'][TREBLE_STRATEGY];
  assert.equal(slot.parts.length, 0);
  assert.match(slot.empty, /fewer than 3 tips/);
});

test('a thin or empty later pass never removes codes that are already booked', async () => {
  const full = Array.from({ length: 12 }, (_, i) => fixture(i));
  const board = [...full];
  const booked = [];
  const engine = createBanker({
    dir: mkdtempSync(join(tmpdir(), 'ladder-keep-')),
    now: () => NOW,
    book: true,
    request: async () => ({}),
    extraBoard: async () => board,
    statsHistory: async () => history(full.length),
    nerdyFeed: { prepare: async (_day, fixtures) => ({ ready: true, tips: new Map(fixtures.map((event) => [event.eventId, { market: 'home', tip: 'home team wins', confidence: 9 }])) }), status: () => ({}) },
    bookAgree: async (group) => {
      booked.push(group);
      return [{ code: `K${String(booked.length).padStart(3, '0')}`, football: true, footballCode: `G${booked.length}`, legs: group }];
    },
  });
  await engine.ensureExtraStrategies('2026-12-05');
  const read = (id) => engine.view().dailies['2026-12-05'][id].parts.map((part) => part.code);
  const ladder = read(LADDER_STRATEGY);
  const treble = read(TREBLE_STRATEGY);
  assert.equal(ladder.length, 2);
  assert.equal(treble.length, 1);
  const bookings = booked.length;
  board.splice(6); // the board thins to 6 fixtures: fewer than the codes were built from
  await engine.ensureExtraStrategies('2026-12-05');
  assert.deepEqual(read(LADDER_STRATEGY), ladder);
  assert.deepEqual(read(TREBLE_STRATEGY), treble);
  board.splice(0); // and then to nothing
  await engine.ensureExtraStrategies('2026-12-05');
  assert.deepEqual(read(LADDER_STRATEGY), ladder);
  assert.deepEqual(read(TREBLE_STRATEGY), treble);
  assert.equal(booked.length - bookings <= 1, true, 'a shrunk pool books at most the new smaller code, never replaces the live ones');
});
