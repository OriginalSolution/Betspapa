import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { excludedCountryReason, excludedShareVerdict, isExcludedCountryMatch, isGreeceMatch } from '../src/lib/excludedCountry.mjs';
import { applyStandingRule, enrichSavedLeg, knownStandingBreach } from './standingsFilter.mjs';
import { filterCodesLegs } from './codesFilters.mjs';
import { bookNtSelection, eligibleEvent, nerdySkipReason } from './extraStrategies.mjs';
import { sureFilterReason } from './sureStrategies.mjs';
import { tablePedigreeDecision } from './tablePedigree.mjs';
import { ruleDrop } from './ultimate.mjs';
import { venueGoalsDecision } from './venueGoals.mjs';
import { pickLeg } from './bankerRules.mjs';
import { collectSourceLegs } from './masterSlips.mjs';
import { appEngineState } from './engine.mjs';
import { assembleCodeHub, codeFromFeedItem, publicCodeHub } from './codeHub.mjs';
import { createBanker } from './banker.mjs';

const NOW = Date.parse('2026-12-20T12:00:00.000Z');
const KICK = Date.parse('2026-12-20T18:00:00.000Z');
const DAY = '2026-12-20';

function row(patch = {}) {
  return {
    eventId: 'sr:match:90',
    home: 'Olympiacos',
    away: 'PAOK',
    country: 'Greece',
    tournament: 'Super League',
    league: 'Super League',
    ...patch,
  };
}

test('Greece matches on country, GRC, known competitions, and Greek clubs, and not on Switzerland or Cyprus', () => {
  for (const country of ['Greece', 'greece', 'GREECE', ' Greek ', 'GRC', 'grc']) {
    assert.equal(isGreeceMatch(row({ country, tournament: 'Super League', league: 'Super League' })), true, country);
    assert.equal(excludedCountryReason(row({ country, tournament: 'Greek Cup', league: 'Greek Cup' })), 'Greece', country);
  }
  assert.equal(isGreeceMatch(row({ category: 'Greece', country: '', tournament: 'Super League' })), true);
  assert.equal(isGreeceMatch(row({ country: '', category: '', code: 'GRC', tournament: 'Super League' })), true);
  assert.equal(isGreeceMatch({
    homeTeamName: 'Olympiacos',
    awayTeamName: 'PAOK',
    sport: { category: { name: 'Greece', tournament: { name: 'Super League' } } },
  }), true);
  assert.equal(isGreeceMatch(row({
    country: '',
    competition: { name: 'Super League', area: 'Greece', code: 'GRC' },
    tournament: '',
    league: '',
  })), true);

  for (const league of [
    'Super League Greece',
    'Greek Super League',
    'Super League 2',
    'Super League Greece 2',
    'Gamma Ethniki',
    'Greek Cup',
    'Kypello Elladas',
    'Kypello Ellados',
    'Greece Super League',
  ]) {
    assert.equal(isGreeceMatch(row({ country: '', category: '', tournament: league, league, home: 'Club A', away: 'Club B' })), true, league);
    assert.equal(excludedCountryReason(row({ country: '', category: '', tournament: league, league, home: 'Club A', away: 'Club B' })), 'Greece', league);
  }
  assert.equal(isGreeceMatch(row({ country: '', league: '', tournament: '', tableName: 'Gamma Ethniki', home: 'Club A', away: 'Club B' })), true);
  assert.equal(isGreeceMatch(row({ country: 'England', tournament: 'Greek Cup', league: 'Greek Cup', home: 'Club A', away: 'Club B' })), true);
  assert.equal(isGreeceMatch(row({ country: 'International', tournament: 'Champions League', home: 'Olympiacos', away: 'Arsenal' })), true);
  assert.equal(isGreeceMatch(row({ country: 'International', tournament: 'Friendly', home: 'Greece', away: 'Italy' })), true);
  assert.equal(isGreeceMatch({ match: 'Panathinaikos vs AEK Athens', home: 'Panathinaikos', away: 'AEK Athens' }), true);

  const keep = [
    row({ country: 'Switzerland', tournament: 'Super League', league: 'Super League', home: 'Young Boys', away: 'Basel' }),
    row({ country: 'India', tournament: 'Indian Super League', league: 'Indian Super League', home: 'Mumbai City', away: 'Goa' }),
    row({ country: 'China', tournament: 'Chinese Super League', league: 'Chinese Super League', home: 'Shanghai Port', away: 'Shandong' }),
    row({ country: 'Malaysia', tournament: 'Super League', league: 'Super League', home: 'Johor', away: 'Selangor' }),
    row({ country: '', tournament: 'Super League', league: 'Super League', home: 'Young Boys', away: 'Basel' }),
    row({ country: 'England', tournament: 'Premier League', league: 'Premier League', home: 'Arsenal', away: 'Chelsea' }),
    row({ country: 'Cyprus', tournament: '1st Division', league: '1st Division', home: 'AEK Larnaca', away: 'Aris Limassol' }),
    row({ country: 'Cyprus', tournament: '1st Division', league: '1st Division', home: 'Olympiakos Nicosia', away: 'APOEL' }),
    row({ country: 'Cyprus', tournament: '1st Division', league: '1st Division', home: 'AEL Limassol', away: 'Omonia' }),
    row({ country: 'Italy', tournament: 'Serie A', league: 'Serie A', home: 'Hellas Verona', away: 'Inter' }),
    row({ country: 'England', tournament: 'Premier League 2', league: 'Premier League 2', home: 'Arsenal U21', away: 'Chelsea U21' }),
  ];
  for (const event of keep) {
    assert.equal(isGreeceMatch(event), false, `${event.country || '(blank)'} ${event.tournament || event.league || event.match} ${event.home} vs ${event.away}`);
    assert.equal(isExcludedCountryMatch(event), false, `${event.country || '(blank)'} ${event.tournament || event.league || event.match}`);
  }
});

test('strategies, Code Hub, Master slips, and the engine drop Greece and keep Switzerland Super League', () => {
  const greece = row({ hpos: 4, apos: 11, tableN: 14, tableSource: 'live' });
  const swiss = row({
    eventId: 'sr:match:1',
    country: 'Switzerland',
    tournament: 'Super League',
    league: 'Super League',
    home: 'Young Boys',
    away: 'Basel',
    hpos: 2,
    apos: 8,
    tableN: 12,
    tableSource: 'live',
  });
  const standing = applyStandingRule([
    { ...greece, market: 'over15', odds: 1.25, free: true },
    { ...swiss, market: 'over15', odds: 1.25 },
  ]);
  assert.deepEqual(standing.events.map((leg) => leg.eventId), ['sr:match:1']);
  assert.equal(standing.dropped[0].reason, 'Greece');

  const filtered = filterCodesLegs([
    { ...greece, market: 'over15', odds: 1.25, free: true },
    { ...swiss, market: 'over15', odds: 1.25 },
    { eventId: 'sr:match:2', market: 'over15', odds: 1.25, home: 'Shanghai Port', away: 'Shandong', country: 'China', tournament: 'Chinese Super League', league: 'Chinese Super League', hpos: 4, apos: 9, tableN: 16, tableSource: 'live' },
    { eventId: 'sr:match:3', market: 'over15', odds: 1.25, home: 'Mumbai City', away: 'Goa', country: 'India', tournament: 'Indian Super League', league: 'Indian Super League', hpos: 3, apos: 8, tableN: 12, tableSource: 'live' },
  ]);
  assert.deepEqual(filtered.legs.map((leg) => leg.eventId), ['sr:match:1', 'sr:match:2', 'sr:match:3']);
  assert.equal(filtered.standingDropped[0].reason, 'Greece');

  assert.equal(eligibleEvent(greece, 'nerdytips'), 'Greece');
  assert.notEqual(eligibleEvent({ ...swiss, kickoff: '2099-01-01T15:00:00Z' }, 'fortress'), 'Greece');
  assert.equal(bookNtSelection(greece, 'over15', () => 1.22).reason, 'Greece');
  assert.equal(nerdySkipReason(greece, { market: 'over15', confidence: 9, league: 'Super League', tip: 'Over 1.5' }, () => 1.22, 0), 'Greece');
  assert.equal(sureFilterReason(greece), 'Greece');
  assert.equal(sureFilterReason(swiss), '');
  assert.equal(sureFilterReason(row({ country: 'Cyprus', tournament: '1st Division', home: 'AEK Larnaca', away: 'Aris Limassol' })), '');
  assert.equal(tablePedigreeDecision(greece, () => 1.25).reason, 'Greece');
  assert.equal(ruleDrop({ ...greece, market: 'over15', marketId: '18', outcomeId: '12', kickMs: Date.now() + 86_400_000, odds: 1.3, comparables: true, league: 'Super League' }), 'Greece');
  assert.equal(venueGoalsDecision(greece, null, () => 1.25).detail, 'Greece');
  assert.equal(pickLeg('classic', { ...greece, open: true, ah: { price: 1.5, side: 'H' } }).drop, 'Greece');

  const kickMs = KICK;
  const source = collectSourceLegs([{
    readOk: true,
    strategy: 'classic',
    code: 'MASTER1',
    legs: [
      { eventId: 'sr:match:1', market: 'over15', home: 'Young Boys', away: 'Basel', odds: 1.25, kickMs, open: true, gradeStatus: 'open', country: 'Switzerland', league: 'Super League', hpos: 8, apos: 12, tableN: 12, tableSource: 'live' },
      { eventId: 'sr:match:90', market: 'over15', home: 'Olympiacos', away: 'PAOK', odds: 1.25, kickMs, open: true, gradeStatus: 'open', country: 'Greece', league: 'Super League' },
    ],
  }], { day: DAY, now: NOW });
  assert.deepEqual(source.map((leg) => leg.eventId), ['sr:match:1']);

  const detail = {
    eventId: 'sr:match:90',
    sportId: 'sr:sport:1',
    homeTeamName: 'Olympiacos',
    awayTeamName: 'PAOK',
    startTime: KICK,
    marketId: 1,
    outcomeId: 1,
    outcomeDescription: 'Home',
    odds: 1.3,
    categoryName: 'Greece',
    tournamentName: 'Super League',
  };
  assert.equal(codeFromFeedItem({
    code: { shareCode: 'GREECE1', popularity: 10, sportId: 'sr:sport:1', shareCodeDetail: [detail] },
  }), null);
  const board = assembleCodeHub([{
    shareCode: 'OLY1',
    popularity: 12,
    followers: 2,
    legs: [{
      eventId: 'sr:match:90',
      market: 'home',
      odds: 1.3,
      home: 'Olympiacos',
      away: 'PAOK',
      kickMs: KICK,
      kickoff: '2026-12-20T18:00:00Z',
      label: 'Home',
      country: 'Greece',
      league: 'Super League',
    }],
  }], { now: NOW });
  assert.equal(board.slips.length, 0);
  const view = publicCodeHub({
    day: DAY,
    slips: [{
      id: 'home-1',
      marketId: 'home',
      marketName: 'Home win',
      legCount: 1,
      totalOdds: 1.3,
      legs: [{ eventId: 'sr:match:90', home: 'Olympiacos', away: 'PAOK', market: 'home', odds: 1.3 }],
      bookingLegs: [{ eventId: 'sr:match:90', home: 'Olympiacos', away: 'PAOK', market: 'home', odds: 1.3, country: 'Greece', league: 'Super League' }],
      books: [{ desk: 'sportybet', code: 'OLYMP1' }],
    }],
    dailies: [],
    masters: [],
  });
  assert.equal(view.markets.length, 0);

  const future = '2099-06-01T15:00:00.000Z';
  const engine = appEngineState({
    master: {
      id: 'master',
      label: '80%+ Master Slip',
      legCount: 6,
      legs: [1, 2, 3, 4, 5].map((id) => ({
        eventId: `sr:match:${id}`, market: 'over15', match: `Home ${id} vs Away ${id}`, kickoff: future, odds: 1.25, occurrence: 0.8, sample: '8/10',
      })).concat({
        eventId: 'sr:match:90', market: 'over15', match: 'Olympiacos vs PAOK', home: 'Olympiacos', away: 'PAOK', country: 'Greece', league: 'Super League', kickoff: future, odds: 1.25, occurrence: 0.8, sample: '8/10',
      }),
      books: { sportybet: { parts: [{ code: 'GREECE9', link: 'https://www.sportybet.com/gh/?shareCode=GREECE9', totalOdds: 4, legs: 6, matches: [] }] } },
    },
    trends: [],
    tiers: [],
  });
  assert.equal(engine.master.legs.length, 5);
  assert.equal(engine.master.books.sportybet, undefined);
  assert.equal(JSON.stringify(engine).includes('Olympiacos'), false);
});

test('a saved Super League leg with no country is flagged from the live Greece fixture and stripped on recheck', () => {
  const saved = {
    eventId: 'sr:match:91',
    home: 'Club Home',
    away: 'Club Away',
    league: 'Super League',
    kickMs: KICK,
    market: 'over15',
  };
  const byName = {
    ...saved,
    eventId: 'sr:match:9091',
  };
  const board = [{
    eventId: 'sr:match:91',
    home: 'Club Home',
    away: 'Club Away',
    league: 'Super League',
    country: 'Greece',
    kickMs: KICK,
    kickoff: '2026-12-20T18:00:00.000Z',
    hpos: 3,
    apos: 8,
    tableN: 14,
    tableSource: 'live',
  }];
  const enriched = enrichSavedLeg(saved, board);
  assert.equal(enriched.country, 'Greece');
  assert.equal(knownStandingBreach(saved, board), 'Greece');
  assert.equal(enrichSavedLeg(byName, board).country, 'Greece');
  assert.equal(knownStandingBreach(byName, board), 'Greece');
  assert.equal(knownStandingBreach({
    eventId: 'sr:match:92',
    home: 'Olympiacos',
    away: 'PAOK',
    league: 'Super League',
    kickMs: KICK,
    market: 'over15',
  }, []), 'Greece');

  const others = [
    { eventId: 'sr:match:1', home: 'Young Boys', away: 'Basel', league: 'Super League', country: 'Switzerland', kickMs: KICK, market: 'over15' },
    { eventId: 'sr:match:2', home: 'Shanghai Port', away: 'Shandong', league: 'Chinese Super League', country: 'China', kickMs: KICK, market: 'over15' },
    { eventId: 'sr:match:3', home: 'Mumbai City', away: 'Goa', league: 'Indian Super League', country: 'India', kickMs: KICK, market: 'over15' },
    { eventId: 'sr:match:4', home: 'Johor', away: 'Selangor', league: 'Super League', kickMs: KICK, market: 'over15' },
  ];
  const liveOthers = others.map((leg) => ({ ...leg, tableSource: 'live', hpos: 6, apos: 10, tableN: 16 }));
  const ruled = applyStandingRule([saved, ...others], [...board, ...liveOthers]);
  assert.equal(ruled.dropped.some((item) => item.reason === 'Greece' && item.event.home === 'Club Home'), true);
  assert.deepEqual(ruled.events.map((leg) => leg.home), ['Young Boys', 'Shanghai Port', 'Mumbai City', 'Johor']);
  for (const leg of others) assert.equal(knownStandingBreach(leg, [...board, ...liveOthers]), '', leg.home);

  const now = NOW;
  const clean = (id) => ({
    eventId: `sr:match:${id}`,
    market: 'over15',
    home: `Home ${id}`,
    away: `Away ${id}`,
    odds: 1.25,
    kickMs: KICK,
    gradeStatus: '',
    status: 'Not start',
    country: 'England',
    league: 'League One',
  });
  const greeceLeg = { ...saved, market: 'over15', odds: 1.25, gradeStatus: '', status: 'Not start' };
  const open = { code: 'OPENGR', legs: [1, 2, 3, 4, 5].map(clean).concat(greeceLeg) };
  const judged = {
    ...open,
    legs: open.legs.map((leg) => (leg.eventId === 'sr:match:91' ? enrichSavedLeg(leg, board) : leg)),
  };
  assert.equal(excludedShareVerdict(judged, { now, minLegs: 5 }).action, 'rebook');
  assert.equal(excludedShareVerdict(judged, { now, minLegs: 5 }).clean.some((leg) => isGreeceMatch(leg)), false);
  const short = { code: 'SHORTGR', legs: [6, 7, 8].map(clean).concat(greeceLeg) };
  const shortJudged = {
    ...short,
    legs: short.legs.map((leg) => (leg.eventId === 'sr:match:91' ? enrichSavedLeg(leg, board) : leg)),
  };
  assert.equal(excludedShareVerdict(shortJudged, { now, minLegs: 5 }).action, 'drop');
});

test('an unstarted code whose Super League leg is Greece on the live list is rebooked or retired', async () => {
  const board = [{
    eventId: 'sr:match:91',
    home: 'Club Home',
    away: 'Club Away',
    league: 'Super League',
    country: 'Greece',
    kickMs: KICK,
    kickoff: '2026-12-20T18:00:00.000Z',
    hpos: 3,
    apos: 8,
    tableN: 14,
    tableSource: 'live',
  }];
  const stored = (id, patch = {}) => ({
    eventId: `sr:match:${id}`,
    home: `Home ${id}`,
    away: `Away ${id}`,
    country: 'England',
    league: 'League One',
    market: 'over15',
    grade: 'over15',
    label: 'Over 1.5',
    odds: 1.25,
    gradeStatus: '',
    status: 'Not start',
    kickMs: KICK,
    open: true,
    free: true,
    hpos: 8,
    apos: 12,
    tableN: 20,
    tableSource: 'live',
    ...patch,
  });
  const slip = (code, legs, patch = {}) => ({
    code,
    strategy: 'classic',
    slot: 'daily',
    day: DAY,
    week: '2026-12-14',
    readOk: true,
    superseded: false,
    seed: false,
    frozen: false,
    legs,
    totalOdds: 4,
    firstKick: Math.min(...legs.map((leg) => leg.kickMs)),
    lastKick: Math.max(...legs.map((leg) => leg.kickMs)),
    ...patch,
  });
  const greece = stored(91, {
    home: 'Club Home',
    away: 'Club Away',
    league: 'Super League',
    country: '',
    eventId: 'sr:match:91',
  });
  const open = slip('OPENGR', [1, 2, 3, 4, 5].map((id) => stored(id)).concat(greece));
  const short = slip('SHORTGR', [6, 7, 8].map((id) => stored(id)).concat({ ...greece }));
  const past = Date.parse('2026-12-20T09:00:00.000Z');
  const started = slip('LOCKGR', [11, 12, 13, 14, 15].map((id) => stored(id, { kickMs: past })).concat({
    ...greece,
    kickMs: past,
  }), { firstKick: past, lastKick: past });
  const dir = mkdtempSync(join(tmpdir(), 'greece-league-'));
  mkdirSync(join(dir, 'banker'), { recursive: true });
  writeFileSync(join(dir, 'banker', 'state.json'), JSON.stringify({
    version: 1,
    since: '2026-12-20T08:00:00.000Z',
    ready: true,
    readAt: '2026-12-20T11:00:00.000Z',
    codes: { OPENGR: open, SHORTGR: short, LOCKGR: started },
    order: { [`classic:daily:${DAY}`]: ['OPENGR', 'SHORTGR', 'LOCKGR'] },
    empty: {},
    notices: [],
    pending: [],
    sent: {},
  }));
  const booked = [];
  const banker = createBanker({
    dir,
    now: () => NOW,
    book: true,
    request: async () => ({}),
    coverage: () => board,
    extraBoard: async () => [],
    bookAgree: async (group) => {
      booked.push(group);
      return [{ code: 'NEWGR1', football: false, footballCode: '', legs: group }];
    },
  });
  await banker.ensureExtraStrategies(DAY);
  assert.equal(booked.length, 1);
  assert.equal(booked[0].some((leg) => /Club Home|Club Away/.test(`${leg.home} ${leg.away}`)), false);
  assert.equal(booked[0].length, 5);
  banker.view();
  const saved = JSON.parse(readFileSync(join(dir, 'banker', 'state.json'), 'utf8'));
  assert.equal(saved.codes.OPENGR.superseded, true);
  assert.equal(saved.codes.SHORTGR.superseded, true);
  assert.equal(saved.codes.LOCKGR.superseded, false);
  assert.equal(saved.codes.LOCKGR.legs.find((leg) => leg.home === 'Club Home').country, '');
  const rebuilt = saved.codes.NEWGR1;
  assert.equal(rebuilt.readOk, true);
  assert.equal(rebuilt.superseded, false);
  assert.equal(rebuilt.legs.some((leg) => leg.home === 'Club Home'), false);
  const parts = banker.view().strategies.find((item) => item.id === 'classic').today.parts;
  assert.equal(parts.some((part) => part.code === 'OPENGR'), false);
  assert.equal(parts.some((part) => part.code === 'SHORTGR'), false);
  assert.equal(parts.some((part) => part.code === 'NEWGR1'), true);
  assert.equal(parts.find((part) => part.code === 'NEWGR1').legs.some((leg) => leg.home === 'Club Home'), false);
  const locked = parts.find((part) => part.code === 'LOCKGR');
  assert.ok(locked);
  assert.equal(locked.legs.some((leg) => leg.home === 'Club Home'), true);
});
