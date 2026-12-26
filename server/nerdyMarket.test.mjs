import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBanker } from './banker.mjs';
import { collectMatches } from './leagueStats.mjs';
import { rulesFor, STRATEGIES } from './bankerConfig.mjs';
import {
  NT_BEST_STRATEGY, NT_MARKET_GROUPS, NT_MARKET_IDS, NT_MARKET_STRATEGIES, nerdyUsableTip, pickStrategy, buildIndexes, extraPriceOf,
} from './extraStrategies.mjs';
import { setScoreModel } from './ntScore.mjs';

// Only home and over15 have history; every other market ranks last (rating 0) but is still bookable.
setScoreModel({ pm: { home: 0.8, over15: 0.78 }, band: {}, bro: {}, league: {}, leagueOnly: {} });

const DAY = 86_400_000;
const START = Date.parse('2026-09-01T15:00:00.000Z');
const NOW = Date.parse('2026-12-11T06:00:00.000Z');
const KICK = '2026-12-11T16:00:00.000Z';
const KICK_MS = Date.parse(KICK);
const NAMES = ['Alpha', 'Bravo', 'Cedar', 'Delta', 'Ember', 'Falcon', 'Garnet', 'Harbor', 'Indigo', 'Juniper', 'Kestrel', 'Lagoon', 'Meadow', 'Nimbus', 'Onyx', 'Pylon'];

function fixture(i, odds = {}, over = {}) {
  return {
    eventId: `sr:match:${9000 + i}`, home: `Club ${NAMES[i]}`, away: `Visitors ${NAMES[i]}`, homeId: `sr:competitor:${100 + i}`, awayId: `sr:competitor:${300 + i}`,
    tournament: 'Primeira Liga', country: 'Portugal', kickoff: KICK, kickMs: KICK_MS, hpos: 6, apos: 14, tableN: 18,
    odds: { home: 1.4, away: 3, 'dc-1x': 1.2, 'dc-x2': 1.5, 'dc-12': 1.18, 'over-15': 1.25, 'over-25': 1.4, 'btts-yes': 1.35, '1up-home': 1.22, '1up-away': 1.25, 'dc1up-1x': 1.22, 'dc1up-x2': 1.24, ...odds }, ...over,
  };
}

const tip = (market, confidence = 8, extra = {}) => ({ market, tip: market, confidence, league: 'Primeira Liga', ...extra });
function formIndexes(board, kickMs = KICK_MS) {
  const ids = new Set();
  for (const row of board || []) {
    if (row?.homeId) ids.add(row.homeId);
    if (row?.awayId) ids.add(row.awayId);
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
  return buildIndexes(rows);
}
const run = (id, board, tips, now = NOW) => pickStrategy(id, board, formIndexes(board), { now, requireOdds: true, priceOf: extraPriceOf, nerdy: { tips: new Map(tips) } });

test('registry: S37 Best and S38-S52 by market sit right after the other NerdyTips cards, with clear names', () => {
  const ids = STRATEGIES.map((row) => row.id);
  const combo = ids.indexOf('nerdycombo');
  assert.equal(ids[combo + 1], NT_BEST_STRATEGY);
  assert.deepEqual(ids.slice(combo + 2, combo + 2 + NT_MARKET_IDS.length), NT_MARKET_IDS);
  assert.equal(STRATEGIES.find((row) => row.id === NT_BEST_STRATEGY).code, 'S37');
  assert.equal(STRATEGIES.find((row) => row.id === NT_BEST_STRATEGY).name, 'Expert Best ≤1.45');
  assert.equal(NT_MARKET_STRATEGIES[0].name, 'Expert · Over 1.5');
  assert.equal(NT_BEST_STRATEGY, 'nerdybest');
  assert.equal(NT_MARKET_STRATEGIES[0].id, 'nerdym-over15');
  assert.equal(NT_MARKET_STRATEGIES[0].code, 'S38');
  assert.equal(NT_MARKET_STRATEGIES.at(-1).code, `S${37 + NT_MARKET_GROUPS.length}`);
  assert.equal(new Set(STRATEGIES.map((row) => row.id)).size, STRATEGIES.length);
  assert.equal(new Set(STRATEGIES.map((row) => row.code)).size, STRATEGIES.length);
  for (const id of [NT_BEST_STRATEGY, ...NT_MARKET_IDS]) {
    const text = rulesFor(id).join(' ');
    assert.match(text, /Double chance 12/);
    assert.match(text, /bottom-3 v bottom-3/);
    assert.match(text, /nothing is (padded|booked)|No other filter/);
  }
});

test('every NerdyTips market the feed can map belongs to exactly one market card, except DC12', () => {
  const mapped = ['home', 'away', 'dc-1x', 'dc-x2', 'btts', 'btts-no', 'home-score', 'away-score', 'dnb-home', 'dnb-away', 'home-over15', 'away-over15', 'under15', 'under25', 'under35', 'over05', 'over15', 'over25', 'over35'];
  for (const market of mapped) assert.equal(NT_MARKET_GROUPS.filter((group) => group.markets.includes(market)).length, 1, market);
  assert.equal(NT_MARKET_GROUPS.some((group) => group.markets.includes('dc-12')), false);
});

test('Best ≤1.45 keeps only tips priced 1.45 or less, ranks by rating then confidence, and skips the rule-outs', () => {
  const board = [
    fixture(0, { home: 1.2 }), // 8/10 home, rated 0.80
    fixture(1, { home: 1.44 }),
    fixture(2, { home: 1.46, '1up-home': 1.4 }), // 1UP at 1.40 is over the 1.31 cap
    fixture(3, { 'over-15': 1.25 }), // over15 rated 0.78
    fixture(4, { 'dc-1x': 1.3 }), // DC 1X backs the home side, which is higher (6 v 14): allowed
    fixture(5, { 'dc-x2': 1.3 }), // DC X2 backs the weaker away side: ruled out
    fixture(6, { home: 1.3 }, { kickMs: NOW + 5 * 60_000, kickoff: new Date(NOW + 5 * 60_000).toISOString() }), // inside the 15-minute margin
    fixture(7, { home: 1.3 }, { hpos: 2, apos: 4 }), // top-5 v top-5
    fixture(8, { home: 1.3 }, { hpos: 16, apos: 17 }), // bottom-3 v bottom-3
  ];
  const tips = [
    [board[0].eventId, tip('home', 7)], [board[1].eventId, tip('home', 9)], [board[2].eventId, tip('home', 9)],
    [board[3].eventId, tip('over15', 9)], [board[4].eventId, tip('dc-1x', 9)], [board[5].eventId, tip('dc-x2', 9)],
    [board[6].eventId, tip('home', 9)], [board[7].eventId, tip('home', 9)], [board[8].eventId, tip('home', 9)],
  ];
  const out = run(NT_BEST_STRATEGY, board, tips);
  const ids = out.picks.map((pick) => pick.eventId);
  assert.deepEqual(ids, [board[1].eventId, board[0].eventId, board[3].eventId, board[4].eventId]);
  const why = (eventId) => out.skipped.find((row) => row.event.eventId === eventId)?.reason;
  assert.match(why(board[2].eventId), /under 1\.31/);
  assert.match(why(board[5].eventId), /weaker side/);
  assert.match(why(board[6].eventId), /within 15 minutes/);
  assert.equal(why(board[7].eventId) || why(board[8].eventId) || '', '');
  assert.equal(out.dropped.length >= 2 || ids.length === 4, true);
  assert.equal(out.picks.every((pick) => pick.odds < 1.31 && pick.free !== true), true);
});

test('Double chance 12 is never booked: the next best column tip for the match is used instead', () => {
  const event = fixture(0, { 'over-15': 1.3 });
  const dc12 = tip('dc-12', 9, { cols: { pickscore: { market: 'dc-12', trust: 9, pick: '12' }, goals: { market: 'over15', trust: 8.2, pick: 'O1.5' }, btts: { market: 'btts', trust: 6, pick: 'Yes' } } });
  const used = nerdyUsableTip(event, dc12);
  assert.equal(used.market, 'over15');
  assert.equal(used.nextBest, true);
  assert.equal(used.confidence, 8.2);
  assert.equal(nerdyUsableTip(event, tip('dc-12', 9, { cols: { pickscore: { market: 'dc-12', trust: 9, pick: '12' } } })), null);
  const out = run(NT_BEST_STRATEGY, [event], [[event.eventId, dc12]]);
  assert.equal(out.picks.length, 1);
  assert.equal(out.picks[0].market, 'over15');
  assert.match(out.picks[0].reason, /next best tip/);
  const byMarket = run('nerdym-over15', [event], [[event.eventId, dc12]]);
  assert.equal(byMarket.picks.length, 1);
  assert.equal(run('nerdym-dc', [event], [[event.eventId, dc12]]).picks.length, 0);
});

test('a by-market card takes only its own market, keeps the standing band, and ranks by rating then confidence', () => {
  const board = [
    fixture(0, { home: 2.6, '1up-home': 1.4 }), fixture(1, { home: 1.2, '1up-home': 1.2 }), fixture(2, { home: 1.5, '1up-home': 1.28 }),
    fixture(3, { 'over-15': 1.25 }), fixture(4, { 'dc-1x': 1.2 }), fixture(5, { 'dc-x2': 1.5 }),
  ];
  const tips = [
    [board[0].eventId, tip('home', 6)], [board[1].eventId, tip('home', 9)], [board[2].eventId, tip('home', 7)],
    [board[3].eventId, tip('over15', 9)], [board[4].eventId, tip('dc-1x', 9)], [board[5].eventId, tip('dc-x2', 9)],
  ];
  const home = run('nerdym-home', board, tips);
  assert.deepEqual(home.picks.map((pick) => pick.eventId), [board[1].eventId, board[2].eventId]);
  assert.equal(home.picks[0].market, '1up-home');
  assert.equal(home.picks.find((pick) => pick.eventId === board[1].eventId).odds, 1.2);
  assert.deepEqual(run('nerdym-over15', board, tips).picks.map((pick) => pick.eventId), [board[3].eventId]);
  // 1X and X2 are one card; X2 backs the weaker (away) side and is ruled out, 1X stays.
  assert.deepEqual(run('nerdym-dc', board, tips).picks.map((pick) => pick.market), ['dc1up-1x']);
  assert.equal(run('nerdym-btts', board, tips).picks.length, 0);
});

test('team-to-score, DNB and Double chance legs need a known table and the stronger side', () => {
  const noTable = fixture(0, { 'dc-1x': 1.2 }, { hpos: null, apos: null, tableN: null });
  const level = fixture(1, { 'dc-1x': 1.2 }, { hpos: 5, apos: 5 });
  assert.equal(run('nerdym-dc', [noTable, level], [[noTable.eventId, tip('dc-1x')], [level.eventId, tip('dc-1x')]]).picks.length, 0);
});

function feedFor(boardRows, plan) {
  return {
    prepare: async () => ({
      ready: true,
      tips: new Map(boardRows.map((event, i) => [event.eventId, { tip: plan[i][0], market: plan[i][0], confidence: plan[i][1], row: i, league: 'Primeira Liga' }])),
    }),
    status: () => ({}),
  };
}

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

test('the nightly pass books Best ≤1.45 lowest to highest and one code per market with at least 5 tips; thin markets say why', async () => {
  // 7 home tips (odds 1.40-1.46 after the first rows), 5 over15 tips, 3 btts tips, 1 pure dc-12 tip with no other column.
  const board = [];
  const plan = [];
  [1.22, 1.24, 1.26, 1.28, 1.2, 1.3, 1.4].forEach((price, k) => { board.push(fixture(board.length, { home: 1.5, '1up-home': price })); plan.push(['home', 9 - (k % 3)]); });
  [1.22, 1.24, 1.26, 1.28, 1.3].forEach((price) => { board.push(fixture(board.length, { 'over-15': price })); plan.push(['over15', 8]); });
  [1.4, 1.42, 1.44].forEach((price) => { board.push(fixture(board.length, { 'btts-yes': price })); plan.push(['btts', 7]); });
  board.push(fixture(board.length, { 'dc-12': 1.2 })); plan.push(['dc-12', 10]);
  const booked = [];
  const engine = createBanker({
    dir: mkdtempSync(join(tmpdir(), 'ntmarket-')),
    now: () => NOW,
    book: true,
    request: async () => ({}),
    extraBoard: async () => board,
    statsHistory: async () => history(board.length),
    nerdyFeed: feedFor(board, plan),
    bookAgree: async (group) => {
      booked.push(group);
      const n = booked.length;
      return [{ code: `M${String(n).padStart(3, '0')}`, football: true, footballCode: `F${String(n).padStart(3, '0')}`, legs: group }];
    },
  });
  await engine.ensureExtraStrategies('2026-12-11');
  const view = engine.view();
  const slot = (id) => view.dailies['2026-12-11'][id];

  const best = slot(NT_BEST_STRATEGY);
  assert.equal(best.parts.length, 1);
  const odds = best.parts[0].legs.map((leg) => leg.odds);
  assert.deepEqual([...odds].sort((a, b) => a - b), odds, 'listed from the lowest to the highest odds');
  assert.equal(Math.max(...odds) <= 1.45, true);
  assert.equal(best.parts[0].legCount, 14); // 6 home 1UP under 1.31 + 5 over 1.5 + 3 BTTS; the 1.40 1UP is out
  assert.ok(best.parts[0].code && best.parts[0].footballCode);

  const home = slot('nerdym-home');
  assert.equal(home.parts.length, 1);
  assert.equal(home.parts[0].legCount, 6, 'the 1.40 1UP is over 1.31 and stays off the Home win card');
  const over15 = slot('nerdym-over15');
  assert.equal(over15.parts.length, 1);
  assert.equal(over15.parts[0].legCount, 5);

  const btts = slot('nerdym-btts');
  assert.equal(btts.parts.length, 0);
  assert.match(btts.empty, /only 3 BTTS Yes tips today \(minimum 5\)/);
  const over25 = slot('nerdym-over25');
  assert.equal(over25.parts.length, 0);
  assert.match(over25.empty, /no Over 2\.5 tip is bookable today/);
  // the lone Double chance 12 tip is never booked on the new codes
  const everyLeg = [NT_BEST_STRATEGY, ...NT_MARKET_IDS].flatMap((id) => (slot(id)?.parts || []).flatMap((part) => part.legs || []));
  assert.equal(everyLeg.some((leg) => leg.market === 'dc-12'), false);
  // a second pass with nothing changed books nothing new
  const before = booked.length;
  await engine.ensureExtraStrategies('2026-12-11');
  assert.equal(booked.length, before);
});

test('an empty fixture board (fresh restart) says it is waiting for the board, not that the market has no tips', async () => {
  const board = [];
  const engine = createBanker({
    dir: mkdtempSync(join(tmpdir(), 'ntmarket-empty-')),
    now: () => NOW,
    book: true,
    request: async () => ({}),
    extraBoard: async () => board,
    statsHistory: async () => history(4),
    nerdyFeed: { prepare: async () => ({ ready: true, tips: new Map() }), status: () => ({}) },
    bookAgree: async () => [],
  });
  await engine.ensureExtraStrategies('2026-12-11');
  const day = engine.view().dailies['2026-12-11'];
  for (const id of [NT_BEST_STRATEGY, 'nerdym-over15', 'nerdym-home']) assert.match(day[id].empty, /waiting for today’s fixtures and prices/, id);
});
