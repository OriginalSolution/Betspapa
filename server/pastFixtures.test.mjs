import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  accraDay,
  createPastFixtures,
  dayOffsetFor,
  eventFromPick,
  eventsFromPicks,
  fixturesCacheControl,
  gismoUrl,
  isPastRange,
  mapGismoMatch,
  mergeFixtureEvents,
  mergeLists,
  parseFullfeed,
  statusFromGismo,
  todayStartMs,
} from './pastFixtures.mjs';

const NOW = Date.parse('2026-11-28T18:00:00.000Z');

function gismoMatch(partial = {}) {
  return {
    _id: 76711706,
    _dt: { uts: Date.parse('2026-11-26T00:00:00.000Z') / 1000, tz: 'UTC' },
    result: { home: 2, away: 0, winner: 'home' },
    periods: { p1: { home: 1, away: 0 }, ft: { home: 2, away: 0 } },
    status: { _id: 100, name: 'Ended', shortName: 'END' },
    teams: {
      home: { uid: 3202, name: 'Boca Juniors', mediumname: 'Boca Juniors' },
      away: { uid: 36842, name: 'Rivadavia', mediumname: 'Independiente Rivadavia' },
    },
    ...partial,
  };
}

function feedFor(matches, { tournament = 'Primera LPF', country = 'Argentina' } = {}) {
  return {
    doc: [
      {
        event: 'event_fullfeed',
        data: [
          {
            _sid: 1,
            name: 'Soccer',
            realcategories: [
              {
                name: country,
                tournaments: [{ name: tournament, matches }],
              },
            ],
          },
          { _sid: 2, name: 'Basketball', realcategories: [{ name: 'NBA', tournaments: [{ name: 'NBA', matches: [gismoMatch({ _id: 9 })] }] }] },
        ],
      },
    ],
  };
}

test('Accra day keys and offsets use UTC+0 matchdays', () => {
  assert.equal(accraDay(NOW), '2026-11-28');
  assert.equal(dayOffsetFor('2026-11-25', NOW), -3);
  assert.equal(dayOffsetFor('2026-11-26', NOW), -2);
  assert.equal(dayOffsetFor('2026-11-27', NOW), -1);
  assert.equal(dayOffsetFor('2026-11-28', NOW), 0);
  assert.equal(dayOffsetFor('2026-11-29', NOW), 1);
  assert.equal(gismoUrl(-3), 'https://stats.fn.sportradar.com/common/en/Etc:UTC/gismo/event_fullfeed/-3');
  assert.equal(isPastRange(Date.parse('2026-11-25T00:00:00.000Z'), Date.parse('2026-11-25T23:59:59.999Z'), NOW), true);
  assert.equal(isPastRange(Date.parse('2026-11-28T00:00:00.000Z'), Date.parse('2026-11-28T23:59:59.999Z'), NOW), false);
  assert.equal(todayStartMs(NOW), Date.parse('2026-11-28T00:00:00.000Z'));
  assert.equal(fixturesCacheControl(Date.parse('2026-11-25T00:00:00.000Z'), Date.parse('2026-11-25T23:59:59.999Z'), NOW), 'public, max-age=3600');
  assert.equal(fixturesCacheControl(Date.parse('2026-11-28T00:00:00.000Z'), Date.parse('2026-11-28T23:59:59.999Z'), NOW), 'public, max-age=60');
});

test('maps a finished gismo match and ignores other sports', () => {
  assert.equal(statusFromGismo({ status: { _id: 100, name: 'Ended' } }), 'finished');
  assert.equal(statusFromGismo({ status: { _id: 60, name: 'Postponed' }, postponed: true }), 'postponed');
  assert.equal(statusFromGismo({ status: { _id: 6, name: '1st half' } }), 'live');
  assert.equal(statusFromGismo({ status: { _id: 31, name: 'Halftime' } }), 'halftime');
  const mapped = mapGismoMatch(gismoMatch(), 'Primera LPF', 'Argentina');
  assert.equal(mapped.eventId, 'sr:match:76711706');
  assert.equal(mapped.home, 'Boca Juniors');
  assert.equal(mapped.away, 'Independiente Rivadavia');
  assert.equal(mapped.homeId, 'sr:competitor:3202');
  assert.equal(mapped.awayId, 'sr:competitor:36842');
  assert.equal(mapped.kickoff, '2026-11-26T00:00:00.000Z');
  assert.equal(mapped.status, 'finished');
  assert.equal(mapped.homeScore, 2);
  assert.equal(mapped.awayScore, 0);
  assert.equal(mapped.htHome, 1);
  assert.equal(mapped.htAway, 0);
  const inDay = parseFullfeed(feedFor([gismoMatch(), gismoMatch({ _id: 1, _dt: { uts: Date.parse('2026-11-25T15:00:00.000Z') / 1000 } })]), {
    fromMs: Date.parse('2026-11-26T00:00:00.000Z'),
    toMs: Date.parse('2026-11-26T23:59:59.999Z'),
  });
  assert.equal(inDay.length, 1);
  assert.equal(inDay[0].eventId, 'sr:match:76711706');
  assert.equal(inDay[0].tournament, 'Primera LPF');
  assert.ok(!inDay.some((event) => event.eventId === 'sr:match:9'));
});

test('merges catalogue odds with later full-time scores', () => {
  const upcoming = {
    eventId: 'sr:match:76711706',
    home: 'Boca Juniors',
    away: 'Independiente Rivadavia',
    kickoff: '2026-11-26T00:00:00.000Z',
    tournament: 'Liga Profesional',
    country: 'Argentina',
    odds: { home: 1.45 },
    status: 'scheduled',
    source: 'sporty',
  };
  const scored = mapGismoMatch(gismoMatch(), 'Primera LPF', 'Argentina');
  const merged = mergeFixtureEvents(upcoming, scored);
  assert.equal(merged.status, 'finished');
  assert.equal(merged.homeScore, 2);
  assert.equal(merged.odds.home, 1.45);
  assert.equal(merged.source, 'sporty');
  assert.equal(merged.tournament, 'Liga Profesional');
});

test('rebuilds a sparse day from graded picks when the list is missing', () => {
  const events = eventsFromPicks([
    {
      eventId: 'sr:match:1',
      market: 'over15',
      odds: 1.21,
      status: 'won',
      ft: '1-2',
      ht: '1-0',
      home: 'Sao Paulo FC SP',
      away: 'Atletico Mineiro MG',
      homeId: 'sr:competitor:210340',
      kickoff: '2026-11-25T00:30:00.000Z',
      tournament: 'U20 Copa do Brasil',
      country: 'Brazil',
    },
    {
      eventId: 'sr:match:1',
      market: 'btts-yes',
      odds: 1.7,
      status: 'won',
      ft: '1-2',
      home: 'Sao Paulo FC SP',
      away: 'Atletico Mineiro MG',
      kickoff: '2026-11-25T00:30:00.000Z',
      tournament: 'U20 Copa do Brasil',
      country: 'Brazil',
    },
  ]);
  assert.equal(events.length, 1);
  assert.equal(events[0].status, 'finished');
  assert.equal(events[0].homeScore, 1);
  assert.equal(events[0].awayScore, 2);
  assert.equal(events[0].picks.length, 2);
  assert.equal(eventFromPick({ eventId: 'x' }), null);
});

test('fixturesForRange uses the stored day, falls back to the provider, and keeps an empty day empty', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'betspapa-pastdays-'));
  const calls = [];
  const store = createPastFixtures({
    dir,
    now: () => NOW,
    fetchImpl: async (url) => {
      calls.push(url);
      if (url.endsWith('/event_fullfeed/-2') || url.endsWith('/event_fullfeed/-3') || url.endsWith('/event_fullfeed/-1')) {
        return {
          ok: true,
          async json() {
            return feedFor([gismoMatch()]);
          },
        };
      }
      return { ok: true, async json() { return feedFor([]); } };
    },
  });

  const fromMs = Date.parse('2026-11-26T00:00:00.000Z');
  const toMs = Date.parse('2026-11-26T23:59:59.999Z');
  const first = await store.fixturesForRange({
    fromMs,
    toMs,
    resultsView: (day) => ({
      day,
      picks: day === '2026-11-26'
        ? [{ eventId: 'sr:match:76711706', market: 'home', odds: 1.33, status: 'won', ft: '2-0', home: 'Boca Juniors', away: 'Independiente Rivadavia', kickoff: '2026-11-26T00:00:00.000Z', tournament: 'Liga Profesional', country: 'Argentina' }]
        : [],
    }),
  });
  assert.equal(first.length, 1);
  assert.equal(first[0].homeScore, 2);
  assert.equal(first[0].status, 'finished');
  assert.equal(first[0].picks[0].market, 'home');
  assert.ok(calls.length >= 1);
  const saved = JSON.parse(readFileSync(join(dir, 'fixtures-days', '2026-11-26.json'), 'utf8'));
  assert.equal(saved.settled, true);
  assert.equal(saved.events[0].eventId, 'sr:match:76711706');

  const secondCalls = calls.length;
  const second = await store.fixturesForRange({ fromMs, toMs, resultsView: () => ({ picks: [] }) });
  assert.equal(second.length, 1);
  assert.equal(calls.length, secondCalls, 'a settled archive must not refetch the provider');

  store.rememberEvents([
    {
      eventId: 'sr:match:100',
      home: 'Palermo FC',
      away: 'Benevento',
      kickoff: '2026-11-28T18:30:00.000Z',
      tournament: 'Serie B',
      country: 'Italy',
      odds: { home: 1.9 },
    },
  ]);
  const today = store.mergeToday([], Date.parse('2026-11-28T00:00:00.000Z'), Date.parse('2026-11-28T23:59:59.999Z'));
  assert.equal(today.length, 0, 'a still-scheduled archive row is not treated as a finished leftover');
  store.rememberEvents([
    {
      eventId: 'sr:match:100',
      home: 'Palermo FC',
      away: 'Benevento',
      kickoff: '2026-11-28T18:30:00.000Z',
      tournament: 'Serie B',
      country: 'Italy',
      status: 'finished',
      homeScore: 2,
      awayScore: 1,
    },
  ]);
  const kept = store.mergeToday([], Date.parse('2026-11-28T00:00:00.000Z'), Date.parse('2026-11-28T23:59:59.999Z'));
  assert.equal(kept.length, 1);
  assert.equal(kept[0].homeScore, 2);

  const empty = await store.fixturesForRange({
    fromMs: Date.parse('2026-11-21T00:00:00.000Z'),
    toMs: Date.parse('2026-11-21T23:59:59.999Z'),
    fetchImpl: async () => ({ ok: true, async json() { return feedFor([]); } }),
  });
  assert.deepEqual(empty, []);
});

test('a provider failure still returns stored picks, and an unknown day stays empty', async () => {
  const store = createPastFixtures({
    dir: mkdtempSync(join(tmpdir(), 'betspapa-pastdays-')),
    now: () => NOW,
    fetchImpl: async () => {
      throw new Error('gismo down');
    },
  });
  const fromMs = Date.parse('2026-11-25T00:00:00.000Z');
  const toMs = Date.parse('2026-11-25T23:59:59.999Z');
  const rescued = await store.fixturesForRange({
    fromMs,
    toMs,
    resultsView: () => ({
      picks: [
        {
          eventId: 'sr:match:76515490',
          market: 'over15',
          odds: 1.21,
          status: 'won',
          ft: '1-2',
          home: 'Sao Paulo FC SP',
          away: 'Atletico Mineiro MG',
          kickoff: '2026-11-25T00:30:00.000Z',
          tournament: 'U20 Copa do Brasil',
          country: 'Brazil',
        },
      ],
    }),
  });
  assert.equal(rescued.length, 1);
  assert.equal(rescued[0].homeScore, 1);
  const blank = await store.fixturesForRange({
    fromMs: Date.parse('2026-11-20T00:00:00.000Z'),
    toMs: Date.parse('2026-11-20T23:59:59.999Z'),
    resultsView: () => ({ picks: [] }),
  });
  assert.deepEqual(blank, []);
});

test('mergeLists is stable by kickoff and id', () => {
  const list = mergeLists([
    [{ eventId: 'sr:match:2', home: 'B', away: 'C', kickoff: '2026-11-25T16:00:00.000Z', status: 'finished' }],
    [{ eventId: 'sr:match:1', home: 'A', away: 'B', kickoff: '2026-11-25T12:00:00.000Z', status: 'finished' }],
  ]);
  assert.deepEqual(list.map((event) => event.eventId), ['sr:match:1', 'sr:match:2']);
});
