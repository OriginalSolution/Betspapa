import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  LAST_FIVE_RULE,
  applyLastFiveRule,
  backedSideOf,
  lastFiveRecord,
  lastFiveVerdict,
  marketBackedSide,
} from './lastFiveFilter.mjs';
import { filterCodesLegs } from './codesFilters.mjs';

function row(teamIsHome, ftHome, ftAway, uts, matchId = 1) {
  return { teamIsHome, ftHome, ftAway, uts, matchId };
}

function five(losses, { winUts = 1_700_000_000, matchStart = 10 } = {}) {
  const rows = [];
  for (let i = 0; i < 5; i += 1) {
    const lost = i < losses;
    // team is always home in this sample
    rows.push(row(true, lost ? 0 : 2, lost ? 1 : 0, winUts - (i + 1) * 86400, matchStart + i));
  }
  return rows;
}

test('team-backed markets map to the named side; match-level markets do not', () => {
  assert.equal(marketBackedSide('home'), 'home');
  assert.equal(marketBackedSide('dc-1x'), 'home');
  assert.equal(marketBackedSide('dnb-away'), 'away');
  assert.equal(marketBackedSide('2up-home'), 'home');
  assert.equal(marketBackedSide('1up-away'), 'away');
  assert.equal(marketBackedSide('home-over15'), 'home');
  assert.equal(marketBackedSide('away-score'), 'away');
  assert.equal(marketBackedSide('over25'), '');
  assert.equal(marketBackedSide('btts'), '');
  assert.equal(marketBackedSide('dc-12'), '');
  assert.equal(marketBackedSide('draw-or-under25'), '');
  assert.equal(marketBackedSide('draw-either-half'), '');
  assert.equal(marketBackedSide('fh-over05'), '');
  assert.equal(backedSideOf({ market: 'over25' }), '');
  assert.equal(backedSideOf({ market: 'over25', backedSide: 'home' }), 'home');
  assert.equal(backedSideOf({ market: 'over25', side: 'A' }), 'away');
  assert.equal(backedSideOf({ grade: '2up-home' }), 'home');
});

test('three or more losses in the last five drop a team-backed leg', () => {
  const kick = 1_700_000_000 * 1000;
  const histories = new Map([[1, five(3)]]);
  const homeWin = { eventId: 'sr:match:99', market: 'home', home: 'Fav FC', homeId: 'sr:competitor:1', awayId: 'sr:competitor:2', kickMs: kick, odds: 1.3 };
  const drop = lastFiveVerdict(homeWin, histories, kick);
  assert.equal(drop.drop, true);
  assert.match(drop.reason, /lost 3 of their last 5/);

  const twoLosses = lastFiveVerdict(homeWin, new Map([[1, five(2)]]), kick);
  assert.equal(twoLosses.drop, false);
  assert.equal(twoLosses.sample, 5);
  assert.equal(twoLosses.losses, 2);
});

test('a short or missing sample drops a backed-team market', () => {
  const kick = 1_700_000_000 * 1000;
  const leg = { eventId: 'sr:match:99', market: 'away', homeId: '1', awayId: '2', kickMs: kick, odds: 1.3 };
  const short = lastFiveVerdict(leg, new Map([[2, five(3).slice(0, 4)]]), kick);
  assert.equal(short.drop, true);
  assert.equal(short.missing, true);
  const missing = lastFiveVerdict(leg, new Map(), kick);
  assert.equal(missing.drop, true);
  assert.equal(missing.missing, true);
  const noId = lastFiveVerdict({ eventId: 'sr:match:99', market: 'home', kickMs: kick, odds: 1.3, free: true }, new Map(), kick);
  assert.equal(noId.drop, true);
  assert.equal(noId.missing, true);
  const totals = lastFiveVerdict({ eventId: 'sr:match:99', market: 'over25', kickMs: kick, odds: 1.3 }, new Map(), kick);
  assert.equal(totals.drop, false);
});

test('match-level markets are kept unless a stronger side is named', () => {
  const kick = 1_700_000_000 * 1000;
  const histories = new Map([[1, five(3)], [2, five(0)]]);
  const over = { eventId: 'sr:match:9', market: 'over25', home: 'Fav FC', homeId: 'sr:competitor:1', awayId: 'sr:competitor:2', kickMs: kick, odds: 1.4 };
  assert.equal(lastFiveVerdict(over, histories, kick).drop, false);
  assert.equal(lastFiveVerdict({ ...over, backedSide: 'home' }, histories, kick).drop, true);
  assert.equal(lastFiveVerdict({ ...over, side: 'H' }, histories, kick).drop, true);
  assert.equal(lastFiveVerdict({ ...over, side: 'A' }, histories, kick).drop, false);
});

test('games on or after kick-off are not counted in the last five', () => {
  const kickUts = 1_700_000_000;
  const rows = [
    row(true, 0, 1, kickUts, 50), // same moment as kick, ignored
    row(true, 0, 1, kickUts + 100, 51),
    ...five(0, { winUts: kickUts, matchStart: 1 }).slice(0, 5),
  ];
  const record = lastFiveRecord(rows, { beforeMs: kickUts * 1000, eventId: 'sr:match:50' });
  assert.equal(record.sample, 5);
  assert.equal(record.losses, 0);
});

test('the shared Codes filter applies the form rule after the standing rule', () => {
  const kick = 1_700_000_000 * 1000;
  const histories = new Map([[1, five(3)], [2, five(0)]]);
  const catalogue = [{ eventId: 'sr:match:9', homeId: 'sr:competitor:1', awayId: 'sr:competitor:2', tournament: 'League One', hpos: 3, apos: 18, tableN: 20, tableSource: 'live' }];
  const result = filterCodesLegs([
    { eventId: 'sr:match:9', market: 'home', odds: 1.3, home: 'Fav FC', homeId: 'sr:competitor:1', awayId: 'sr:competitor:2', kickMs: kick },
    { eventId: 'sr:match:9', market: 'over25', odds: 1.3, homeId: 'sr:competitor:1', awayId: 'sr:competitor:2', kickMs: kick },
  ], { catalogue, histories, now: kick });
  assert.equal(result.formDropped.length, 1);
  assert.equal(result.legs.length, 1);
  assert.equal(result.legs[0].market, 'over25');
  assert.match(LAST_FIVE_RULE, /lost 3 or more of its last 5/);
});

test('applyLastFiveRule enriches team ids from the catalogue', () => {
  const kick = 1_700_000_000 * 1000;
  const histories = new Map([[7, five(4)]]);
  const catalogue = [{ eventId: 'sr:match:99', homeId: 'sr:competitor:7', awayId: 'sr:competitor:8' }];
  const result = applyLastFiveRule(
    [{ eventId: 'sr:match:99', market: 'dc-1x', odds: 1.22, home: 'Slide FC', kickMs: kick }],
    { catalogue, histories, now: kick },
  );
  assert.equal(result.events.length, 0);
  assert.equal(result.dropped.length, 1);
});
