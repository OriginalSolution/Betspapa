import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { inspectSlip, guardPublishedLegs, resetValidatorCallCount, validatorCallCount, SLIP_VALIDATOR } from './slipValidator.mjs';
import { priceInRange, priceAllowed } from './oddsRange.mjs';

const DIR = dirname(fileURLToPath(import.meta.url));

function formRows(kickMs) {
  return [1, 2, 3, 4, 5].map((n) => ({
    teamIsHome: true,
    ftHome: 2,
    ftAway: 0,
    uts: Math.floor(kickMs / 1000) - n * 86400,
    matchId: 100 + n,
  }));
}

function historiesFor(legs) {
  const kick = Date.now() + 3600_000;
  const map = new Map();
  for (const leg of legs) {
    for (const id of [leg.homeId, leg.awayId]) {
      const uid = Number(String(id || '').replace(/\D/g, ''));
      if (uid) map.set(uid, formRows(kick));
    }
  }
  return map;
}

function futureLeg(over = {}) {
  const n = Number(String(over.eventId || 'sr:match:1').replace(/\D/g, '')) || 1;
  return {
    eventId: over.eventId || 'sr:match:1',
    home: over.home || 'HomeFC',
    away: over.away || 'AwayFC',
    homeId: over.homeId || `sr:competitor:${n}`,
    awayId: over.awayId || `sr:competitor:${1000 + n}`,
    market: over.market || 'home',
    odds: over.odds ?? 1.3,
    kickoff: over.kickoff || new Date(Date.now() + 3600_000).toISOString(),
    kickMs: Date.now() + 3600_000,
    league: over.league || 'League One',
    country: over.country || 'England',
    hpos: over.hpos ?? 3,
    apos: over.apos ?? 18,
    tableN: over.tableN ?? 20,
    tableSource: over.tableSource || 'live',
    ...over,
  };
}

test('a home or away win above 1.45 is rejected, and 2UP is not treated as a win', () => {
  assert.equal(priceInRange('home', 1.45), true);
  assert.equal(priceInRange('home', 1.46), false);
  assert.equal(priceInRange('away', 1.46), false);
  assert.equal(priceAllowed('2up-home', 1.45), true);
  assert.equal(priceAllowed('2up-home', 1.46), false);
  assert.equal(priceAllowed('2up-home', 1.5), false);
  assert.equal(priceAllowed('2up-home', 1.66), false);
  assert.equal(priceAllowed('1up-away', 1.18), true);
  assert.equal(priceAllowed('1up-home', 1.45), true);
  assert.equal(priceAllowed('1up-home', 1.46), false);
  const legs = [
    futureLeg({ eventId: 'sr:match:1', market: 'home', odds: 1.46 }),
    futureLeg({ eventId: 'sr:match:2', market: '2up-home', odds: 1.42 }),
  ];
  const result = inspectSlip(legs, { kind: 'share', histories: historiesFor(legs) });
  assert.equal(result.legs.length, 1);
  assert.equal(result.legs[0].market, '2up-home');
  assert.ok(result.violations.some((row) => row.rule === 'odds'));
});

test('a 10/10 sample cannot raise a win cap or any other listed cap', () => {
  const perfect = { sample: '10/10', opponentSample: '10/10' };
  assert.equal(priceInRange('home', 1.5, perfect), false);
  assert.equal(priceInRange('over15', 1.55, perfect), false);
  assert.equal(priceInRange('btts', 1.5, perfect), false);
});

test('codes slips need at least 5 unique matches and reject a duplicate match', () => {
  const legs = [1, 2, 3, 4].map((n) => futureLeg({ eventId: `sr:match:${n}`, odds: 1.3, market: 'over25' }));
  const short = inspectSlip(legs, { kind: 'codes' });
  assert.equal(short.ok, false);
  assert.match(short.emptyReason, /minimum 5/);
  assert.equal(guardPublishedLegs(legs, { kind: 'codes' }).length, 0);
  const five = [1, 2, 3, 4, 5].map((n) => futureLeg({ eventId: `sr:match:${n}`, odds: 1.3, market: 'over25' }));
  assert.equal(inspectSlip(five, { kind: 'codes' }).ok, true);
  const duped = [...five, futureLeg({ eventId: 'sr:match:1', odds: 1.25, market: 'home' })];
  const checked = inspectSlip(duped, { kind: 'codes', histories: historiesFor(duped) });
  assert.equal(checked.legs.length, 5);
  assert.ok(checked.violations.some((row) => row.rule === 'duplicate'));
});

test('a LaLiga top-5 clash and a lower-side DC are rejected', () => {
  const clash = futureLeg({
    eventId: 'sr:match:10',
    home: 'Barcelona',
    away: 'Atletico Madrid',
    league: 'LaLiga',
    country: 'Spain',
    market: 'home',
    odds: 1.4,
    hpos: 1,
    apos: 2,
    tableN: 20,
    tableSource: 'season',
  });
  const dc = futureLeg({
    eventId: 'sr:match:11',
    home: 'Girona',
    away: 'Real Madrid',
    league: 'LaLiga',
    country: 'Spain',
    market: 'dc-1x',
    odds: 1.25,
    hpos: 3, apos: 18, tableN: 20,
    tableSource: 'season',
  });
  const result = inspectSlip([clash, dc], { kind: 'share', histories: historiesFor([clash, dc]) });
  assert.equal(result.legs.length, 0);
  assert.ok(result.violations.some((row) => row.rule === 'standings'));
});

test('every booking path calls the validator before a desk is contacted', () => {
  const files = ['bookers.mjs', 'bankerRead.mjs', 'banker.mjs', 'recordsCompilation.mjs'];
  for (const name of files) {
    const text = readFileSync(join(DIR, name), 'utf8');
    assert.match(text, /guardPublishedLegs/, `${name} must call ${SLIP_VALIDATOR}`);
  }
  const engine = readFileSync(join(DIR, 'engine.mjs'), 'utf8');
  assert.match(engine, /standingPublishLegs/, 'engine publish must use the standing-rule gate');
  const banker = readFileSync(join(DIR, 'banker.mjs'), 'utf8');
  assert.equal(banker.includes('ignoreRange: true'), false);
  const bookers = readFileSync(join(DIR, 'bookers.mjs'), 'utf8');
  assert.match(bookers, /function splitByRange[\s\S]*guardPublishedLegs/);
  const share = readFileSync(join(DIR, 'bankerRead.mjs'), 'utf8');
  const shareFn = share.slice(share.indexOf('export async function bookShare'));
  assert.ok(shareFn.indexOf('guardPublishedLegs') < shareFn.indexOf('request('));
});

test('guardPublishedLegs records that it ran', () => {
  resetValidatorCallCount();
  const one = futureLeg();
  guardPublishedLegs([one], { kind: 'share', histories: historiesFor([one]) });
  assert.ok(validatorCallCount() >= 1);
});
