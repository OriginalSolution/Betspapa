import assert from 'node:assert/strict';
import test from 'node:test';
import { confidenceBand, formFavourite, homeAwaySummary, sideOf, strategySplit } from './homeAway.mjs';
import { venueGate, VENUE_GATE } from './venueGate.mjs';
import { applyFormFavBackfill, regradeUpLegs } from './recordRepair.mjs';
import { OCCURRENCE_MARKETS, rateOf } from './occurrence.mjs';

const row = (teamIsHome, team, opp, uts) => ({ teamIsHome, neutral: false, uts, ftHome: teamIsHome ? team : opp, ftAway: teamIsHome ? opp : team, htHome: 0, htAway: 0 });

test('side markets belong to their side and match markets have none', () => {
  assert.equal(sideOf('home-score'), 'home');
  assert.equal(sideOf('dc-x2'), 'away');
  assert.equal(sideOf('2up-away'), 'away');
  assert.equal(sideOf('over15'), null);
  assert.equal(confidenceBand(1), '100');
  assert.equal(confidenceBand(0.9), '90');
  assert.equal(confidenceBand(85), '80');
  assert.equal(confidenceBand(null), null);
});

test('form favourite compares home games at home against away games away', () => {
  const strongHome = Array.from({ length: 6 }, (_, i) => row(true, 2, 0, 100 - i));
  const weakAway = Array.from({ length: 6 }, (_, i) => row(false, 0, 1, 100 - i));
  assert.equal(formFavourite(strongHome, weakAway), 'home');
  assert.equal(formFavourite(weakAway.map((r) => ({ ...r, teamIsHome: true, ftHome: 0, ftAway: 1 })), strongHome.map((r) => ({ ...r, teamIsHome: false, ftHome: 0, ftAway: 2 }))), 'away');
  assert.equal(formFavourite(strongHome.slice(0, 4), weakAway), 'unknown');
  // Away-venue games of the home team do not count.
  assert.equal(formFavourite(weakAway, weakAway), 'unknown');
});

test('summary splits picks by side, by form favourite, by market and by band, with ROI', () => {
  const picks = [
    { market: 'home-score', status: 'won', odds: 1.25, rate: 0.9 },
    { market: 'home-score', status: 'lost', odds: 1.25, rate: 0.9 },
    { market: 'away-score', status: 'won', odds: 1.3, rate: 1 },
    { market: 'over15', status: 'won', odds: 1.2, rate: 0.8, formFav: 'away' },
    { market: 'over15', status: 'void', odds: 1.2, rate: 0.8, formFav: 'home' },
    { market: 'over15', status: 'open', odds: 1.2, rate: 0.8, formFav: 'home' },
    { market: '2up-home', status: 'won', odds: 1.4, banker: true },
  ];
  const summary = homeAwaySummary(picks);
  assert.equal(summary.picks, 5);
  assert.equal(summary.overall.home.graded, 2);
  assert.equal(summary.overall.home.rate, 0.5);
  assert.ok(Math.abs(summary.overall.home.roi - (1.25 - 2) / 2) < 1e-9);
  assert.equal(summary.overall.away.won, 1);
  assert.equal(summary.overall['fav-away'].won, 1);
  assert.equal(summary.overall['fav-home'].void, 1);
  assert.equal(summary.bands['100'].away.won, 1);
  assert.equal(summary.bands['90'].home.graded, 2);
  assert.equal(summary.markets.find((m) => m.market === 'over15').side, null);
  const split = strategySplit([{ grade: '2up-home', gradeStatus: 'won', odds: 1.4 }, { marketId: 'over25', gradeStatus: 'lost', odds: 1.4, formFav: 'level' }]);
  assert.equal(split.home.won, 1);
  assert.equal(split['fav-level'].lost, 1);
});

test('venue gate adds the second form view only on the gated markets', () => {
  const market = OCCURRENCE_MARKETS.find((m) => m.id === 'over15');
  const goals = (teamIsHome, i) => row(teamIsHome, 2, 1, 100 - i);
  const dull = (teamIsHome, i) => row(teamIsHome, 0, 0, 100 - i);
  // Home team scores freely away, but its home games are dull.
  const homeRows = [...Array.from({ length: 10 }, (_, i) => goals(false, i)), ...Array.from({ length: 10 }, (_, i) => dull(true, i + 10))];
  const awayRows = Array.from({ length: 20 }, (_, i) => goals(false, i));
  const gate = venueGate(market, homeRows, awayRows, rateOf, 0.8);
  assert.equal(gate.checked, true);
  assert.equal(gate.pass, false);
  assert.equal(venueGate(OCCURRENCE_MARKETS.find((m) => m.id === 'sh-over05'), homeRows, awayRows, rateOf, 0.8).checked, false);
  // A short second view does not block.
  assert.equal(venueGate(market, homeRows.slice(0, 12), awayRows, rateOf, 0.8).pass, true);
  assert.deepEqual([...VENUE_GATE].sort(), ['away-score', 'over15', 'under35']);
});

test('record repair fills form favourites and regrades full-time 2UP wins', () => {
  const record = {
    picks: {
      a: { key: 'a', eventId: 'sr:match:1', market: '2up-home', banker: true, status: 'lost', ft: '2-1', bookResult: 'won', mismatch: true, note: 'x' },
      b: { key: 'b', eventId: 'sr:match:2', market: '2up-away', banker: true, status: 'lost', ft: '2-1' },
      c: { key: 'c', eventId: 'sr:match:3', market: 'over15', status: 'won', ft: '2-1' },
    },
    codes: { k: { legs: ['a', 'c'], status: 'lost' }, m: { legs: ['b'], status: 'lost' } },
  };
  assert.equal(applyFormFavBackfill(record, { 'sr:match:3': 'home' }), 1);
  assert.equal(record.picks.c.formFav, 'home');
  assert.equal(regradeUpLegs(record), 1);
  assert.equal(record.picks.a.status, 'won');
  assert.equal(record.picks.a.mismatch, false);
  assert.equal(record.picks.b.status, 'lost');
  assert.equal(record.codes.k.status, 'won');
  assert.equal(record.codes.m.status, 'lost');
  assert.equal(regradeUpLegs(record), 0);
});
