import assert from 'node:assert/strict';
import test from 'node:test';
import { bookAll, resetBookerCache } from './bookers.mjs';
import { filterStandingBoard, filterStandingSlip } from './engine.mjs';
import { evaluateChecks } from './guardianChecks.mjs';
import { buildOccurrenceBoard } from './occurrence.mjs';
import { loseMarketVerdict, pedigreeGameVerdict } from './pedigreeGate.mjs';
import { guardPublishedLegs, inspectSlip, standingPublishLegs } from './slipValidator.mjs';
import { bookableLegs, tierSlips, trendGroups } from './slips.mjs';
import { applyStandingRule, standingsVerdict } from './standingsFilter.mjs';
import { sideAllowed } from './strongerSide.mjs';
import { selectionKey } from './selection.mjs';

const NOW = new Date('2026-12-30T08:00:00.000Z');
const KICK = '2026-12-30T13:00:00.000Z';

function played(count, make) {
  return Array.from({ length: count }, (_, index) => make(index));
}

function winRow(matchId, uts, teamIsHome) {
  return {
    matchId,
    uts,
    teamIsHome,
    neutral: false,
    ftHome: 1,
    ftAway: 1,
    htHome: 1,
    htAway: 0,
    cornersHome: null,
    cornersAway: null,
    cardsHome: null,
    cardsAway: null,
  };
}

function historiesFor(homeId, awayId) {
  const homeUid = Number(String(homeId).replace(/\D/g, ''));
  const awayUid = Number(String(awayId).replace(/\D/g, ''));
  return new Map([
    [homeUid, played(10, (index) => winRow(index + 1, 1_790_000_000 - index * 86400, true))],
    [awayUid, played(10, (index) => winRow(index + 40, 1_790_000_000 - index * 86400, false))],
  ]);
}

/** Live 30 Dec 2026 fixture: Green Buffaloes 3rd vs Kabwe Warriors 7th of 10. */
function zambiaEvent(patch = {}) {
  return {
    eventId: 'sr:match:78184656',
    home: 'Green Buffaloes',
    away: 'Kabwe Warriors',
    homeId: 'sr:competitor:195256',
    awayId: 'sr:competitor:247353',
    kickoff: KICK,
    tournament: 'Super League',
    country: 'Zambia',
    hpos: 3,
    apos: 7,
    tableN: 10,
    tableSource: 'live',
    odds: { 'dc-1x': 1.29, 'over-15': 1.25, 'under-25': 1.44 },
    ...patch,
  };
}

function zambiaLeg(patch = {}) {
  const event = zambiaEvent();
  return {
    eventId: event.eventId,
    market: 'dc-1x',
    odds: 1.29,
    match: 'Green Buffaloes vs Kabwe Warriors',
    kickoff: KICK,
    tournament: event.tournament,
    country: event.country,
    home: event.home,
    away: event.away,
    homeId: event.homeId,
    awayId: event.awayId,
    hpos: event.hpos,
    apos: event.apos,
    tableN: event.tableN,
    tableSource: 'live',
    rate: 0.8,
    occurrence: 80,
    status: 'open',
    ...patch,
  };
}

function pedigreeDcLeg(patch = {}) {
  return zambiaLeg({
    eventId: 'sr:match:1001',
    home: 'Leaders FC',
    away: 'Bottom FC',
    homeId: 'sr:competitor:11',
    awayId: 'sr:competitor:12',
    match: 'Leaders FC vs Bottom FC',
    tournament: 'League One',
    country: 'England',
    hpos: 3,
    apos: 18,
    tableN: 20,
    ...patch,
  });
}

test('Zambia DC 1X passes the publish-side game gate and fails the book-side lose-market rule', () => {
  const event = zambiaEvent();
  const leg = zambiaLeg();
  assert.equal(pedigreeGameVerdict(event).drop, false);
  assert.equal(standingsVerdict(event).drop, false);
  assert.equal(sideAllowed('dc-1x', event.hpos, event.apos).keep, true);
  assert.equal(loseMarketVerdict(leg).reason, 'opponent is not a bottom team');
  assert.equal(standingsVerdict(leg).drop, true);
  const booked = applyStandingRule([leg], [event]);
  assert.equal(booked.events.length, 0);
  assert.equal(booked.dropped[0].reason, 'opponent is not a bottom team');
});

test('occurrence no longer publishes the Zambia DC 1X leg the desks refuse', () => {
  const event = zambiaEvent();
  const histories = historiesFor(event.homeId, event.awayId);
  const board = buildOccurrenceBoard([event], histories, NOW);
  assert.equal(board.legs.some((leg) => leg.eventId === event.eventId && leg.market === 'dc-1x'), false);
  assert.match(board.notes.join('\n'), /opponent is not a bottom team/);
  assert.equal(board.legs.some((leg) => leg.eventId === event.eventId && leg.market === 'under25'), true);
});

test('publish and book keep the same standing-rule legs, including a legal DC 1X', () => {
  const bad = zambiaLeg();
  const good = pedigreeDcLeg();
  const catalogue = [
    zambiaEvent(),
    {
      ...zambiaEvent(),
      eventId: good.eventId,
      home: good.home,
      away: good.away,
      homeId: good.homeId,
      awayId: good.awayId,
      tournament: good.tournament,
      country: good.country,
      hpos: good.hpos,
      apos: good.apos,
      tableN: good.tableN,
    },
  ];
  const histories = new Map([
    ...historiesFor(bad.homeId, bad.awayId),
    ...historiesFor(good.homeId, good.awayId),
  ]);
  const published = standingPublishLegs([bad, good], { catalogue, histories, now: NOW.getTime(), requireForm: true });
  const booked = guardPublishedLegs([bad, good], { kind: 'share', catalogue, histories, now: NOW.getTime() });
  assert.deepEqual(published.legs.map((leg) => `${leg.eventId}|${leg.market}`), [`${good.eventId}|dc-1x`]);
  assert.deepEqual(booked.map((leg) => `${leg.eventId}|${leg.market}`), published.legs.map((leg) => `${leg.eventId}|${leg.market}`));
  const slip = inspectSlip([bad, good], { kind: 'share', catalogue, histories, now: NOW.getTime() });
  assert.equal(slip.standingDropped.some((row) => (row.event || row).eventId === bad.eventId), true);
});

test('desks still report the Zambia DC 1X as a standing-rule drop, not a price drop', async () => {
  resetBookerCache();
  const leg = zambiaLeg();
  const books = await bookAll([leg], async () => ({}), undefined, ['sportybet', 'footballcom', 'msport', 'betika', 'betpawa'], {
    catalogue: [zambiaEvent()],
    histories: historiesFor(leg.homeId, leg.awayId),
    now: NOW.getTime(),
  });
  for (const desk of ['sportybet', 'footballcom', 'msport', 'betika', 'betpawa']) {
    const dropped = books[desk]?.dropped || [];
    assert.equal(dropped.some((row) => row.eventId === leg.eventId && /standing rule/.test(row.reason)), true, desk);
    assert.equal((books[desk]?.parts || []).some((part) => part.code), false, desk);
  }
});

test('price-range and missing-desk drops stay off the standing-rule publish gate', () => {
  const cheap = pedigreeDcLeg({ odds: 1.1 });
  const listed = pedigreeDcLeg({ eventId: 'sr:match:1002', homeId: 'sr:competitor:21', awayId: 'sr:competitor:22' });
  const catalogue = [
    { ...zambiaEvent(), eventId: cheap.eventId, home: cheap.home, away: cheap.away, homeId: cheap.homeId, awayId: cheap.awayId, tournament: cheap.tournament, country: cheap.country, hpos: 3, apos: 18, tableN: 20 },
    { ...zambiaEvent(), eventId: listed.eventId, home: listed.home, away: listed.away, homeId: listed.homeId, awayId: listed.awayId, tournament: listed.tournament, country: listed.country, hpos: 3, apos: 18, tableN: 20 },
  ];
  const histories = new Map([
    ...historiesFor(cheap.homeId, cheap.awayId),
    ...historiesFor(listed.homeId, listed.awayId),
  ]);
  const published = standingPublishLegs([cheap, listed], { catalogue, histories, now: NOW.getTime(), requireForm: true });
  assert.equal(published.legs.some((leg) => leg.eventId === cheap.eventId), true);
  assert.equal(published.legs.some((leg) => leg.eventId === listed.eventId), true);
  assert.equal(bookableLegs([listed], NOW).length, 1);
});

test('cached boards and slip keys drop a leg that now fails the standing gate', () => {
  const bad = zambiaLeg();
  const good = pedigreeDcLeg();
  const events = [
    zambiaEvent(),
    {
      eventId: good.eventId,
      home: good.home,
      away: good.away,
      homeId: good.homeId,
      awayId: good.awayId,
      kickoff: KICK,
      tournament: good.tournament,
      country: good.country,
      hpos: good.hpos,
      apos: good.apos,
      tableN: good.tableN,
      tableSource: 'live',
    },
  ];
  const histories = new Map([
    ...historiesFor(bad.homeId, bad.awayId),
    ...historiesFor(good.homeId, good.awayId),
  ]);
  const cached = {
    events,
    master: {
      id: 'master',
      legs: [bad, good],
      books: { sportybet: { parts: [{ code: 'OLDCODE', matches: [bad.eventId, good.eventId], legs: 2 }] } },
    },
    trends: [{ id: '80:dc-1x', market: 'dc-1x', label: '80%+ Double chance 1X', legs: [bad], books: {} }],
    tiers: [
      { id: 'tier:80', tier: '80', label: '80%+ all picks', legs: [bad, good], books: {} },
      { id: 'tier:80:dc-1x', tier: '80', market: 'dc-1x', label: '80%+ Double chance 1X', legs: [bad], books: {} },
    ],
    legs: [bad, good],
  };
  const filtered = filterStandingBoard(cached, { catalogue: events, histories, now: NOW });
  assert.equal(filtered.master.legs.some((leg) => leg.eventId === bad.eventId), false);
  assert.equal(filtered.master.legs.some((leg) => leg.eventId === good.eventId), true);
  assert.equal(filtered.trends.some((slip) => slip.id === '80:dc-1x'), false);
  assert.equal(filtered.tiers.some((slip) => slip.id === 'tier:80:dc-1x'), false);
  assert.equal(filtered.tiers.find((slip) => slip.id === 'tier:80').legs.some((leg) => leg.eventId === bad.eventId), false);
  const empty = filterStandingSlip(cached.trends[0], { catalogue: events, histories, now: NOW });
  assert.equal(empty.legs.length, 0);
  assert.notEqual(selectionKey(cached.master.legs), selectionKey(filtered.master.legs));
});

test('an emptied DC 1X slip is not published and guardian coverage does not flag it', () => {
  const good = pedigreeDcLeg({ market: 'over15', odds: 1.25 });
  const legs = bookableLegs([zambiaLeg(), good], NOW);
  const gated = standingPublishLegs(legs, {
    catalogue: [
      zambiaEvent(),
      {
        eventId: good.eventId,
        home: good.home,
        away: good.away,
        homeId: good.homeId,
        awayId: good.awayId,
        kickoff: KICK,
        tournament: good.tournament,
        country: good.country,
        hpos: 3,
        apos: 18,
        tableN: 20,
        tableSource: 'live',
      },
    ],
    histories: new Map([
      ...historiesFor(zambiaLeg().homeId, zambiaLeg().awayId),
      ...historiesFor(good.homeId, good.awayId),
    ]),
    now: NOW.getTime(),
    requireForm: true,
  }).legs;
  const trends = trendGroups(gated);
  const tiers = tierSlips(gated);
  assert.equal(trends.some((slip) => slip.market === 'dc-1x'), false);
  assert.equal(tiers.some((slip) => slip.id === 'tier:80:dc-1x'), false);
  const books = Object.fromEntries(['sportybet', 'footballcom', 'msport', 'betika', 'betpawa'].map((desk) => [desk, { parts: [{ code: `C${desk.slice(0, 3)}`, legs: 1, matches: [good.eventId] }] }]));
  const over = gated.find((leg) => leg.market === 'over15') || good;
  const state = {
    books,
    master: { id: 'master', label: '80%+ Master Slip', legs: [over], books },
    trends: trends.map((slip) => ({ ...slip, books })),
    tiers: [
      { id: 'tier:100', tier: '100', label: '100% all picks', legs: [], books: {} },
      { id: 'tier:90', tier: '90', label: '90%+ all picks', legs: [], books: {} },
      { id: 'tier:80', tier: '80', label: '80%+ all picks', legs: [over], books },
      ...tiers.filter((slip) => slip.market).map((slip) => ({ ...slip, books })),
    ],
  };
  const verdict = evaluateChecks({
    mode: 'live',
    now: NOW.getTime(),
    booking: false,
    persistent: true,
    devices: 4,
    previousDevices: 4,
    feedOk: true,
    state,
  });
  const coverage = verdict.checks.find((row) => row.id === 'coverage');
  assert.equal(coverage.ok, true, coverage.message);
  assert.equal(/Double chance 1X/.test(coverage.message), false);
});

test('all-picks slips drop a duplicate match the desks would refuse', () => {
  const first = pedigreeDcLeg({ market: 'over15', odds: 1.25 });
  const second = pedigreeDcLeg({ market: 'under25', odds: 1.3 });
  const catalogue = [{
    eventId: first.eventId,
    home: first.home,
    away: first.away,
    homeId: first.homeId,
    awayId: first.awayId,
    kickoff: KICK,
    tournament: first.tournament,
    country: first.country,
    hpos: 3,
    apos: 18,
    tableN: 20,
    tableSource: 'live',
  }];
  const histories = historiesFor(first.homeId, first.awayId);
  const slip = filterStandingSlip(
    { id: 'tier:80', legs: [first, second], books: {} },
    { catalogue, histories, now: NOW },
  );
  assert.equal(slip.legs.length, 1);
  assert.equal(slip.legs[0].market, 'over15');
});
