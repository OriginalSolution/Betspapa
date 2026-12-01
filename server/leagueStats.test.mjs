import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BANKER_MIN_SAMPLE,
  STATS_PART,
  STATS_STRATEGY,
  allLeagueBankers,
  assessMatch,
  bankersForLeague,
  collectMatches,
  freshStatsLegs,
  marketHit,
  packStatsParts,
  pickFixtures,
  rateOfMatches,
  reasonFor,
  statsLegKey,
  strongerByForm,
  teamForm,
} from './leagueStats.mjs';
import { hasDuplicateEvents } from './packSlips.mjs';

const DAY = 86_400_000;
const START = Date.parse('2026-09-01T15:00:00.000Z');

function match({ id, day, home = 'Home', away = 'Away', hs, as, htH = null, htA = null, tournament = 'Ligue 2', country = 'France', homeId, awayId }) {
  const kickMs = START + day * DAY;
  return {
    eventId: `sr:match:${id}`,
    matchId: id,
    kickoff: new Date(kickMs).toISOString(),
    kickMs,
    status: 'finished',
    home,
    away,
    homeId: homeId || `sr:competitor:${100 + (homeId === 0 ? 0 : (id % 20) + 1)}`,
    awayId: awayId || `sr:competitor:${200 + (id % 17) + 1}`,
    homeScore: hs,
    awayScore: as,
    ftHome: hs,
    ftAway: as,
    htHome: htH,
    htAway: htA,
    tournament,
    country,
  };
}

/** 36 finished Ligue 2 games: 32 over 1.5, 4 under, plus a DC-stronger pattern. */
function ligue2History() {
  const rows = [];
  const homeIds = Array.from({ length: 10 }, (_, i) => `sr:competitor:${300 + i}`);
  const awayIds = Array.from({ length: 10 }, (_, i) => `sr:competitor:${400 + i}`);
  // First 24 matches: 2-1 or 1-1, so over 1.5 always hits. Stronger (by form) often draws.
  for (let i = 0; i < 24; i += 1) {
    const homeId = homeIds[i % 10];
    const awayId = awayIds[(i + 3) % 10];
    // Alternate 2-1 (home win) and 1-1 (draw) so stronger often fails to win but rarely loses.
    const draw = i % 2 === 1;
    rows.push(match({
      id: 1000 + i,
      day: i,
      home: `H${i % 10}`,
      away: `A${(i + 3) % 10}`,
      hs: draw ? 1 : 2,
      as: 1,
      htH: 1,
      htA: 0,
      homeId,
      awayId,
    }));
  }
  // 12 more over 1.5 home wins for the later-form sides, to reach 36.
  for (let i = 24; i < 36; i += 1) {
    rows.push(match({
      id: 1000 + i,
      day: i,
      home: `H${i % 10}`,
      away: `A${(i + 1) % 10}`,
      hs: 2,
      as: 0,
      htH: 1,
      htA: 0,
      homeId: homeIds[i % 10],
      awayId: awayIds[(i + 1) % 10],
    }));
  }
  return collectMatches({ events: rows, now: START + 80 * DAY });
}

test('League Stats uses the next free codes slot', () => {
  assert.equal(STATS_STRATEGY, 'leaguestats');
  assert.equal(STATS_PART, 50);
});

test('market hits use the full-time and half-time score', () => {
  const row = { ftHome: 2, ftAway: 1, htHome: 1, htAway: 0 };
  assert.equal(marketHit('over15', row), true);
  assert.equal(marketHit('over25', row), true);
  assert.equal(marketHit('over35', row), false);
  assert.equal(marketHit('btts', row), true);
  assert.equal(marketHit('dc-1x', row), true);
  assert.equal(marketHit('dc-x2', row), false);
  assert.equal(marketHit('home', row), true);
  assert.equal(marketHit('sh-over05', row), true);
  assert.equal(marketHit('fh-over05', row), true);
  assert.equal(marketHit('dnb-home', { ftHome: 1, ftAway: 1 }), null);
  assert.equal(marketHit('sh-over05', { ftHome: 2, ftAway: 1 }), null);
});

test('a league banker needs 30 matches and an 80% hit rate', () => {
  const history = ligue2History();
  const cut = START + 40 * DAY;
  const over = rateOfMatches(history.filter((row) => row.kickMs < cut), 'over15');
  assert.ok(over.sample >= BANKER_MIN_SAMPLE);
  assert.ok(over.rate >= 0.8);
  const pack = bankersForLeague(history, cut);
  assert.ok(pack.bankers.some((row) => row.id === 'over15' && row.sample >= 30 && row.rate >= 0.8));
});

test('favourite-fails-to-win but rarely loses becomes DC to the stronger side', () => {
  // Build a league where the side with better form often draws: DC lands, wins do not.
  const rows = [];
  const strong = 'sr:competitor:1';
  const weak = 'sr:competitor:2';
  const other = (i) => `sr:competitor:${10 + i}`;
  // Give both sides a form sample before they meet: Strong wins, Weak loses.
  for (let i = 0; i < 5; i += 1) {
    rows.push(match({ id: 1 + i, day: i, hs: 2, as: 0, homeId: strong, awayId: other(i), home: 'Strong', away: `O${i}` }));
    rows.push(match({ id: 100 + i, day: i, hs: 0, as: 2, homeId: weak, awayId: other(i + 5), home: 'Weak', away: `P${i}` }));
  }
  // Then 32 games Strong vs Weak: 10 wins, 20 draws, 2 losses — win rate ~31%, DC 30/32.
  for (let i = 0; i < 32; i += 1) {
    const hs = i < 10 ? 2 : i < 30 ? 1 : 0;
    const as = i < 10 ? 0 : i < 30 ? 1 : 1;
    rows.push(match({
      id: 20 + i,
      day: 10 + i,
      hs,
      as,
      homeId: strong,
      awayId: weak,
      home: 'Strong',
      away: 'Weak',
    }));
  }
  const history = collectMatches({ events: rows, now: START + 80 * DAY });
  const pack = bankersForLeague(history, START + 80 * DAY);
  const dc = pack.bankers.find((row) => row.id === 'dc-stronger');
  assert.ok(dc, 'expected a DC-to-stronger banker');
  assert.ok(dc.rate >= 0.8);
  assert.ok(dc.sample >= 30);
  assert.ok(dc.winRate <= 0.7);
  assert.equal(dc.pattern, 'stronger-fails-to-win');
});

test('league rates ignore matches on or after the cut-off (no lookahead)', () => {
  const early = [];
  for (let i = 0; i < 30; i += 1) {
    early.push(match({ id: 50 + i, day: i, hs: 0, as: 0, homeId: `sr:competitor:${i}`, awayId: `sr:competitor:${100 + i}` }));
  }
  // After the cut, a long over-1.5 run would make Over 1.5 a banker only once those games are in the past.
  const late = [];
  for (let i = 0; i < 200; i += 1) {
    late.push(match({ id: 200 + i, day: 40 + i, hs: 2, as: 1, homeId: `sr:competitor:${i}`, awayId: `sr:competitor:${100 + (i % 80)}` }));
  }
  const history = collectMatches({ events: [...early, ...late], now: START + 300 * DAY });
  const cut = START + 35 * DAY;
  const pack = bankersForLeague(history, cut);
  assert.equal(pack.bankers.some((row) => row.id === 'over15'), false);
  const under = pack.bankers.find((row) => row.id === 'under15' || row.id === 'under25' || row.id === 'btts-no');
  assert.ok(under, '0-0 history should produce an under / BTTS-no banker');
  const later = bankersForLeague(history, START + 280 * DAY);
  assert.ok(later.bankers.some((row) => row.id === 'over15'));
});

test('form uses only earlier games when naming the stronger side', () => {
  const a = 'sr:competitor:7';
  const b = 'sr:competitor:8';
  const rows = [
    match({ id: 1, day: 0, hs: 3, as: 0, homeId: a, awayId: b }),
    match({ id: 2, day: 1, hs: 2, as: 0, homeId: a, awayId: b }),
    match({ id: 3, day: 2, hs: 2, as: 0, homeId: a, awayId: b }),
    match({ id: 4, day: 3, hs: 0, as: 4, homeId: a, awayId: b }),
  ];
  const history = collectMatches({ events: rows, now: START + 10 * DAY });
  assert.equal(strongerByForm(history, a, b, START + 3 * DAY), 'home');
  const afterUpset = strongerByForm(history, a, b, START + 4 * DAY);
  // Three prior wins still outweigh one loss for team A going into a later game? 
  // After day 3 (the 0-4), A has 9 pts from first 3 and 0 from the last, last 6 includes all 4: 9 pts vs B's 3.
  assert.equal(afterUpset, 'home');
  const form = teamForm(history, a, { beforeMs: START + 3 * DAY });
  assert.equal(form.played, 3);
  assert.equal(form.points, 9);
});

test('a fixture is booked on the league banker the teams fit, with a priced reason', () => {
  const history = ligue2History();
  const cut = START + 40 * DAY;
  const pack = bankersForLeague(history, cut);
  const over = pack.bankers.find((row) => row.id === 'over15');
  assert.ok(over);
  const event = {
    eventId: 'sr:match:9001',
    home: 'Guingamp',
    away: 'Pau',
    homeId: 'sr:competitor:300',
    awayId: 'sr:competitor:400',
    tournament: 'Ligue 2',
    country: 'France',
    kickoff: new Date(cut + DAY).toISOString(),
    hpos: 6,
    apos: 14,
    tableN: 18,
    odds: { 'over-15': 1.28 },
  };
  const picked = assessMatch(event, history, pack.bankers, cut + DAY);
  assert.ok(picked);
  assert.equal(picked.market, 'over15');
  assert.equal(picked.odds, 1.28);
  assert.match(picked.reason, /Ligue 2: Over 1\.5 goals hits \d+%/);
  assert.ok(picked.confidence > 0.7);
});

test('DC to the stronger side is chosen when that is the league pattern and the side fits', () => {
  const strong = 'sr:competitor:1';
  const weak = 'sr:competitor:2';
  const other = (i) => `sr:competitor:${10 + i}`;
  const rows = [];
  for (let i = 0; i < 6; i += 1) {
    rows.push(match({ id: 1 + i, day: i, hs: 2, as: 0, homeId: strong, awayId: other(i), home: 'Strong', away: `O${i}` }));
    rows.push(match({ id: 100 + i, day: i, hs: 0, as: 2, homeId: weak, awayId: other(i + 8), home: 'Weak', away: `P${i}` }));
  }
  for (let i = 0; i < 32; i += 1) {
    const draw = i % 2 === 1;
    rows.push(match({
      id: 20 + i,
      day: 10 + i,
      hs: draw ? 1 : 2,
      as: draw ? 1 : 0,
      homeId: strong,
      awayId: weak,
      home: 'Strong',
      away: 'Weak',
    }));
  }
  const history = collectMatches({ events: rows, now: START + 80 * DAY });
  const pack = bankersForLeague(history, START + 50 * DAY);
  assert.ok(pack.bankers.some((row) => row.id === 'dc-stronger'), 'league should have a DC-to-stronger banker');
  const event = {
    eventId: 'sr:match:9002',
    home: 'Strong',
    away: 'Weak',
    homeId: strong,
    awayId: weak,
    tournament: 'Ligue 2',
    country: 'France',
    kickoff: new Date(START + 51 * DAY).toISOString(),
    hpos: 2,
    apos: 12,
    tableN: 18,
    odds: { 'dc-1x': 1.18 },
  };
  const picked = assessMatch(event, history, pack.bankers, START + 51 * DAY);
  assert.ok(picked);
  assert.equal(picked.market, 'dc-1x');
  assert.match(picked.reason, /Ligue 2: DC 1X hits \d+% when stronger at home/);
});

test('top-5 v top-5 and bottom-3 v bottom-3 are left off, cups without a table are kept', () => {
  const history = ligue2History();
  const cut = START + 40 * DAY;
  const kick = new Date(cut + DAY).toISOString();
  const board = [
    { eventId: 'sr:match:1', home: 'A', away: 'B', homeId: 'sr:competitor:300', awayId: 'sr:competitor:400', tournament: 'Ligue 2', country: 'France', kickoff: kick, hpos: 2, apos: 4, tableN: 18, odds: { 'over-15': 1.2 } },
    { eventId: 'sr:match:2', home: 'C', away: 'D', homeId: 'sr:competitor:301', awayId: 'sr:competitor:401', tournament: 'Ligue 2', country: 'France', kickoff: kick, hpos: 16, apos: 18, tableN: 18, odds: { 'over-15': 1.2 } },
    { eventId: 'sr:match:3', home: 'E', away: 'F', homeId: 'sr:competitor:302', awayId: 'sr:competitor:402', tournament: 'Ligue 2', country: 'France', kickoff: kick, hpos: 6, apos: 14, tableN: 18, odds: { 'over-15': 1.2 } },
    { eventId: 'sr:match:4', home: 'G', away: 'H', homeId: 'sr:competitor:303', awayId: 'sr:competitor:403', tournament: 'FA Cup', country: 'England', kickoff: kick, odds: { 'over-15': 1.2 } },
  ];
  // Give FA Cup its own 30 over-1.5 games so it can be booked.
  const cup = [];
  for (let i = 0; i < 32; i += 1) {
    cup.push(match({ id: 5000 + i, day: i, hs: 2, as: 1, tournament: 'FA Cup', country: 'England', homeId: `sr:competitor:${500 + i}`, awayId: `sr:competitor:${600 + i}` }));
  }
  const matches = collectMatches({ events: [...history.map((row) => ({ ...row, homeScore: row.ftHome, awayScore: row.ftAway, status: 'finished' })), ...cup], now: cut + 2 * DAY });
  // collectMatches already has history as match rows; merge explicitly
  const all = collectMatches({
    events: [
      ...ligue2History().map((row) => ({ ...row, homeScore: row.ftHome, awayScore: row.ftAway, status: 'finished', kickoff: new Date(row.kickMs).toISOString() })),
      ...cup,
    ],
    now: cut + 2 * DAY,
  });
  const { picks, dropped } = pickFixtures(board, all, { now: cut, requireOdds: true });
  assert.equal(dropped.length, 2);
  assert.ok(picks.some((row) => row.eventId === 'sr:match:3'));
  assert.ok(picks.some((row) => row.eventId === 'sr:match:4'), 'a cup with no table is kept');
  assert.equal(picks.some((row) => row.eventId === 'sr:match:1'), false);
  assert.equal(picks.some((row) => row.eventId === 'sr:match:2'), false);
});


test('a team that does not fit the league banker is left off', () => {
  const rows = [];
  for (let i = 0; i < 32; i += 1) {
    rows.push(match({ id: 10 + i, day: i, hs: 2, as: 1, homeId: `sr:competitor:${10 + (i % 8)}`, awayId: `sr:competitor:${50 + (i % 8)}` }));
  }
  // This home side has six 0-0 home games, so it does not fit Over 1.5.
  const dry = 'sr:competitor:900';
  for (let i = 0; i < 6; i += 1) {
    rows.push(match({ id: 80 + i, day: i, hs: 0, as: 0, homeId: dry, awayId: `sr:competitor:${70 + i}`, tournament: 'Ligue 2', country: 'France' }));
  }
  const history = collectMatches({ events: rows, now: START + 40 * DAY });
  const cut = START + 40 * DAY;
  const { picks } = pickFixtures([
    {
      eventId: 'sr:match:777',
      home: 'Dry',
      away: 'Open',
      homeId: dry,
      awayId: 'sr:competitor:50',
      tournament: 'Ligue 2',
      country: 'France',
      kickoff: new Date(cut + DAY).toISOString(),
      hpos: 8,
      apos: 14,
      tableN: 18,
      odds: { 'over-15': 1.25, 'under-15': 3.1, 'btts-no': 1.4 },
    },
  ], history, { now: cut });
  assert.equal(picks.some((row) => row.eventId === 'sr:match:777' && row.market === 'over15'), false);
});

test('youth and reserve matches are not booked', () => {
  const history = ligue2History();
  const cut = START + 40 * DAY;
  const kick = new Date(cut + DAY).toISOString();
  const { picks } = pickFixtures([
    { eventId: 'sr:match:8', home: 'Arsenal U21', away: 'Chelsea U21', homeId: 'sr:competitor:300', awayId: 'sr:competitor:400', tournament: 'Premier League 2', country: 'England', kickoff: kick, odds: { 'over-15': 1.2 } },
  ], history, { now: cut });
  assert.equal(picks.length, 0);
});

test('a selection without a SportyBet price is skipped, and slips stay clean', () => {
  const history = ligue2History();
  const cut = START + 40 * DAY;
  const kick = new Date(cut + DAY).toISOString();
  const events = [];
  for (let i = 0; i < 28; i += 1) {
    events.push({
      eventId: `sr:match:${8000 + i}`,
      home: `Home ${i}`,
      away: `Away ${i}`,
      homeId: `sr:competitor:${300 + (i % 10)}`,
      awayId: `sr:competitor:${400 + (i % 10)}`,
      tournament: 'Ligue 2',
      country: 'France',
      kickoff: kick,
      hpos: 6,
      apos: 14,
      tableN: 18,
      odds: i === 0 ? {} : { 'over-15': 1.2 + i / 100 },
    });
  }
  const { picks } = pickFixtures(events, history, { now: cut, requireOdds: true });
  assert.equal(picks.some((row) => row.eventId === 'sr:match:8000'), false);
  assert.ok(picks.length >= 25);
  const parts = packStatsParts(picks);
  assert.equal(parts[0].length, Math.min(STATS_PART, picks.length));
  if (picks.length > STATS_PART) assert.ok(parts[1].length >= 1);
  assert.equal(parts.some((group) => hasDuplicateEvents(group)), false);
  const leftover = freshStatsLegs(picks, [statsLegKey(picks[0])]);
  assert.equal(leftover.length, picks.length - 1);
});

test('allLeagueBankers is keyed per competition', () => {
  const a = [];
  const b = [];
  for (let i = 0; i < 32; i += 1) {
    a.push(match({ id: 10 + i, day: i, hs: 2, as: 1, tournament: 'Ligue 2', country: 'France', homeId: `sr:competitor:${i}`, awayId: `sr:competitor:${50 + i}` }));
    b.push(match({ id: 100 + i, day: i, hs: 0, as: 0, tournament: 'Eliteserien', country: 'Norway', homeId: `sr:competitor:${200 + i}`, awayId: `sr:competitor:${300 + i}` }));
  }
  const map = allLeagueBankers(collectMatches({ events: [...a, ...b], now: START + 40 * DAY }), START + 40 * DAY);
  const ligue = [...map.entries()].find(([key]) => key.includes('ligue 2'));
  const elite = [...map.entries()].find(([key]) => key.includes('eliteserien'));
  assert.ok(ligue[1].bankers.some((row) => row.id === 'over15'));
  assert.ok(elite[1].bankers.some((row) => row.id === 'under15' || row.id === 'btts-no' || row.id === 'under25'));
});

test('reason text names the league, the market, and the hit rate', () => {
  const text = reasonFor({
    league: 'Ligue 2',
    banker: { id: 'dc-stronger', rate: 0.86, sample: 44, hits: 38, pattern: 'stronger-fails-to-win', winRate: 0.52, kind: 'pattern' },
    market: 'dc-1x',
    stronger: { side: 'home', how: 'table' },
  });
  assert.equal(text, 'Ligue 2: DC 1X hits 86% when stronger at home, and the stronger side wins only 52%.');
});

test('a price under 1.18 is not booked even when it is a league banker', () => {
  const history = ligue2History();
  const cut = START + 40 * DAY;
  const pack = bankersForLeague(history, cut);
  const event = {
    eventId: 'sr:match:9003',
    home: 'Guingamp',
    away: 'Pau',
    homeId: 'sr:competitor:300',
    awayId: 'sr:competitor:400',
    tournament: 'Ligue 2',
    country: 'France',
    kickoff: new Date(cut + DAY).toISOString(),
    hpos: 6,
    apos: 14,
    tableN: 18,
    odds: { 'over-05': 1.05, 'over-15': 1.10 },
  };
  const picked = assessMatch(event, history, pack.bankers, cut + DAY);
  assert.equal(picked, null);
});
