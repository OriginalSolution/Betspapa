import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { writeFileSync } from 'node:fs';
import { pickLeg } from './bankerRules.mjs';
import { appEngineState } from './engine.mjs';
import { publicCodeHub, codeFromFeedItem, reviseCodeHubSlips } from './codeHub.mjs';
import { collectSourceLegs } from './masterSlips.mjs';
import { scorecard } from './learnLog.mjs';
import {
  BAN_MAX_HIT,
  LEAGUE_COOLDOWN_MS,
  LEAGUE_HOLD,
  applyGradedLegs,
  blacklistSnapshot,
  customerText,
  holdQualified,
  isBlockedLeague,
  leagueKey,
  noteShadowGrades,
  openLeagueBlacklist,
  rememberCatalogue,
  shouldAutoBan,
} from './leagueBlacklist.mjs';

const NOW = Date.parse('2026-12-18T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const LEAGUE = { country: 'Zorbland', tournament: 'Cupboard League' };

function fresh() {
  openLeagueBlacklist(mkdtempSync(join(tmpdir(), 'league-bl-')));
}

function graded(count, { wins, matches = 8, market = 'over25', at = NOW - 2 * DAY, ...extra } = {}) {
  const rows = [];
  for (let i = 0; i < count; i += 1) {
    const eventId = `sr:match:${(i % matches) + 1}`;
    const useMarket = i < matches ? market : (i % 2 ? 'home' : 'over15');
    rows.push({
      eventId,
      market: useMarket,
      result: i < wins ? 'won' : 'lost',
      gradedAt: at - i * 1000,
      ...LEAGUE,
      ...extra,
    });
  }
  return rows;
}

test('a league is banned at 15 legs, 8 matches and under 65%, and not when any bar is missed', () => {
  fresh();
  const banned = applyGradedLegs(graded(15, { wins: 9, matches: 8 }), NOW);
  assert.equal(banned.auto.length, 1);
  assert.equal(banned.auto[0].key, 'zorbland | cupboard league');
  assert.equal(banned.auto[0].trigger.legs, 15);
  assert.equal(banned.auto[0].trigger.matches, 8);
  assert.ok(banned.auto[0].trigger.hitRate < BAN_MAX_HIT);
  assert.equal(isBlockedLeague({ ...LEAGUE, eventId: 'sr:match:1' }), true);

  fresh();
  assert.equal(applyGradedLegs(graded(14, { wins: 0, matches: 8 }), NOW).auto.length, 0);
  fresh();
  assert.equal(applyGradedLegs(graded(15, { wins: 0, matches: 7 }), NOW).auto.length, 0);
  fresh();
  const even = applyGradedLegs(graded(20, { wins: 13, matches: 8 }), NOW);
  assert.equal(even.auto.length, 0);
  assert.equal(shouldAutoBan({ legs: 15, matches: 8, hitRate: 0.65 }), false);
  assert.equal(shouldAutoBan({ legs: 15, matches: 8, hitRate: 0.649 }), true);
});

test('the same event and market on five slips counts once', () => {
  fresh();
  const one = graded(14, { wins: 0, matches: 8 })[0];
  const copies = Array.from({ length: 5 }, () => ({ ...one }));
  const rows = graded(14, { wins: 0, matches: 8 }).concat(copies);
  assert.equal(applyGradedLegs(rows, NOW).auto.length, 0, '14 unique legs stay under 15');
  const fifteenth = { ...one, eventId: 'sr:match:90', market: 'btts', result: 'lost' };
  assert.equal(applyGradedLegs(rows.concat(fifteenth), NOW).auto.length, 1);
});

test('void and open legs are ignored, and a Banker row uses the fixture catalogue', () => {
  fresh();
  rememberCatalogue([
    { eventId: 'sr:match:1', country: 'Zorbland', tournament: 'Cupboard League' },
    { eventId: 'sr:match:2', country: 'Zorbland', tournament: 'Cupboard League' },
    { eventId: 'sr:match:3', country: 'Zorbland', tournament: 'Cupboard League' },
    { eventId: 'sr:match:4', country: 'Zorbland', tournament: 'Cupboard League' },
    { eventId: 'sr:match:5', country: 'Zorbland', tournament: 'Cupboard League' },
    { eventId: 'sr:match:6', country: 'Zorbland', tournament: 'Cupboard League' },
    { eventId: 'sr:match:7', country: 'Zorbland', tournament: 'Cupboard League' },
    { eventId: 'sr:match:8', country: 'Zorbland', tournament: 'Cupboard League' },
  ]);
  const rows = [];
  for (let i = 1; i <= 8; i += 1) {
    rows.push({ eventId: `sr:match:${i}`, market: 'over25', result: 'lost', gradedAt: NOW - DAY, tournament: 'Banker', country: '' });
    if (i <= 7) rows.push({ eventId: `sr:match:${i}`, market: 'home', result: 'lost', gradedAt: NOW - DAY, tournament: 'Banker', country: '', sourceCountry: '', sourceTournament: '' });
  }
  rows.push({ eventId: 'sr:match:1', market: 'over25', result: 'void', gradedAt: NOW - DAY, ...LEAGUE });
  rows.push({ eventId: 'sr:match:2', market: 'btts', result: 'open', gradedAt: NOW - DAY, ...LEAGUE });
  assert.equal(leagueKey({ eventId: 'sr:match:1', tournament: 'Banker', country: '' }), 'zorbland | cupboard league');
  const banned = applyGradedLegs(rows, NOW);
  assert.equal(banned.auto.length, 1);
  assert.equal(banned.auto[0].trigger.legs, 15);
});

function shadow(n, start, market = 'over25') {
  for (let i = 0; i < n; i += 1) {
    holdQualified({ ...LEAGUE, eventId: `sr:match:${start + i}`, market, kickMs: NOW + DAY }, market);
  }
}

function grades(n, start, wins, at, market = 'over25') {
  return Array.from({ length: n }, (_, i) => ({
    eventId: `sr:match:${start + i}`,
    market,
    result: i < wins ? 'won' : 'lost',
    gradedAt: at,
  }));
}

test('cooldown lifts at 72% over 10 shadow legs, extends under 72%, and waits when the shadow sample is short', () => {
  fresh();
  const banned = applyGradedLegs(graded(15, { wins: 9, matches: 8 }), NOW);
  assert.equal(banned.auto[0].cooldownUntil - banned.auto[0].bannedAt, LEAGUE_COOLDOWN_MS);

  fresh();
  applyGradedLegs(graded(15, { wins: 9, matches: 8 }), NOW);
  const liftUntil = blacklistSnapshot().auto[0].cooldownUntil;
  shadow(10, 300);
  noteShadowGrades(grades(10, 300, 10, liftUntil - 1000), liftUntil - 1);
  assert.equal(isBlockedLeague(LEAGUE), true, 'a perfect shadow record does not lift before the cooldown ends');
  applyGradedLegs([], liftUntil);
  assert.equal(isBlockedLeague(LEAGUE), false);

  fresh();
  applyGradedLegs(graded(15, { wins: 9, matches: 8 }), NOW);
  const badUntil = blacklistSnapshot().auto[0].cooldownUntil;
  shadow(10, 400);
  noteShadowGrades(grades(10, 400, 7, badUntil - 1000), badUntil);
  const extended = blacklistSnapshot().auto[0];
  assert.ok(extended, 'under 72% stays banned');
  assert.equal(extended.cooldownUntil, badUntil + LEAGUE_COOLDOWN_MS);
  assert.equal(extended.shadow.filter((row) => row.result === 'won' || row.result === 'lost').length, 0);

  fresh();
  applyGradedLegs(graded(15, { wins: 9, matches: 8 }), NOW);
  const shortUntil = blacklistSnapshot().auto[0].cooldownUntil;
  shadow(9, 500);
  noteShadowGrades(grades(9, 500, 9, shortUntil - 1000), shortUntil);
  const watching = blacklistSnapshot().auto[0];
  assert.equal(watching.awaitingSample, true);
  assert.equal(watching.shadow.filter((row) => row.result === 'won').length, 9);
  assert.equal(isBlockedLeague(LEAGUE), true);
  holdQualified({ ...LEAGUE, eventId: 'sr:match:599', market: 'over25', kickMs: NOW + DAY }, 'over25');
  noteShadowGrades([{ eventId: 'sr:match:599', market: 'over25', result: 'won', gradedAt: shortUntil + DAY }], shortUntil + DAY);
  assert.equal(isBlockedLeague(LEAGUE), false, 'the 10th shadow win during the watch lifts the ban');
});

test('a permanent manual entry never lifts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'league-manual-'));
  writeFileSync(join(dir, 'league-blacklist.json'), JSON.stringify({
    version: 1,
    manual: [{ country: 'Zorbland', tournament: 'Cupboard League' }],
    auto: [],
    floor: {},
  }));
  openLeagueBlacklist(dir);
  applyGradedLegs(graded(20, { wins: 20, matches: 10 }), NOW);
  assert.equal(isBlockedLeague(LEAGUE), true);
  applyGradedLegs([], NOW + 10 * LEAGUE_COOLDOWN_MS);
  assert.equal(isBlockedLeague(LEAGUE), true);
  assert.equal(blacklistSnapshot().manual.length, 1);
  assert.equal(blacklistSnapshot().manual[0].permanent, true);
  assert.equal(blacklistSnapshot().auto.some((row) => row.key === 'zorbland | cupboard league'), false);
});

test('strategies, Master slips and Code Hub enforce the ban and public payloads do not name it', () => {
  fresh();
  applyGradedLegs(graded(15, { wins: 9, matches: 8 }), NOW);
  const kick = NOW + DAY;
  const classic = {
    eventId: 'sr:match:1',
    home: 'Nantes',
    away: 'Grenoble Foot',
    country: 'Zorbland',
    league: 'Cupboard League',
    cup: false,
    kickMs: kick,
    open: true,
    ah: { side: 'H', price: 1.55, spec: 'hcp=-1', oid: '1711' },
    fav1x2: 1.45,
    up2: { mid: '60100', spec: '', oid: '1', price: 1.32 },
    up1: { mid: '60200', spec: '', oid: '1', price: 1.22 },
    o25: { mid: '18', spec: 'total=2.5', oid: '12', price: 1.44 },
    hpos: 8,
    apos: 14,
    tableN: 18,
  };
  const picked = pickLeg('classic', classic);
  assert.equal(picked.drop, LEAGUE_HOLD);
  assert.equal(blacklistSnapshot().auto[0].shadow.length, 1);
  const before = blacklistSnapshot().auto[0].shadow.length;
  const missed = pickLeg('classic', { ...classic, eventId: 'sr:match:2', ah: null });
  assert.notEqual(missed.drop, LEAGUE_HOLD);
  assert.equal(blacklistSnapshot().auto[0].shadow.length, before, 'a pick that fails another rule is not shadow-graded');

  const master = collectSourceLegs([{
    readOk: true,
    strategy: 'classic',
    legs: [
      { ...classic, market: 'home', grade: 'home', odds: 1.3, gradeStatus: 'open', open: true },
      { eventId: 'sr:match:8', home: 'Arsenal', away: 'Chelsea', homeId: 'sr:competitor:8', awayId: 'sr:competitor:9', country: 'England', league: 'Premier League', market: 'home', grade: 'home', odds: 1.3, kickMs: kick, gradeStatus: 'open', open: true, hpos: 8, apos: 12, tableN: 20, tableSource: 'live' },
    ],
  }], { day: '2026-12-19', now: NOW, histories: new Map([[8, [1, 2, 3, 4, 5].map((n) => ({ teamIsHome: true, ftHome: 2, ftAway: 0, uts: Math.floor(kick / 1000) - n * 86400, matchId: 70 + n }))]]) });
  assert.equal(master.some((leg) => leg.eventId === 'sr:match:1'), false);
  assert.equal(master.some((leg) => leg.eventId === 'sr:match:8'), true);

  const detail = (over = {}) => ({
    eventId: 'sr:match:1001',
    sportId: 'sr:sport:1',
    homeTeamName: 'Home FC',
    awayTeamName: 'Away FC',
    categoryName: 'England',
    tournamentName: 'Premier League',
    startTime: kick,
    marketId: 1,
    outcomeId: 1,
    outcomeDescription: 'Home',
    odds: 1.3,
    ...over,
  });
  assert.equal(codeFromFeedItem({
    code: {
      shareCode: 'ZORB1234',
      popularity: 10,
      sportId: 'sr:sport:1',
      shareCodeDetail: [detail(), detail({ eventId: 'sr:match:1', categoryName: 'Zorbland', tournamentName: 'Cupboard League', homeTeamName: 'Secret FC', awayTeamName: 'Hidden FC' })],
    },
  }), null);

  const clean = {
    eventId: 'sr:match:8',
    home: 'Arsenal',
    away: 'Chelsea',
    match: 'Arsenal vs Chelsea',
    market: 'home',
    label: 'Home win',
    odds: 1.3,
    kickMs: kick,
    kickoff: new Date(kick).toISOString(),
    gradeStatus: 'open',
    status: 'Not start',
    country: 'England',
    league: 'Premier League',
    reasons: ['league-hold blacklist'],
  };
  const blocked = {
    ...clean,
    eventId: 'sr:match:1',
    home: 'Secret FC',
    away: 'Hidden FC',
    match: 'Secret FC vs Hidden FC',
    country: 'Zorbland',
    tournament: 'Cupboard League',
    league: 'Cupboard League',
    reasons: ['blacklist Zorbland Cupboard League'],
  };
  const cleanLegs = [0, 1, 2, 3, 4].map((index) => ({
    ...clean,
    eventId: `sr:match:${80 + index}`,
    homeId: `sr:competitor:${80 + index}`,
    awayId: `sr:competitor:${180 + index}`,
    hpos: 8,
    apos: 12,
    tableN: 20,
    tableSource: 'live',
  }));
  const slip = {
    id: 'hub-1',
    marketId: 'home',
    marketName: 'Home win',
    legCount: 6,
    totalOdds: 4,
    legs: [blocked, ...cleanLegs],
    bookingLegs: [blocked, ...cleanLegs],
    books: [{ desk: 'sportybet', code: 'ZORB1234', link: 'https://www.sportybet.com/gh/?shareCode=ZORB1234' }],
  };
  // Five clean legs after the banned one is removed: the old share code is not served.
  const histories = new Map();
  for (const leg of cleanLegs) {
    for (const id of [leg.homeId, leg.awayId]) {
      const uid = Number(String(id).replace(/\D/g, ''));
      histories.set(uid, [1, 2, 3, 4, 5].map((n) => ({ teamIsHome: true, ftHome: 2, ftAway: 0, uts: Math.floor(kick / 1000) - n * 86400, matchId: uid * 10 + n })));
    }
  }
  const revised = reviseCodeHubSlips([slip], { now: NOW, minLegs: 5, histories });
  assert.equal(revised.changed, true);
  assert.equal(revised.slips.length, 1);
  assert.equal(revised.slips[0].books.length, 0);
  assert.equal(revised.slips[0].bookingLegs.some((leg) => leg.home === 'Secret FC'), false);
  const shown = publicCodeHub({ slips: [slip], masters: [], dailies: [], day: '2026-12-19' });
  const publicJson = JSON.stringify(shown);
  assert.equal(publicJson.includes('ZORB1234'), false);
  assert.equal(publicJson.includes('Secret FC'), false);
  assert.equal(publicJson.includes('blacklist'), false);
  assert.equal(publicJson.includes('league-hold'), false);
  assert.equal(publicJson.includes('Zorbland'), false);

  const engine = appEngineState({
    master: {
      id: 'master',
      name: 'Master',
      legs: [blocked, ...cleanLegs],
      books: { sportybet: { parts: [{ code: 'ZORB1234', link: 'https://www.sportybet.com/gh/?shareCode=ZORB1234', legs: 6 }] } },
    },
    trends: [],
    tiers: [],
  });
  const engineJson = JSON.stringify(engine);
  assert.equal(engineJson.includes('ZORB1234'), false);
  assert.equal(engineJson.includes('Secret FC'), false);
  assert.equal(engineJson.includes('blacklist'), false);
  assert.equal(engineJson.includes('league-hold'), false);
  assert.equal(engineJson.includes('Zorbland'), false);
  assert.equal(customerText('blacklist'), '');
  assert.equal(customerText('league-hold'), '');
  const card = scorecard([
    { type: 'leg', strategy: 'classic', day: '2026-12-18', outcome: 'won' },
    { type: 'code', strategy: 'classic', day: '2026-12-18', result: 'won' },
  ], { today: '2026-12-18' });
  assert.equal(JSON.stringify(card).includes('blacklist'), false);
  assert.equal(JSON.stringify(card).includes('Zorbland'), false);
});
