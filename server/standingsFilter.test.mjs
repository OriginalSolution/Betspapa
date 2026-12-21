import assert from 'node:assert/strict';
import test from 'node:test';
import { STRATEGIES, rulesFor } from './bankerConfig.mjs';
import { tableClash } from './bankerFilters.mjs';
import { pickLeg } from './bankerRules.mjs';
import {
  applyStandingRule,
  dcStandingsVerdict,
  dcMarketId,
  excludeTableClashes,
  hasLeagueTable,
  isLowerLeagueException,
  isTopLeague,
  standingsCoverage,
  standingsNotes,
  standingsVerdict,
  STANDING_RULE,
} from './standingsFilter.mjs';

function event(patch = {}) {
  return {
    eventId: 'sr:match:1',
    home: 'Arsenal',
    away: 'Chelsea',
    tournament: 'Premier League',
    hpos: 3, apos: 18, tableN: 20,
    ...patch,
  };
}

test('top-5 v top-5 and bottom-3 v bottom-3 are dropped; a missing domestic table is dropped', () => {
  assert.equal(tableClash(2, 4, 20), 'top-5 v top-5');
  assert.equal(tableClash(18, 20, 20), 'bottom-3 v bottom-3');
  assert.equal(tableClash(16, 18, 18), 'bottom-3 v bottom-3');
  assert.equal(tableClash(15, 16, 18), '');
  assert.equal(standingsVerdict(event({ hpos: 1, apos: 5, tableN: 20 })).reason, 'top-5 v top-5');
  assert.equal(standingsVerdict(event({ hpos: 1, apos: 5, tableN: 20 })).drop, true);
  assert.equal(standingsVerdict(event({ hpos: 18, apos: 19, tableN: 20 })).reason, 'bottom-3 v bottom-3');
  assert.equal(standingsVerdict(event()).drop, false);
  const missingTop = standingsVerdict(event({ hpos: null, apos: null, tableN: 0 }));
  assert.equal(missingTop.drop, true);
  assert.equal(missingTop.missing, true);
  assert.equal(missingTop.reason, 'no official league table');
  const missingLower = standingsVerdict(event({ tournament: 'League One', hpos: null, apos: null, tableN: 0 }));
  assert.equal(missingLower.drop, true);
  assert.equal(missingLower.missing, true);
  assert.equal(missingLower.reason, 'no official league table');
  const ghana = standingsVerdict(event({ tournament: 'Ghana Premier League', country: 'Ghana', hpos: null, apos: null, tableN: 0 }));
  assert.equal(ghana.drop, true);
  assert.equal(ghana.missing, true);
  const cup = standingsVerdict(event({ tournament: 'FA Cup', hpos: null, apos: null, tableN: 0 }));
  assert.equal(cup.drop, true);
  assert.equal(cup.missing, true);
  const world = standingsVerdict(event({ tournament: 'FIFA World Cup', country: 'International', hpos: null, apos: null, tableN: 0 }));
  assert.equal(world.drop, true);
  assert.equal(standingsVerdict(event({ tournament: 'League One', hpos: null, apos: null, tableN: 0, free: true }), { freeMissing: true }).drop, true);
  assert.equal(isTopLeague('Ghana Premier League', 'Ghana'), false);
  assert.equal(isTopLeague('Premier League', 'England'), true);
  assert.equal(isTopLeague('Premier League'), true);
  assert.equal(hasLeagueTable(event({ tableN: 6, hpos: 1, apos: 2 })), false);
  const small = standingsVerdict(event({ tableN: 6, hpos: 1, apos: 2 }));
  assert.equal(small.drop, true);
  assert.equal(small.missing, true);
  assert.equal(small.reason, 'no official league table');
  const smallLower = standingsVerdict(event({ tournament: 'League One', tableN: 6, hpos: 1, apos: 2 }));
  assert.equal(smallLower.drop, true);
  assert.equal(smallLower.missing, true);
});

test('lower leagues are second tier and below, including when they have a table', () => {
  const marked = [
    'League One', 'League Two', 'National League', 'National League North',
    'Serie B', '2. Bundesliga', 'Eerste Divisie', 'Challenge League',
    'Turkiye 1. Lig', 'Azerbaijan First Division', 'EFL Championship', 'Ligue 2',
    'Segunda Division', 'Division 1', 'Saudi Arabia Division 1',
    'South Africa Championship', 'Scottish Championship', 'Nationale 1 ACFF',
    'Azadegan League',
  ];
  const unmarked = [
    'Scotland Premiership', 'Greece Super League', 'Switzerland Super League',
    'South Africa Premiership', 'Israel Premier League', 'Poland Ekstraklasa',
    'Croatia HNL', 'Romania Superliga', 'Ghana Premier League', 'Premier League',
    'FA Cup', 'Belgian First Division A', 'K-League 1 Championship Round',
    'Gibraltar National League', 'ASEAN Club Championship', '1st Division',
    'Cyprus 1st Division', 'Division Profesional', '',
  ];
  for (const league of marked) {
    assert.equal(isLowerLeagueException({ league, hpos: 3, apos: 22, tableN: 24, tableSource: 'live' }), true, league);
  }
  for (const league of unmarked) {
    assert.equal(isLowerLeagueException({ league, country: 'England' }), false, league || '(blank)');
  }
  assert.equal(isLowerLeagueException({}), false);
});

test('a cup group table is not treated as a league table, but a 20-team table still applies', () => {
  const group = standingsVerdict(event({ tournament: 'FA Cup', hpos: 1, apos: 1, tableN: 4 }));
  assert.equal(group.drop, true);
  assert.equal(group.missing, true);
  const leagueCup = standingsVerdict(event({ tournament: 'FA Cup', hpos: 1, apos: 2, tableN: 20 }));
  assert.equal(leagueCup.drop, true);
  assert.equal(leagueCup.reason, 'top-5 v top-5');
});

test('excludeTableClashes drops only clash fixtures and notes coverage', () => {
  const events = [
    event({ eventId: 'sr:match:1', hpos: 2, apos: 3, tableN: 20 }),
    event({ eventId: 'sr:match:2', home: 'Burnley', away: 'Sheffield United', hpos: 18, apos: 20, tableN: 20 }),
    event({ eventId: 'sr:match:3', home: 'Everton', away: 'Fulham', hpos: 3, apos: 18, tableN: 20 }),
    event({ eventId: 'sr:match:4', home: 'Reserve', away: 'Town', hpos: null, apos: null, tableN: 0, tournament: 'League One' }),
  ];
  const result = excludeTableClashes(events);
  assert.deepEqual(result.events.map((row) => row.eventId), ['sr:match:3']);
  assert.equal(result.dropped.length, 3);
  assert.equal(result.missing.length, 1);
  const coverage = standingsCoverage(events);
  assert.deepEqual(coverage, { total: 4, covered: 1, missing: 1, clashes: 2 });
  const notes = standingsNotes(result, 'fixtures').join('\n');
  assert.match(notes, /3 fixtures were left off/);
  assert.match(notes, /Arsenal vs Chelsea top-5 v top-5 \(table 2–3 of 20\)/);
  assert.match(notes, /Burnley vs Sheffield United bottom-3 v bottom-3/);
});

test('every strategy lists the standing rule, and a cup with a league table is dropped', () => {
  assert.match(STANDING_RULE, /bottom-3 versus bottom-3/);
  for (const row of STRATEGIES) {
    assert.match(rulesFor(row.id).join(' '), /bottom-3 v bottom-3|bottom-3 versus bottom-3/);
  }
  const candidate = {
    eventId: 'sr:match:1',
    home: 'Nantes',
    away: 'Grenoble Foot',
    country: 'France',
    league: 'FA Cup',
    cup: true,
    kickMs: Date.parse('2026-11-30T18:00:00.000Z'),
    open: true,
    senior: true,
    ah: { side: 'H', price: 1.55, spec: 'hcp=-1', oid: '1711' },
    fav1x2: 1.45,
    up2: { mid: '60100', spec: '', oid: '1', price: 1.32 },
    up1: { mid: '60200', spec: '', oid: '1', price: 1.22 },
    hpos: 1,
    apos: 1,
    tableN: 4,
    capable: true,
    busy: false,
  };
  assert.equal(pickLeg('classic', candidate).drop, 'no official league table');
  assert.equal(pickLeg('classic', { ...candidate, hpos: 1, apos: 2, tableN: 20 }).drop, 'top-5 v top-5');
});

test('a LaLiga top-5 clash is dropped, and a missing LaLiga table does not pass', () => {
  const clash = standingsVerdict(event({
    home: 'Barcelona',
    away: 'Atletico Madrid',
    tournament: 'LaLiga',
    hpos: 1,
    apos: 2,
    tableN: 20,
  }));
  assert.equal(clash.drop, true);
  assert.equal(clash.reason, 'top-5 v top-5');
  const missing = standingsVerdict(event({
    home: 'Barcelona',
    away: 'Atletico Madrid',
    tournament: 'LaLiga',
    hpos: null,
    apos: null,
    tableN: 0,
  }));
  assert.equal(missing.drop, true);
  assert.equal(missing.reason, 'no official league table');
});

test('DC 1X and X2 only back the side that sits higher on the table', () => {
  assert.equal(dcStandingsVerdict('dc-1x', 3, 10).drop, false);
  assert.equal(dcStandingsVerdict('dc-1x', 10, 3).drop, true);
  assert.equal(dcStandingsVerdict('dc-x2', 10, 3).drop, false);
  assert.equal(dcStandingsVerdict('dc-x2', 3, 10).drop, true);
  assert.equal(dcStandingsVerdict('dc-1x', null, null).drop, true);
  assert.equal(dcStandingsVerdict('dc-x2', 5, 5).drop, true);
  assert.equal(dcStandingsVerdict('home', 10, 3).drop, false);
  const catalogue = [event({ eventId: 'sr:match:9', hpos: 18, apos: 3, tableN: 20, tournament: 'League One' })];
  const result = applyStandingRule([
    { eventId: '9', market: 'dc-1x', odds: 1.22, home: 'Low FC', away: 'High FC' },
    { eventId: 'sr:match:9', market: 'dc-x2', odds: 1.22, home: 'Low FC', away: 'High FC' },
    { eventId: 'sr:match:9', market: 'away', odds: 1.3, home: 'Low FC', away: 'High FC' },
  ], catalogue);
  assert.equal(result.events.map((leg) => leg.market).join(','), 'dc-x2,away');
  assert.equal(result.dropped.some((row) => row.event.market === 'dc-1x'), true);
});

test('DC is not booked on a cup tie, even when a table places the backed side higher', () => {
  assert.equal(dcStandingsVerdict('dc-x2', 12, 3, { league: 'Copa del Rey' }).drop, true);
  assert.match(dcStandingsVerdict('dc-x2', 12, 3, { league: 'Copa del Rey' }).reason, /cup ties have no league table/);
  assert.equal(dcStandingsVerdict('dc-1x', 2, 8, { league: 'DBU Pokalen' }).drop, true);
  assert.equal(dcStandingsVerdict('dc-1x', 2, 8, { league: 'K-League 1' }).drop, false);
  const result = applyStandingRule([
    { eventId: 'sr:match:1', market: 'dc-x2', odds: 1.22, home: 'Rayo', away: 'Mallorca', league: 'Copa del Rey', hpos: 3, apos: 18, tableN: 20 },
    { eventId: 'sr:match:2', label: 'DC 1X', odds: 1.28, home: 'Copenhagen', away: 'Midtjylland', league: 'DBU Pokalen' },
    { eventId: 'sr:match:3', market: 'dc-1x', odds: 1.22, home: 'Daegu FC', away: 'Hwaseong FC', league: 'K-League 1', hpos: 2, apos: 10, tableN: 12, tableSource: 'reconstructed' },
    { eventId: 'sr:match:4', market: 'dc-1x', odds: 1.22, home: 'Home FC', away: 'Away FC', league: 'K-League 1', hpos: 2, apos: 10, tableN: 12, tableSource: 'live' },
  ]);
  assert.equal(result.events.map((leg) => leg.eventId).join(','), 'sr:match:4');
  assert.equal(result.dropped.length, 3);
  assert.equal(dcMarketId({ label: 'DC X2' }), 'dc-x2');
});


test('a reconstructed table in a top league is treated as missing, so a LaLiga clash cannot slip through', () => {
  const barca = {
    eventId: 'sr:match:72478918',
    home: 'Barcelona',
    away: 'Atletico Madrid',
    tournament: 'LaLiga',
    country: 'Spain',
    hpos: 3, apos: 18, tableN: 20,
    tableSource: 'reconstructed',
  };
  const verdict = standingsVerdict(barca);
  assert.equal(hasLeagueTable(barca), false);
  assert.equal(verdict.drop, true);
  assert.equal(verdict.missing, true);
  const official = { ...barca, hpos: 1, apos: 2, tableSource: 'live' };
  assert.equal(hasLeagueTable(official), true);
  assert.equal(standingsVerdict(official).drop, true);
  assert.equal(standingsVerdict(official).missing, false);
});
