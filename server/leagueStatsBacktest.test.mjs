import assert from 'node:assert/strict';
import test from 'node:test';
import { collectMatches } from './leagueStats.mjs';
import { formatReport, runBacktest } from './leagueStatsBacktest.mjs';

const START = Date.parse('2026-09-01T15:00:00.000Z');
const DAY = 86_400_000;

function row({ id, day, hs, as, tournament = 'Ligue 2', country = 'France', homeId, awayId, home = 'Home', away = 'Away' }) {
  const kickMs = START + day * DAY;
  return {
    eventId: `sr:match:${id}`,
    matchId: id,
    kickoff: new Date(kickMs).toISOString(),
    kickMs,
    status: 'finished',
    home,
    away,
    homeId,
    awayId,
    homeScore: hs,
    awayScore: as,
    ftHome: hs,
    ftAway: as,
    tournament,
    country,
    hpos: 3,
    apos: 16,
    tableN: 18,
    tableSource: 'live',
  };
}

test('the backtest does not use the same day’s results as league rates', () => {
  const rows = [];
  // 30 early 0-0 games make Under 1.5 a banker.
  for (let i = 0; i < 30; i += 1) {
    rows.push(row({ id: 1 + i, day: i, hs: 0, as: 0, homeId: `sr:competitor:${i}`, awayId: `sr:competitor:${100 + i}` }));
  }
  // A later day is full of 2-1 games. If those scores leaked into the same
  // day’s bankers, Over 1.5 would be booked and would win. With no lookahead
  // the under / no-BTTS bankers remain, and the legs lose.
  for (let i = 0; i < 8; i += 1) {
    rows.push(row({ id: 200 + i, day: 40, hs: 2, as: 1, homeId: `sr:competitor:${i}`, awayId: `sr:competitor:${100 + i}`, home: 'Nantes', away: 'Pau' }));
  }
  const matches = collectMatches({ events: rows, now: START + 50 * DAY });
  const result = runBacktest(matches, { fromIso: '2026-10-11', toIso: '2026-10-12', compare: false });
  assert.ok(result.legs.length >= 1);
  assert.equal(result.legs.every((leg) => ['under15', 'under25', 'under35', 'btts-no', 'draw', 'dc-1x', 'dc-x2'].includes(leg.market)), true);
  assert.equal(result.legs.every((leg) => leg.market === 'dc-1x' || leg.market === 'dc-x2' || leg.status === 'lost'), true);
  assert.equal(result.legs.some((leg) => leg.market === 'over15'), false);
});

test('League Stats beats blindly backing every home double chance on a one-sided league', () => {
  const rows = [];
  for (let i = 0; i < 50; i += 1) {
    rows.push(row({
      id: 10 + i,
      day: i,
      hs: 2,
      as: 1,
      homeId: `sr:competitor:${300 + (i % 8)}`,
      awayId: `sr:competitor:${400 + (i % 8)}`,
      home: 'Guingamp',
      away: 'Pau',
    }));
  }
  const matches = collectMatches({ events: rows, now: START + 60 * DAY });
  const result = runBacktest(matches, { fromIso: '2026-10-01', toIso: '2026-10-21' });
  assert.ok(result.leagueStats.decided > 0);
  assert.ok(result.leagueStats.rate + 1e-12 >= 0.8);
  assert.ok(result.leagueStats.rate + 1e-12 >= result.alwaysDc1x.rate);
  assert.match(formatReport(result), /League Stats:/);
});
