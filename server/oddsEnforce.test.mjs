import assert from 'node:assert/strict';
import test from 'node:test';
import { pickSure } from './sureStrategies.mjs';
import { buildIndexes } from './extraStrategies.mjs';
import { ruleDrop, parsePool, bookLeg } from './ultimate.mjs';
import { venueGoalsDecision } from './venueGoals.mjs';
import { priceAllowed, priceInRange } from './oddsRange.mjs';
import { priceStillOk, unstartedLegOutsideBand } from './bankerRules.mjs';
import { ntBlockedReason } from './ntRules.mjs';
import { ntLegRuleReason, pickStrategy, extraPriceOf } from './extraStrategies.mjs';
import { applyStandingRule, knownStandingBreach } from './standingsFilter.mjs';
import { collectSourceLegs } from './masterSlips.mjs';
import { agreeFixture } from './bothAgree.mjs';
import { quoteAgreeCard } from './agreeMarkets.mjs';
import { setScoreModel } from './ntScore.mjs';

const DAY = '2026-12-20';
const KICK = Date.parse(`${DAY}T18:00:00Z`);
const NOW = Date.parse(`${DAY}T10:00:00Z`);

function history(teamId, rows) {
  return rows.map(([gf, ga], index) => ({
    matchId: Number(`${teamId}${index}`),
    homeId: `sr:competitor:${teamId}`,
    awayId: `sr:competitor:${9000 + index}`,
    ftHome: gf,
    ftAway: ga,
    kickMs: KICK - (rows.length - index) * 7 * 86400000,
    country: 'Testland',
    tournament: 'Test League',
  }));
}

const scoring = Array.from({ length: 10 }, (_, i) => [i < 9 ? 2 : 0, 1]);
const leaky = Array.from({ length: 10 }, (_, i) => [1, i < 9 ? 2 : 0]);
const indexes = buildIndexes([...history(1, scoring), ...history(2, leaky), ...history(3, scoring), ...history(4, leaky)]);

function sureFixture(id, home, away, odds, extra = {}) {
  return {
    eventId: `sr:match:${id}`,
    home: `Club ${home}`,
    away: `Club ${away}`,
    homeId: `sr:competitor:${home}`,
    awayId: `sr:competitor:${away}`,
    country: 'Testland',
    tournament: 'Test League',
    kickoff: new Date(KICK).toISOString(),
    kickMs: KICK,
    odds,
    hpos: 6,
    apos: 12,
    tableN: 18,
    tableSource: 'live',
    ...extra,
  };
}

test('free:true no longer bypasses the published odds table', () => {
  const free = { free: true, freeCap: 1.45, market: 'away-score' };
  assert.equal(priceInRange('away-score', 1.39, free), false);
  assert.equal(priceAllowed('away-score', 1.39, { leg: free }), false);
  assert.equal(priceAllowed('over15', 1.33, { leg: { free: true, freeCap: 1.45 } }), false);
  assert.equal(priceAllowed('btts-no', 1.67, { leg: { free: true, freeCap: 1.5 } }), false);
  assert.equal(priceStillOk('sure80', { market: 'away-score', odds: 1.39, free: true, freeCap: 1.45 }), false);
  assert.equal(priceStillOk('ultimate', { market: 'over15', odds: 1.33, free: true, freeCap: 1.5 }), false);
  assert.equal(priceStillOk('outsidebox', { odds: 1.51 }), false);
  assert.equal(priceStillOk('outsidebox', { odds: 1.5 }), true);
});

test('S35/S36 reject away-score at 1.39 and over15 at 1.33', () => {
  const board = [
    sureFixture(11, 1, 2, { 'away-over-05': 1.39, 'over-15': 1.33, 'home-over-05': 1.25 }),
    sureFixture(12, 3, 4, { 'away-over-05': 1.24, 'over-15': 1.24, 'home-over-05': 1.24 }),
    sureFixture(13, 5, 6, { 'away-over-05': 1.25, 'over-15': 1.25, 'home-over-05': 1.25 }),
  ];
  const prices = new Map();
  const out = pickSure(board[0], { indexes, prices, busy: false, now: NOW });
  if (out.leg) {
    assert.notEqual(out.leg.market, 'away-score');
    assert.notEqual(out.leg.odds, 1.39);
    assert.ok(out.leg.odds <= 1.3 + 1e-9 || out.leg.market !== 'over15');
  }
  const awayOnly = pickSure(
    sureFixture(21, 2, 1, { 'away-over-05': 1.39 }, { hpos: 12, apos: 6 }),
    { indexes, prices: new Map(), busy: false, now: NOW },
  );
  assert.equal(awayOnly.leg, undefined);
  const over = pickSure(
    sureFixture(22, 1, 2, { 'over-15': 1.33 }),
    { indexes, prices: new Map(), busy: false, now: NOW },
  );
  assert.equal(over.leg, undefined);
});

test('Ultimate rejects out-of-range published prices inside 1.20-1.45', () => {
  const parsed = parsePool({
    meta: { date: DAY },
    legs: [{
      event_id: 'sr:match:50000001',
      home: 'Homeside FC',
      away: 'Awayside FC',
      league: 'Test League',
      ko_utc: `${DAY}T15:00:00Z`,
      market_id: '20',
      specifier: '0.5',
      outcome_id: '12',
      label: 'Away over 0.5',
      odds: 1.39,
      comparables: true,
    }],
  });
  assert.match(ruleDrop(parsed.legs[0], { now: NOW }), /published odds table|outside/);
  const over = parsePool({
    meta: { date: DAY },
    legs: [{
      event_id: 'sr:match:50000002',
      home: 'Homeside FC',
      away: 'Awayside FC',
      league: 'Test League',
      ko_utc: `${DAY}T15:00:00Z`,
      market_id: '18',
      specifier: 'total=1.5',
      outcome_id: '12',
      label: 'Over 1.5',
      odds: 1.33,
      comparables: true,
    }],
  });
  assert.match(ruleDrop(over.legs[0], { now: NOW }), /published odds table/);
  const kept = bookLeg({ ...over.legs[0], odds: 1.28, market: 'over15', match: 'A vs B', kickMs: KICK, kickoff: new Date(KICK).toISOString() });
  assert.equal(kept.free, undefined);
});

test('Venue Goals rejects over15 at 1.33 and keeps over15 at 1.28', () => {
  const event = {
    eventId: 'sr:match:7',
    home: 'Home FC',
    away: 'Away FC',
    tournament: 'Test League',
    country: 'Testland',
    hpos: 8,
    apos: 14,
    tableN: 18,
  };
  const profile = {
    avgGp: 10,
    gpm: 3.2,
    homeGpm: 1.5,
    awayGpm: 1.2,
    home: { gp: 10, venue: 5, gf: 2.2, ga: 1.4, l5: 3.4, all: { n: 10, u35: 0.2, o15: 0.95, u25: 0.1, o25: 0.72 }, ven: { n: 10, u35: 0.2, o15: 0.95, u25: 0.1, o25: 0.72 } },
    away: { gp: 10, venue: 5, gf: 1.6, ga: 1.8, l5: 3.2, all: { n: 10, u35: 0.2, o15: 0.91, u25: 0.1, o25: 0.65 }, ven: { n: 10, u35: 0.2, o15: 0.91, u25: 0.1, o25: 0.65 } },
  };
  assert.equal(venueGoalsDecision(event, profile, (market) => (market === 'over15' ? 1.33 : 0)).ok, false);
  const kept = venueGoalsDecision(event, profile, (market) => (market === 'over15' ? 1.28 : 0));
  assert.equal(kept.ok, true);
  assert.equal(kept.market, 'over15');
  assert.equal(kept.free, undefined);
});

test('NerdyTips and Master reject btts-no at 1.67 and out-of-range pool legs', () => {
  assert.equal(priceAllowed('btts-no', 1.67), false);
  const now = Date.UTC(2026, 11, 20, 8, 0);
  const pool = collectSourceLegs([{
    readOk: true,
    strategy: 'nerdytips',
    code: 'NTCODE',
    legs: [
      { eventId: 'sr:match:1', market: 'btts-no', odds: 1.67, kickMs: Date.UTC(2026, 11, 20, 15, 0), open: true, home: 'A', away: 'B', league: 'League One', country: 'England', hpos: 8, apos: 12, tableN: 20, tableSource: 'live' },
      { eventId: 'sr:match:2', market: 'over15', odds: 1.25, kickMs: Date.UTC(2026, 11, 20, 16, 0), open: true, home: 'C', away: 'D', league: 'League One', country: 'England', hpos: 8, apos: 12, tableN: 20, tableSource: 'live' },
    ],
  }], { day: '2026-12-20', now });
  assert.deepEqual(pool.map((leg) => leg.eventId), ['sr:match:2']);
});

test('Both-Agree never quotes over15 at 1.08, BTTS at 1.54, or 1H over 0.5 at 1.40', () => {
  assert.equal(quoteAgreeCard({ id: 'over15', label: 'Over 1.5' }, [], { 'over-15': 1.08 }), null);
  assert.equal(quoteAgreeCard({ id: 'btts', label: 'GG' }, [], { 'btts-yes': 1.54 }), null);
  assert.equal(quoteAgreeCard({ id: '1h05', label: '1st half over 0.5' }, [], { 'fh-over-05': 1.4 }), null);
  const home = { name: 'Home', n: 10, markets: [{ id: 'over15', label: 'Over 1.5', hit: 10, n: 10 }] };
  const away = { name: 'Away', n: 10, markets: [{ id: 'over15', label: 'Over 1.5', hit: 10, n: 10 }] };
  const row = agreeFixture({
    eventId: 'sr:match:9',
    home: 'Home',
    away: 'Away',
    homeId: 'sr:competitor:9',
    awayId: 'sr:competitor:8',
    kickoff: `${DAY}T18:00:00.000Z`,
    tournament: 'League One',
    odds: { 'over-15': 1.08, 'btts-yes': 1.54, 'fh-over-05': 1.4 },
  }, home, away);
  assert.equal(row.quote, null);
});

test('Primera División RFEF Under 3.5 in Spain is blocked at selection and on recheck', () => {
  setScoreModel({ pm: { under35: 0.82, home: 0.82 }, band: {}, bro: {}, league: {}, leagueOnly: {} });
  assert.match(ntBlockedReason({ market: 'under35', league: 'Primera División RFEF - Group 1', country: 'Spain' }), /under35 in Spain Primera Federacion/);
  assert.match(ntBlockedReason({ market: 'under35', league: 'Primera RFEF', country: 'Spain' }), /Primera Federacion/);
  assert.match(ntLegRuleReason({
    market: 'under35',
    league: 'Primera División RFEF - Group 1',
    country: 'Spain',
    confidence: 0.9,
    odds: 1.22,
  }), /Primera Federacion/);
  const board = [{
    eventId: 'sr:match:8001',
    home: 'Club Alpha',
    away: 'Visitors Alpha',
    homeId: 'sr:competitor:101',
    awayId: 'sr:competitor:301',
    tournament: 'Primera Federacion',
    country: 'Spain',
    kickoff: new Date(KICK).toISOString(),
    kickMs: KICK,
    hpos: 8,
    apos: 12,
    tableN: 20,
    odds: { 'under-35': 1.22, '1up-home': 1.22 },
  }];
  const tips = new Map([[board[0].eventId, { market: 'under35', tip: 'under35', confidence: 9, league: 'Primera División RFEF - Group 1' }]]);
  const out = pickStrategy('nerdytips', board, buildIndexes([]), { now: NOW, requireOdds: true, priceOf: extraPriceOf, nerdy: { tips } });
  assert.equal(out.picks.length, 0);
  assert.match(out.skipped[0].reason, /Primera Federacion|owner rule 14 Dec/);
});

test('side markets with a missing league table are dropped', () => {
  for (const market of ['dnb-home', 'dnb-away', 'dc-1x', 'dc-x2', 'home-score', 'away-score', 'home-over15', 'away-over15']) {
    const reason = knownStandingBreach({
      eventId: 'sr:match:3',
      market,
      home: 'Home',
      away: 'Away',
      league: 'League One',
      country: 'England',
    });
    assert.ok(reason, market);
  }
  const ruled = applyStandingRule([
    { eventId: 'sr:match:4', market: 'dnb-home', odds: 1.22, home: 'Home', away: 'Away', league: 'League One' },
    { eventId: 'sr:match:5', market: 'home-score', odds: 1.22, home: 'Home', away: 'Away', league: 'League One', hpos: 4, apos: 12, tableN: 20, tableSource: 'live' },
    { eventId: 'sr:match:6', market: 'away-score', odds: 1.22, home: 'Home', away: 'Away', league: 'League One', hpos: 4, apos: 12, tableN: 20, tableSource: 'live' },
  ]);
  assert.deepEqual(ruled.events.map((leg) => leg.market), ['home-score']);
});

test('an unstarted Sure or NerdyTips leg that drifted out of range is outside the band', () => {
  const kickoff = new Date(Date.now() + 3600000).toISOString();
  assert.equal(unstartedLegOutsideBand(
    { market: 'away-score', odds: 1.25, kickoff, open: true, free: true, freeCap: 1.45 },
    { strategy: 'sure80', eventOdds: { 'away-score': 1.39 }, now: Date.now() },
  ), true);
  assert.equal(unstartedLegOutsideBand(
    { market: 'over15', odds: 1.25, kickoff, open: true, free: true, freeCap: 1.5 },
    { strategy: 'nerdytips', eventOdds: { over15: 1.33 }, now: Date.now() },
  ), true);
  assert.ok(ntLegRuleReason({
    market: 'under35',
    league: 'Primera División RFEF - Group 2',
    country: 'Spain',
    odds: 1.22,
    confidence: 0.9,
    kickMs: Date.now() + 3600000,
  }));
});
