import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { BOOKING_MAP_VERSION } from './bookers.mjs';
import { STANDING_RULE } from './standingsFilter.mjs';
import { LAST_FIVE_RULE } from './lastFiveFilter.mjs';
import {
  MASTER_GROUP_SIZE,
  assembleCodeHub,
  codeFromFeedItem,
  codesFromDesk,
  createCodeHub,
  dailySlipsFromWeekSlips,
  ensureDailySlips,
  gmtWeekDays,
  groupSlipCodes,
  parseFeedPage,
  publicCodeHub,
  rankCrowdPicks,
  realBookingCode,
  signalWeight,
} from './codeHub.mjs';

const NOW = Date.parse('2026-12-16T12:00:00Z');
const KICK = Date.parse('2026-12-16T18:00:00Z');

function detail(over = {}) {
  return {
    eventId: 'sr:match:1001',
    sportId: 'sr:sport:1',
    homeTeamName: 'Home FC',
    awayTeamName: 'Away FC',
    startTime: KICK,
    marketId: 1,
    marketDescription: '1X2',
    outcomeId: 1,
    outcomeDescription: 'Home',
    odds: 1.3,
    ...over,
  };
}

function item({ shareCode = 'BN1YR3', popularity = 100, followers = 10, legs = [detail()], betBuilder = false } = {}) {
  return {
    code: { shareCode, popularity, isBetBuilder: betBuilder, sportId: 'sr:sport:1', shareCodeDetail: legs },
    author: followers == null ? {} : { nickname: 'someone', followersCount: followers },
  };
}

function lossRow(matchId, kickMs) {
  return { matchId, uts: Math.floor(kickMs / 1000) - 86400 * matchId, ftHome: 0, ftAway: 1, teamIsHome: true };
}

function winRows(kickMs, uid) {
  return [1, 2, 3, 4, 5].map((n) => ({
    matchId: uid * 10 + n,
    uts: Math.floor(kickMs / 1000) - n * 86400,
    ftHome: 2,
    ftAway: 0,
    teamIsHome: true,
  }));
}

function hubReady(n, over = {}) {
  const homeId = over.homeId || `sr:competitor:${n}`;
  const awayId = over.awayId || `sr:competitor:${1000 + n}`;
  return {
    eventId: `sr:match:${n}`,
    home: over.home || `Side${n} FC`,
    away: over.away || 'Away FC',
    homeId,
    awayId,
    league: over.league || 'League One',
    country: over.country || 'England',
    hpos: over.hpos ?? 8,
    apos: over.apos ?? 14,
    tableN: over.tableN ?? 20,
    tableSource: 'live',
    kickoff: new Date(KICK).toISOString(),
    ...over,
  };
}

function hubHistories(rows) {
  const map = new Map();
  for (const row of rows) {
    for (const id of [row.homeId, row.awayId]) {
      const uid = Number(String(id || '').replace(/\D/g, ''));
      if (uid) map.set(uid, winRows(KICK, uid));
    }
  }
  return map;
}

test('a feed code keeps real popularity and followers and drops a missing figure', () => {
  const parsed = codeFromFeedItem(item());
  assert.equal(parsed.popularity, 100);
  assert.equal(parsed.followers, 10);
  assert.equal(parsed.legs[0].market, 'home');
  const blank = item();
  delete blank.code.popularity;
  delete blank.author.followersCount;
  const quiet = codeFromFeedItem(blank);
  assert.equal(quiet.popularity, null);
  assert.equal(quiet.followers, null);
  assert.equal(signalWeight(quiet), 1);
  assert.equal(codeFromFeedItem(item({ legs: [detail({ marketId: 10, outcomeId: 10, outcomeDescription: 'Home or Away' })] })), null);
  assert.equal(codeFromFeedItem(item({ betBuilder: true })), null);
  assert.equal(codeFromFeedItem(item({ legs: [detail({ odds: 'nope' })] })), null);
});

test('crowd rank uses how often a pick is shared, and popularity is only a boost', () => {
  const quiet = codeFromFeedItem(item({ shareCode: 'QUIET1', popularity: 0, followers: 0, legs: [detail({ eventId: 'sr:match:1' })] }));
  const also = codeFromFeedItem(item({ shareCode: 'QUIET2', popularity: 0, followers: 0, legs: [detail({ eventId: 'sr:match:1', odds: 1.28 })] }));
  const viral = codeFromFeedItem(item({ shareCode: 'VIRAL1', popularity: 9000, followers: 500, legs: [detail({ eventId: 'sr:match:2', odds: 1.4 })] }));
  const many = Array.from({ length: 12 }, (_, index) => codeFromFeedItem(item({
    shareCode: `MANY${index}A`.slice(0, 8),
    popularity: 0,
    followers: 0,
    legs: [detail({ eventId: 'sr:match:3', odds: 1.33 })],
  })));
  const ranked = rankCrowdPicks([quiet, also, viral, ...many]);
  const broad = ranked.find((pick) => pick.eventId === 'sr:match:1');
  const hot = ranked.find((pick) => pick.eventId === 'sr:match:2');
  const crowd = ranked.find((pick) => pick.eventId === 'sr:match:3');
  assert.equal(broad.sharedOn, 2);
  assert.equal(broad.odds, 1.28);
  assert.ok(hot.interest > broad.interest);
  assert.ok(crowd.interest > hot.interest);
  assert.equal(ranked[0].eventId, 'sr:match:3');
});

test('a popular pick that breaks a standing rule is not packed', () => {
  const codes = [1, 2, 3, 4, 5].map((n) => codeFromFeedItem(item({
    shareCode: `POP${n}A`,
    popularity: 8000,
    followers: 400,
    legs: [detail({
      eventId: `sr:match:${n}`,
      homeTeamName: n === 1 ? 'Arsenal U19' : `Side${n} FC`,
      odds: n === 2 ? 1.9 : 1.3,
    })],
  })));
  codes.push(codeFromFeedItem(item({
    shareCode: 'CLASH1',
    popularity: 9000,
    legs: [detail({ eventId: 'sr:match:9', homeTeamName: 'Leaders', awayTeamName: 'Leaders Too' })],
  })));
  const catalogue = [
    hubReady(9, { home: 'Leaders', away: 'Leaders Too', hpos: 2, apos: 4 }),
    ...[3, 4, 5].map((n) => hubReady(n)),
  ];
  const board = assembleCodeHub(codes, { catalogue, histories: hubHistories(catalogue), now: NOW });
  assert.equal(board.slips.length, 0);
  assert.ok(board.dropped.senior >= 1);
  assert.ok(board.dropped.odds >= 1);
  assert.ok(board.dropped.standings >= 1);
  assert.ok(board.dropped.short >= 1);
});

test('last-five losses and a double chance for the lower side are left off', () => {
  const homeId = 'sr:competitor:44';
  const codes = [codeFromFeedItem(item({
    shareCode: 'FORM01',
    legs: [detail({ eventId: 'sr:match:50', marketId: 1, outcomeId: 1, outcomeDescription: 'Home' })],
  })), codeFromFeedItem(item({
    shareCode: 'DCLOW1',
    legs: [detail({ eventId: 'sr:match:51', marketId: 10, outcomeId: 9, outcomeDescription: 'Home or Draw', odds: 1.22 })],
  }))];
  const catalogue = [
    { eventId: 'sr:match:50', home: 'Home FC', away: 'Away FC', homeId, awayId: 'sr:competitor:45', league: 'League One', hpos: 8, apos: 12, tableN: 18, tableSource: 'live' },
    { eventId: 'sr:match:51', home: 'Lower', away: 'Higher', league: 'League One', hpos: 12, apos: 4, tableN: 18, tableSource: 'live' },
  ];
  const histories = new Map([[44, [1, 2, 3, 4, 5].map((id) => lossRow(id, KICK))]]);
  const board = assembleCodeHub(codes, { catalogue, histories, now: NOW });
  assert.equal(board.slips.length, 0);
  assert.ok(board.dropped.form >= 1);
  assert.ok(board.dropped.standings >= 1);
});

test('five to fifty qualifying picks become market slips, and four do not', () => {
  const codes = [];
  for (let n = 1; n <= 4; n += 1) {
    codes.push(codeFromFeedItem(item({
      shareCode: `SHORT${n}`,
      popularity: n,
      legs: [detail({ eventId: `sr:match:${200 + n}`, homeTeamName: `Side${n} FC`, odds: 1.25 })],
    })));
  }
  const shortCat = [1, 2, 3, 4].map((n) => hubReady(200 + n));
  const short = assembleCodeHub(codes, { catalogue: shortCat, histories: hubHistories(shortCat), now: NOW });
  assert.equal(short.slips.length, 0);

  for (let n = 5; n <= 55; n += 1) {
    codes.push(codeFromFeedItem(item({
      shareCode: `LONG${n}`.slice(0, 8),
      popularity: 1,
      legs: [detail({ eventId: `sr:match:${200 + n}`, homeTeamName: `Side${n} FC`, odds: 1.22 + (n % 5) * 0.01 })],
    })));
  }
  const longCat = Array.from({ length: 55 }, (_, i) => hubReady(201 + i, { home: `Side${i + 1} FC` }));
  const board = assembleCodeHub(codes, { catalogue: longCat, histories: hubHistories(longCat), now: NOW });
  assert.ok(board.slips.length >= 2);
  const legs = board.slips.reduce((sum, slip) => sum + slip.legCount, 0);
  assert.equal(legs, 55);
  for (const slip of board.slips) {
    assert.ok(slip.legCount >= 5 && slip.legCount <= 50);
    assert.equal(new Set(slip.legs.map((leg) => leg.eventId)).size, slip.legCount);
    assert.deepEqual(slip.books, []);
  }
});

test('a lower league with an official table stays on the slip and is marked; a missing domestic table is dropped', () => {
  const codes = [1, 2, 3, 4, 5, 6].map((n) => codeFromFeedItem(item({
    shareCode: `LOW${n}AA`.slice(0, 8),
    legs: [detail({ eventId: `sr:match:${400 + n}`, homeTeamName: `Side${n} FC`, odds: 1.28 })],
  })));
  const catalogue = [1, 2, 3, 4, 5, 6].map((n) => hubReady(400 + n, {
    league: n === 5 ? 'FA Cup' : 'League One',
    ...(n === 6 ? { hpos: null, apos: null, tableN: 0, tableSource: '' } : { tableN: 24 }),
  }));
  const board = assembleCodeHub(codes, { catalogue, histories: hubHistories(catalogue), now: NOW });
  assert.equal(board.slips.length, 1);
  assert.equal(board.slips[0].legCount, 5);
  assert.equal(board.slips[0].legs.some((leg) => leg.eventId === 'sr:match:406'), false);
  const marked = board.slips[0].legs.filter((leg) => leg.lowerLeague).map((leg) => leg.eventId);
  assert.deepEqual(marked, ['sr:match:401', 'sr:match:402', 'sr:match:403', 'sr:match:404']);
  assert.equal(board.slips[0].legs.find((leg) => leg.eventId === 'sr:match:405').lowerLeague, undefined);
});

test('a saved slip is marked from its booking leg when the public leg has no flag', () => {
  const view = publicCodeHub({
    day: '2026-12-16',
    slips: [{
      id: 'home-1',
      marketId: 'home',
      marketName: 'Home win',
      legCount: 3,
      totalOdds: 2.1,
      legs: [
        { eventId: 'sr:match:1', home: 'Bolton', away: 'Barnsley', label: 'Home', market: 'home', odds: 1.3, kickoff: '2026-12-16T15:00:00Z' },
        { eventId: 'sr:match:2', home: 'Celtic', away: 'Rangers', label: 'Home', market: 'home', odds: 1.4, kickoff: '2026-12-16T15:00:00Z', lowerLeague: true },
        { eventId: 'sr:match:3', home: 'Ajax', away: 'Twente', label: 'Home', market: 'home', odds: 1.28, kickoff: '2026-12-16T15:00:00Z' },
      ],
      bookingLegs: [
        { eventId: 'sr:match:1', league: 'League One', country: 'England', hpos: 4, apos: 10, tableN: 24, tableSource: 'live' },
        { eventId: 'sr:match:2', league: 'Scotland Premiership', country: 'Scotland', hpos: 1, apos: 2, tableN: 12, tableSource: 'live' },
      ],
      books: [],
    }],
    masters: [{ index: 1, label: 'Master 1', full: false, slipIds: ['home-1'] }],
  });
  const legs = view.markets[0].slips[0].legs;
  assert.equal(legs.find((leg) => leg.eventId === 'sr:match:1').lowerLeague, true);
  assert.equal(legs.find((leg) => leg.eventId === 'sr:match:2').lowerLeague, undefined);
  assert.equal(legs.find((leg) => leg.eventId === 'sr:match:3').lowerLeague, undefined);
  assert.equal(view.markets[0].slips[0].lowerLeague, true);
  assert.equal(view.masters[0].slips[0].lowerLeague, true);
  const kept = publicCodeHub({
    slips: [{
      id: 'home-2',
      marketId: 'home',
      marketName: 'Home win',
      legCount: 1,
      totalOdds: 1.3,
      legs: [{ eventId: 'sr:match:9', home: 'A', away: 'B', label: 'Home', market: 'home', odds: 1.3, kickoff: '2026-12-16T15:00:00Z', lowerLeague: true }],
      books: [],
    }],
    masters: [],
  });
  assert.equal(kept.markets[0].slips[0].legs[0].lowerLeague, true);
});

test('master groups hold 30 slip codes, and a short day keeps the slips that qualified', () => {
  const slips = Array.from({ length: 35 }, (_, index) => ({ id: `home-${index + 1}`, code: index < 30 ? `C${index}` : null }));
  const groups = groupSlipCodes(slips, MASTER_GROUP_SIZE);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].slips ? groups[0].slipIds.length : groups[0].slipIds.length, 30);
  assert.equal(groups[0].full, true);
  assert.equal(groups[1].slipIds.length, 5);
  assert.equal(groups[1].full, false);
  const few = groupSlipCodes(slips.slice(0, 8));
  assert.equal(few.length, 1);
  assert.equal(few[0].slipIds.length, 8);
  assert.equal(few[0].full, false);
});

test('a booking code is stored only when the bookmaker returns one for the whole slip', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'codehub-'));
  const page = {
    bizCode: 10000,
    data: {
      items: Array.from({ length: 5 }, (_, index) => item({
        shareCode: `BOOK${index}A`.slice(0, 8),
        popularity: 20 + index,
        followers: 3,
        legs: [detail({ eventId: `sr:match:${300 + index}`, homeTeamName: `Side${index} FC`, odds: 1.27 })],
      })),
      nextCursor: null,
    },
  };
  let calls = 0;
  const hub = createCodeHub({
    dir,
    now: () => NOW,
    gapMs: 0,
    catalogue: () => [0, 1, 2, 3, 4].map((index) => hubReady(300 + index, { home: `Side${index} FC` })),
    attachTables: async (events) => events.map((event, index) => ({ ...hubReady(300 + index, { home: event.home || `Side${index} FC` }), ...event, hpos: 8, apos: 14, tableN: 20, tableSource: 'live', homeId: event.homeId || `sr:competitor:${300 + index}`, awayId: event.awayId || `sr:competitor:${1300 + index}` })),
    loadHistories: async (ids) => {
      const map = new Map();
      for (const id of ids || []) {
        const uid = Number(id);
        if (uid) map.set(uid, winRows(KICK, uid));
      }
      return { histories: map };
    },
    request: async () => page,
    book: async (legs) => {
      calls += 1;
      if (calls === 1) return { sportybet: { parts: [{ code: '', legs: legs.length }] }, footballcom: { parts: [] } };
      return {
        sportybet: { parts: [{ code: 'REAL12', legs: legs.length, link: 'https://www.sportybet.com/gh/?shareCode=REAL12' }] },
        footballcom: { parts: [{ code: 'FOOT11', legs: legs.length }] },
        msport: { parts: [{ code: 'MSPT11', legs: legs.length }] },
        betika: { parts: [{ code: 'BETIKA1', legs: Math.ceil(legs.length / 2) }, { code: 'BETIKA2', legs: Math.floor(legs.length / 2) }] },
        betpawa: { parts: [{ code: 'not a code', legs: legs.length }] },
      };
    },
  });
  await hub.tick();
  let view = hub.view();
  assert.equal(view.markets.length, 1);
  assert.deepEqual(view.markets[0].slips[0].books, []);
  assert.equal(view.masters.length, 1);
  assert.deepEqual(view.masters[0].slips[0].books, []);
  hub.state().lastTry = NOW - 11 * 60 * 1000;
  await hub.tick();
  view = hub.view();
  const desks = view.markets[0].slips[0].books.map((row) => row.desk);
  assert.deepEqual(desks, ['sportybet', 'footballcom', 'msport', 'betika', 'betika']);
  assert.equal(view.markets[0].slips[0].books[0].code, 'REAL12');
  assert.equal(view.markets[0].slips[0].books[0].link, 'https://www.sportybet.com/gh/?shareCode=REAL12');
  assert.equal(view.markets[0].slips[0].books[1].link, 'https://www.football.com/gh/?shareCode=FOOT11');
  assert.equal(view.markets[0].slips[0].books.some((row) => row.desk === 'betpawa'), false);
  assert.equal(realBookingCode('not a code'), '');
  assert.deepEqual(codesFromDesk('msport', { parts: [{ code: '', legs: 5 }] }), []);
  const text = JSON.stringify(view);
  assert.equal(text.includes('top-5'), false);
  assert.equal(text.includes(STANDING_RULE.slice(0, 24)), false);
  assert.equal(text.includes(LAST_FIVE_RULE.slice(0, 20)), false);
  assert.equal(text.includes('sharedOn'), false);
  assert.equal(text.includes('codesRead'), false);
  assert.equal(text.includes('blurb'), false);
  assert.equal(text.includes('crowd'), false);
  assert.equal(text.includes('popularity'), false);
  assert.equal(text.includes('strategy'), false);
  assert.equal(view.label, 'Code Hub');
  assert.equal(parseFeedPage({ bizCode: 19411 }).ok, false);
});

test('the public board does not invent a code when the feed cannot be read', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'codehub-'));
  const hub = createCodeHub({
    dir,
    now: () => NOW,
    gapMs: 0,
    catalogue: () => [hubReady(1)],
    request: async () => ({ bizCode: 19411 }),
    book: async () => ({ sportybet: { parts: [{ code: 'FAKE99', legs: 5 }] } }),
  });
  await hub.tick();
  const view = publicCodeHub(hub.state());
  assert.equal(view.markets.length, 0);
  assert.equal(view.masters.length, 0);
  assert.equal(view.label, 'Code Hub');
  const text = JSON.stringify(view);
  assert.equal(text.includes('FAKE99'), false);
  assert.equal(text.includes('could not be read'), false);
  assert.equal(text.includes('Nothing was added'), false);
  assert.deepEqual(view.dailies, []);
});

function weekLeg(index, day, market = 'home') {
  return {
    eventId: `sr:match:${index}`,
    home: `Side ${index}`,
    away: 'Away FC',
    label: 'Home win',
    market,
    odds: 1.25,
    kickoff: `${day}T18:00:00.000Z`,
    kickMs: Date.parse(`${day}T18:00:00.000Z`),
    interest: 100 - index,
    league: index === 1 ? 'League One' : 'Premier League',
    country: 'England',
    homeId: `sr:competitor:${index}`,
    awayId: `sr:competitor:${1000 + index}`,
    hpos: 8,
    apos: 12,
    tableN: 20,
    tableSource: 'live',
  };
}

test('daily slips keep one kickoff day, book from 2 picks, and leave the week code alone', async () => {
  assert.deepEqual(gmtWeekDays('2026-12-16'), [
    '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20',
  ]);
  const wednesday = Array.from({ length: 6 }, (_, index) => weekLeg(index + 1, '2026-12-16'));
  const thursday = Array.from({ length: 4 }, (_, index) => weekLeg(index + 20, '2026-12-17'));
  const week = {
    id: 'home-1',
    marketId: 'home',
    marketName: 'Home win',
    legCount: wednesday.length + thursday.length,
    totalOdds: 9,
    legs: [...wednesday, ...thursday].map(({ kickMs, interest, league, country, ...leg }) => leg),
    bookingLegs: [...wednesday, ...thursday],
    books: [
      { desk: 'sportybet', code: 'WEEKSB', link: 'https://www.sportybet.com/gh/?shareCode=WEEKSB' },
      { desk: 'footballcom', code: 'WEEKFB', link: 'https://www.football.com/gh/?shareCode=WEEKFB' },
      { desk: 'msport', code: 'WEEKMS', link: 'https://www.msport.com/gh/?shareCode=WEEKMS' },
      { desk: 'betika', code: 'WEEKBT', link: 'https://betika.com/en-gh/share/WEEKBT' },
      { desk: 'betpawa', code: 'WEEKBP', link: 'https://www.betpawa.com.gh/share-betslip/WEEKBP' },
    ],
  };
  const built = dailySlipsFromWeekSlips([week]);
  assert.equal(built.length, 2);
  assert.equal(built[0].day, '2026-12-16');
  assert.equal(built[0].legCount, 6);
  assert.equal(built[1].day, '2026-12-17');
  assert.equal(built[1].legCount, 4);
  assert.ok(built[0].legs.every((leg) => leg.kickoff.startsWith('2026-12-16')));
  assert.equal(new Set(built[0].legs.map((leg) => leg.eventId)).size, 6);
  assert.equal(built[0].legs.find((leg) => leg.eventId === 'sr:match:1').lowerLeague, true);
  const thursdayOnly = dailySlipsFromWeekSlips([{ ...week, bookingLegs: thursday, legs: thursday }]);
  assert.equal(thursdayOnly.length, 1);
  assert.equal(thursdayOnly[0].legCount, 4);
  assert.equal(thursdayOnly[0].day, '2026-12-17');
  const one = dailySlipsFromWeekSlips([{ ...week, bookingLegs: [thursday[0]], legs: [thursday[0]] }]);
  assert.equal(one.length, 0);
  const later = Array.from({ length: 6 }, (_, index) => weekLeg(index + 80, '2027-01-20', '1up-home'));
  const outside = dailySlipsFromWeekSlips([{ ...week, bookingLegs: later, legs: later }], { weekDays: gmtWeekDays('2026-12-16') });
  assert.equal(outside.length, 0);

  const doubled = dailySlipsFromWeekSlips([{
    ...week,
    bookingLegs: [wednesday[0], { ...wednesday[0], odds: 1.4 }, ...wednesday.slice(1)],
  }]);
  assert.equal(doubled[0].legCount, 6);

  const dir = mkdtempSync(join(tmpdir(), 'codehub-daily-'));
  writeFileSync(join(dir, 'code-hub.json'), JSON.stringify({
    day: '2026-12-16',
    error: '',
    attempts: 1,
    lastTry: NOW,
    slips: [week],
    masters: [{ index: 1, label: 'Master 1', full: false, slipIds: ['home-1'] }],
    dailies: [],
  }));
  const asked = [];
  const hub = createCodeHub({
    dir,
    now: () => NOW + 11 * 60 * 1000,
    gapMs: 0,
    catalogue: () => [hubReady(1)],
    loadHistories: async (ids) => ({ histories: new Map((ids || []).map((id) => [Number(id), winRows(KICK, Number(id))])) }),
    request: async () => {
      throw new Error('the feed must not be read again');
    },
    book: async (legs) => {
      asked.push(legs.map((leg) => leg.kickoff.slice(0, 10)));
      return {
        sportybet: { parts: [{ code: 'DAYSB1', legs: legs.length }] },
        footballcom: { parts: [{ code: 'DAYFB1', legs: legs.length }] },
        msport: { parts: [{ code: 'DAYMS1', legs: legs.length }] },
        betika: { parts: [{ code: 'DAYBT1', legs: legs.length }] },
        betpawa: { parts: [{ code: 'DAYBP1', legs: legs.length }] },
      };
    },
  });
  await hub.tick();
  const view = hub.view();
  assert.deepEqual(asked[0], ['2026-12-16', '2026-12-16', '2026-12-16', '2026-12-16', '2026-12-16', '2026-12-16']);
  assert.deepEqual(asked[1], ['2026-12-17', '2026-12-17', '2026-12-17', '2026-12-17']);
  assert.equal(view.markets[0].slips[0].books.find((row) => row.desk === 'sportybet').code, 'WEEKSB');
  assert.equal(view.dailies.length, 2);
  assert.equal(view.dailies[0].day, '2026-12-16');
  assert.equal(view.dailies[0].slips[0].books.length, 5);
  assert.ok(view.dailies[0].slips[0].books.every((row) => row.code.startsWith('DAY')));
  assert.equal(view.dailies[0].slips[0].legs.find((leg) => leg.eventId === 'sr:match:1').lowerLeague, true);
  assert.deepEqual(view.days, gmtWeekDays('2026-12-16'));
  const text = JSON.stringify(view);
  assert.equal(text.includes('strategy'), false);
  assert.equal(text.includes('SportyBet Code Hub'), false);
  asked.length = 0;
  await hub.tick();
  assert.equal(asked.length, 0);
  assert.equal(hub.view().markets[0].slips[0].books.find((row) => row.desk === 'sportybet').code, 'WEEKSB');
  assert.equal(ensureDailySlips([week], hub.state().dailies)[0].books[0].code, 'DAYSB1');
});

test('a daily slip still missing a desk is not booked again after 4 attempts', async () => {
  const wednesday = Array.from({ length: 6 }, (_, index) => weekLeg(index + 1, '2026-12-16'));
  const week = {
    id: 'home-1',
    marketId: 'home',
    marketName: 'Home win',
    legCount: wednesday.length,
    totalOdds: 4,
    legs: wednesday.map(({ kickMs, interest, league, country, ...leg }) => leg),
    bookingLegs: wednesday,
    books: [
      { desk: 'sportybet', code: 'WEEKSB', link: 'https://www.sportybet.com/gh/?shareCode=WEEKSB' },
      { desk: 'footballcom', code: 'WEEKFB', link: 'https://www.football.com/gh/?shareCode=WEEKFB' },
      { desk: 'msport', code: 'WEEKMS', link: 'https://www.msport.com/gh/?shareCode=WEEKMS' },
      { desk: 'betika', code: 'WEEKBT', link: 'https://betika.com/en-gh/share/WEEKBT' },
      { desk: 'betpawa', code: 'WEEKBP', link: 'https://www.betpawa.com.gh/share-betslip/WEEKBP' },
    ],
  };
  const dir = mkdtempSync(join(tmpdir(), 'codehub-daily-limit-'));
  writeFileSync(join(dir, 'code-hub.json'), JSON.stringify({
    day: '2026-12-16',
    error: '',
    attempts: 4,
    lastTry: NOW,
    slips: [week],
    masters: [{ index: 1, label: 'Master 1', full: false, slipIds: ['home-1'] }],
    dailies: [],
  }));
  let calls = 0;
  let clock = NOW + 11 * 60 * 1000;
  const hub = createCodeHub({
    dir,
    now: () => clock,
    gapMs: 0,
    catalogue: () => [hubReady(1)],
    loadHistories: async (ids) => ({ histories: new Map((ids || []).map((id) => [Number(id), winRows(KICK, Number(id))])) }),
    request: async () => {
      throw new Error('the feed must not be read again');
    },
    book: async (legs) => {
      calls += 1;
      assert.equal(legs.length, 6);
      assert.ok(legs.every((leg) => String(leg.kickoff).startsWith('2026-12-16')));
      return {
        sportybet: { parts: [{ code: 'DAYSB1', legs: legs.length }] },
        footballcom: { parts: [{ code: 'DAYFB1', legs: legs.length }] },
        msport: { parts: [{ code: 'DAYMS1', legs: legs.length }] },
        betika: { parts: [{ code: 'DAYBT1', legs: legs.length }] },
      };
    },
  });
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await hub.tick();
    clock += 11 * 60 * 1000;
  }
  assert.equal(calls, 4);
  assert.equal(hub.state().dailies[0].bookAttempts, 4);
  assert.equal(hub.view().dailies[0].slips[0].books.some((row) => row.desk === 'betpawa'), false);
  assert.equal(hub.view().markets[0].slips[0].books.find((row) => row.desk === 'sportybet').code, 'WEEKSB');
  await hub.tick();
  assert.equal(calls, 4);
  assert.equal(hub.view().markets[0].slips[0].books.find((row) => row.desk === 'sportybet').code, 'WEEKSB');
});

test('a new two-pick daily is booked even when older dailies have used their attempts', async () => {
  const wednesday = Array.from({ length: 6 }, (_, index) => weekLeg(index + 1, '2026-12-16'));
  const pair = [weekLeg(30, '2026-12-18'), weekLeg(31, '2026-12-18')];
  const week = {
    id: 'home-1',
    marketId: 'home',
    marketName: 'Home win',
    legCount: wednesday.length + pair.length,
    totalOdds: 5,
    legs: [...wednesday, ...pair].map(({ kickMs, interest, league, country, ...leg }) => leg),
    bookingLegs: [...wednesday, ...pair],
    books: [
      { desk: 'sportybet', code: 'WEEKSB', link: 'https://www.sportybet.com/gh/?shareCode=WEEKSB' },
      { desk: 'footballcom', code: 'WEEKFB', link: 'https://www.football.com/gh/?shareCode=WEEKFB' },
      { desk: 'msport', code: 'WEEKMS', link: 'https://www.msport.com/gh/?shareCode=WEEKMS' },
      { desk: 'betika', code: 'WEEKBT', link: 'https://betika.com/en-gh/share/WEEKBT' },
      { desk: 'betpawa', code: 'WEEKBP', link: 'https://www.betpawa.com.gh/share-betslip/WEEKBP' },
    ],
  };
  const oldDaily = {
    id: 'daily-2026-12-16-home-1',
    day: '2026-12-16',
    marketId: 'home',
    marketName: 'Home win',
    legCount: 6,
    totalOdds: 4,
    legs: wednesday.map(({ kickMs, interest, league, country, ...leg }) => leg),
    bookingLegs: wednesday,
    bookAttempts: 4,
    bookMapVersion: BOOKING_MAP_VERSION,
    books: [
      { desk: 'sportybet', code: 'OLDSB1', link: 'https://www.sportybet.com/gh/?shareCode=OLDSB1' },
      { desk: 'footballcom', code: 'OLDFB1', link: 'https://www.football.com/gh/?shareCode=OLDFB1' },
      { desk: 'msport', code: 'OLDMS1', link: 'https://www.msport.com/gh/?shareCode=OLDMS1' },
      { desk: 'betika', code: 'OLDBT1', link: 'https://betika.com/en-gh/share/OLDBT1' },
    ],
  };
  const january = {
    id: 'daily-2027-01-20-1up-1',
    day: '2027-01-20',
    marketId: '1up',
    marketName: '1UP',
    legCount: 6,
    totalOdds: 3,
    legs: Array.from({ length: 6 }, (_, index) => ({ eventId: `sr:match:${90 + index}`, home: 'H', away: 'A', label: 'Home 1UP', market: '1up-home', odds: 1.22, kickoff: '2027-01-20T18:00:00.000Z' })),
    bookingLegs: [],
    books: [{ desk: 'sportybet', code: 'DZ6QX1', link: 'https://www.sportybet.com/gh/?shareCode=DZ6QX1' }],
  };
  const dir = mkdtempSync(join(tmpdir(), 'codehub-daily-new-'));
  writeFileSync(join(dir, 'code-hub.json'), JSON.stringify({
    day: '2026-12-16',
    error: '',
    attempts: 4,
    dailyAttempts: 4,
    lastTry: NOW,
    slips: [week],
    masters: [{ index: 1, label: 'Master 1', full: false, slipIds: ['home-1'] }],
    dailies: [oldDaily, january],
  }));
  const asked = [];
  let clock = NOW + 11 * 60 * 1000;
  const hub = createCodeHub({
    dir,
    now: () => clock,
    gapMs: 0,
    catalogue: () => [hubReady(1)],
    loadHistories: async (ids) => ({ histories: new Map((ids || []).map((id) => [Number(id), winRows(KICK, Number(id))])) }),
    request: async () => { throw new Error('the feed must not be read again'); },
    book: async (legs) => {
      asked.push(legs.map((leg) => leg.eventId));
      return {
        sportybet: { parts: [{ code: 'NEWSB1', legs: legs.length }] },
        footballcom: { parts: [{ code: 'NEWFB1', legs: legs.length }] },
        msport: { parts: [{ code: 'NEWMS1', legs: legs.length }] },
        betika: { parts: [{ code: 'NEWBT1', legs: legs.length }] },
        betpawa: { parts: [{ code: 'NEWBP1', legs: legs.length }] },
      };
    },
  });
  await hub.tick();
  assert.equal(asked.length, 1);
  assert.deepEqual(asked[0], ['sr:match:30', 'sr:match:31']);
  const view = hub.view();
  assert.equal(view.markets[0].slips[0].books.find((row) => row.desk === 'sportybet').code, 'WEEKSB');
  assert.equal(view.dailies.some((row) => row.day === '2027-01-20'), false);
  const kept = view.dailies.find((row) => row.day === '2026-12-16').slips[0];
  assert.equal(kept.books.find((row) => row.desk === 'sportybet').code, 'OLDSB1');
  assert.equal(kept.books.some((row) => row.desk === 'betpawa'), false);
  const added = view.dailies.find((row) => row.day === '2026-12-18').slips[0];
  assert.equal(added.legCount, 2);
  assert.equal(added.books.find((row) => row.desk === 'betpawa').code, 'NEWBP1');
  assert.equal(hub.state().dailies.find((slip) => slip.day === '2026-12-16').bookAttempts, 4);
  assert.equal(hub.state().dailies.find((slip) => slip.day === '2026-12-18').bookAttempts, 1);
});

test('a new desk map asks only the missing mapped desks and keeps the codes already stored', async () => {
  const legs = Array.from({ length: 6 }, (_, index) => weekLeg(index + 1, '2026-12-16', '1up-home'));
  const week = {
    id: '1up-1',
    marketId: '1up',
    marketName: '1UP',
    legCount: legs.length,
    totalOdds: 4,
    legs: legs.map(({ kickMs, interest, league, country, ...leg }) => leg),
    bookingLegs: legs,
    books: [
      { desk: 'sportybet', code: 'WEEKSB', link: 'https://www.sportybet.com/gh/?shareCode=WEEKSB' },
      { desk: 'footballcom', code: 'WEEKFB', link: 'https://www.football.com/gh/?shareCode=WEEKFB' },
    ],
  };
  const daily = {
    id: 'daily-2026-12-16-1up-1',
    day: '2026-12-16',
    marketId: '1up',
    marketName: '1UP',
    legCount: 6,
    totalOdds: 4,
    legs: week.legs,
    bookingLegs: legs,
    bookAttempts: 4,
    books: [
      { desk: 'sportybet', code: 'DAYSB1', link: 'https://www.sportybet.com/gh/?shareCode=DAYSB1' },
      { desk: 'footballcom', code: 'DAYFB1', link: 'https://www.football.com/gh/?shareCode=DAYFB1' },
      { desk: 'betika', code: 'DAYBT1', link: 'https://betika.com/en-gh/share/DAYBT1' },
    ],
  };
  const dir = mkdtempSync(join(tmpdir(), 'codehub-fresh-map-'));
  writeFileSync(join(dir, 'code-hub.json'), JSON.stringify({
    day: '2026-12-16',
    error: '',
    attempts: 4,
    dailyAttempts: 4,
    lastTry: NOW,
    slips: [week],
    masters: [{ index: 1, label: 'Master 1', full: false, slipIds: ['1up-1'] }],
    dailies: [daily],
  }));
  const asked = [];
  let clock = NOW + 11 * 60 * 1000;
  const hub = createCodeHub({
    dir,
    now: () => clock,
    gapMs: 0,
    catalogue: () => [hubReady(1)],
    loadHistories: async (ids) => ({ histories: new Map((ids || []).map((id) => [Number(id), winRows(KICK, Number(id))])) }),
    request: async () => { throw new Error('the feed must not be read again'); },
    book: async (bookedLegs, desks) => {
      asked.push(desks);
      assert.equal(bookedLegs.length, 6);
      return {
        msport: { parts: [{ code: 'FRESHMS', legs: bookedLegs.length }] },
        betpawa: { parts: [{ code: 'FRESHBP', legs: bookedLegs.length }] },
      };
    },
  });
  await hub.tick();
  assert.deepEqual(asked[0], ['msport', 'betpawa']);
  assert.deepEqual(asked[1], ['msport', 'betpawa']);
  const view = hub.view();
  const weekBooks = view.markets[0].slips[0].books;
  assert.equal(weekBooks.find((row) => row.desk === 'sportybet').code, 'WEEKSB');
  assert.equal(weekBooks.find((row) => row.desk === 'footballcom').code, 'WEEKFB');
  assert.equal(weekBooks.find((row) => row.desk === 'msport').code, 'FRESHMS');
  assert.equal(weekBooks.find((row) => row.desk === 'betpawa').code, 'FRESHBP');
  const dayBooks = view.dailies[0].slips[0].books;
  assert.equal(dayBooks.find((row) => row.desk === 'sportybet').code, 'DAYSB1');
  assert.equal(dayBooks.find((row) => row.desk === 'betika').code, 'DAYBT1');
  assert.equal(dayBooks.find((row) => row.desk === 'betpawa').code, 'FRESHBP');
  asked.length = 0;
  clock += 11 * 60 * 1000;
  await hub.tick();
  assert.equal(asked.length, 0);
});
