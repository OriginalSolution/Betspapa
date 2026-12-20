import assert from 'node:assert/strict';
import test from 'node:test';
import { excludedCountryReason, excludedShareVerdict, isExcludedCountryMatch, isIndonesianLeague } from '../src/lib/excludedCountry.mjs';
import { applyStandingRule } from './standingsFilter.mjs';
import { filterCodesLegs } from './codesFilters.mjs';
import { bookNtSelection, eligibleEvent, nerdySkipReason } from './extraStrategies.mjs';
import { sure80Groups, sureFilterReason, pickSure, leaguePrices } from './sureStrategies.mjs';
import { buildIndexes } from './extraStrategies.mjs';
import { tablePedigreeDecision } from './tablePedigree.mjs';
import { ruleDrop } from './ultimate.mjs';
import { venueGoalsDecision } from './venueGoals.mjs';
import { pickLeg } from './bankerRules.mjs';
import { collectSourceLegs } from './masterSlips.mjs';
import { appEngineState } from './engine.mjs';
import { NT_RULES_ENABLED, ntBlockedReason, ntDcx2StrictReason } from './ntRules.mjs';

function row(patch = {}) {
  return {
    eventId: 'sr:match:1',
    home: 'Persija',
    away: 'Persib',
    country: 'Indonesia',
    tournament: 'Liga 1',
    ...patch,
  };
}

test('Indonesian leagues match on country, competition text, and known names, and not on other Liga 1 or Super League', () => {
  for (const league of ['Liga 1', 'Liga 2', 'Super League', 'Championship']) {
    assert.equal(isIndonesianLeague(row({ tournament: league, league })), true, league);
    assert.equal(excludedCountryReason(row({ tournament: league, league })), 'Indonesia', league);
  }
  assert.equal(isIndonesianLeague(row({ country: ' indonesia ', tournament: 'Liga 1' })), true);
  assert.equal(isIndonesianLeague(row({ country: 'INDONESIA', league: 'Liga 2', tournament: '' })), true);
  assert.equal(isIndonesianLeague(row({ category: 'Indonesia', country: '', tournament: 'Liga 1' })), true);
  assert.equal(isIndonesianLeague(row({ country: '', tournament: '', league: 'Liga 1 Indonesia' })), true);
  assert.equal(isIndonesianLeague(row({ country: '', tournament: 'Indonesian League', league: '' })), true);
  assert.equal(isIndonesianLeague(row({ country: '', league: '', tournament: '', tableName: 'BRI Liga 1' })), true);
  assert.equal(isIndonesianLeague(row({ country: '', tournament: 'Pegadaian Liga 2' })), true);
  assert.equal(isIndonesianLeague(row({ country: '', league: 'Piala Presiden' })), true);
  assert.equal(isIndonesianLeague({
    homeTeamName: 'Persija',
    awayTeamName: 'Persib',
    sport: { category: { name: 'Indonesia', tournament: { name: 'Liga 1' } } },
  }), true);

  const keep = [
    row({ country: 'Romania', tournament: 'Liga 1', league: 'Liga 1', home: 'FCSB', away: 'CFR Cluj' }),
    row({ country: 'Peru', tournament: 'Liga 1', league: 'Liga 1', home: 'Sport Huancayo', away: 'Melgar' }),
    row({ country: 'Switzerland', tournament: 'Super League', league: 'Super League', home: 'Young Boys', away: 'Basel' }),
    row({ country: 'Greece', tournament: 'Super League', league: 'Super League', home: 'Olympiacos', away: 'PAOK' }),
    row({ country: 'India', tournament: 'Indian Super League', league: 'Indian Super League', home: 'Mumbai City', away: 'Goa' }),
    row({ country: 'China', tournament: 'Chinese Super League', league: 'Chinese Super League', home: 'Shanghai Port', away: 'Shandong' }),
    row({ country: 'Malaysia', tournament: 'Super League', league: 'Super League', home: 'Johor', away: 'Selangor' }),
    row({ country: 'England', tournament: 'Championship', league: 'Championship', home: 'Leeds', away: 'Burnley' }),
    row({ country: '', tournament: 'Liga 1', league: 'Liga 1', home: 'FCSB', away: 'CFR Cluj' }),
    row({ country: '', tournament: 'Super League', league: 'Super League', home: 'Young Boys', away: 'Basel' }),
    row({ country: 'International', tournament: 'AFC Champions League', home: 'Persija', away: 'Johor Darul Ta\'zim' }),
  ];
  for (const event of keep) {
    assert.equal(isIndonesianLeague(event), false, `${event.country} ${event.tournament || event.league}`);
    assert.equal(isExcludedCountryMatch(event), false, `${event.country} ${event.tournament || event.league}`);
  }
});

test('the standing guard, NerdyTips, Sure, Table Pedigree, Ultimate, and Master slips drop Indonesian leagues', () => {
  const indo = row({ hpos: 8, apos: 14, tableN: 18, tableSource: 'live' });
  const romania = row({
    eventId: 'sr:match:2',
    country: 'Romania',
    tournament: 'Liga 1',
    league: 'Liga 1',
    home: 'FCSB',
    away: 'CFR Cluj',
    hpos: 8,
    apos: 14,
    tableN: 18,
    tableSource: 'live',
  });
  const standing = applyStandingRule([
    { ...indo, market: 'over15', odds: 1.25 },
    { ...romania, market: 'over15', odds: 1.25 },
  ]);
  assert.deepEqual(standing.events.map((leg) => leg.eventId), ['sr:match:2']);
  assert.equal(standing.dropped[0].reason, 'Indonesia');

  const filtered = filterCodesLegs([
    { ...indo, market: 'over15', odds: 1.25 },
    { ...romania, market: 'over15', odds: 1.25 },
    { eventId: 'sr:match:3', market: 'dc-12', odds: 1.22, home: 'Arsenal', away: 'Chelsea', country: 'England', tournament: 'Premier League', hpos: 2, apos: 8, tableN: 20, tableSource: 'live' },
    { eventId: 'sr:match:4', market: 'home-score', odds: 1.22, home: 'Low', away: 'High', country: 'England', tournament: 'League One', hpos: 12, apos: 3, tableN: 20, tableSource: 'live' },
    { eventId: 'sr:match:5', market: 'home-score', odds: 1.22, home: 'High', away: 'Low', homeId: 'sr:competitor:5', awayId: 'sr:competitor:15', country: 'England', tournament: 'League One', hpos: 3, apos: 12, tableN: 20, tableSource: 'live' },
  ], { histories: new Map([[5, [1, 2, 3, 4, 5].map((n) => ({ teamIsHome: true, ftHome: 2, ftAway: 0, uts: 1_700_000_000 - n * 86400, matchId: 50 + n }))]]) });
  assert.deepEqual(filtered.legs.map((leg) => leg.eventId), ['sr:match:2', 'sr:match:5']);
  assert.ok(filtered.standingDropped.some((item) => item.reason === 'Indonesia'));
  assert.ok(filtered.standingDropped.some((item) => /Double chance 12/.test(item.reason)));
  assert.ok(filtered.standingDropped.some((item) => /higher on the table/.test(item.reason)));

  assert.equal(eligibleEvent(indo, 'nerdytips'), 'Indonesia');
  assert.notEqual(eligibleEvent({ ...romania, kickoff: '2099-01-01T15:00:00Z' }, 'fortress'), 'Indonesia');
  assert.equal(bookNtSelection(indo, 'over15', () => 1.22).reason, 'Indonesia');
  assert.equal(nerdySkipReason(indo, { market: 'over15', confidence: 9, league: 'Liga 1', tip: 'Over 1.5' }, () => 1.22, 0), 'Indonesia');
  assert.equal(sureFilterReason(indo), 'Indonesia');
  assert.equal(sureFilterReason(romania), '');
  assert.equal(sureFilterReason(row({ country: 'Switzerland', tournament: 'Super League', home: 'Young Boys', away: 'Basel' })), '');
  assert.equal(tablePedigreeDecision(indo, () => 1.25).reason, 'Indonesia');
  assert.equal(ruleDrop({ ...indo, market: 'over15', marketId: '18', outcomeId: '12', kickMs: Date.now() + 86_400_000, odds: 1.3, comparables: true, league: 'Liga 1' }), 'Indonesia');
  assert.equal(venueGoalsDecision(indo, null, () => 1.25).detail, 'Indonesia');
  assert.equal(pickLeg('classic', { ...indo, open: true, ah: { price: 1.5, side: 'H' } }).drop, 'Indonesia');

  const kickMs = Date.UTC(2026, 11, 18, 18);
  const source = collectSourceLegs([{
    readOk: true,
    strategy: 'classic',
    code: 'MASTER1',
    legs: [
      { eventId: 'sr:match:2', market: 'over15', home: 'FCSB', away: 'CFR Cluj', odds: 1.25, kickMs, open: true, gradeStatus: 'open', country: 'Romania', league: 'Liga 1', hpos: 8, apos: 12, tableN: 18, tableSource: 'live' },
      { eventId: 'sr:match:9', market: 'over15', home: 'Persija', away: 'Persib', odds: 1.25, kickMs, open: true, gradeStatus: 'open', country: 'Indonesia', league: 'Liga 1' },
    ],
  }], { day: '2026-12-18', now: Date.UTC(2026, 11, 18, 12) });
  assert.deepEqual(source.map((leg) => leg.eventId), ['sr:match:2']);
});

test('an unstarted Indonesian leg is rebooked, and a started slip is not rewritten', () => {
  const now = Date.parse('2026-12-18T12:00:00Z');
  const kick = Date.parse('2026-12-18T18:00:00Z');
  const clean = (id) => ({
    eventId: `sr:match:${id}`,
    market: 'over15',
    home: `Home ${id}`,
    away: `Away ${id}`,
    odds: 1.25,
    kickMs: kick,
    gradeStatus: '',
    status: 'Not start',
    country: 'England',
    league: 'Premier League',
  });
  const indo = { ...clean(90), home: 'Persija', away: 'Persib', country: 'Indonesia', league: 'Liga 1' };
  const open = { code: 'OPENID', legs: [1, 2, 3, 4, 5].map(clean).concat(indo) };
  assert.equal(excludedShareVerdict(open, { now, minLegs: 5 }).action, 'rebook');
  assert.equal(excludedShareVerdict(open, { now, minLegs: 5 }).clean.some((leg) => isIndonesianLeague(leg)), false);
  const started = {
    code: 'LIVEID',
    legs: [1, 2, 3, 4, 5].map((id) => clean(id)).concat({ ...indo, kickMs: Date.parse('2026-12-18T09:00:00Z') }),
    firstKick: Date.parse('2026-12-18T09:00:00Z'),
  };
  assert.equal(excludedShareVerdict(started, { now, minLegs: 5 }).action, 'drop');

  const future = '2099-06-01T15:00:00.000Z';
  const engine = appEngineState({
    master: {
      id: 'master',
      label: '80%+ Master Slip',
      legCount: 6,
      legs: [1, 2, 3, 4, 5].map((id) => ({ eventId: `sr:match:${id}`, market: 'over15', match: `Home ${id} vs Away ${id}`, kickoff: future, odds: 1.25, occurrence: 0.8, sample: '8/10' })).concat({
        eventId: 'sr:match:90', market: 'over15', match: 'Persija vs Persib', home: 'Persija', away: 'Persib', country: 'Indonesia', league: 'Liga 1', kickoff: future, odds: 1.25, occurrence: 0.8, sample: '8/10',
      }),
      books: { sportybet: { parts: [{ code: 'INDO01', link: 'https://www.sportybet.com/gh/?shareCode=INDO01', totalOdds: 4, legs: 6, matches: [] }] } },
    },
    trends: [],
    tiers: [],
  });
  assert.equal(engine.master.legs.length, 5);
  assert.equal(engine.master.books.sportybet, undefined);
  assert.equal(JSON.stringify(engine).includes('Persija'), false);
});

test('Sure team-to-score follows the higher side, lean SHORT codes stay short, and the 14 Dec NerdyTips rules stay on', () => {
  const day = '2026-12-11';
  const kick = Date.parse(`${day}T18:00:00Z`);
  const history = (teamId, rows) => rows.map(([gf, ga], index) => ({
    matchId: Number(`${teamId}${index}`),
    homeId: `sr:competitor:${teamId}`,
    awayId: `sr:competitor:${9000 + index}`,
    ftHome: gf,
    ftAway: ga,
    kickMs: kick - (rows.length - index) * 7 * 86400000,
    country: 'Testland',
    tournament: 'Test League',
  }));
  const scoring = Array.from({ length: 10 }, (_, i) => [i < 9 ? 2 : 0, 1]);
  const leaky = Array.from({ length: 10 }, (_, i) => [1, i < 9 ? 2 : 0]);
  const indexes = buildIndexes([...history(1, scoring), ...history(2, leaky), ...history(3, scoring), ...history(4, leaky)]);
  const names = ['', 'Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'];
  const fixture = (id, home, away, odds, extra = {}) => ({
    eventId: `sr:match:${id}`,
    home: `Club ${names[home]}`,
    away: `Club ${names[away]}`,
    homeId: `sr:competitor:${home}`,
    awayId: `sr:competitor:${away}`,
    country: 'Testland',
    tournament: 'Test League',
    kickoff: new Date(kick).toISOString(),
    kickMs: kick,
    odds,
    ...extra,
  });
  const board = [
    fixture(11, 1, 2, { 'home-over-05': 1.25 }, { hpos: 10, apos: 2, tableN: 18, tableSource: 'live' }),
    fixture(12, 3, 4, { 'home-over-05': 1.24 }),
    fixture(13, 5, 6, { 'home-over-05': 1.26 }),
  ];
  const out = pickSure(board[0], { indexes, prices: leaguePrices(board), busy: false, now: kick - 3600000 });
  assert.notEqual(out.leg?.market, 'home-score');
  assert.match(out.skip || '', /higher on the table/);

  const leader = pickSure(
    fixture(21, 1, 2, { 'home-over-05': 1.25 }, { hpos: 2, apos: 10, tableN: 18, tableSource: 'live', country: 'Testland', tournament: 'Test League' }),
    { indexes, prices: leaguePrices([
      fixture(21, 1, 2, { 'home-over-05': 1.25 }, { hpos: 2, apos: 10, tableN: 18 }),
      fixture(22, 3, 4, { 'home-over-05': 1.24 }),
      fixture(23, 5, 6, { 'home-over-05': 1.26 }),
    ]), busy: false, now: kick - 3600000 },
  );
  assert.equal(leader.leg?.market, 'home-score');

  const lean = sure80Groups([
    { eventId: 'sr:match:1', market: 'over15', odds: 1.25 },
    { eventId: 'sr:match:2', market: 'over15', odds: 1.25 },
  ], { allowShort: true });
  assert.equal(lean.length, 1);
  assert.equal(lean[0].short, true);
  assert.equal(lean[0].legs.length, 2);
  assert.equal(sure80Groups([{ eventId: 'sr:match:1', market: 'over15', odds: 1.25 }], { allowShort: true }).length, 0);

  assert.equal(NT_RULES_ENABLED, true);
  assert.match(ntBlockedReason({ market: 'dc-x2', league: 'Premier League', country: 'England' }), /dc-x2 in England Premier League/);
  assert.match(ntBlockedReason({ market: 'dc-1x', league: 'Bundesliga', country: 'Germany' }), /dc-1x in Germany Bundesliga/);
  assert.match(ntBlockedReason({ market: 'under35', league: 'Primera Federación', country: 'Spain' }), /under35 in Spain Primera Federacion/);
  assert.match(ntDcx2StrictReason({ market: 'dc-x2', price: 1.25, expected: 0.7, confidence: 9 }), /index rate of 80%/);
  assert.equal(ntDcx2StrictReason({ market: 'dc-x2', price: 1.25, expected: 0.8, confidence: 8 }), '');
});
