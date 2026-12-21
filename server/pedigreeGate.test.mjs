import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bottomCut,
  isBottomTeam,
  isTopTeam,
  loseMarketVerdict,
  pedigreeGameVerdict,
  pedigreeLegVerdict,
  topCut,
} from './pedigreeGate.mjs';
import { applyStandingRule, knownStandingBreach, standingsVerdict } from './standingsFilter.mjs';
import { filterCodesLegs } from './codesFilters.mjs';
import { isGreeceMatch, isVietnamMatch } from '../src/lib/excludedCountry.mjs';
import { collectSourceLegs } from './masterSlips.mjs';
import { qualifyRecordsLegs } from './recordsCompilation.mjs';
import { sureFilterReason } from './sureStrategies.mjs';
import { ruleDrop } from './ultimate.mjs';
import { pickLeg } from './bankerRules.mjs';

function table(patch = {}) {
  return {
    eventId: 'sr:match:1',
    home: 'Leaders FC',
    away: 'Bottom FC',
    country: 'England',
    league: 'League One',
    tournament: 'League One',
    hpos: 3,
    apos: 16,
    tableN: 20,
    tableSource: 'live',
    ...patch,
  };
}

test('top and bottom cuts scale with table size', () => {
  assert.equal(topCut(18), 6);
  assert.equal(topCut(20), 6);
  assert.equal(topCut(12), 4);
  assert.equal(topCut(8), 3);
  assert.equal(topCut(24), 8);
  assert.equal(bottomCut(20), 14);
  assert.equal(bottomCut(18), 12);
  assert.equal(bottomCut(12), 8);
  assert.equal(isTopTeam(6, 20), true);
  assert.equal(isTopTeam(7, 20), false);
  assert.equal(isBottomTeam(15, 20), true);
  assert.equal(isBottomTeam(14, 20), false);
  assert.equal(isBottomTeam(13, 18), true);
});

test('pedigree gate keeps a top-team game and drops mid-table, cups, and missing tables', () => {
  assert.equal(pedigreeGameVerdict(table()).drop, false);
  assert.equal(pedigreeGameVerdict(table({ hpos: 8, apos: 12 })).reason, 'mid-table clash, no pedigree team');
  assert.equal(standingsVerdict(table({ hpos: 8, apos: 12 })).drop, true);
  assert.equal(standingsVerdict(table({ hpos: 1, apos: 4 })).reason, 'top-5 v top-5');
  assert.equal(standingsVerdict(table({ hpos: 18, apos: 20 })).reason, 'bottom-3 v bottom-3');
  assert.equal(standingsVerdict(table({ hpos: null, apos: null, tableN: 0 })).drop, true);
  assert.equal(standingsVerdict({ ...table(), tournament: 'FA Cup', league: 'FA Cup', cup: true, hpos: null, apos: null, tableN: 0 }).drop, true);
  assert.equal(standingsVerdict({ ...table(), tournament: 'FIFA World Cup', country: 'International', hpos: null, apos: null, tableN: 0 }).drop, true);
  assert.equal(standingsVerdict(table({ tableN: 6, hpos: 1, apos: 4 })).drop, true);
});

test('lose markets need a top backed team and a bottom opponent', () => {
  const homeWin = { ...table(), market: 'home' };
  assert.equal(loseMarketVerdict(homeWin).drop, false);
  assert.equal(loseMarketVerdict({ ...homeWin, apos: 10 }).reason, 'opponent is not a bottom team');
  assert.equal(loseMarketVerdict({ ...homeWin, hpos: 8, apos: 3 }).reason, 'backed team is not a pedigree top team');
  assert.equal(loseMarketVerdict({ ...table(), market: 'away', hpos: 16, apos: 3 }).drop, false);
  assert.equal(loseMarketVerdict({ ...table(), market: 'dc-1x' }).drop, false);
  assert.equal(loseMarketVerdict({ ...table(), market: 'dnb-home' }).drop, false);
  assert.equal(loseMarketVerdict({ ...table(), market: '1up-home' }).drop, false);
  assert.equal(loseMarketVerdict({ ...table(), market: '2up-home' }).drop, false);
  assert.equal(loseMarketVerdict({ ...table(), market: 'home-over15' }).drop, false);
  assert.equal(loseMarketVerdict({ ...table(), market: 'home-or-2plus' }).drop, false);
  assert.equal(loseMarketVerdict({ ...table({ hpos: 3, apos: 10 }), market: 'over15' }).applies, false);
  assert.equal(pedigreeLegVerdict({ ...table({ hpos: 3, apos: 10 }), market: 'over15' }).drop, false);
  assert.equal(pedigreeLegVerdict({ ...table({ hpos: 3, apos: 10 }), market: 'home' }).drop, true);
});

test('standing filters, Master, Records, Sure, Ultimate, and Classic drop the new breaches', () => {
  const mid = { ...table({ hpos: 8, apos: 12 }), market: 'over15', odds: 1.22 };
  const loseMid = { ...table({ hpos: 3, apos: 10 }), market: 'home', odds: 1.3 };
  const goodGoals = { ...table(), market: 'over15', odds: 1.22 };
  const goodHome = { ...table(), market: 'home', odds: 1.3 };
  const ruled = applyStandingRule([mid, loseMid, goodGoals, goodHome]);
  assert.deepEqual(ruled.events.map((leg) => `${leg.market}:${leg.apos}`), ['over15:16', 'home:16']);
  assert.equal(knownStandingBreach(mid), 'mid-table clash, no pedigree team');
  assert.equal(knownStandingBreach(loseMid), 'opponent is not a bottom team');
  assert.equal(knownStandingBreach(goodHome), '');
  const filtered = filterCodesLegs([mid, goodGoals]);
  assert.deepEqual(filtered.legs.map((leg) => leg.eventId), ['sr:match:1']);

  const kickMs = Date.parse('2026-12-21T18:00:00.000Z');
  const source = collectSourceLegs([{
    readOk: true,
    strategy: 'classic',
    code: 'MASTER1',
    legs: [
      { ...goodGoals, kickMs, open: true, gradeStatus: 'open' },
      { ...mid, eventId: 'sr:match:2', kickMs, open: true, gradeStatus: 'open' },
    ],
  }], { day: '2026-12-21', now: Date.parse('2026-12-21T10:00:00.000Z') });
  assert.deepEqual(source.map((leg) => leg.eventId), ['sr:match:1']);

  const records = qualifyRecordsLegs([
    { ...goodGoals, homeId: 'sr:competitor:1', awayId: 'sr:competitor:2', kickMs },
    { ...mid, eventId: 'sr:match:2', homeId: 'sr:competitor:3', awayId: 'sr:competitor:4', kickMs },
  ], { now: Date.parse('2026-12-21T10:00:00.000Z') });
  assert.equal(records.some((leg) => leg.eventId === 'sr:match:2'), false);

  assert.equal(sureFilterReason(table()), '');
  assert.equal(ruleDrop({
    ...table(),
    market: 'over15',
    marketId: '18',
    outcomeId: '12',
    kickMs: Date.now() + 86_400_000,
    odds: 1.25,
    comparables: true,
  }), '');
  assert.equal(ruleDrop({
    ...mid,
    market: 'over15',
    marketId: '18',
    outcomeId: '12',
    kickMs: Date.now() + 86_400_000,
    odds: 1.25,
    comparables: true,
  }), 'mid-table clash, no pedigree team');

  const classic = {
    ...table(),
    open: true,
    senior: true,
    capable: true,
    busy: false,
    kickMs,
    ah: { side: 'H', price: 1.7, spec: 'hcp=-1', oid: '1714' },
    fav1x2: 1.4,
    up2: { mid: '60100', spec: '', oid: '1', price: 1.32 },
    up1: { mid: '60200', spec: '', oid: '1', price: 1.22 },
  };
  assert.equal(pickLeg('classic', classic).label, 'Home 2UP');
  assert.equal(pickLeg('classic', { ...classic, apos: 10 }).drop, 'opponent is not a bottom team');
  assert.equal(pickLeg('classic', { ...classic, cup: true, hpos: 1, apos: 1, tableN: 4, league: 'FA Cup' }).drop, 'no official league table');
});

test('V-League 1 aliases and Greece Super League 1 stay excluded', () => {
  assert.equal(isVietnamMatch({ tournament: 'V-League 1', country: '', home: 'Club A', away: 'Club B' }), true);
  assert.equal(isVietnamMatch({ tournament: 'V.League 1', country: '', home: 'Club A', away: 'Club B' }), true);
  assert.equal(isVietnamMatch({ tournament: 'V.League1', country: '', home: 'Club A', away: 'Club B' }), true);
  assert.equal(isVietnamMatch({ tournament: 'VLeague1', country: '', home: 'Club A', away: 'Club B' }), true);
  assert.equal(isVietnamMatch({ country: 'VNM', tournament: 'League', home: 'Club A', away: 'Club B' }), true);
  assert.equal(isVietnamMatch({ country: 'Japan', tournament: 'J2 League', home: 'V-Varen Nagasaki', away: 'Jubilo Iwata' }), false);
  assert.equal(isGreeceMatch({ country: '', league: 'Super League 1', home: 'Club A', away: 'Club B' }), true);
  assert.equal(isGreeceMatch({ country: '', league: 'Stoiximan Super League', home: 'Club A', away: 'Club B' }), true);
  assert.equal(isGreeceMatch({ country: 'Switzerland', league: 'Super League', home: 'Young Boys', away: 'Basel' }), false);
});
