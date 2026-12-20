import assert from 'node:assert/strict';
import test from 'node:test';
import { priceAllowed, priceInRange } from './oddsRange.mjs';
import { applyStandingRule, standingsVerdict, knownStandingBreach } from './standingsFilter.mjs';
import { applyLastFiveRule, lastFiveVerdict } from './lastFiveFilter.mjs';
import { filterCodesLegs } from './codesFilters.mjs';
import { unstartedLegOutsideBand } from './bankerRules.mjs';
import { recheckRecordsState, slipSignature } from './recordsCompilation.mjs';
import { lostTooMany } from './oneUp.mjs';

const NOW = Date.parse('2026-12-20T10:00:00.000Z');
const KICK = NOW + 6 * 3600_000;

function wins(uid) {
  return [1, 2, 3, 4, 5].map((n) => ({
    teamIsHome: true,
    ftHome: 2,
    ftAway: 0,
    uts: Math.floor(KICK / 1000) - n * 86400,
    matchId: uid * 10 + n,
  }));
}

test('1UP and 2UP reject 1.46 and keep 1.45, matching 1X2 win picks', () => {
  for (const market of ['home', 'away', '1up-home', '1up-away', '2up-home', '2up-away']) {
    assert.equal(priceInRange(market, 1.45), true, market);
    assert.equal(priceAllowed(market, 1.45), true, market);
    assert.equal(priceInRange(market, 1.46), false, market);
    assert.equal(priceAllowed(market, 1.5), false, market);
  }
  assert.equal(priceAllowed('dnb-home', 1.3), true);
  assert.equal(priceAllowed('dc-1x', 1.31), false);
  assert.equal(priceAllowed('dc1up-x2', 1.3), true);
  assert.equal(priceAllowed('under35', 1.25), true);
  assert.equal(priceAllowed('under35', 1.26), false);
  assert.equal(priceAllowed('home-over15', 1.42), true);
  assert.equal(priceAllowed('btts', 1.45), true);
  assert.equal(priceAllowed('over35', 1.5), true);
  assert.equal(priceAllowed('over35', 1.51), false);
});

test('a missing domestic league table drops the pick; a genuine cup or international may pass the clash check', () => {
  const domestic = { eventId: 'sr:match:1', home: 'A', away: 'B', tournament: 'League One', country: 'England' };
  const cup = { eventId: 'sr:match:2', home: 'C', away: 'D', tournament: 'FA Cup', country: 'England' };
  const world = { eventId: 'sr:match:3', home: 'E', away: 'F', tournament: 'FIFA World Cup', country: 'International' };
  assert.equal(standingsVerdict(domestic).drop, true);
  assert.equal(standingsVerdict({ ...domestic, free: true }, { freeMissing: true }).drop, true);
  assert.equal(standingsVerdict(cup).drop, false);
  assert.equal(standingsVerdict(world).drop, false);
  assert.equal(knownStandingBreach({ ...domestic, market: 'over15' }), 'no official league table');
  const ruled = applyStandingRule([
    { ...domestic, market: 'over15', odds: 1.22 },
    { ...cup, market: 'over15', odds: 1.22 },
  ]);
  assert.deepEqual(ruled.events.map((leg) => leg.eventId), ['sr:match:2']);
});

test('the 1UP last-5 helper drops a missing team id or fewer than 5 finished games', () => {
  assert.equal(lostTooMany([], '', KICK, 'sr:match:1').drop, true);
  assert.equal(lostTooMany([], 'sr:competitor:1', KICK, 'sr:match:1').drop, true);
});

test('missing last-5 form drops a backed-team market and keeps a match-level market with no named side', () => {
  const home = {
    eventId: 'sr:match:9',
    market: 'home',
    odds: 1.3,
    home: 'Fav FC',
    homeId: 'sr:competitor:1',
    awayId: 'sr:competitor:2',
    kickMs: KICK,
    league: 'League One',
    hpos: 8,
    apos: 12,
    tableN: 20,
    tableSource: 'live',
    free: true,
  };
  assert.equal(lastFiveVerdict(home, new Map(), NOW).drop, true);
  assert.equal(lastFiveVerdict({ ...home, homeId: '' }, new Map([[1, wins(1)]]), NOW).drop, true);
  assert.equal(lastFiveVerdict({ ...home, market: 'over25' }, new Map(), NOW).drop, false);
  const histories = new Map([[1, wins(1)], [2, wins(2)]]);
  assert.equal(lastFiveVerdict(home, histories, NOW).drop, false);
  const form = applyLastFiveRule([home], { histories: new Map(), now: NOW });
  assert.equal(form.events.length, 0);
  const filtered = filterCodesLegs([home, { ...home, eventId: 'sr:match:10', market: 'over25' }], {
    catalogue: [home],
    histories: new Map(),
    now: NOW,
  });
  assert.deepEqual(filtered.legs.map((leg) => leg.market), ['over25']);
});

test('an unstarted 2UP at 1.46 is outside the band; a kicked-off leg stays locked', () => {
  const kickoff = new Date(KICK).toISOString();
  const leg = { eventId: 'sr:match:1', market: '2up-home', odds: 1.46, kickoff, open: true };
  assert.equal(unstartedLegOutsideBand(leg, { strategy: 'classic', now: NOW }), true);
  assert.equal(unstartedLegOutsideBand({ ...leg, odds: 1.45 }, { strategy: 'classic', now: NOW }), false);
  assert.equal(unstartedLegOutsideBand({ ...leg, kickMs: NOW - 1000 }, { strategy: 'classic', now: NOW }), false);
});

test('an unstarted Records slip with a 1.46 2UP or a missing domestic table is retired', () => {
  const base = {
    eventId: 'sr:match:1',
    home: 'Home',
    away: 'Away',
    homeId: 'sr:competitor:1',
    awayId: 'sr:competitor:2',
    league: 'League One',
    country: 'England',
    market: 'over15',
    odds: 1.22,
    kickMs: KICK,
    kickoff: new Date(KICK).toISOString(),
    hpos: 8,
    apos: 12,
    tableN: 20,
    tableSource: 'live',
  };
  const histories = new Map([[1, wins(1)], [2, wins(2)]]);
  const good = Array.from({ length: 5 }, (_, i) => ({ ...base, eventId: `sr:match:${i + 1}` }));
  const state = {
    compilations: {
      'records-yesterday': {
        booked: [
          { code: 'GOOD1', sig: slipSignature(good), legs: good },
          { code: 'WIDE1', sig: 'wide', legs: good.map((leg, i) => (i === 0 ? { ...leg, market: '2up-home', odds: 1.46 } : leg)) },
          { code: 'NOTBL', sig: 'notable', legs: good.map((leg, i) => (i === 0 ? { ...leg, hpos: null, apos: null, tableN: 0, tableSource: '' } : leg)) },
        ],
      },
    },
  };
  recheckRecordsState(state, { now: NOW, histories });
  assert.deepEqual(state.compilations['records-yesterday'].booked.map((slip) => slip.code), ['GOOD1']);
});
