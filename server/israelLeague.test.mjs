import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { excludedCountryReason, excludedShareVerdict, isExcludedCountryMatch, isIsraelLeague } from '../src/lib/excludedCountry.mjs';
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

const NOW = Date.parse('2026-12-18T12:00:00.000Z');
const KICK = Date.parse('2026-12-18T18:00:00.000Z');
const DAY = '2026-12-18';

function row(patch = {}) {
  return {
    eventId: 'sr:match:90',
    home: 'Maccabi Haifa',
    away: 'Maccabi Tel Aviv',
    country: 'Israel',
    tournament: 'Premier League',
    league: 'Premier League',
    ...patch,
  };
}

test('Israeli leagues match on country, Israel in the name, and known competitions, and not on another Premier League or State Cup', () => {
  for (const country of ['Israel', 'israel', 'ISRAEL', ' Israël ', 'Israeli']) {
    assert.equal(isIsraelLeague(row({ country, tournament: 'Premier League', league: 'Premier League' })), true, country);
    assert.equal(excludedCountryReason(row({ country, tournament: 'State Cup', league: 'State Cup' })), 'Israel', country);
  }
  assert.equal(isIsraelLeague(row({ category: 'Israel', country: '', tournament: 'Premier League' })), true);
  assert.equal(isIsraelLeague({
    homeTeamName: 'Maccabi Haifa',
    awayTeamName: 'Maccabi Tel Aviv',
    sport: { category: { name: 'Israel', tournament: { name: 'Premier League' } } },
  }), true);
  assert.equal(isIsraelLeague(row({
    country: '',
    competition: { name: 'Premier League', area: 'Israel' },
    tournament: '',
    league: '',
  })), true);

  for (const league of [
    "Ligat Ha'Al",
    'Ligat HaAl',
    "Ligat ha'Al",
    'Ligat Al',
    'Liga Leumit',
    'Liga Alef',
    'Liga Alef North',
    'Liga Bet',
    'Liga Gimel',
    'Toto Cup',
    'Israeli Premier League',
    'Israel State Cup',
    'Gvia HaMedina',
    "Gvia Ha'Medina",
  ]) {
    assert.equal(isIsraelLeague(row({ country: '', category: '', tournament: league, league })), true, league);
    assert.equal(excludedCountryReason(row({ country: '', category: '', tournament: league, league })), 'Israel', league);
  }
  assert.equal(isIsraelLeague(row({ country: '', league: '', tournament: '', tableName: "Ligat Ha'Al" })), true);
  assert.equal(isIsraelLeague(row({ country: 'England', tournament: 'Israeli Premier League', league: 'Israeli Premier League' })), true);
  assert.equal(isIsraelLeague(row({ country: 'Egypt', tournament: 'Israel State Cup', league: 'Israel State Cup' })), true);

  const keep = [
    row({ country: 'England', tournament: 'Premier League', league: 'Premier League', home: 'Arsenal', away: 'Chelsea' }),
    row({ country: 'Russia', tournament: 'Premier League', league: 'Premier League', home: 'Zenit', away: 'Spartak' }),
    row({ country: 'Ghana', tournament: 'Premier League', league: 'Premier League', home: 'Hearts of Oak', away: 'Asante Kotoko' }),
    row({ country: 'Ukraine', tournament: 'Premier League', league: 'Premier League', home: 'Shakhtar', away: 'Dynamo Kyiv' }),
    row({ country: 'Egypt', tournament: 'Premier League', league: 'Premier League', home: 'Al Ahly', away: 'Zamalek' }),
    row({ country: '', tournament: 'Premier League', league: 'Premier League', home: 'Arsenal', away: 'Chelsea' }),
    row({ country: 'Egypt', tournament: 'State Cup', league: 'State Cup', home: 'Al Ahly', away: 'Zamalek' }),
    row({ country: 'England', tournament: 'State Cup', league: 'State Cup', home: 'Arsenal', away: 'Chelsea' }),
    row({ country: '', tournament: 'State Cup', league: 'State Cup', home: 'Al Ahly', away: 'Zamalek' }),
    row({ country: 'Netherlands', tournament: 'Toto Cup', league: 'Toto Cup', home: 'Ajax', away: 'PSV' }),
    row({ country: 'Colombia', tournament: 'Liga BetPlay', league: 'Liga BetPlay', home: 'Millonarios', away: 'Santa Fe' }),
    row({ country: 'Northern Ireland', tournament: 'Premiership', league: 'Premiership', home: 'Linfield', away: 'Glentoran' }),
    row({ country: 'International', tournament: 'Friendly', league: 'Friendly', home: 'Israel', away: 'Italy' }),
    { match: 'Kosovo vs Israel', home: 'Kosovo', away: 'Israel' },
  ];
  for (const event of keep) {
    assert.equal(isIsraelLeague(event), false, `${event.country || '(blank)'} ${event.tournament || event.league || event.match}`);
    assert.equal(isExcludedCountryMatch(event), false, `${event.country || '(blank)'} ${event.tournament || event.league || event.match}`);
  }
});

test('strategies, Code Hub, Master slips, and the engine drop Israeli leagues and keep another Premier League', () => {
  const israel = row({ hpos: 4, apos: 11, tableN: 14, tableSource: 'live' });
  const england = row({
    eventId: 'sr:match:1',
    country: 'England',
    tournament: 'Premier League',
    league: 'Premier League',
    home: 'Arsenal',
    away: 'Chelsea',
    hpos: 2,
    apos: 8,
    tableN: 20,
    tableSource: 'live',
  });
  const standing = applyStandingRule([
    { ...israel, market: 'over15', odds: 1.25 },
    { ...england, market: 'over15', odds: 1.25 },
  ]);
  assert.deepEqual(standing.events.map((leg) => leg.eventId), ['sr:match:1']);
  assert.equal(standing.dropped[0].reason, 'Israel');

  const filtered = filterCodesLegs([
    { ...israel, market: 'over15', odds: 1.25 },
    { ...england, market: 'over15', odds: 1.25 },
    { eventId: 'sr:match:2', market: 'over15', odds: 1.25, home: 'Zenit', away: 'Spartak', country: 'Russia', tournament: 'Premier League', league: 'Premier League', hpos: 4, apos: 9, tableN: 16, tableSource: 'live' },
    { eventId: 'sr:match:3', market: 'over15', odds: 1.25, home: 'Hearts of Oak', away: 'Asante Kotoko', country: 'Ghana', tournament: 'Premier League', league: 'Premier League', hpos: 3, apos: 8, tableN: 18, tableSource: 'live' },
  ]);
  assert.deepEqual(filtered.legs.map((leg) => leg.eventId), ['sr:match:1', 'sr:match:2', 'sr:match:3']);
  assert.equal(filtered.standingDropped[0].reason, 'Israel');

  assert.equal(eligibleEvent(israel, 'nerdytips'), 'Israel');
  assert.notEqual(eligibleEvent({ ...england, kickoff: '2099-01-01T15:00:00Z' }, 'fortress'), 'Israel');
  assert.equal(bookNtSelection(israel, 'over15', () => 1.22).reason, 'Israel');
  assert.equal(nerdySkipReason(israel, { market: 'over15', confidence: 9, league: 'Premier League', tip: 'Over 1.5' }, () => 1.22, 0), 'Israel');
  assert.equal(sureFilterReason(israel), 'Israel');
  assert.equal(sureFilterReason(england), '');
  assert.equal(sureFilterReason(row({ country: 'Ghana', tournament: 'Premier League', home: 'Hearts of Oak', away: 'Asante Kotoko' })), '');
  assert.equal(tablePedigreeDecision(israel, () => 1.25).reason, 'Israel');
  assert.equal(ruleDrop({ ...israel, market: 'over15', marketId: '18', outcomeId: '12', kickMs: Date.now() + 86_400_000, odds: 1.3, comparables: true, league: 'Premier League' }), 'Israel');
  assert.equal(venueGoalsDecision(israel, null, () => 1.25).detail, 'Israel');
  assert.equal(pickLeg('classic', { ...israel, open: true, ah: { price: 1.5, side: 'H' } }).drop, 'Israel');

  const kickMs = KICK;
  const source = collectSourceLegs([{
    readOk: true,
    strategy: 'classic',
    code: 'MASTER1',
    legs: [
      { eventId: 'sr:match:1', market: 'over15', home: 'Arsenal', away: 'Chelsea', odds: 1.25, kickMs, open: true, gradeStatus: 'open', country: 'England', league: 'Premier League', hpos: 8, apos: 12, tableN: 20, tableSource: 'live' },
      { eventId: 'sr:match:90', market: 'over15', home: 'Maccabi Haifa', away: 'Maccabi Tel Aviv', odds: 1.25, kickMs, open: true, gradeStatus: 'open', country: 'Israel', league: 'Premier League' },
    ],
  }], { day: DAY, now: NOW });
  assert.deepEqual(source.map((leg) => leg.eventId), ['sr:match:1']);

  const detail = {
    eventId: 'sr:match:90',
    sportId: 'sr:sport:1',
    homeTeamName: 'Maccabi Haifa',
    awayTeamName: 'Maccabi Tel Aviv',
    startTime: KICK,
    marketId: 1,
    outcomeId: 1,
    outcomeDescription: 'Home',
    odds: 1.3,
    categoryName: 'Israel',
    tournamentName: 'Premier League',
  };
  assert.equal(codeFromFeedItem({
    code: { shareCode: 'ISRAEL1', popularity: 10, sportId: 'sr:sport:1', shareCodeDetail: [detail] },
  }), null);
  const board = assembleCodeHub([{
    shareCode: 'HAIFA',
    popularity: 12,
    followers: 2,
    legs: [{
      eventId: 'sr:match:90',
      market: 'home',
      odds: 1.3,
      home: 'Maccabi Haifa',
      away: 'Maccabi Tel Aviv',
      kickMs: KICK,
      kickoff: '2026-12-18T18:00:00Z',
      label: 'Home',
      country: 'Israel',
      league: 'Premier League',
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
      legs: [{ eventId: 'sr:match:90', home: 'Maccabi Haifa', away: 'Maccabi Tel Aviv', market: 'home', odds: 1.3 }],
      bookingLegs: [{ eventId: 'sr:match:90', home: 'Maccabi Haifa', away: 'Maccabi Tel Aviv', market: 'home', odds: 1.3, country: 'Israel', league: 'Premier League' }],
      books: [{ desk: 'sportybet', code: 'HAIFA1' }],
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
        eventId: 'sr:match:90', market: 'over15', match: 'Maccabi Haifa vs Maccabi Tel Aviv', home: 'Maccabi Haifa', away: 'Maccabi Tel Aviv', country: 'Israel', league: 'Premier League', kickoff: future, odds: 1.25, occurrence: 0.8, sample: '8/10',
      }),
      books: { sportybet: { parts: [{ code: 'ISRAEL9', link: 'https://www.sportybet.com/gh/?shareCode=ISRAEL9', totalOdds: 4, legs: 6, matches: [] }] } },
    },
    trends: [],
    tiers: [],
  });
  assert.equal(engine.master.legs.length, 5);
  assert.equal(engine.master.books.sportybet, undefined);
  assert.equal(JSON.stringify(engine).includes('Maccabi Haifa'), false);
});

test('a saved Premier League leg with no country is flagged from the live Israel fixture and stripped on recheck', () => {
  const saved = {
    eventId: 'sr:match:90',
    home: 'Maccabi Haifa',
    away: 'Maccabi Tel Aviv',
    league: 'Premier League',
    kickMs: KICK,
    market: 'over15',
  };
  const byName = {
    ...saved,
    eventId: 'sr:match:9090',
  };
  const board = [{
    eventId: 'sr:match:90',
    home: 'Maccabi Haifa',
    away: 'Maccabi Tel Aviv',
    league: 'Premier League',
    country: 'Israel',
    kickMs: KICK,
    kickoff: '2026-12-18T18:00:00.000Z',
    hpos: 3,
    apos: 8,
    tableN: 14,
    tableSource: 'live',
  }];
  const enriched = enrichSavedLeg(saved, board);
  assert.equal(enriched.country, 'Israel');
  assert.equal(knownStandingBreach(saved, board), 'Israel');
  assert.equal(enrichSavedLeg(byName, board).country, 'Israel');
  assert.equal(knownStandingBreach(byName, board), 'Israel');

  const others = [
    { eventId: 'sr:match:1', home: 'Arsenal', away: 'Chelsea', league: 'Premier League', country: 'England', kickMs: KICK, market: 'over15' },
    { eventId: 'sr:match:2', home: 'Zenit', away: 'Spartak', league: 'Premier League', country: 'Russia', kickMs: KICK, market: 'over15' },
    { eventId: 'sr:match:3', home: 'Hearts of Oak', away: 'Asante Kotoko', league: 'Premier League', country: 'Ghana', kickMs: KICK, market: 'over15' },
    { eventId: 'sr:match:4', home: 'Shakhtar', away: 'Dynamo Kyiv', league: 'Premier League', kickMs: KICK, market: 'over15' },
  ];
  const liveOthers = others.map((leg) => ({ ...leg, tableSource: 'live', hpos: 6, apos: 10, tableN: 16 }));
  const ruled = applyStandingRule([saved, ...others], [...board, ...liveOthers]);
  assert.equal(ruled.dropped.some((item) => item.reason === 'Israel' && item.event.home === 'Maccabi Haifa'), true);
  assert.deepEqual(ruled.events.map((leg) => leg.home), ['Arsenal', 'Zenit', 'Hearts of Oak', 'Shakhtar']);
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
  const israelLeg = { ...saved, market: 'over15', odds: 1.25, gradeStatus: '', status: 'Not start' };
  const open = { code: 'OPENIL', legs: [1, 2, 3, 4, 5].map(clean).concat(israelLeg) };
  const judged = {
    ...open,
    legs: open.legs.map((leg) => (leg.eventId === 'sr:match:90' ? enrichSavedLeg(leg, board) : leg)),
  };
  assert.equal(excludedShareVerdict(judged, { now, minLegs: 5 }).action, 'rebook');
  assert.equal(excludedShareVerdict(judged, { now, minLegs: 5 }).clean.some((leg) => isIsraelLeague(leg)), false);
  const short = { code: 'SHORTIL', legs: [6, 7, 8].map(clean).concat(israelLeg) };
  const shortJudged = {
    ...short,
    legs: short.legs.map((leg) => (leg.eventId === 'sr:match:90' ? enrichSavedLeg(leg, board) : leg)),
  };
  assert.equal(excludedShareVerdict(shortJudged, { now, minLegs: 5 }).action, 'drop');
});

test('an unstarted code whose Premier League leg is Israel on the live list is rebooked or retired', async () => {
  const board = [{
    eventId: 'sr:match:90',
    home: 'Maccabi Haifa',
    away: 'Maccabi Tel Aviv',
    league: 'Premier League',
    country: 'Israel',
    kickMs: KICK,
    kickoff: '2026-12-18T18:00:00.000Z',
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
  const israel = stored(90, {
    home: 'Maccabi Haifa',
    away: 'Maccabi Tel Aviv',
    league: 'Premier League',
    country: '',
    eventId: 'sr:match:90',
  });
  const open = slip('OPENIL', [1, 2, 3, 4, 5].map((id) => stored(id)).concat(israel));
  const short = slip('SHORTIL', [6, 7, 8].map((id) => stored(id)).concat({ ...israel }));
  const past = Date.parse('2026-12-18T09:00:00.000Z');
  const started = slip('LOCKIL', [11, 12, 13, 14, 15].map((id) => stored(id, { kickMs: past })).concat({
    ...israel,
    kickMs: past,
  }), { firstKick: past, lastKick: past });
  const dir = mkdtempSync(join(tmpdir(), 'israel-league-'));
  mkdirSync(join(dir, 'banker'), { recursive: true });
  writeFileSync(join(dir, 'banker', 'state.json'), JSON.stringify({
    version: 1,
    since: '2026-12-18T08:00:00.000Z',
    ready: true,
    readAt: '2026-12-18T11:00:00.000Z',
    codes: { OPENIL: open, SHORTIL: short, LOCKIL: started },
    order: { [`classic:daily:${DAY}`]: ['OPENIL', 'SHORTIL', 'LOCKIL'] },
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
      return [{ code: 'NEWIL1', football: false, footballCode: '', legs: group }];
    },
  });
  await banker.ensureExtraStrategies(DAY);
  assert.equal(booked.length, 1);
  assert.equal(booked[0].some((leg) => /Maccabi|Haifa|Tel Aviv/.test(`${leg.home} ${leg.away}`)), false);
  assert.equal(booked[0].length, 5);
  banker.view();
  const saved = JSON.parse(readFileSync(join(dir, 'banker', 'state.json'), 'utf8'));
  assert.equal(saved.codes.OPENIL.superseded, true);
  assert.equal(saved.codes.SHORTIL.superseded, true);
  assert.equal(saved.codes.LOCKIL.superseded, false);
  assert.equal(saved.codes.LOCKIL.legs.find((leg) => leg.home === 'Maccabi Haifa').country, '');
  const rebuilt = saved.codes.NEWIL1;
  assert.equal(rebuilt.readOk, true);
  assert.equal(rebuilt.superseded, false);
  assert.equal(rebuilt.legs.some((leg) => leg.home === 'Maccabi Haifa'), false);
  const parts = banker.view().strategies.find((item) => item.id === 'classic').today.parts;
  assert.equal(parts.some((part) => part.code === 'OPENIL'), false);
  assert.equal(parts.some((part) => part.code === 'SHORTIL'), false);
  assert.equal(parts.some((part) => part.code === 'NEWIL1'), true);
  assert.equal(parts.find((part) => part.code === 'NEWIL1').legs.some((leg) => leg.home === 'Maccabi Haifa'), false);
  const locked = parts.find((part) => part.code === 'LOCKIL');
  assert.ok(locked);
  assert.equal(locked.legs.some((leg) => leg.home === 'Maccabi Haifa'), true);
});
