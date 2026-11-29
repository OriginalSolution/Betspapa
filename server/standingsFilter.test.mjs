import assert from 'node:assert/strict';
import test from 'node:test';
import { STRATEGIES, rulesFor } from './bankerConfig.mjs';
import { tableClash } from './bankerFilters.mjs';
import { pickLeg } from './bankerRules.mjs';
import {
  excludeTableClashes,
  hasLeagueTable,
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
    hpos: 8,
    apos: 14,
    tableN: 20,
    ...patch,
  };
}

test('top-5 v top-5 and bottom-3 v bottom-3 are dropped, mid-table and missing tables are kept', () => {
  assert.equal(tableClash(2, 4, 20), 'top-5 v top-5');
  assert.equal(tableClash(18, 20, 20), 'bottom-3 v bottom-3');
  assert.equal(tableClash(16, 18, 18), 'bottom-3 v bottom-3');
  assert.equal(tableClash(15, 16, 18), '');
  assert.equal(standingsVerdict(event({ hpos: 1, apos: 5, tableN: 20 })).reason, 'top-5 v top-5');
  assert.equal(standingsVerdict(event({ hpos: 1, apos: 5, tableN: 20 })).drop, true);
  assert.equal(standingsVerdict(event({ hpos: 18, apos: 19, tableN: 20 })).reason, 'bottom-3 v bottom-3');
  assert.equal(standingsVerdict(event()).drop, false);
  const missing = standingsVerdict(event({ hpos: null, apos: null, tableN: 0 }));
  assert.equal(missing.drop, false);
  assert.equal(missing.missing, true);
  assert.equal(missing.reason, 'no league table');
  assert.equal(hasLeagueTable(event({ tableN: 6, hpos: 1, apos: 2 })), false);
  const small = standingsVerdict(event({ tableN: 6, hpos: 1, apos: 2 }));
  assert.equal(small.drop, false);
  assert.equal(small.missing, true);
});

test('a cup group table is not treated as a league table, but a 20-team table still applies', () => {
  const group = standingsVerdict(event({ tournament: 'FA Cup', hpos: 1, apos: 1, tableN: 4 }));
  assert.equal(group.drop, false);
  assert.equal(group.missing, true);
  const leagueCup = standingsVerdict(event({ tournament: 'FA Cup', hpos: 1, apos: 2, tableN: 20 }));
  assert.equal(leagueCup.drop, true);
  assert.equal(leagueCup.reason, 'top-5 v top-5');
});

test('excludeTableClashes drops only clash fixtures and notes coverage', () => {
  const events = [
    event({ eventId: 'sr:match:1', hpos: 2, apos: 3, tableN: 20 }),
    event({ eventId: 'sr:match:2', home: 'Burnley', away: 'Sheffield United', hpos: 18, apos: 20, tableN: 20 }),
    event({ eventId: 'sr:match:3', home: 'Everton', away: 'Fulham', hpos: 8, apos: 14, tableN: 20 }),
    event({ eventId: 'sr:match:4', home: 'Reserve', away: 'Town', hpos: null, apos: null, tableN: 0, tournament: 'League One' }),
  ];
  const result = excludeTableClashes(events);
  assert.deepEqual(result.events.map((row) => row.eventId), ['sr:match:3', 'sr:match:4']);
  assert.equal(result.dropped.length, 2);
  assert.equal(result.missing.length, 1);
  const coverage = standingsCoverage(events);
  assert.deepEqual(coverage, { total: 4, covered: 1, missing: 1, clashes: 2 });
  const notes = standingsNotes(result, 'fixtures').join('\n');
  assert.match(notes, /2 fixtures were left off/);
  assert.match(notes, /Arsenal vs Chelsea top-5 v top-5 \(table 2–3 of 20\)/);
  assert.match(notes, /Burnley vs Sheffield United bottom-3 v bottom-3/);
  assert.match(notes, /1 fixtures had no league table, so the standing rule was not applied/);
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
  assert.equal(pickLeg('classic', candidate).label, 'Home 2UP');
  assert.equal(pickLeg('classic', { ...candidate, hpos: 1, apos: 2, tableN: 20 }).drop, 'top-5 v top-5');
});
