import assert from 'node:assert/strict';
import test from 'node:test';
import {
  NT_BLOCKED, NT_BOOST, NT_DCX2_STRICT, NT_PREFERRED, ntBlockedReason, ntBoost, ntDcx2StrictReason,
} from './ntRules.mjs';
import { pickStrategy, buildIndexes, extraPriceOf, nerdyUsableTip, nerdyComboPicks, ntLegRuleReason } from './extraStrategies.mjs';
import { setScoreModel } from './ntScore.mjs';

// Flat index: every scored market is expected at 0.82, so the 0.68 floor and the item-4 expected floor (0.80) both pass.
setScoreModel({ pm: { 'dc-x2': 0.82, 'dc-1x': 0.82, under35: 0.82, home: 0.82, over15: 0.82, over25: 0.82 }, band: {}, bro: {}, league: {}, leagueOnly: {} });

const NOW = Date.parse('2026-12-14T06:00:00.000Z');
const KICK_MS = Date.parse('2026-12-14T16:00:00.000Z');
const NAMES = ['Alpha', 'Bravo', 'Cedar', 'Delta', 'Ember', 'Falcon', 'Garnet', 'Harbor', 'Indigo', 'Juniper'];
function fixture(i, tournament, country, odds = {}, over = {}) {
  return {
    eventId: `sr:match:${7000 + i}`, home: `Club ${NAMES[i]}`, away: `Visitors ${NAMES[i]}`, homeId: `sr:competitor:${100 + i}`, awayId: `sr:competitor:${300 + i}`,
    tournament, country, kickoff: new Date(KICK_MS).toISOString(), kickMs: KICK_MS, hpos: 3, apos: 15, tableN: 18,
    odds: { home: 1.4, away: 3, 'dc-1x': 1.2, 'dc-x2': 1.25, 'dc-12': 1.18, 'over-15': 1.25, 'over-25': 1.4, 'under-35': 1.22, '1up-home': 1.22, '1up-away': 1.25, 'dc1up-1x': 1.22, 'dc1up-x2': 1.24, ...odds }, ...over,
  };
}
const tip = (market, confidence, league, extra = {}) => ({ market, tip: market, confidence, league, ...extra });
function formIndexes(board, kickMs = KICK_MS) {
  const ids = new Set();
  for (const row of board || []) {
    if (row?.homeId) ids.add(row.homeId);
    if (row?.awayId) ids.add(row.awayId);
  }
  const rows = [];
  let n = 0;
  for (const id of ids) {
    for (let i = 1; i <= 5; i += 1) {
      n += 1;
      rows.push({
        matchId: 80000 + n,
        eventId: `sr:match:${80000 + n}`,
        kickMs: kickMs - i * 86_400_000,
        ftHome: 2,
        ftAway: 0,
        homeId: id,
        awayId: `sr:competitor:${90000 + n}`,
        home: 'Form',
        away: 'Opp',
        tournament: 'Primeira Liga',
        country: 'Portugal',
      });
    }
  }
  return buildIndexes(rows);
}
const run = (id, board, tips) => pickStrategy(id, board, formIndexes(board), { now: NOW, requireOdds: true, priceOf: extraPriceOf, nerdy: { tips: new Map(tips) } });

test('item 1-3: the three exclusions match league AND country, nothing else', () => {
  assert.match(ntBlockedReason({ market: 'dc-x2', league: 'Premier League', country: 'England' }), /dc-x2 in England Premier League/);
  assert.equal(ntBlockedReason({ market: 'dc-x2', league: 'Premier League', country: 'Armenia' }), '');
  assert.equal(ntBlockedReason({ market: 'dc-x2', league: 'Premier League', country: '' }), '', 'unknown country never blocks');
  assert.equal(ntBlockedReason({ market: 'dc-1x', league: 'Premier League', country: 'England' }), '');
  assert.ok(ntBlockedReason({ market: 'dc-1x', league: 'Bundesliga', country: 'Germany' }));
  assert.equal(ntBlockedReason({ market: 'dc-1x', league: '2. Bundesliga', country: 'Germany' }), '', '2. Bundesliga is not the Bundesliga');
  assert.equal(ntBlockedReason({ market: 'dc-1x', league: 'Bundesliga', country: 'Austria' }), '');
  assert.ok(ntBlockedReason({ market: 'under35', league: 'Primera Federación', country: 'Spain' }));
  assert.equal(NT_BLOCKED.length, 3);
});

test('item 4: dc-x2 at 1.20-1.29 needs index 80%+ and confidence 8+; other prices and markets are untouched', () => {
  const ok = { market: 'dc-x2', price: 1.25, expected: 0.82, confidence: 8.5 };
  assert.equal(ntDcx2StrictReason(ok), '');
  assert.match(ntDcx2StrictReason({ ...ok, expected: 0.79 }), /index rate of 80%/);
  assert.match(ntDcx2StrictReason({ ...ok, confidence: 7.9 }), /confidence 8/);
  assert.ok(ntDcx2StrictReason({ ...ok, expected: undefined }));
  assert.equal(ntDcx2StrictReason({ ...ok, price: 1.3, expected: 0.7, confidence: 5 }), '', '1.30 and up follows the normal floor');
  assert.equal(ntDcx2StrictReason({ ...ok, price: 1.19, expected: 0.7, confidence: 5 }), '');
  assert.ok(ntDcx2StrictReason({ ...ok, price: 1.2, confidence: 5 }), '1.20 is inside the band');
  assert.equal(ntDcx2StrictReason({ ...ok, market: 'dc-1x', expected: 0.7, confidence: 5 }), '');
  assert.equal(NT_DCX2_STRICT.minExpected, 0.8);
});

test('item 5: preferred pairs get a modest boost, by league and country', () => {
  assert.equal(ntBoost({ market: 'dc-1x', league: '2. Bundesliga', country: 'Germany' }), NT_BOOST);
  assert.equal(ntBoost({ market: 'dc-1x', league: 'First Division', country: 'United Arab Emirates' }), NT_BOOST);
  assert.equal(ntBoost({ market: 'dc-1x', league: 'First Division', country: 'UAE' }), NT_BOOST);
  assert.equal(ntBoost({ market: 'dc-1x', league: 'First Division', country: 'Ireland' }), 0, 'ambiguous name, other country');
  assert.equal(ntBoost({ market: 'dc-1x', league: 'Division 1', country: 'Sweden' }), 0);
  assert.equal(ntBoost({ market: 'dc-x2', league: '2. Bundesliga', country: 'Germany' }), 0, 'market must match');
  assert.equal(ntBoost({ market: 'over15', league: 'Ligue 2', country: 'France' }), NT_BOOST);
  assert.ok(NT_BOOST > 0 && NT_BOOST <= 0.02, 'modest');
  assert.equal(NT_PREFERRED.length, 11);
});

test('S28: blocked legs are skipped with the reason; a preferred leg ranks above an equal one but never past a better score', () => {
  const board = [
    fixture(0, 'Premier League', 'England', {}, { hpos: 15, apos: 3 }),
    fixture(1, 'Bundesliga', 'Germany', { 'dc-1x': 1.3 }, { hpos: 3, apos: 15 }),
    fixture(2, 'Primera Federación', 'Spain', { 'under-35': 1.3 }),
    fixture(3, 'Premier League', 'Egypt', {}, { hpos: 15, apos: 3 }),
    fixture(4, '2. Bundesliga', 'Germany', { 'dc-1x': 1.3 }, { hpos: 3, apos: 15 }),
    fixture(5, 'Eredivisie', 'Netherlands', { 'dc-1x': 1.3 }, { hpos: 3, apos: 15 }),
  ];
  const tips = [
    [board[0].eventId, tip('dc-x2', 9, 'Premier League')],
    [board[1].eventId, tip('dc-1x', 9, 'Bundesliga')],
    [board[2].eventId, tip('under35', 9, 'Primera Federacion')],
    [board[3].eventId, tip('dc-x2', 9, 'Premier League')],
    [board[4].eventId, tip('dc-1x', 9, '2. Bundesliga')],
    [board[5].eventId, tip('dc-1x', 9, 'Eredivisie')],
  ];
  const out = run('nerdytips', board, tips);
  const ids = out.picks.map((pick) => pick.eventId);
  assert.deepEqual(ids, [board[4].eventId, board[3].eventId, board[5].eventId].sort((a, b) => ids.indexOf(a) - ids.indexOf(b)));
  assert.equal(ids[0], board[4].eventId, 'preferred 2. Bundesliga dc-1x ranks first on equal index rates');
  assert.equal(out.picks[0].score, 0.82 + NT_BOOST);
  assert.ok(!ids.includes(board[0].eventId) && !ids.includes(board[1].eventId) && !ids.includes(board[2].eventId));
  const why = Object.fromEntries(out.skipped.map((row) => [row.event.eventId, row.reason]));
  assert.match(why[board[0].eventId], /owner rule 14 Dec/);
  assert.match(why[board[1].eventId], /owner rule 14 Dec/);
  assert.match(why[board[2].eventId], /owner rule 14 Dec/);
});

test('S28: dc-x2 at 1.25 needs confidence 8+, the same tip at 1.35 only needs the normal floor', () => {
  const board = [fixture(0, 'La Liga', 'Spain', {}, { hpos: 15, apos: 3 }), fixture(1, 'La Liga', 'Spain', {}, { hpos: 15, apos: 3 }), fixture(2, 'La Liga', 'Spain', { 'dc-x2': 1.35 }, { hpos: 15, apos: 3 })];
  const tips = [[board[0].eventId, tip('dc-x2', 7.5, 'La Liga')], [board[1].eventId, tip('dc-x2', 8.2, 'La Liga')], [board[2].eventId, tip('dc-x2', 7.5, 'La Liga')]];
  const ids = run('nerdytips', board, tips).picks.map((pick) => pick.eventId);
  assert.deepEqual(ids.sort(), [board[1].eventId, board[2].eventId].sort());
});

test('item 4 low index: a dc-x2 1.25 with an index under 80% is skipped even at high confidence', () => {
  setScoreModel({ pm: { 'dc-x2': 0.74 }, band: {}, bro: {}, league: {}, leagueOnly: {} });
  try {
    const board = [fixture(0, 'La Liga', 'Spain')];
    assert.equal(run('nerdytips', board, [[board[0].eventId, tip('dc-x2', 9.5, 'La Liga')]]).picks.length, 0);
  } finally {
    setScoreModel({ pm: { 'dc-x2': 0.82, 'dc-1x': 0.82, under35: 0.82, home: 0.82, over15: 0.82, over25: 0.82 }, band: {}, bro: {}, league: {}, leagueOnly: {} });
  }
});

test('S31-S33 and nerdym-* desks: a ruled-out best tip falls to the next best tip, or the match stays out', () => {
  const event = fixture(0, 'Premier League', 'England');
  const priceOf = extraPriceOf;
  const best = tip('dc-x2', 9, 'Premier League', { cols: { goals: { market: 'over15', trust: 8, pick: 'Over 1.5' } } });
  const indexes = formIndexes([event]);
  const usable = nerdyUsableTip(event, best, priceOf, indexes);
  assert.equal(usable.market, 'over15');
  assert.equal(usable.nextBest, true);
  assert.equal(nerdyUsableTip(event, tip('dc-x2', 9, 'Premier League'), priceOf, indexes), null);
  const capped = run('nerdyasc', [event], [[event.eventId, tip('dc-x2', 9, 'Premier League')]]);
  assert.equal(capped.picks.length, 0);
  assert.match(capped.skipped[0].reason, /owner rule 14 Dec/);
  const nerdymDc = run('nerdym-dc', [event], [[event.eventId, best]]);
  assert.equal(nerdymDc.picks.length, 0, 'the dc desk gets no dc-x2 in the Premier League');
});

test('S34 combos: no blocked market in any combination', () => {
  const event = fixture(0, 'Bundesliga', 'Germany', { 'dc-1x': 1.3 }, { hpos: 3, apos: 15 });
  const cols = { goals: { market: 'under35', trust: 9, pick: 'Under 3.5' } };
  const blocked = nerdyComboPicks([event], formIndexes([event]), { now: NOW, priceOf: extraPriceOf, nerdy: { tips: new Map([[event.eventId, tip('dc-1x', 9, 'Bundesliga', { cols })]]) } });
  assert.ok(!blocked.picks.some((pick) => pick.market === 'dc-1x'));
  assert.ok(blocked.picks.some((pick) => pick.market === 'under35'), 'other markets in the same match are untouched');
});

test('standing rules still hold: DC 12 and the weaker side never come back through the new code path', () => {
  const event = fixture(0, 'Primeira Liga', 'Portugal', {}, { hpos: 15, apos: 3 });
  const indexes = formIndexes([event]);
  assert.equal(nerdyUsableTip(event, tip('dc-12', 9, 'Primeira Liga'), extraPriceOf, indexes), null);
  assert.equal(nerdyUsableTip(event, tip('dc-1x', 9, 'Primeira Liga'), extraPriceOf, indexes), null, 'dc-1x backs the lower-table home side');
  assert.equal(nerdyUsableTip(event, tip('dc-x2', 9, 'Primeira Liga'), extraPriceOf, indexes).market, 'dc-x2');
});

test('booked legs: ntLegRuleReason strips rule-violating legs (used by the one-shot re-book)', () => {
  assert.ok(ntLegRuleReason({ market: 'dc-x2', league: 'Premier League', country: 'England', confidence: 0.9, odds: 1.4 }));
  assert.equal(ntLegRuleReason({ market: 'dc-x2', league: 'Premier League', country: '', confidence: 0.9, odds: 1.4 }), '');
  assert.ok(ntLegRuleReason({ market: 'dc-x2', league: 'Division 1', country: 'Saudi Arabia', confidence: 0.73, odds: 1.23 }), 'confidence under 8 at 1.23');
  assert.equal(ntLegRuleReason({ market: 'dc-x2', league: 'Division 1', country: 'Saudi Arabia', confidence: 0.85, odds: 1.23 }), '');
  assert.equal(ntLegRuleReason({ market: 'dc-x2', league: 'Division 1', country: 'Saudi Arabia', confidence: 0.73, odds: 1.4 }), '');
  assert.equal(ntLegRuleReason({ market: 'home', league: 'Division 1', country: 'Saudi Arabia', confidence: 0.5, odds: 1.2 }), '');
});
