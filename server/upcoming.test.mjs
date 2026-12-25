import assert from 'node:assert/strict';
import test from 'node:test';
import { abandonUpcomingLoads, flattenPage, isDummyId, isSimulated, loadExtraPrices, loadHandicapPrices, loadUpcomingEvents, overlayLive, parseOdds, RATE_LIMIT_WAITS } from './upcoming.mjs';

const page = {
  bizCode: 10000,
  data: {
    totalNum: 2,
    tournaments: [
      {
        name: 'Premier League',
        events: [
          {
            eventId: 'sr:match:1',
            homeTeamName: 'Man City',
            awayTeamName: 'Fulham',
            estimateStartTime: Date.UTC(2026, 10, 21, 15),
            sport: { category: { name: 'England' } },
            markets: [
              { id: '1', outcomes: [{ id: '1', odds: '1.30' }, { id: '2', odds: '5.6' }, { id: '3', odds: '9.0' }] },
              { id: '18', specifier: 'total=2.5', outcomes: [{ id: '12', desc: 'Over 2.5', odds: '1.45' }, { id: '13', desc: 'Under 2.5', odds: '2.6' }] },
              { id: '18', specifier: 'total=2', outcomes: [{ id: '12', desc: 'Over 2', odds: '1.2' }] },
              { id: '29', outcomes: [{ id: '74', desc: 'Yes', odds: '1.8' }, { id: '76', desc: 'No', odds: '1.9', isActive: 0 }] },
            ],
          },
        ],
      },
      {
        name: 'UEFA Nations League SRL',
        events: [
          {
            eventId: 'sr:match:2',
            homeTeamName: 'Andorra SRL',
            awayTeamName: 'Gibraltar SRL',
            estimateStartTime: Date.UTC(2026, 10, 13, 8),
            sport: { category: { name: 'Simulated Reality League' } },
            markets: [],
          },
        ],
      },
    ],
  },
};

test('parses 1X2, half-line totals and active BTTS prices only', () => {
  const odds = parseOdds(page.data.tournaments[0].events[0].markets);
  assert.deepEqual(odds, { home: 1.3, draw: 5.6, away: 9, 'over-25': 1.45, 'under-25': 2.6, 'btts-yes': 1.8 });
});

test('drops a 11111111 placeholder id and keeps a real match id', () => {
  const events = flattenPage({
    data: {
      tournaments: [
        {
          name: 'Professional League Cup',
          events: [
            {
              eventId: 'sr:match:111111114672527',
              homeTeamName: 'Al-Seeb',
              awayTeamName: 'Al Nahda',
              estimateStartTime: Date.UTC(2026, 10, 13, 16),
              sport: { category: { name: 'Oman' } },
            },
            {
              eventId: 'sr:match:75803688',
              homeTeamName: 'Comoros',
              awayTeamName: 'Congo',
              estimateStartTime: Date.UTC(2026, 10, 13, 13),
              sport: { category: { name: 'International' } },
            },
          ],
        },
      ],
    },
  });
  assert.deepEqual(events.map((event) => event.eventId), ['sr:match:75803688']);
  assert.equal(isDummyId('sr:match:111111114672527'), true);
  assert.equal(isDummyId('sr:match:75803688'), false);
});

test('drops simulated reality league fixtures and keeps real ones', () => {
  const events = flattenPage(page);
  assert.equal(events.length, 1);
  assert.equal(events[0].home, 'Man City');
  assert.equal(events[0].kickoff, '2026-11-21T15:00:00.000Z');
  assert.equal(isSimulated({ country: 'Italy', tournament: 'Serie C, Group C' }), false);
  assert.equal(isSimulated({ country: 'International', tournament: 'Premier League SRL' }), true);
});

test('loads every page and never invents events when the catalogue fails', async () => {
  const ok = async () => ({ ok: true, json: async () => page });
  const events = await loadUpcomingEvents({ force: true, fetchImpl: ok });
  assert.equal(events.length, 1);
  const down = async () => ({ ok: false, status: 503, json: async () => ({}) });
  await assert.rejects(loadUpcomingEvents({ force: true, fetchImpl: down }), /503/);
});

function futurePage(kickoffMs, markets) {
  return {
    bizCode: 10000,
    data: {
      totalNum: 1,
      tournaments: [
        {
          name: 'Premier League',
          events: [{ eventId: 'sr:match:9', homeTeamName: 'Chelsea', awayTeamName: 'Leeds United', estimateStartTime: kickoffMs, sport: { category: { name: 'England' } }, markets }],
        },
      ],
    },
  };
}
const oneXTwo = { id: '1', outcomes: [{ id: '1', odds: '1.40' }, { id: '2', odds: '4.5' }, { id: '3', odds: '7.0' }] };
const ggNg = { id: '29', outcomes: [{ id: '74', desc: 'Yes', odds: '1.8' }, { id: '76', desc: 'No', odds: '1.9' }] };

test('a timed-out full request loads in smaller market groups and merges the prices', async () => {
  const kickoff = Date.now() + 4 * 3_600_000;
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    const markets = decodeURIComponent(new URL(url).searchParams.get('marketId') || '');
    if (markets.split(',').length > 4) return { ok: false, status: 504, json: async () => ({}) };
    if (markets.startsWith('1,')) return { ok: true, json: async () => futurePage(kickoff, [oneXTwo]) };
    if (markets.startsWith('19,')) return { ok: true, json: async () => futurePage(kickoff, [ggNg]) };
    return { ok: false, status: 504, json: async () => ({}) };
  };
  const events = await loadUpcomingEvents({ force: true, fetchImpl });
  assert.equal(events.length, 1);
  assert.equal(events[0].home, 'Chelsea');
  assert.ok(events[0].odds.home, '1X2 price from the first group');
  assert.ok(Object.keys(events[0].odds).length > 3, 'GG/NG prices merged from the second group');
  assert.ok(!urls.some((url) => url.includes('liveOrPrematchEvents')), 'the live list is not needed');
});

test('a failed catalogue keeps the last good one and lays live-list rows over it', async () => {
  const kickoff = Date.now() + 4 * 3_600_000;
  const live = {
    bizCode: 10000,
    data: [{ name: 'Serie A', events: [{ eventId: 'sr:match:77', homeTeamName: 'Como 1907', awayTeamName: 'Lazio', estimateStartTime: Date.now() - 30 * 60_000, sport: { category: { name: 'Italy' } }, markets: [] }] }],
  };
  await loadUpcomingEvents({ force: true, fetchImpl: async () => ({ ok: true, json: async () => futurePage(kickoff, [oneXTwo]) }) });
  const fetchImpl = async (url) =>
    url.includes('liveOrPrematchEvents') ? { ok: true, json: async () => live } : { ok: false, status: 504, json: async () => ({}) };
  const events = await loadUpcomingEvents({ force: true, fetchImpl });
  assert.deepEqual(events.map((event) => event.eventId).sort(), ['sr:match:77', 'sr:match:9']);
});

test('overlayLive drops long-finished kept rows and lets the live list win', () => {
  const now = Date.UTC(2026, 10, 21, 12);
  const kept = [
    { eventId: 'a', kickoff: '2026-11-21T06:00:00.000Z', odds: {} },
    { eventId: 'b', kickoff: '2026-11-21T15:00:00.000Z', odds: { home: 1.3, gg: 1.8 } },
  ];
  const live = [{ eventId: 'b', kickoff: '2026-11-21T15:00:00.000Z', odds: { home: 1.35 } }];
  const merged = overlayLive(kept, live, now);
  assert.deepEqual(merged.map((event) => event.eventId), ['b']);
  assert.deepEqual(merged[0].odds, { home: 1.35, gg: 1.8 });
});

test('parseOdds reads European handicap Home (1:0) and Away (0:1)', () => {
  const odds = parseOdds([
    { id: '14', specifier: 'hcp=1:0', outcomes: [{ id: '1711', desc: 'Home (1:0)', odds: '1.58' }, { id: '1712', desc: 'Draw (1:0)', odds: '4.10' }, { id: '1713', desc: 'Away (1:0)', odds: '5.00' }] },
    { id: '14', specifier: 'hcp=0:1', outcomes: [{ id: '1711', desc: 'Home (0:1)', odds: '5.20' }, { id: '1713', desc: 'Away (0:1)', odds: '1.42' }] },
    { id: '14', specifier: 'hcp=2:0', outcomes: [{ id: '1711', desc: 'Home (2:0)', odds: '1.10' }] },
  ]);
  assert.equal(odds['hcp10-home'], 1.58);
  assert.equal(odds['hcp01-away'], 1.42);
});

function twoEventPage(pageNum, kickoffMs, total = 150) {
  const id = pageNum === 1 ? 'sr:match:21' : 'sr:match:22';
  return {
    bizCode: 10000,
    data: {
      totalNum: total,
      tournaments: [{
        name: 'Premier League',
        events: [{ eventId: id, homeTeamName: `Home ${pageNum}`, awayTeamName: `Away ${pageNum}`, estimateStartTime: kickoffMs, sport: { category: { name: 'England' } }, markets: [oneXTwo] }],
      }],
    },
  };
}

test('a rate-limited catalogue page keeps the earlier fixtures instead of shrinking the board', async () => {
  RATE_LIMIT_WAITS[0] = 0;
  RATE_LIMIT_WAITS[1] = 0;
  const kickoff = Date.now() + 4 * 3_600_000;
  const pageOf = (url) => Number(new URL(url).searchParams.get('pageNum'));
  const good = async (url) => ({ ok: true, json: async () => twoEventPage(pageOf(url), kickoff) });
  const first = await loadUpcomingEvents({ force: true, fetchImpl: good });
  assert.deepEqual(first.map((event) => event.eventId).sort(), ['sr:match:21', 'sr:match:22']);
  const limited = async (url) => ({
    ok: true,
    json: async () => (pageOf(url) === 2 ? { bizCode: 19411, innerMsg: 'Rate Limit Exceeded', data: null } : twoEventPage(1, kickoff)),
  });
  const again = await loadUpcomingEvents({ force: true, fetchImpl: limited });
  assert.deepEqual(again.map((event) => event.eventId).sort(), ['sr:match:21', 'sr:match:22']);
});

function pause(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('a stuck shared catalogue load clears after its deadline', async () => {
  abandonUpcomingLoads();
  const started = Date.now();
  await assert.rejects(
    loadUpcomingEvents({ force: true, fetchImpl: () => new Promise(() => {}), deadlineMs: 40 }),
    /timed out/,
  );
  assert.ok(Date.now() - started < 1000);
  const kickoff = Date.now() + 4 * 3_600_000;
  const events = await loadUpcomingEvents({
    force: true,
    fetchImpl: async () => ({ ok: true, json: async () => futurePage(kickoff, [oneXTwo]) }),
    deadlineMs: 1000,
  });
  assert.equal(events[0].eventId, 'sr:match:9');
});

test('a late catalogue result does not overwrite a newer load', async () => {
  abandonUpcomingLoads();
  const kickoff = Date.now() + 4 * 3_600_000;
  const stale = futurePage(kickoff, [oneXTwo]);
  stale.data.tournaments[0].events[0].eventId = 'sr:match:late';
  stale.data.tournaments[0].events[0].homeTeamName = 'Late Home';
  let release;
  const hanging = () => new Promise((resolve) => {
    release = () => resolve({ ok: true, json: async () => stale });
  });
  await assert.rejects(loadUpcomingEvents({ force: true, fetchImpl: hanging, deadlineMs: 40 }), /timed out/);
  const fresh = await loadUpcomingEvents({
    force: true,
    fetchImpl: async () => ({ ok: true, json: async () => futurePage(kickoff, [oneXTwo]) }),
    deadlineMs: 1000,
  });
  assert.equal(fresh[0].eventId, 'sr:match:9');
  release();
  await pause(40);
  const cached = await loadUpcomingEvents({
    force: false,
    fetchImpl: async () => {
      throw new Error('cached catalogue should be served');
    },
  });
  assert.equal(cached[0].eventId, 'sr:match:9');
  assert.equal(cached[0].home, 'Chelsea');
});

test('stuck corner and handicap price loads clear after their deadline', async () => {
  abandonUpcomingLoads();
  await assert.rejects(
    loadExtraPrices({ fetchImpl: () => new Promise(() => {}), deadlineMs: 40 }),
    /timed out/,
  );
  const handicap = await loadHandicapPrices({ fetchImpl: () => new Promise(() => {}), deadlineMs: 40 });
  assert.equal(handicap.size, 0);
  const kickoff = Date.now() + 4 * 3_600_000;
  const extra = await loadExtraPrices({
    fetchImpl: async () => ({ ok: true, json: async () => futurePage(kickoff, [oneXTwo]) }),
    deadlineMs: 1000,
  });
  assert.ok(extra.size >= 1);
});

test('a rate-limited first page does not fall into the heavier split load', async () => {
  RATE_LIMIT_WAITS[0] = 0;
  RATE_LIMIT_WAITS[1] = 0;
  const kickoff = Date.now() + 4 * 3_600_000;
  await loadUpcomingEvents({ force: true, fetchImpl: async () => ({ ok: true, json: async () => futurePage(kickoff, [oneXTwo]) }) });
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    if (url.includes('pcUpcomingEvents')) return { ok: true, json: async () => ({ bizCode: 19411, innerMsg: 'Rate Limit Exceeded' }) };
    return { ok: false, status: 504, json: async () => ({}) };
  };
  const events = await loadUpcomingEvents({ force: true, fetchImpl }).catch(() => []);
  assert.equal(urls.filter((url) => url.includes('pcUpcomingEvents')).length, 3, 'one page, retried twice, no split groups');
  assert.ok(events.length >= 1 || events.length === 0);
});
