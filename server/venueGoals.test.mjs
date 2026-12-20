import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createBanker } from './banker.mjs';
import { rulesFor, STRATEGIES } from './bankerConfig.mjs';
import { filterCodesLegs } from './codesFilters.mjs';
import { EXTRA_STRATEGIES, SHIPPED_EXTRA, buildIndexes, extraPriceOf, pickStrategy } from './extraStrategies.mjs';
import { eventPositions } from './legPositions.mjs';
import { priceAllowed } from './oddsRange.mjs';
import { packCleanParts } from './packSlips.mjs';
import { inspectSlip } from './slipValidator.mjs';
import {
  VENUE_GOALS_CODE,
  VENUE_GOALS_ID,
  VENUE_GOALS_NAME,
  VENUE_GOALS_REFRESH_BATCH,
  expectations,
  goalSplitFromRows,
  goalSplitFromSeason,
  profileForEvent,
  stampVenueGoals,
  venueGoalsDecision,
  venueGoalsRefreshIds,
  venueGoalsSummary,
} from './venueGoals.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const NOW = Date.parse('2026-12-17T10:00:00.000Z');
const KICK = '2026-12-17T18:00:00.000Z';
const CUT = Date.parse(KICK);
const LEAK = /2\.35|2\.30|2\.95|3\.10|3\.50|3\.20|ExpG|Adj|BetExplorer|Riddim|Code Hub|Testing/;

function rates(partial) {
  return { n: 10, u35: 0.5, o15: 0.5, u25: 0.5, o25: 0.5, ...partial };
}

function side(partial = {}, line = {}) {
  return {
    gp: partial.gp ?? 10,
    venue: partial.venue ?? 5,
    gf: partial.gf ?? 1,
    ga: partial.ga ?? 1,
    l5: Object.prototype.hasOwnProperty.call(partial, 'l5') ? partial.l5 : 2,
    all: rates(line),
    ven: rates(line),
  };
}

function profile(over = {}) {
  return {
    matches: 80,
    teams: 16,
    avgGp: 10,
    gpm: 2.1,
    homeGpm: 1.2,
    awayGpm: 0.9,
    home: side({ gf: 1, ga: 0.8, l5: 2 }, { u35: 0.95, u25: 0.8, o15: 0.4, o25: 0.2 }),
    away: side({ gf: 0.7, ga: 0.9, l5: 2.2 }, { u35: 0.92, u25: 0.8, o15: 0.4, o25: 0.2 }),
    ...over,
  };
}

function event(over = {}) {
  return {
    eventId: 'sr:match:42',
    home: 'CO Medenine',
    away: 'Stade Gabesien',
    homeId: 'sr:competitor:1',
    awayId: 'sr:competitor:2',
    tournament: 'Ligue 2',
    country: 'Tunisia',
    kickoff: KICK,
    kickMs: CUT,
    hpos: 8,
    apos: 14,
    tableN: 18,
    ...over,
  };
}

function decide(row, prices, split = profile()) {
  return venueGoalsDecision(row, split, (market) => prices[market] || 0);
}

test('S55 Venue Goals is registered, and the customer text does not carry the cuts', () => {
  for (const list of [EXTRA_STRATEGIES, SHIPPED_EXTRA, STRATEGIES]) {
    const row = list.find((item) => item.id === VENUE_GOALS_ID);
    assert.ok(row, 'missing from a strategy list');
    assert.equal(row.code, VENUE_GOALS_CODE);
    assert.equal(row.name, VENUE_GOALS_NAME);
    assert.equal(row.week, false);
  }
  const codes = STRATEGIES.map((row) => row.code).filter((code) => /^S\d+$/.test(code)).map((code) => Number(code.slice(1)));
  assert.equal(Math.max(...codes), 55);
  assert.equal(STRATEGIES.find((row) => row.id === 'tablepedigree').code, 'S54');
  assert.equal(new Set(STRATEGIES.map((row) => row.code)).size, STRATEGIES.length);
  const text = rulesFor(VENUE_GOALS_ID).join(' ');
  assert.match(text, /bottom-3 versus bottom-3|bottom-3 v bottom-3/);
  assert.match(text, /one goals leg/);
  assert.doesNotMatch(text, LEAK);
  const app = readFileSync(join(root, 'src/App.tsx'), 'utf8');
  const settings = readFileSync(join(root, 'src/pages/SettingsPage.tsx'), 'utf8');
  assert.match(app, /venuegoals: 'Venue Goals'/);
  assert.match(settings, /id: 'venuegoals', label: 'Venue Goals'/);
  assert.doesNotMatch(app.slice(app.indexOf('venuegoals'), app.indexOf('venuegoals') + 40), LEAK);
});

test('season sums ignore the current match, a later match, and the 2 hour hold', () => {
  const rows = [
    { kickMs: CUT - 9 * 86400000, homeId: 'sr:competitor:1', awayId: 'sr:competitor:2', ftHome: 2, ftAway: 0 },
    { kickMs: CUT - 6 * 86400000, homeId: 'sr:competitor:2', awayId: 'sr:competitor:1', ftHome: 1, ftAway: 1 },
    { kickMs: CUT - 3 * 86400000, homeId: 'sr:competitor:1', awayId: 'sr:competitor:2', ftHome: 0, ftAway: 0 },
    { kickMs: CUT, homeId: 'sr:competitor:1', awayId: 'sr:competitor:2', ftHome: 9, ftAway: 9 },
    { kickMs: CUT + 86400000, homeId: 'sr:competitor:1', awayId: 'sr:competitor:2', ftHome: 5, ftAway: 5 },
  ];
  const split = goalSplitFromRows(rows, 'sr:competitor:1', 'sr:competitor:2', CUT, 2);
  assert.equal(split.matches, 3);
  assert.equal(split.teams, 2);
  assert.equal(split.avgGp, 3);
  assert.ok(Math.abs(split.gpm - 4 / 3) < 1e-9);
  assert.equal(split.homeGpm, 1);
  assert.ok(Math.abs(split.awayGpm - 1 / 3) < 1e-9);
  assert.equal(split.home.venue, 2);
  assert.equal(split.home.gf, 1);
  assert.equal(split.home.ga, 0);
  assert.equal(split.away.venue, 2);
  assert.equal(split.away.gf, 0);
  assert.equal(split.away.ga, 1);
  assert.equal(split.home.l5, null);
  const exp = expectations(split);
  assert.ok(Math.abs(exp.venueExpG - 1) < 1e-9);
  assert.ok(Math.abs(exp.adjExpG - 1) < 1e-9);
  assert.equal(exp.l5, null);

  const day = 86400 * 1000;
  const cut = 110 * day;
  const season = goalSplitFromSeason([
    { tid: 1, kickMs: cut - 3 * 3600 * 1000, hu: 10, au: 20, hg: 1, ag: 0 },
    { tid: 1, kickMs: cut - 30 * 60 * 1000, hu: 10, au: 20, hg: 5, ag: 5 },
    { tid: 1, kickMs: cut + 3600 * 1000, hu: 10, au: 20, hg: 4, ag: 4 },
    { tid: 2, kickMs: cut - 5 * 3600 * 1000, hu: 10, au: 20, hg: 6, ag: 6 },
    { tid: 1, kickMs: cut - 4 * 3600 * 1000, hu: 10, au: 99, hg: 3, ag: 3 },
  ], 10, 20, cut, { tid: 1, tableN: 2, ids: new Set([10, 20]) });
  assert.equal(season.matches, 1);
  assert.equal(season.gpm, 1);
  const row = eventPositions('sr:match:9', { _seasonid: 5, _dt: { uts: cut / 1000 }, teams: { home: { uid: 10 }, away: { uid: 20 } } }, {
    label: 'League', tid: 1, rows: [{ uid: 10 }, { uid: 20 }],
  }, [
    { tid: 1, kickMs: cut - 3 * 3600 * 1000, hu: 10, au: 20, hg: 1, ag: 0 },
    { tid: 1, kickMs: cut - 30 * 60 * 1000, hu: 10, au: 20, hg: 5, ag: 5 },
  ], { verified: true, teams: 2, gpPts: 2, placeAll: 2, placeHome: 2, placeAway: 2 });
  assert.equal(row.goalSplit.matches, 1);
  assert.equal(row.goalSplit.gpm, 1);
  const hidden = eventPositions('sr:match:9', { _seasonid: 5, _dt: { uts: cut / 1000 }, teams: { home: { uid: 10 }, away: { uid: 20 } } }, {
    label: 'League', tid: 1, rows: [{ uid: 10 }, { uid: 20 }],
  }, [], { verified: false, teams: 2, gpPts: 0, placeAll: 0, placeHome: 0, placeAway: 0 });
  assert.equal(hidden.goalSplit, undefined);
});

test('common gates: season length, venue samples, table, clash, cup and non-senior', () => {
  const prices = { under35: 1.22 };
  assert.equal(decide(event(), prices).ok, true);
  assert.equal(decide(event(), prices, profile({ avgGp: 8 })).ok, true);
  assert.equal(decide(event(), prices, profile({ avgGp: 7.999 })).detail, 'season');
  assert.equal(decide(event(), prices, profile({ home: side({ venue: 3 }) })).detail, 'sample:home');
  assert.equal(decide(event(), prices, profile({ away: side({ venue: 4 }), home: side({ venue: 3 }) })).detail, 'sample:home');
  assert.equal(decide(event(), prices, profile({ away: side({ venue: 3 }) })).detail, 'sample:away');
  assert.equal(decide(event({ hpos: 0 }), prices).detail, 'table');
  assert.equal(decide(event({ hpos: 2, apos: 4, tableN: 20 }), prices).detail, 'clash:top');
  assert.equal(decide(event({ hpos: 18, apos: 20, tableN: 20 }), prices).detail, 'clash:bottom');
  assert.equal(decide(event({ hpos: 2, apos: 18, tableN: 20 }), prices).ok, true);
  assert.equal(decide(event({ tournament: 'FA Cup' }), prices).detail, 'cup');
  assert.equal(decide(event({ tournament: 'WSL', home: 'Arsenal Women', away: 'Chelsea Women' }), prices).detail, 'senior');
  assert.equal(decide(event({ home: 'Arsenal U21', away: 'Chelsea U21' }), prices).detail, 'senior');
  assert.equal(decide(event({ home: 'Barcelona B', away: 'Real Madrid' }), prices).detail, 'senior');
  assert.equal(decide(event({ tournament: 'SRL League', home: 'Sim Home', away: 'Sim Away' }), prices).detail, 'senior');
  assert.equal(decide(event(), prices, profile({ gpm: 2.7 })).detail, 'between');
});

test('Under 3.5 uses the 1.18–1.25 band and outranks Under 2.5 on the same match', () => {
  const both = profile();
  const win = decide(event(), { under35: 1.22, under25: 1.4 }, both);
  assert.equal(win.market, 'under35');
  assert.equal(win.odds, 1.22);
  assert.equal(win.free, undefined);
  assert.equal(win.marketRank, 0);
  assert.equal(decide(event(), { under35: 1.18 }, both).market, 'under35');
  assert.equal(decide(event(), { under35: 1.25 }, both).market, 'under35');
  assert.equal(decide(event(), { under35: 1.17, under25: 1.4 }, both).market, 'under25');
  assert.equal(decide(event(), { under35: 1.26, under25: 1.4 }, both).market, 'under25');
  assert.equal(decide(event(), { under35: 1.26, under25: 1.51 }, both).detail, 'u35:price');
  const edge = profile({ gpm: 2.35 });
  assert.equal(decide(event(), { under35: 1.22 }, edge).market, 'under35');
  assert.equal(decide(event(), { under35: 1.22, under25: 1.3 }, profile({ gpm: 2.351 })).market, 'under25');
  assert.notEqual(decide(event(), { under35: 1.22, under25: 1.3 }, profile({
    gpm: 2.351,
    home: side({ gf: 1, ga: 0.8, l5: 2 }, { u35: 0.95, u25: 0.4 }),
    away: side({ gf: 0.7, ga: 0.9, l5: 2.2 }, { u35: 0.92, u25: 0.4 }),
  })).market, 'under35');
  const lowRate = profile({
    home: side({ gf: 1, ga: 0.8, l5: 2 }, { u35: 0.7, u25: 0.4 }),
    away: side({ gf: 0.7, ga: 0.9, l5: 2.2 }, { u35: 0.699, u25: 0.4 }),
  });
  assert.equal(decide(event(), { under35: 1.22 }, lowRate).detail, 'u35:rate');
  assert.equal(decide(event(), { under35: 1.22 }, profile({
    home: side({ gf: 1, ga: 0.8, l5: 2 }, { u35: 0.7, u25: 0.4 }),
    away: side({ gf: 0.7, ga: 0.9, l5: 2.2 }, { u35: 0.7, u25: 0.4 }),
  })).market, 'under35');
  const expHigh = profile({
    home: side({ gf: 1.6, ga: 1.2, l5: 2 }, { u35: 0.8, u25: 0.4 }),
    away: side({ gf: 1.2, ga: 1.4, l5: 2 }, { u35: 0.8, u25: 0.4 }),
  });
  assert.ok(expectations(expHigh).venueExpG > 2.3);
  assert.equal(decide(event(), { under35: 1.22 }, expHigh).detail, 'u35:exp');
  assert.equal(decide(event(), { under35: 1.22 }, profile({
    home: side({ l5: 2.4 }, { u35: 0.9, u25: 0.4 }),
    away: side({ gf: 0.7, ga: 0.9, l5: 2.4 }, { u35: 0.9, u25: 0.4 }),
  })).detail, 'u35:l5');
  assert.equal(decide(event(), { under35: 1.22 }, profile({
    home: side({ l5: null }, { u35: 0.9, u25: 0.4 }),
    away: side({ gf: 0.7, ga: 0.9, l5: 2 }, { u35: 0.9, u25: 0.4 }),
  })).detail, 'u35:l5');
  const loose = decide(event({ eventId: 'sr:match:2' }), { under35: 1.24 }, profile({
    gpm: 2.3,
    homeGpm: 1.3,
    awayGpm: 1,
    home: side({ gf: 1.2, ga: 1, l5: 2.2 }, { u35: 0.75, u25: 0.4 }),
    away: side({ gf: 1, ga: 1.3, l5: 2.2 }, { u35: 0.72, u25: 0.4 }),
  }));
  const strict = decide(event(), { under35: 1.2 }, both);
  assert.equal(loose.market, 'under35');
  assert.ok(strict.strictness > loose.strictness);
});

test('Over 1.5 stays inside the published 1.20–1.30 band and is chosen ahead of Over 2.5', () => {
  const loud = profile({
    gpm: 3.2,
    homeGpm: 1.5,
    awayGpm: 1.2,
    home: side({ gf: 2.2, ga: 1.4, l5: 3.4 }, { u35: 0.2, o15: 0.95, u25: 0.1, o25: 0.72 }),
    away: side({ gf: 1.6, ga: 1.8, l5: 3.2 }, { u35: 0.2, o15: 0.91, u25: 0.1, o25: 0.65 }),
  });
  assert.ok(expectations(loud).adjExpG >= 3.5);
  assert.ok(expectations(loud).l5 >= 3.2);
  const both = decide(event(), { over15: 1.28, over25: 1.42 }, loud);
  assert.equal(both.market, 'over15');
  assert.equal(both.free, undefined);
  assert.equal(decide(event(), { over15: 1.18, over25: 1.4 }, loud).market, 'over25');
  assert.equal(decide(event(), { over15: 1.3, over25: 1.4 }, loud).market, 'over15');
  assert.equal(decide(event(), { over15: 1.31, over25: 1.48 }, loud).market, 'over25');
  assert.equal(decide(event(), { over15: 1.17, over25: 1.51 }, loud).detail, 'o15:price');
  assert.equal(decide(event(), { over15: 1.28 }, profile({ ...loud, gpm: 2.95 })).market, 'over15');
  const shy = decide(event(), { over15: 1.28, over25: 1.4 }, profile({ ...loud, gpm: 2.949 }));
  assert.equal(shy.ok, false);
  assert.equal(shy.detail, 'between');
  const thin = profile({
    ...loud,
    home: side({ gf: 2.2, ga: 1.4, l5: 3.4 }, { u35: 0.2, o15: 0.95, u25: 0.1, o25: 0.4 }),
    away: side({ gf: 1.6, ga: 1.8, l5: 3.2 }, { u35: 0.2, o15: 0.849, u25: 0.1, o25: 0.4 }),
  });
  assert.equal(decide(event(), { over15: 1.28, over25: 1.4 }, thin).detail, 'o15:rate');
  assert.equal(decide(event(), { over15: 1.28, over25: 1.4 }, profile({ ...loud, homeGpm: 1.5, awayGpm: 0 })).detail, 'o15:adj');
  assert.equal(decide(event(), { over15: 1.28, over25: 1.4 }, profile({
    ...loud,
    home: side({ gf: 2.2, ga: 1.4, l5: 3.1 }, { u35: 0.2, o15: 0.95, u25: 0.1, o25: 0.4 }),
    away: side({ gf: 1.6, ga: 1.8, l5: 3.1 }, { u35: 0.2, o15: 0.95, u25: 0.1, o25: 0.4 }),
  })).detail, 'o15:l5');
  const flagged = decide(event({ eventId: 'sr:match:3' }), { over15: 1.3 }, loud);
  const plain = decide(event({ eventId: 'sr:match:4' }), { over15: 1.3 }, profile({ ...loud, gpm: 3 }));
  assert.ok(flagged.strictness > plain.strictness);
  const ninety = decide(event(), { over15: 1.3 }, profile({
    ...loud,
    home: side({ gf: 2.2, ga: 1.4, l5: 3.4 }, { o15: 0.9, o25: 0.6, u35: 0.2, u25: 0.1 }),
    away: side({ gf: 1.6, ga: 1.8, l5: 3.2 }, { o15: 0.9, o25: 0.6, u35: 0.2, u25: 0.1 }),
  }));
  const eighty = decide(event(), { over15: 1.3 }, profile({
    ...loud,
    home: side({ gf: 2.2, ga: 1.4, l5: 3.4 }, { o15: 0.86, o25: 0.6, u35: 0.2, u25: 0.1 }),
    away: side({ gf: 1.6, ga: 1.8, l5: 3.2 }, { o15: 0.85, o25: 0.6, u35: 0.2, u25: 0.1 }),
  }));
  assert.equal(ninety.market, 'over15');
  assert.equal(eighty.market, 'over15');
  assert.ok(ninety.strictness > eighty.strictness);
});

test('Under 2.5 takes the ultra path before the workhorse path, both inside the published 1.20–1.49 band', () => {
  const ultraSplit = profile({
    gpm: 2.45,
    homeGpm: 1.3,
    awayGpm: 1.1,
    home: side({ gf: 1.1, ga: 0.7, l5: null }, { u35: 0.5, u25: 0.8, o15: 0.4, o25: 0.2 }),
    away: side({ gf: 0.8, ga: 0.9, l5: null }, { u35: 0.5, u25: 0.75, o15: 0.4, o25: 0.2 }),
  });
  const ultra = decide(event(), { under25: 1.35, under35: 1.4 }, ultraSplit);
  assert.equal(ultra.market, 'under25');
  assert.equal(ultra.path, 'ultra');
  assert.equal(ultra.free, undefined);
  assert.equal(decide(event(), { under25: 1.49 }, ultraSplit).market, 'under25');
  assert.equal(decide(event(), { under25: 1.5 }, ultraSplit).detail, 'u25:price');
  assert.equal(decide(event(), { under25: 1.18 }, ultraSplit).detail, 'u25:price');
  assert.equal(decide(event(), { under25: 1.2 }, ultraSplit).market, 'under25');
  const workSplit = profile({
    gpm: 2.2,
    home: side({ gf: 0.8, ga: 0.6, l5: 1.8 }, { u35: 0.5, u25: 0.55, o15: 0.4, o25: 0.2 }),
    away: side({ gf: 0.7, ga: 0.7, l5: 2 }, { u35: 0.5, u25: 0.5, o15: 0.4, o25: 0.2 }),
  });
  assert.ok(expectations(workSplit).venueExpG <= 1.7);
  const work = decide(event(), { under25: 1.44, under35: 1.3 }, workSplit);
  assert.equal(work.market, 'under25');
  assert.equal(work.path, 'workhorse');
  assert.ok(ultra.strictness > work.strictness);
  assert.equal(decide(event(), { under25: 1.4 }, profile({
    ...workSplit,
    home: side({ gf: 0.8, ga: 0.6, l5: 2.01 }, { u35: 0.5, u25: 0.55 }),
    away: side({ gf: 0.7, ga: 0.7, l5: 2.01 }, { u35: 0.5, u25: 0.55 }),
  })).detail, 'u35:rate');
  assert.equal(decide(event(), { under25: 1.4 }, profile({ gpm: 2.5, home: ultraSplit.home, away: ultraSplit.away })).market, 'under25');
  assert.equal(decide(event(), { under25: 1.4 }, profile({ gpm: 2.51, home: ultraSplit.home, away: ultraSplit.away })).detail, 'between');
});

test('Over 2.5 needs the high-scoring gates and stays inside the published 1.20–1.49 band', () => {
  const loud = profile({
    gpm: 3.1,
    homeGpm: 1.5,
    awayGpm: 1.2,
    home: side({ gf: 2.2, ga: 1.4, l5: 3 }, { u35: 0.2, o15: 0.7, u25: 0.1, o25: 0.6 }),
    away: side({ gf: 1.6, ga: 1.8, l5: 3 }, { u35: 0.2, o15: 0.7, u25: 0.1, o25: 0.6 }),
  });
  assert.equal(decide(event(), { over25: 1.49, over15: 1.6 }, loud).market, 'over25');
  assert.equal(decide(event(), { over25: 1.5, over15: 1.6 }, loud).detail, 'o25:price');
  assert.equal(decide(event(), { over25: 1.18, over15: 1.6 }, loud).detail, 'o25:price');
  assert.equal(decide(event(), { over25: 1.2, over15: 1.6 }, loud).market, 'over25');
  assert.equal(decide(event(), { over25: 1.51, over15: 1.6 }, loud).detail, 'o25:price');
  for (const blocked of [
    profile({ ...loud, gpm: 3.099 }),
    profile({
      ...loud,
      away: side({ gf: 1.6, ga: 1.8, l5: 3 }, { o15: 0.9, o25: 0.599, u35: 0.2, u25: 0.1 }),
      home: side({ gf: 2.2, ga: 1.4, l5: 3.3 }, { o15: 0.9, o25: 0.6, u35: 0.2, u25: 0.1 }),
    }),
    profile({
      ...loud,
      home: side({ gf: 2.2, ga: 1.4, l5: 2.9 }, { o15: 0.9, o25: 0.6, u35: 0.2, u25: 0.1 }),
      away: side({ gf: 1.6, ga: 1.8, l5: 2.9 }, { o15: 0.9, o25: 0.6, u35: 0.2, u25: 0.1 }),
    }),
  ]) {
    const missed = decide(event(), { over25: 1.4, over15: 1.8 }, blocked);
    assert.equal(missed.ok, false);
    assert.notEqual(missed.market, 'over25');
  }
  const leg = {
    eventId: 'sr:match:7',
    market: 'over25',
    grade: 'over25',
    odds: 1.49,
    hpos: 8,
    apos: 14,
    tableN: 18,
    kickoff: KICK,
  };
  assert.equal(priceAllowed('over25', 1.5), false);
  assert.equal(priceAllowed('over25', 1.5, { leg }), false);
  assert.equal(priceAllowed('over15', 1.4, { leg: { ...leg, market: 'over15' } }), false);
  assert.equal(priceAllowed('over15', 1.3), true);
  assert.equal(priceAllowed('under35', 1.25), true);
  assert.equal(priceAllowed('under35', 1.26), false);
  const filtered = filterCodesLegs([
    leg,
    { ...leg, eventId: 'sr:match:8', market: 'over15', grade: 'over15', odds: 1.28 },
    { ...leg, eventId: 'sr:match:9', market: 'under35', grade: 'under35', odds: 1.25 },
    { ...leg, eventId: 'sr:match:10', market: 'over25', grade: 'over25', odds: 1.5 },
    { ...leg, eventId: 'sr:match:11', market: 'over15', grade: 'over15', odds: 1.33 },
  ], { catalogue: [], now: NOW });
  assert.deepEqual(filtered.legs.map((row) => row.eventId), ['sr:match:7', 'sr:match:8', 'sr:match:9']);
  assert.equal(filtered.oddsDropped.length, 2);
});

test('one match is one leg, strictest first, and a repeated match cannot share a slip', () => {
  const loud = profile({
    gpm: 3.2,
    homeGpm: 1.5,
    awayGpm: 1.2,
    home: side({ gf: 2.2, ga: 1.4, l5: 3.4 }, { u35: 0.2, o15: 0.95, u25: 0.1, o25: 0.72 }),
    away: side({ gf: 1.6, ga: 1.8, l5: 3.2 }, { u35: 0.2, o15: 0.91, u25: 0.1, o25: 0.65 }),
  });
  const ultra = profile({
    gpm: 2.45,
    home: side({ gf: 1.1, ga: 0.7, l5: null }, { u35: 0.5, u25: 0.8 }),
    away: side({ gf: 0.8, ga: 0.9, l5: null }, { u35: 0.5, u25: 0.75 }),
  });
  const loose = profile({
    gpm: 2.3,
    homeGpm: 1.3,
    awayGpm: 1,
    home: side({ gf: 1.2, ga: 1, l5: 2.2 }, { u35: 0.75, u25: 0.4 }),
    away: side({ gf: 1, ga: 1.3, l5: 2.2 }, { u35: 0.72, u25: 0.4 }),
  });
  const rows = [
    event({ eventId: 'sr:match:1', kickMs: CUT + 5000, goalSplit: profile(), odds: { 'under-35': 1.2, 'under-25': 1.33 } }),
    event({ eventId: 'sr:match:2', kickMs: CUT + 4000, goalSplit: loose, odds: { 'under-35': 1.24 } }),
    event({ eventId: 'sr:match:3', kickMs: CUT + 3000, goalSplit: loud, odds: { 'over-15': 1.28, 'over-25': 1.42 } }),
    event({ eventId: 'sr:match:4', kickMs: CUT + 2000, goalSplit: ultra, odds: { 'under-25': 1.35, 'under-35': 1.4 } }),
    event({ eventId: 'sr:match:5', kickMs: CUT + 1000, goalSplit: loud, odds: { 'over-15': 1.6, 'over-25': 1.48 } }),
    event({ eventId: 'sr:match:6', hpos: 1, apos: 2, goalSplit: profile(), odds: { 'under-35': 1.2 } }),
  ];
  const picked = pickStrategy(VENUE_GOALS_ID, rows, buildIndexes([]), { now: NOW, requireOdds: true, priceOf: extraPriceOf });
  assert.deepEqual(picked.picks.map((leg) => leg.eventId), ['sr:match:1', 'sr:match:2', 'sr:match:3', 'sr:match:4', 'sr:match:5']);
  assert.deepEqual(picked.picks.map((leg) => leg.market), ['under35', 'under35', 'over15', 'under25', 'over25']);
  assert.equal(new Set(picked.picks.map((leg) => leg.eventId)).size, 5);
  assert.ok(picked.picks.every((leg) => leg.reason === ''));
  assert.equal(picked.picks[3].path, 'ultra');
  assert.equal(picked.picks[0].free, undefined);
  assert.equal(picked.picks[2].free, undefined);
  assert.equal(picked.picks[4].freeCap, undefined);
  const packed = packCleanParts(picked.picks, 50);
  assert.equal(packed.length, 1);
  assert.equal(packed[0].length, 5);
  const dup = inspectSlip([
    picked.picks[0],
    { ...picked.picks[0], market: 'over15' },
    picked.picks[1],
    picked.picks[2],
    picked.picks[3],
    picked.picks[4],
  ], { kind: 'codes', catalogue: rows, now: NOW });
  assert.ok(dup.violations.some((row) => row.rule === 'duplicate'));
  assert.equal(venueGoalsSummary(picked.picks, picked.skipped).startsWith('5 legs (under35 2, over15 1, under25 1, over25 1)'), true);
});

test('league-index profiles use only matches kicked off before the fixture', () => {
  const rows = [];
  const start = Date.parse('2026-08-01T15:00:00.000Z');
  let n = 0;
  for (let round = 0; round < 4; round += 1) {
    for (let home = 0; home < 8; home += 1) {
      const away = (home + 1 + round) % 8;
      rows.push({
        matchId: `m${n}`,
        kickMs: start + (n += 1) * 86400000,
        homeId: `sr:competitor:${home + 1}`,
        awayId: `sr:competitor:${away + 1}`,
        ftHome: 1,
        ftAway: 0,
        tournament: 'Ligue 2',
        country: 'Tunisia',
        home: `Home ${home + 1}`,
        away: `Away ${away + 1}`,
      });
    }
  }
  rows.push({
    matchId: 'poison-now',
    kickMs: CUT,
    homeId: 'sr:competitor:1',
    awayId: 'sr:competitor:8',
    ftHome: 9,
    ftAway: 9,
    tournament: 'Ligue 2',
    country: 'Tunisia',
  });
  rows.push({
    matchId: 'poison-later',
    kickMs: CUT + 86400000,
    homeId: 'sr:competitor:1',
    awayId: 'sr:competitor:8',
    ftHome: 5,
    ftAway: 5,
    tournament: 'Ligue 2',
    country: 'Tunisia',
  });
  const indexes = buildIndexes(rows);
  const fixture = event({
    eventId: 'sr:match:900',
    homeId: 'sr:competitor:1',
    awayId: 'sr:competitor:8',
    home: 'Home 1',
    away: 'Away 8',
    odds: { 'under-35': 1.22, 'under-25': 1.4, 'over-15': 1.4, 'over-25': 1.4 },
  });
  const split = profileForEvent(fixture, indexes, CUT);
  assert.equal(split.matches, 32);
  assert.equal(split.avgGp, 8);
  assert.equal(split.gpm, 1);
  assert.equal(split.home.venue, 4);
  assert.equal(split.away.venue, 4);
  const picked = pickStrategy(VENUE_GOALS_ID, [fixture], indexes, { now: NOW, requireOdds: true, priceOf: extraPriceOf });
  assert.equal(picked.picks.length, 1);
  assert.equal(picked.picks[0].market, 'under35');
  assert.equal(picked.picks[0].reason, '');
});

test('refresh asks for a missing season profile and does not rewrite a fresh one', () => {
  const kick = CUT;
  const fresh = { status: 'ok', fetchedAt: new Date(NOW - 60_000).toISOString(), kickMs: kick, goalSplit: profile() };
  const events = [
    event({ eventId: 'sr:match:1' }),
    event({ eventId: 'sr:match:2' }),
    event({ eventId: 'sr:match:3', tournament: 'WSL', home: 'Arsenal Women', away: 'Chelsea Women' }),
    event({ eventId: 'sr:match:4', tournament: 'FA Cup' }),
    event({ eventId: 'sr:match:5', kickMs: NOW - 1000, kickoff: new Date(NOW - 1000).toISOString() }),
    ...Array.from({ length: 20 }, (_, index) => event({ eventId: `sr:match:${100 + index}` })),
  ];
  const cached = new Map([
    ['sr:match:1', fresh],
    ['sr:match:2', { status: 'ok', fetchedAt: new Date(NOW - 60_000).toISOString(), kickMs: kick }],
    ['sr:match:100', { status: 'unverified', fetchedAt: new Date(NOW - 60_000).toISOString(), kickMs: kick }],
    ['sr:match:101', { status: 'error', fetchedAt: new Date(NOW - 60_000).toISOString(), kickMs: kick }],
  ]);
  const ids = venueGoalsRefreshIds(events, cached, NOW);
  assert.equal(ids.includes('sr:match:1'), false);
  assert.equal(ids.includes('sr:match:2'), true);
  assert.equal(ids.includes('sr:match:3'), false);
  assert.equal(ids.includes('sr:match:4'), false);
  assert.equal(ids.includes('sr:match:5'), false);
  assert.equal(ids.includes('sr:match:100'), false);
  assert.equal(ids.includes('sr:match:101'), false);
  assert.equal(ids.length, VENUE_GOALS_REFRESH_BATCH);
  const oldError = venueGoalsRefreshIds([event({ eventId: 'sr:match:101' })], new Map([
    ['sr:match:101', { status: 'error', fetchedAt: new Date(NOW - 20 * 60_000).toISOString(), kickMs: kick }],
  ]), NOW);
  assert.deepEqual(oldError, ['sr:match:101']);
  const board = [event()];
  const stamped = stampVenueGoals(board, new Map([['sr:match:42', { status: 'early', hpos: 6, apos: 12, tableN: 16, goalSplit: profile() }]]));
  assert.equal(board[0].goalSplit, undefined);
  assert.equal(stamped[0].tableSource, 'live');
  assert.equal(stamped[0].goalSplit.gpm, 2.1);
  assert.equal(stamped[0].hpos, 6);
  const skipped = stampVenueGoals(board, new Map([['sr:match:42', { status: 'unverified', hpos: 6, apos: 12, tableN: 16, goalSplit: profile() }]]));
  assert.equal(skipped[0], board[0]);
});

function bookedFixture(id, split, odds, extra = {}) {
  return event({
    eventId: `sr:match:${id}`,
    home: `Medenine${id}`,
    away: `Gabesien${id}`,
    homeId: `sr:competitor:${id}`,
    awayId: `sr:competitor:${100 + id}`,
    kickMs: CUT + id * 1000,
    goalSplit: split,
    odds,
    ...extra,
  });
}

test('the daily books 5 to 50 on the shared path and publishes nothing under 5', async () => {
  const loud = profile({
    gpm: 3.2,
    homeGpm: 1.5,
    awayGpm: 1.2,
    home: side({ gf: 2.2, ga: 1.4, l5: 3.4 }, { u35: 0.2, o15: 0.95, u25: 0.1, o25: 0.72 }),
    away: side({ gf: 1.6, ga: 1.8, l5: 3.2 }, { u35: 0.2, o15: 0.91, u25: 0.1, o25: 0.65 }),
  });
  const ultra = profile({
    gpm: 2.45,
    home: side({ gf: 1.1, ga: 0.7, l5: null }, { u35: 0.5, u25: 0.8 }),
    away: side({ gf: 0.8, ga: 0.9, l5: null }, { u35: 0.5, u25: 0.75 }),
  });
  const loose = profile({
    gpm: 2.3,
    homeGpm: 1.3,
    awayGpm: 1,
    home: side({ gf: 1.2, ga: 1, l5: 2.2 }, { u35: 0.75, u25: 0.4 }),
    away: side({ gf: 1, ga: 1.3, l5: 2.2 }, { u35: 0.72, u25: 0.4 }),
  });
  const fixtures = [
    bookedFixture(1, profile(), { 'under-35': 1.2, 'under-25': 1.33 }),
    bookedFixture(2, loose, { 'under-35': 1.24 }),
    bookedFixture(3, loud, { 'over-15': 1.28, 'over-25': 1.42 }),
    bookedFixture(4, ultra, { 'under-25': 1.35, 'under-35': 1.4 }),
    bookedFixture(5, loud, { 'over-15': 1.6, 'over-25': 1.48 }),
    bookedFixture(6, profile(), { 'under-35': 1.2 }, { hpos: 1, apos: 2, tableN: 18 }),
    event({ eventId: 'sr:match:7', tournament: 'WSL', home: 'Arsenal Women', away: 'Chelsea Women', odds: { 'under-35': 1.2 }, goalSplit: profile() }),
  ];
  const dir = mkdtempSync(join(tmpdir(), 'venue-goals-'));
  mkdirSync(join(dir, 'learn'), { recursive: true });
  const lines = fixtures.filter((row) => row.eventId !== 'sr:match:7').map((row) => JSON.stringify({
    eventId: row.eventId,
    status: 'ok',
    fetchedAt: new Date(NOW - 30 * 60_000).toISOString(),
    kickMs: row.kickMs,
    hpos: row.hpos,
    apos: row.apos,
    tableN: row.tableN,
    goalSplit: row.goalSplit,
  }));
  writeFileSync(join(dir, 'learn', 'nt-table-positions.jsonl'), `${lines.join('\n')}\n`);
  const engine = createBanker({
    dir,
    now: () => NOW,
    book: true,
    request: async () => ({}),
    extraBoard: async () => fixtures,
    statsHistory: async () => [],
    bookAgree: async (group) => [{ code: 'VG1CODE', football: false, footballCode: '', legs: group }],
  });
  await engine.ensureExtraStrategies('2026-12-17');
  const card = engine.view().strategies.find((row) => row.id === VENUE_GOALS_ID);
  assert.equal(card.code, VENUE_GOALS_CODE);
  assert.equal(card.name, VENUE_GOALS_NAME);
  const legs = (card.today?.parts || []).flatMap((part) => part.legs || []);
  assert.deepEqual(legs.map((leg) => leg.market), ['under35', 'under35', 'over15', 'under25', 'over25']);
  assert.equal(new Set(legs.map((leg) => leg.eventId)).size, 5);
  assert.ok(legs.every((leg) => !leg.reason));
  assert.equal(legs[0].odds, 1.2);
  assert.equal(legs[2].odds, 1.28);
  assert.equal(legs[2].label, 'Over 1.5 goals');
  assert.equal(legs[3].odds, 1.35);
  assert.equal(legs[4].odds, 1.48);
  assert.equal(legs[2].free, undefined);
  assert.equal(JSON.stringify(legs).includes('freeFloor'), false);
  assert.doesNotMatch(JSON.stringify(legs.map((leg) => leg.reason)), LEAK);
  assert.doesNotMatch(card.today.empty || '', LEAK);

  const shortDir = mkdtempSync(join(tmpdir(), 'venue-goals-short-'));
  mkdirSync(join(shortDir, 'learn'), { recursive: true });
  const short = fixtures.slice(0, 4);
  writeFileSync(join(shortDir, 'learn', 'nt-table-positions.jsonl'), `${short.map((row) => JSON.stringify({
    eventId: row.eventId,
    status: 'ok',
    fetchedAt: new Date(NOW - 30 * 60_000).toISOString(),
    kickMs: row.kickMs,
    hpos: row.hpos,
    apos: row.apos,
    tableN: row.tableN,
    goalSplit: row.goalSplit,
  })).join('\n')}\n`);
  const quiet = createBanker({
    dir: shortDir,
    now: () => NOW,
    book: true,
    request: async () => ({}),
    extraBoard: async () => short,
    statsHistory: async () => [],
    bookAgree: async (group) => [{ code: 'VGSHORT', football: false, footballCode: '', legs: group }],
  });
  await quiet.ensureExtraStrategies('2026-12-17');
  const empty = quiet.view().strategies.find((row) => row.id === VENUE_GOALS_ID);
  assert.equal((empty.today?.parts || []).length, 0);
  assert.match(empty.today.empty, /minimum 5/);
  assert.doesNotMatch(empty.today.empty, LEAK);
});
