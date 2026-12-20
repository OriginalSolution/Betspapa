import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HARD_CAP,
  priceAllowed,
  priceInRange,
  rangeFor,
  rangeReason,
  setRangeOverrides,
} from './oddsRange.mjs';
import { priceStillOk, unstartedLegOutsideBand } from './bankerRules.mjs';

test('no market may exceed the 1.50 hard cap, and 1UP/2UP stop at 1.45', () => {
  assert.equal(HARD_CAP, 1.5);
  for (const market of ['2up-home', '2up-away', '1up-home', '1up-away']) {
    assert.equal(priceInRange(market, 1.45), true, market);
    assert.equal(priceAllowed(market, 1.45), true, market);
    assert.equal(priceInRange(market, 1.46), false, market);
    assert.equal(priceAllowed(market, 1.5), false, market);
  }
  for (const market of ['draw-or-under25', 'draw-either-half', 'over35', 'fh-over15']) {
    assert.equal(priceInRange(market, 1.5), true, market);
    assert.equal(priceAllowed(market, 1.5), true, market);
    assert.equal(priceInRange(market, 1.51), false, market);
  }
  assert.equal(priceAllowed('2up-away', 1.66), false);
  assert.equal(rangeReason('2up-away', 1.66), '1.66 is above the 1.50 cap.');
  assert.equal(priceInRange('over35', 1.6), false);
  assert.equal(priceInRange('fh-over15', 1.79), false);
  assert.equal(priceAllowed('home', 1.46), false);
});

test('tighter caps stay, and a rules-file override cannot raise them or the 1.50 cap', () => {
  assert.equal(rangeFor('home').max, 1.45);
  setRangeOverrides({ home: { min: 1.2, max: 1.6 }, '2up-home': { min: 1.18, max: 1.8 }, over25: { min: 1.2, max: 1.6 } });
  assert.equal(rangeFor('home').max, 1.45);
  assert.equal(priceAllowed('home', 1.46), false);
  assert.equal(rangeFor('2up-home').max, 1.45);
  assert.equal(priceAllowed('2up-home', 1.46), false);
  assert.equal(priceAllowed('2up-home', 1.51), false);
  assert.equal(rangeFor('over25').max, 1.49);
  assert.equal(priceAllowed('over25', 1.5), false);
  setRangeOverrides({});
});

test('a booked 2UP that later reads 1.66 on SportyBet is treated as out of band', () => {
  const future = Date.now() + 60 * 60 * 1000;
  const leg = { eventId: 'sr:match:1', market: '2up-away', odds: 1.44, kickoff: new Date(future).toISOString(), open: true };
  assert.equal(unstartedLegOutsideBand(leg, { strategy: 'ladder', now: Date.now() }), false);
  assert.equal(unstartedLegOutsideBand(leg, { strategy: 'ladder', now: Date.now(), eventOdds: { '2up-away': 1.66 } }), true);
  assert.equal(priceStillOk('ladder', { ...leg, odds: 1.66 }), false);
  assert.equal(unstartedLegOutsideBand({ ...leg, odds: 1.66, kickMs: Date.now() - 1000 }, { strategy: 'ladder', now: Date.now() }), false);
});

test('a live price that drifts below the market floor is outside the band', () => {
  const kickoff = new Date(Date.now() + 3600000).toISOString();
  const dnb = { market: 'dnb-away', marketId: '11', odds: 1.22, kickoff, open: true };
  assert.equal(unstartedLegOutsideBand(dnb, { strategy: 'master-dnb', eventOdds: { 'dnb-away': 1.16 }, now: Date.now() }), true);
  assert.equal(priceStillOk('master-dnb', { market: 'dnb-away', odds: 1.16 }), false);
  assert.equal(unstartedLegOutsideBand(dnb, { strategy: 'master-dnb', eventOdds: { 'dnb-away': 1.22 }, now: Date.now() }), false);
  assert.equal(priceStillOk('master-dnb', { market: 'dnb-away', odds: 1.22 }), true);
});
