import assert from 'node:assert/strict';
import test from 'node:test';
import { gradeBanker } from './bankerGrade.mjs';
import { gradeRecorded } from './results.mjs';
import { lostTooMany, oneUpPriceOk } from './oneUp.mjs';
import { pickStrategy, buildIndexes, extraPriceOf } from './extraStrategies.mjs';
import { rulesFor, STRATEGIES } from './bankerConfig.mjs';

const goal = (home, away) => ({ type: 'goal', result: { home, away } });

test('1UP win pays on a full-time win and on a lead that is given back', () => {
  const ft = { home: 2, away: 1 };
  assert.equal(gradeBanker('1up-home', ft, [goal(1, 0), goal(2, 0), goal(2, 1)]), 'won');
  assert.equal(gradeBanker('1up-away', ft, [goal(1, 0), goal(2, 0), goal(2, 1)]), 'lost');
  assert.equal(gradeBanker('1up-away', ft, [goal(0, 1), goal(1, 1), goal(2, 1)]), 'won');
  assert.equal(gradeBanker('1up-home', { home: 1, away: 1 }, [goal(1, 0), goal(1, 1)]), 'won');
  assert.equal(gradeRecorded({ market: '1up-away', banker: false }, ft, null, null), 'open');
});

test('double chance 1UP pays early only for the named side, else on the full-time result', () => {
  const homeWin = { home: 2, away: 1 };
  const led = [goal(0, 1), goal(1, 1), goal(2, 1)];
  const never = [goal(1, 0), goal(2, 0), goal(2, 1)];
  assert.equal(gradeBanker('dc1up-x2', homeWin, led), 'won');
  assert.equal(gradeBanker('dc1up-x2', homeWin, never), 'lost');
  assert.equal(gradeBanker('dc1up-x2', homeWin, null), 'open');
  assert.equal(gradeBanker('dc1up-1x', homeWin, never), 'won');
  assert.equal(gradeBanker('dc1up-x2', { home: 1, away: 1 }, []), 'won');
  assert.equal(gradeBanker('dc1up-x2', { home: 0, away: 1 }, [goal(0, 1)]), 'won');
});

test('1UP prices under 1.31, and double chance also stays inside 1.20–1.30', () => {
  assert.equal(oneUpPriceOk('1up-home', 1.18), true);
  assert.equal(oneUpPriceOk('1up-home', 1.3), true);
  assert.equal(oneUpPriceOk('1up-away', 1.31), false);
  assert.equal(oneUpPriceOk('1up-home', 1.17), false);
  assert.equal(oneUpPriceOk('dc1up-x2', 1.3), true);
  assert.equal(oneUpPriceOk('dc1up-1x', 1.305), false);
  assert.equal(oneUpPriceOk('dc1up-x2', 1.19), false);
});

function formWins(teamId, kickMs, startId) {
  return [1, 2, 3, 4, 5].map((n) => ({
    matchId: startId + n,
    eventId: `sr:match:${startId + n}`,
    kickMs: kickMs - n * 86_400_000,
    ftHome: 2,
    ftAway: 0,
    homeId: teamId,
    awayId: `sr:competitor:${startId + 50 + n}`,
    home: 'Form',
    away: 'Opp',
    tournament: 'Ligue 2',
    country: 'Tunisia',
  }));
}

test('S53 drops a 1UP leg when last-5 form cannot be verified', () => {
  assert.equal(lostTooMany([], 'sr:competitor:1', Date.parse('2026-12-16T15:00:00.000Z'), 'sr:match:42').drop, true);
  assert.equal(lostTooMany([], '', Date.parse('2026-12-16T15:00:00.000Z'), 'sr:match:42').drop, true);
  const event = {
    eventId: 'sr:match:42', home: 'CO Medenine', away: 'Stade Gabesien', homeId: 'sr:competitor:1', awayId: 'sr:competitor:2',
    tournament: 'Ligue 2', country: 'Tunisia', kickoff: '2026-12-16T15:00:00.000Z', kickMs: Date.parse('2026-12-16T15:00:00.000Z'),
    hpos: 14, apos: 3, tableN: 16, tableSource: 'live',
    odds: { '1up-home': 1.4, '1up-away': 1.22, 'dc1up-1x': 1.28, 'dc1up-x2': 1.24 },
  };
  const picked = pickStrategy('oneup', [event], buildIndexes([]), { now: Date.parse('2026-12-16T10:00:00.000Z'), requireOdds: true, priceOf: extraPriceOf });
  assert.equal(picked.picks.length, 0);
});

test('S53 books one 1UP leg under 1.31 and prefers the win over double chance', () => {
  const row = STRATEGIES.find((item) => item.id === 'oneup');
  assert.equal(row.code, 'S53');
  assert.equal(row.name, '1UP early');
  assert.match(rulesFor('oneup').join(' '), /60200/);
  assert.match(rulesFor('oneup').join(' '), /60110/);
  const kickMs = Date.parse('2026-12-16T15:00:00.000Z');
  const event = {
    eventId: 'sr:match:42', home: 'CO Medenine', away: 'Stade Gabesien', homeId: 'sr:competitor:1', awayId: 'sr:competitor:2',
    tournament: 'Ligue 2', country: 'Tunisia', kickoff: '2026-12-16T15:00:00.000Z', kickMs,
    hpos: 14, apos: 3, tableN: 16, tableSource: 'live',
    odds: { '1up-home': 1.4, '1up-away': 1.22, 'dc1up-1x': 1.28, 'dc1up-x2': 1.24 },
  };
  const indexes = buildIndexes([...formWins('sr:competitor:1', kickMs, 100), ...formWins('sr:competitor:2', kickMs, 200)]);
  const picked = pickStrategy('oneup', [event], indexes, { now: Date.parse('2026-12-16T10:00:00.000Z'), requireOdds: true, priceOf: extraPriceOf });
  assert.equal(picked.picks.length, 1);
  assert.equal(picked.picks[0].market, '1up-away');
  assert.equal(picked.picks[0].odds, 1.22);
  event.odds['1up-away'] = 1.4;
  const dc = pickStrategy('oneup', [event], indexes, { now: Date.parse('2026-12-16T10:00:00.000Z'), requireOdds: true, priceOf: extraPriceOf });
  assert.equal(dc.picks[0].market, 'dc1up-x2');
});
