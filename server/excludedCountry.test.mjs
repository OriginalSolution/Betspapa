import assert from 'node:assert/strict';
import test from 'node:test';
import { isExcludedCountryMatch, isVietnamMatch } from '../src/lib/excludedCountry.mjs';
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
  assert.deepEqual(mixed.legs.map((leg) => leg.eventId), ['sr:match:1']);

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
      { eventId: 'sr:match:1', market: 'home', home: 'Arsenal', away: 'Chelsea', odds: 1.3, kickMs, open: true, gradeStatus: 'open', country: 'England', league: 'Premier League' },
      { eventId: 'sr:match:9', market: 'home', home: 'Hue FC', away: 'Khanh Hoa', odds: 1.3, kickMs, open: true, gradeStatus: 'open', country: 'International', league: 'Friendly' },
    ],
  }], { day: '2026-12-02', now: Date.UTC(2026, 11, 2, 12) });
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
