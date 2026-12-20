import assert from 'node:assert/strict';
import test from 'node:test';
import { excludedShareVerdict, isExcludedCountryMatch, isVietnamMatch, reviseStoredBookings } from '../src/lib/excludedCountry.mjs';
import { appEngineState } from './engine.mjs';
import { applyStandingRule, excludeTableClashes } from './standingsFilter.mjs';
import { eligibleEvent, buildIndexes, pickStrategy } from './extraStrategies.mjs';
import { sureFilterReason } from './sureStrategies.mjs';
import { ruleDrop } from './ultimate.mjs';
import { venueGoalsDecision } from './venueGoals.mjs';
import { tablePedigreeDecision } from './tablePedigree.mjs';
import { pickLeg } from './bankerRules.mjs';
import { toSelection } from './selection.mjs';
import { isRealFixture } from './occurrence.mjs';
import { qualifyEvents } from './qualify.mjs';
import { flattenPage } from './upcoming.mjs';
import { assembleCodeHub, codeFromFeedItem, publicCodeHub } from './codeHub.mjs';
import { buildMasterGroups, collectSourceLegs } from './masterSlips.mjs';
import { matchNerdyRows } from './nerdyTips.mjs';

function row(patch = {}) {
  return {
    eventId: 'sr:match:1',
    home: 'Arsenal',
    away: 'Chelsea',
    country: 'England',
    tournament: 'Premier League',
    ...patch,
  };
}

test('country, category, and league names identify a Vietnam match, including diacritics', () => {
  assert.equal(isVietnamMatch(row({ country: 'Vietnam', home: 'Club A', away: 'Club B' })), true);
  assert.equal(isVietnamMatch(row({ country: 'Viet Nam', home: 'Club A', away: 'Club B' })), true);
  assert.equal(isVietnamMatch(row({ country: 'Việt Nam', home: 'Club A', away: 'Club B' })), true);
  assert.equal(isVietnamMatch(row({ category: 'Vietnam', country: '', home: 'Club A', away: 'Club B' })), true);
  assert.equal(isExcludedCountryMatch(row({ tournament: 'V.League 1', country: '', home: 'Club A', away: 'Club B' })), true);
  assert.equal(isExcludedCountryMatch(row({ tournament: 'V-League', country: '', home: 'Club A', away: 'Club B' })), true);
  assert.equal(isExcludedCountryMatch(row({ league: 'V League 2', tournament: '', country: '', home: 'Club A', away: 'Club B' })), true);
  assert.equal(isExcludedCountryMatch(row({ tournament: 'Vietnamese Cup', country: '', home: 'Club A', away: 'Club B' })), true);
  assert.equal(isExcludedCountryMatch(row({ tournament: 'VLeague', country: '', home: 'Club A', away: 'Club B' })), true);
});

test('Vietnamese clubs and the national team are excluded in international cups', () => {
  const cup = { country: 'International', tournament: 'AFC Champions League' };
  const names = [
    ['Vietnam', 'Thailand'],
    ['Viet Nam', 'Indonesia'],
    ['Vietnam U23', 'Japan'],
    ['Viettel', 'Al Hilal'],
    ['The Cong-Viettel', 'Al Nassr'],
    ['Hanoi FC', 'Bangkok United'],
    ['Hà Nội', 'Johor Darul Ta\'zim'],
    ['Cong An Ha Noi', 'Ulsan'],
    ['Công An Hà Nội', 'Pohang'],
    ['Hoang Anh Gia Lai', 'Kaya'],
    ['HAGL', 'Lion City Sailors'],
    ['Nam Dinh', 'Selangor'],
    ['Binh Duong', 'Buriram'],
    ['Becamex Binh Duong', 'Pathum United'],
    ['Ho Chi Minh City', 'Sydney FC'],
    ['Hai Phong', 'Melbourne City'],
    ['Song Lam Nghe An', 'Tampines'],
    ['Sông Lam Nghệ An', 'Balestier'],
    ['Thanh Hoa', 'Ceres'],
    ['Binh Dinh', 'PSM Makassar'],
    ['Da Nang', 'Shan United'],
    ['Đà Nẵng', 'Yangon United'],
    ['SHB Da Nang', 'Lao Toyota'],
    ['Quang Nam', 'Phnom Penh Crown'],
    ['Hong Linh Ha Tinh', 'Stallion'],
    ['PVF-CAND', 'Dynamic Herb'],
    ['Dong Nai', 'Kasuka'],
    ['Long An', 'Svay Rieng'],
    ['Hue FC', 'Young Elephants'],
    ['Ba Ria Vung Tau', 'Preah Khan'],
    ['Khanh Hoa', 'Boavista Timor'],
    ['Phu Dong', 'Chanthaburi'],
    ['Ninh Binh', 'Nakhon Ratchasima'],
    ['Truong Tuoi Binh Phuoc', 'Trat'],
  ];
  for (const [home, away] of names) {
    assert.equal(isVietnamMatch(row({ ...cup, home, away })), true, `${home} vs ${away}`);
  }
  assert.equal(isVietnamMatch(row({ country: 'Asia', tournament: 'ASEAN Championship', home: 'Thailand', away: 'Vietnam' })), true);
  assert.equal(isVietnamMatch(row({ country: 'World', tournament: 'Friendly', home: 'Vietnam Women', away: 'Philippines' })), true);
});

test('non-Vietnamese teams and leagues are not treated as Vietnam', () => {
  const keep = [
    row(),
    row({ country: 'Venezuela', tournament: 'Primera Division', home: 'Caracas', away: 'Deportivo Tachira' }),
    row({ country: 'Germany', tournament: 'Bundesliga', home: 'Hannover 96', away: 'Wolfsburg' }),
    row({ country: 'Spain', tournament: 'Segunda', home: 'Huesca', away: 'Zaragoza' }),
    row({ country: 'Spain', tournament: 'LaLiga', home: 'Valencia', away: 'Villarreal' }),
    row({ country: 'Ireland', tournament: 'First Division', home: 'Longford Town', away: 'Shamrock Rovers' }),
    row({ country: 'International', tournament: 'Friendly', home: 'DR Congo', away: 'Nigeria' }),
    row({ country: 'International', tournament: 'Friendly', home: 'Comoros', away: 'Congo' }),
    row({ country: 'International', tournament: 'Friendly', home: 'The Congo', away: 'Gabon' }),
    row({ country: 'South Korea', tournament: 'K League 1', home: 'Ulsan', away: 'Pohang Steelers' }),
    row({ country: 'Japan', tournament: 'J2 League', home: 'V-Varen Nagasaki', away: 'Jubilo Iwata' }),
    row({ country: 'England', tournament: 'Championship', home: 'Birmingham', away: 'Hull City' }),
    row({ country: 'Thailand', tournament: 'Thai League', home: 'Songkhla', away: 'Chiangmai' }),
    row({ country: 'Namibia', tournament: 'Premier League', home: 'African Stars', away: 'Black Africa' }),
    row({ country: 'Saudi Arabia', tournament: 'Pro League', home: 'Al Hilal', away: 'Al Nassr' }),
    row({ country: 'Laos', tournament: 'Lao League', home: 'Hoang Anh Attapeu', away: 'Young Elephants' }),
    row({ country: 'Peru', tournament: 'Liga 1', home: 'Sport Huancayo', away: 'Melgar' }),
    row({ country: 'Netherlands', tournament: 'Eredivisie', home: 'Willem II', away: 'Ajax' }),
    row({ country: 'Italy', tournament: 'Serie A', home: 'Venezia', away: 'Como' }),
  ];
  for (const event of keep) {
    assert.equal(isExcludedCountryMatch(event), false, `${event.home} vs ${event.away} (${event.tournament})`);
  }
});

test('standing rules, strategies, and booking drop Vietnam and keep an ordinary match', () => {
  const vietnam = row({
    eventId: 'sr:match:9',
    home: 'Viettel',
    away: 'Al Hilal',
    country: 'International',
    tournament: 'AFC Champions League',
  });
  const england = row({
    hpos: 8,
    apos: 14,
    tableN: 20,
    tableSource: 'live',
  });
  const clashes = excludeTableClashes([vietnam, england]);
  assert.deepEqual(clashes.events.map((event) => event.home), ['Arsenal']);
  assert.equal(clashes.dropped[0].reason, 'Vietnam');

  const standing = applyStandingRule([
    { eventId: 'sr:match:9', market: 'home', odds: 1.3, home: 'The Cong-Viettel', away: 'Al Nassr', free: true },
    { eventId: 'sr:match:1', market: 'home', odds: 1.3, ...england },
  ]);
  assert.deepEqual(standing.events.map((leg) => leg.home), ['Arsenal']);
  assert.equal(standing.dropped[0].reason, 'Vietnam');

  const fromCatalogue = applyStandingRule(
    [{ eventId: 'sr:match:5', market: 'over15', odds: 1.28 }],
    [{ eventId: 'sr:match:5', home: 'Hanoi FC', away: 'Da Nang', country: 'Vietnam', tournament: 'V.League 1' }],
  );
  assert.equal(fromCatalogue.events.length, 0);
  assert.equal(fromCatalogue.dropped[0].reason, 'Vietnam');

  assert.equal(eligibleEvent(vietnam, 'youth'), 'Vietnam');
  assert.equal(eligibleEvent(vietnam, 'fortress'), 'Vietnam');
  assert.equal(eligibleEvent({ ...england, kickoff: '2099-01-01T15:00:00Z' }, 'fortress'), '');
  const picked = pickStrategy('fortress', [vietnam, england], buildIndexes([]), { now: 0 });
  assert.equal(picked.picks.length, 0);
  assert.ok(picked.dropped.some((item) => item.reason === 'Vietnam' && item.event.home === 'Viettel'));

  assert.equal(sureFilterReason(vietnam), 'Vietnam');
  assert.equal(sureFilterReason(row({ country: 'Venezuela', tournament: 'Primera Division', home: 'Caracas', away: 'Deportivo Tachira' })), '');
  assert.equal(sureFilterReason(england), '');

  const future = Date.now() + 86_400_000;
  assert.equal(ruleDrop({ ...vietnam, market: 'over15', marketId: '18', outcomeId: '12', kickMs: future, odds: 1.3, comparables: true, league: vietnam.tournament }), 'Vietnam');
  assert.notEqual(ruleDrop({ ...england, market: 'over15', marketId: '18', outcomeId: '12', kickMs: future, odds: 1.3, comparables: true, league: 'Premier League' }), 'Vietnam');

  assert.equal(venueGoalsDecision(vietnam, null, () => 1.25).detail, 'Vietnam');
  assert.notEqual(venueGoalsDecision(england, null, () => 1.25).detail, 'Vietnam');
  assert.equal(tablePedigreeDecision(vietnam, () => 1.25).reason, 'Vietnam');
  assert.notEqual(tablePedigreeDecision(england, () => 1.25).reason, 'Vietnam');

  assert.equal(pickLeg('classic', { ...vietnam, open: true, ah: { price: 1.5, side: 'H' } }).drop, 'Vietnam');
  assert.equal(pickLeg('under45', { ...vietnam, open: true }).drop, 'Vietnam');
  assert.notEqual(pickLeg('classic', { ...england, open: true, country: 'England', league: 'Premier League' }).drop, 'Vietnam');

  assert.equal(toSelection({ eventId: 'sr:match:9', market: 'home', odds: 1.3, home: 'Hanoi FC', away: 'Hai Phong' }), null);
  assert.ok(toSelection({ eventId: 'sr:match:1', market: 'home', odds: 1.3, home: 'Arsenal', away: 'Chelsea' }));

  assert.equal(isRealFixture(vietnam), false);
  assert.equal(isRealFixture(england), true);
});

test('occurrence qualification, the fixture catalogue, and NerdyTips matching leave Vietnam out', () => {
  const now = new Date('2026-11-10T12:00:00.000Z');
  const priced = {
    kickoff: '2026-11-10T18:00:00.000Z',
    odds: { home: 1.9, draw: 3.4, away: 4.2, 'over-15': 1.22 },
  };
  const legs = qualifyEvents([
    { eventId: 'sr:match:10', home: 'Alpha', away: 'Beta', ...priced },
    { eventId: 'sr:match:11', home: 'Hanoi FC', away: 'Hai Phong', country: 'Vietnam', tournament: 'V.League 1', ...priced },
  ], now);
  assert.ok(legs.some((leg) => leg.eventId === 'sr:match:10'));
  assert.equal(legs.some((leg) => leg.eventId === 'sr:match:11'), false);

  const events = flattenPage({
    data: {
      tournaments: [
        {
          name: 'V.League 1',
          events: [{
            eventId: 'sr:match:21',
            homeTeamName: 'Club A',
            awayTeamName: 'Club B',
            estimateStartTime: Date.UTC(2026, 11, 18, 12),
            sport: { category: { name: 'Vietnam' } },
          }],
        },
        {
          name: 'Premier League',
          events: [{
            eventId: 'sr:match:22',
            homeTeamName: 'Arsenal',
            awayTeamName: 'Chelsea',
            estimateStartTime: Date.UTC(2026, 11, 18, 15),
            sport: { category: { name: 'England' } },
          }],
        },
      ],
    },
  });
  assert.deepEqual(events.map((event) => event.eventId), ['sr:match:22']);

  const matched = matchNerdyRows(
    [
      { home: 'Hanoi FC', away: 'Hai Phong', kick: '15:00', confidence: 90 },
      { home: 'Arsenal', away: 'Chelsea', kick: '15:00', confidence: 80 },
    ],
    [
      { eventId: 'sr:match:21', home: 'Hanoi FC', away: 'Hai Phong', kickoff: '2026-12-16T15:00:00Z' },
      { eventId: 'sr:match:22', home: 'Arsenal', away: 'Chelsea', kickoff: '2026-12-16T15:00:00Z' },
    ],
    '2026-12-16',
  );
  assert.deepEqual(matched.map((item) => item.event.eventId), ['sr:match:22']);
});

test('Code Hub and Master slips never keep a Vietnam leg', () => {
  const kick = Date.parse('2026-12-16T18:00:00Z');
  const detail = (over = {}) => ({
    eventId: 'sr:match:1001',
    sportId: 'sr:sport:1',
    homeTeamName: 'Arsenal',
    awayTeamName: 'Chelsea',
    startTime: kick,
    marketId: 1,
    outcomeId: 1,
    outcomeDescription: 'Home',
    odds: 1.3,
    ...over,
  });
  assert.equal(codeFromFeedItem({
    code: { shareCode: 'VNONLY1', popularity: 10, sportId: 'sr:sport:1', shareCodeDetail: [detail({ homeTeamName: 'Hanoi FC', awayTeamName: 'Viettel', eventId: 'sr:match:9' })] },
  }), null);
  const mixed = codeFromFeedItem({
    code: {
      shareCode: 'MIXED01',
      popularity: 10,
      sportId: 'sr:sport:1',
      shareCodeDetail: [
        detail({ eventId: 'sr:match:1' }),
        detail({ eventId: 'sr:match:9', homeTeamName: 'Song Lam Nghe An', awayTeamName: 'Thanh Hoa' }),
      ],
    },
  });
  assert.equal(mixed, null);

  const board = assembleCodeHub([{
    shareCode: 'VLEAGUE',
    popularity: 20,
    followers: 3,
    legs: [{
      eventId: 'sr:match:9',
      market: 'home',
      odds: 1.3,
      home: 'Nam Dinh',
      away: 'Binh Duong',
      kickMs: kick,
      kickoff: '2026-12-16T18:00:00Z',
      label: 'Home',
      country: 'Vietnam',
      league: 'V.League 1',
    }],
  }], { now: Date.parse('2026-12-16T12:00:00Z') });
  assert.equal(board.slips.length, 0);
  assert.ok(board.dropped.standings >= 1);

  const view = publicCodeHub({
    day: '2026-12-16',
    slips: [
      {
        id: 'home-1',
        marketId: 'home',
        marketName: 'Home win',
        legCount: 1,
        totalOdds: 1.3,
        legs: [{ eventId: 'sr:match:9', home: 'Hanoi FC', away: 'Hai Phong', market: 'home', odds: 1.3 }],
        bookingLegs: [{ eventId: 'sr:match:9', home: 'Hanoi FC', away: 'Hai Phong', market: 'home', odds: 1.3 }],
        books: [{ desk: 'sportybet', code: 'HANOI1' }],
      },
      {
        id: 'home-2',
        marketId: 'home',
        marketName: 'Home win',
        legCount: 1,
        totalOdds: 1.3,
        legs: [{ eventId: 'sr:match:1', home: 'Arsenal', away: 'Chelsea', market: 'home', odds: 1.3 }],
        books: [{ desk: 'sportybet', code: 'GUNNER' }],
      },
    ],
    dailies: [],
    masters: [{ index: 1, label: 'Master 1', full: false, slipIds: ['home-1', 'home-2'] }],
  });
  assert.deepEqual(view.markets[0].slips.map((slip) => slip.id), ['home-2']);
  assert.deepEqual(view.masters[0].slips.map((slip) => slip.id), ['home-2']);

  const kickMs = Date.UTC(2026, 11, 2, 18);
  const source = collectSourceLegs([{
    readOk: true,
    strategy: 'classic',
    code: 'MASTER1',
    legs: [
      { eventId: 'sr:match:1', market: 'home', home: 'Arsenal', away: 'Chelsea', homeId: 'sr:competitor:1', awayId: 'sr:competitor:2', odds: 1.3, kickMs, open: true, gradeStatus: 'open', country: 'England', league: 'Premier League', hpos: 8, apos: 12, tableN: 20, tableSource: 'live' },
      { eventId: 'sr:match:9', market: 'home', home: 'Hue FC', away: 'Khanh Hoa', odds: 1.3, kickMs, open: true, gradeStatus: 'open', country: 'International', league: 'Friendly' },
    ],
  }], { day: '2026-12-02', now: Date.UTC(2026, 11, 2, 12), histories: new Map([[1, [1, 2, 3, 4, 5].map((n) => ({ teamIsHome: true, ftHome: 2, ftAway: 0, uts: Math.floor(kickMs / 1000) - n * 86400, matchId: 40 + n }))]]) });
  assert.deepEqual(source.map((leg) => leg.eventId), ['sr:match:1']);

  const packed = [1, 2, 3, 4, 5].map((id) => ({
    eventId: `sr:match:${id}`,
    home: `Home ${id}`,
    away: `Away ${id}`,
    market: 'home',
    odds: 1.2 + id / 100,
    kickMs,
    league: 'Premier League',
    country: 'England',
    hpos: 8,
    apos: 12,
    tableN: 20,
    tableSource: 'live',
  }));
  packed.push({
    eventId: 'sr:match:90',
    home: 'PVF-CAND',
    away: 'Dong Nai',
    market: 'home',
    odds: 1.22,
    kickMs,
    league: 'V.League 2',
    country: 'Vietnam',
  });
  const groups = buildMasterGroups(packed);
  const ids = groups.flatMap((board) => (board.legs || []).map((leg) => leg.eventId));
  assert.equal(ids.includes('sr:match:90'), false);
  assert.ok(ids.includes('sr:match:1'));
});

test('later Vietnamese clubs are excluded, including diacritics', () => {
  const cup = { country: 'International', tournament: 'AFC Champions League' };
  const names = ['Bac Ninh', 'Bắc Ninh', 'Xuan Thien Phu Tho', 'Phu Tho', 'Phú Thọ', 'DH van Hien', 'Van Hien', 'Đại học Văn Hiến'];
  for (const home of names) {
    assert.equal(isVietnamMatch(row({ ...cup, home, away: 'Al Hilal' })), true, home);
  }
  assert.equal(isExcludedCountryMatch(row({ country: 'Thailand', tournament: 'Thai League', home: 'Phuket Andaman', away: 'Chiangmai' })), false);
});

test('a stored booked code with a Vietnam leg is rebooked or dropped, and the old share code is not served', () => {
  const now = Date.parse('2026-12-18T12:00:00Z');
  const kick = Date.parse('2026-12-18T18:00:00Z');
  const clean = (id, home) => ({
    eventId: `sr:match:${id}`,
    market: 'home',
    home,
    away: 'Away FC',
    odds: 1.3,
    kickMs: kick,
    kickoff: '2026-12-18T18:00:00Z',
    gradeStatus: 'open',
    country: 'England',
    league: 'Premier League',
  });
  const vietnam = {
    eventId: 'sr:match:90',
    market: 'home',
    home: 'Hanoi FC',
    away: 'Hai Phong',
    odds: 1.25,
    kickMs: kick,
    kickoff: '2026-12-18T18:00:00Z',
    gradeStatus: 'open',
    country: 'Vietnam',
    league: 'V.League 1',
  };
  const rebookRow = { code: 'OLDSIX', readOk: true, strategy: 'classic', legs: [1, 2, 3, 4, 5].map((id) => clean(id, `Home ${id}`)).concat(vietnam) };
  const dropRow = { code: 'OLDFOUR', readOk: true, strategy: 'master-asc', legs: [6, 7, 8, 9].map((id) => clean(id, `Home ${id}`)).concat(vietnam) };
  const keepRow = { code: 'CLEAN01', readOk: true, strategy: 'sure80', legs: [11, 12, 13, 14, 15].map((id) => clean(id, `Home ${id}`)) };
  assert.equal(excludedShareVerdict(rebookRow, { now, minLegs: 5 }).action, 'rebook');
  assert.equal(excludedShareVerdict(dropRow, { now, minLegs: 5 }).action, 'drop');
  assert.equal(excludedShareVerdict(keepRow, { now, minLegs: 5 }).action, 'keep');
  const plan = reviseStoredBookings([rebookRow, dropRow, keepRow], { now, minLegs: 5 });
  assert.deepEqual(plan.serve.map((row) => row.code), ['CLEAN01']);
  assert.equal(plan.serve[0].legs.length, 5);
  assert.equal(plan.rebook[0].code, 'OLDSIX');
  assert.equal(plan.rebook[0].legs.length, 5);
  assert.equal(plan.rebook[0].legs.some((leg) => isExcludedCountryMatch(leg)), false);
  assert.equal(plan.drop[0].code, 'OLDFOUR');
  assert.equal(JSON.stringify(plan.serve).includes('OLDSIX'), false);
  assert.equal(JSON.stringify(plan.serve).includes('OLDFOUR'), false);
  assert.equal(JSON.stringify(plan.serve).includes('Hanoi FC'), false);
});

test('an engine slip does not keep a share code that contains a Vietnam leg', () => {
  const kickoff = '2099-06-01T15:00:00.000Z';
  const clean = (id) => ({ eventId: `sr:match:${id}`, market: 'over15', match: `Home ${id} vs Away ${id}`, kickoff, odds: 1.3, occurrence: 0.8, sample: '8/10' });
  const vietnam = { eventId: 'sr:match:90', market: 'over15', match: 'Hanoi FC vs Hai Phong', home: 'Hanoi FC', away: 'Hai Phong', kickoff, odds: 1.25, occurrence: 0.8, sample: '8/10' };
  const books = { sportybet: { parts: [{ code: 'BADCODE', link: 'https://www.sportybet.com/gh/?shareCode=BADCODE', totalOdds: 4, legs: 6, matches: [] }] } };
  const rebooked = appEngineState({
    master: { id: 'master', label: '80%+ Master Slip', legCount: 6, legs: [1, 2, 3, 4, 5].map(clean).concat(vietnam), books },
    trends: [],
    tiers: [],
  });
  assert.equal(rebooked.master.books.sportybet, undefined);
  assert.equal(rebooked.master.legs.length, 5);
  assert.equal(JSON.stringify(rebooked).includes('BADCODE'), false);
  assert.equal(JSON.stringify(rebooked).includes('Hanoi FC'), false);
  const dropped = appEngineState({
    master: { id: 'master', label: '80%+ Master Slip', legs: [clean(1), clean(2), vietnam], books },
    trends: [],
    tiers: [],
  });
  assert.equal(dropped.master, null);
  assert.equal(JSON.stringify(dropped).includes('BADCODE'), false);
});

function storedLeg(id, patch = {}) {
  const kick = Date.parse('2026-12-18T18:00:00Z');
  return {
    eventId: `sr:match:${id}`,
    home: `Home ${id}`,
    away: `Away ${id}`,
    country: 'England',
    league: 'Premier League',
    market: 'over15',
    grade: 'over15',
    label: 'Over 1.5',
    odds: 1.25,
    marketId: '18',
    outcomeId: '12',
    specifier: 'total=1.5',
    gradeStatus: '',
    status: 'Not start',
    kickMs: kick,
    estimateStartTime: kick,
    startTime: kick,
    open: true,
    ...patch,
  };
}

test('stored unstarted legs with an empty grade and Not start are rebooked, not retired', () => {
  const now = Date.parse('2026-12-18T12:00:00Z');
  const vietnam = storedLeg(90, { home: 'Hanoi FC', away: 'Hai Phong', country: 'Vietnam', league: 'V.League 1' });
  const rebook = {
    code: '9EV0BL',
    strategy: 'nerdytips',
    readOk: true,
    legs: [1, 2, 3, 4, 5].map((id) => storedLeg(id)).concat(vietnam),
  };
  assert.equal(excludedShareVerdict(rebook, { now, minLegs: 5 }).action, 'rebook');
  assert.equal(excludedShareVerdict(rebook, { now, minLegs: 5 }).clean.length, 5);
  assert.equal(excludedShareVerdict(rebook, { now, minLegs: 5 }).clean.some((leg) => isExcludedCountryMatch(leg)), false);

  const openGrades = ['', null, undefined, 'open', 'pending'];
  const openStatuses = ['Not start', 'not started', 'NS', 'open', 'scheduled', ''];
  for (const gradeStatus of openGrades) {
    for (const status of openStatuses) {
      const row = {
        code: 'OPEN',
        legs: [1, 2, 3, 4, 5].map((id) => storedLeg(id, { gradeStatus, status })).concat(storedLeg(90, { home: 'Hanoi FC', away: 'Hai Phong', country: 'Vietnam', league: 'V.League 1', gradeStatus, status })),
      };
      assert.equal(excludedShareVerdict(row, { now, minLegs: 5 }).action, 'rebook', `grade ${JSON.stringify(gradeStatus)} status ${JSON.stringify(status)}`);
    }
  }

  const short = { code: 'DYNC83', legs: [6, 7, 8, 9].map((id) => storedLeg(id)).concat(vietnam) };
  assert.equal(excludedShareVerdict(short, { now, minLegs: 5 }).action, 'drop');

  const started = {
    code: 'ASEGMZ',
    firstKick: Date.parse('2026-12-18T09:00:00Z'),
    legs: [1, 2, 3, 4, 5].map((id) => storedLeg(id, { kickMs: Date.parse('2026-12-18T09:00:00Z'), estimateStartTime: Date.parse('2026-12-18T09:00:00Z'), startTime: Date.parse('2026-12-18T09:00:00Z') })).concat(vietnam),
  };
  assert.equal(excludedShareVerdict(started, { now, minLegs: 5 }).action, 'drop');

  const past = Date.parse('2026-12-18T09:00:00Z');
  const byEstimate = {
    code: 'EST',
    legs: [1, 2, 3, 4, 5].map((id) => {
      const leg = storedLeg(id);
      delete leg.kickMs;
      delete leg.kickoff;
      delete leg.startTime;
      leg.estimateStartTime = past;
      return leg;
    }).concat(storedLeg(90, { home: 'Hanoi FC', away: 'Hai Phong', country: 'Vietnam', league: 'V.League 1', kickMs: undefined, startTime: undefined, estimateStartTime: past })),
  };
  assert.equal(excludedShareVerdict(byEstimate, { now, minLegs: 5 }).action, 'drop');
  const byStart = {
    code: 'START',
    legs: [1, 2, 3, 4, 5].map((id) => {
      const leg = storedLeg(id);
      delete leg.kickMs;
      delete leg.estimateStartTime;
      leg.startTime = past;
      return leg;
    }).concat(storedLeg(91, { home: 'Viettel', away: 'Al Hilal', country: 'International', league: 'AFC Champions League', kickMs: undefined, estimateStartTime: undefined, startTime: past })),
  };
  assert.equal(excludedShareVerdict(byStart, { now, minLegs: 5 }).action, 'drop');

  for (const gradeStatus of ['won', 'lost', 'void', 'push', 'half_won', 'half_lost', 'half-won']) {
    const settled = {
      code: gradeStatus,
      legs: [1, 2, 3, 4, 5].map((id) => storedLeg(id, { gradeStatus, status: 'Ended' })).concat(storedLeg(90, { home: 'Hanoi FC', away: 'Hai Phong', country: 'Vietnam', league: 'V.League 1', gradeStatus, status: 'Ended' })),
    };
    assert.equal(excludedShareVerdict(settled, { now, minLegs: 5 }).action, 'drop', gradeStatus);
  }

  const plan = reviseStoredBookings([rebook, short, started], { now, minLegs: 5 });
  assert.deepEqual(plan.serve, []);
  assert.equal(plan.rebook[0].code, '9EV0BL');
  assert.equal(plan.rebook[0].legs.length, 5);
  assert.deepEqual(plan.drop.map((row) => row.code).sort(), ['ASEGMZ', 'DYNC83']);
});
