import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBanker } from './banker.mjs';
import { excludeTableClashes } from './standingsFilter.mjs';
import { applyStandingRule, enrichSavedLeg, knownStandingBreach } from './standingsFilter.mjs';
import { pickSure } from './sureStrategies.mjs';
import { tablePedigreeDecision } from './tablePedigree.mjs';
import { venueGoalsDecision } from './venueGoals.mjs';

const NOW = Date.parse('2026-12-18T12:00:00.000Z');
const KICK = Date.parse('2026-12-18T18:00:00.000Z');
const PAST = Date.parse('2026-12-18T09:00:00.000Z');
const DAY = '2026-12-18';

function live(patch) {
  return {
    kickMs: KICK,
    kickoff: new Date(KICK).toISOString(),
    tableSource: 'live',
    ...patch,
  };
}

test('a saved Super League leg takes its country from the live fixture, and other Super Leagues stay', () => {
  const indo = {
    eventId: 'sr:match:111',
    home: 'Persija Jakarta',
    away: 'Persib Bandung',
    league: 'Super League',
    kickMs: KICK,
    market: 'over15',
  };
  const board = [
    live({
      eventId: 'sr:match:900111',
      home: 'Persija Jakarta',
      away: 'Persib Bandung',
      league: 'Super League',
      country: 'Indonesia',
      hpos: 6,
      apos: 11,
      tableN: 18,
    }),
    live({ eventId: 'sr:match:1', home: 'Young Boys', away: 'Basel', league: 'Super League', country: 'Switzerland', hpos: 3, apos: 10, tableN: 12 }),
    live({ eventId: 'sr:match:2', home: 'Shanghai Port', away: 'Shandong', league: 'Chinese Super League', country: 'China', hpos: 2, apos: 8, tableN: 16 }),
    live({ eventId: 'sr:match:3', home: 'Mumbai City', away: 'Goa', league: 'Indian Super League', country: 'India', hpos: 4, apos: 9, tableN: 12 }),
  ];
  const enriched = enrichSavedLeg(indo, board);
  assert.equal(enriched.country, 'Indonesia');
  assert.equal(knownStandingBreach(indo, board), 'Indonesia');
  const ruled = applyStandingRule([indo, {
    eventId: 'sr:match:1', home: 'Young Boys', away: 'Basel', league: 'Super League', kickMs: KICK, market: 'over15',
  }], board);
  assert.equal(ruled.dropped.some((row) => row.reason === 'Indonesia'), true);
  assert.equal(ruled.events.some((leg) => leg.home === 'Young Boys'), true);
  for (const [home, away] of [['Young Boys', 'Basel'], ['Shanghai Port', 'Shandong'], ['Mumbai City', 'Goa']]) {
    const leg = { home, away, league: home === 'Mumbai City' ? 'Indian Super League' : home === 'Shanghai Port' ? 'Chinese Super League' : 'Super League', kickMs: KICK, market: 'over15' };
    assert.equal(knownStandingBreach(leg, board), '', `${home} v ${away}`);
    assert.notEqual(enrichSavedLeg(leg, board).country, 'Indonesia');
  }
  const otherDay = live({
    eventId: 'sr:match:900111',
    home: 'Persija Jakarta',
    away: 'Persib Bandung',
    country: 'Indonesia',
    kickMs: KICK + 86_400_000,
    kickoff: new Date(KICK + 86_400_000).toISOString(),
  });
  assert.equal(enrichSavedLeg({ ...indo, eventId: '' }, [otherDay]).country, undefined);
});

test('missing and stale saved places are replaced by the live official table, not by a rebuilt table', () => {
  const nac = {
    eventId: 'sr:match:222',
    home: 'NAC Breda',
    away: 'Roda JC',
    league: 'Eredivisie',
    country: 'Netherlands',
    kickMs: KICK,
    market: 'over15',
    hpos: 9,
    apos: 14,
    tableN: 18,
    tableSource: 'reconstructed',
  };
  const rapperswil = {
    eventId: 'sr:match:333',
    home: 'FC Rapperswil-Jona',
    away: 'Etoile Carouge',
    league: 'Challenge League',
    country: 'Switzerland',
    kickMs: KICK,
    market: 'over15',
  };
  const board = [
    live({ eventId: 'sr:match:222', home: 'NAC Breda', away: 'Roda JC', country: 'Netherlands', hpos: 2, apos: 5, tableN: 20 }),
    live({
      eventId: 'sr:match:900333',
      home: 'Rapperswil-Jona',
      away: 'Étoile Carouge',
      country: 'Switzerland',
      hpos: 9,
      apos: 8,
      tableN: 10,
    }),
  ];
  const nacNext = enrichSavedLeg(nac, board);
  assert.equal(nacNext.hpos, 2);
  assert.equal(nacNext.apos, 5);
  assert.equal(nacNext.tableN, 20);
  assert.equal(nacNext.tableSource, 'live');
  assert.equal(knownStandingBreach(nac, board), 'top-5 v top-5');
  const rapNext = enrichSavedLeg(rapperswil, board);
  assert.equal(rapNext.hpos, 9);
  assert.equal(rapNext.apos, 8);
  assert.equal(rapNext.tableN, 10);
  assert.equal(knownStandingBreach(rapperswil, board), 'bottom-3 v bottom-3');
  const rebuilt = live({
    eventId: 'sr:match:222',
    home: 'NAC Breda',
    away: 'Roda JC',
    hpos: 2,
    apos: 5,
    tableN: 20,
    tableSource: 'reconstructed',
  });
  assert.equal(enrichSavedLeg(nac, [rebuilt]).hpos, 9);
  assert.equal(knownStandingBreach(nac, [rebuilt]), 'no official league table');

  const officialTop = {
    eventId: 'sr:match:21',
    home: 'NAC Breda',
    away: 'Roda JC',
    country: 'Netherlands',
    tournament: 'Eredivisie',
    hpos: 2,
    apos: 5,
    tableN: 20,
    tableSource: 'live',
    kickMs: NOW + 3_600_000,
  };
  const officialBottom = {
    eventId: 'sr:match:22',
    home: 'FC Rapperswil-Jona',
    away: 'Etoile Carouge',
    country: 'Switzerland',
    tournament: 'Challenge League',
    hpos: 9,
    apos: 8,
    tableN: 10,
    tableSource: 'live',
    kickMs: NOW + 3_600_000,
  };
  assert.equal(excludeTableClashes([officialTop]).dropped[0].reason, 'top-5 v top-5');
  assert.equal(excludeTableClashes([officialBottom]).dropped[0].reason, 'bottom-3 v bottom-3');
  assert.equal(pickSure(officialTop, { indexes: {}, prices: new Map(), busy: false, now: NOW }).skip, 'top-5 v top-5');
  assert.equal(pickSure(officialBottom, { indexes: {}, prices: new Map(), busy: false, now: NOW }).skip, 'bottom-3 v bottom-3');
  assert.equal(tablePedigreeDecision({
    ...officialTop,
    status: 'ok',
    hposS: 1,
    aposS: 2,
    gpH: 10,
    gpA: 10,
  }, () => 1.25).reason, 'top-5 v top-5');
  assert.equal(venueGoalsDecision(officialBottom, null, () => 1.22).detail, 'clash:bottom');
  assert.equal(venueGoalsDecision({ ...officialTop, hpos: 5, apos: 1 }, null, () => 1.22).detail, 'clash:top');
});

function storedLeg(id, patch = {}) {
  return {
    eventId: `sr:match:${id}`,
    home: `Home ${id}`,
    away: `Away ${id}`,
    country: 'England',
    league: 'League One',
    market: 'over15',
    grade: 'over15',
    label: 'Over 1.5',
    odds: 1.25,
    gradeStatus: '',
    status: 'Not start',
    kickMs: KICK,
    open: true,
    free: true,
    hpos: 8,
    apos: 12,
    tableN: 20,
    tableSource: 'live',
    ...patch,
  };
}

function slip(code, strategy, legs, patch = {}) {
  return {
    code,
    strategy,
    slot: 'daily',
    day: DAY,
    week: '2026-12-14',
    readOk: true,
    superseded: false,
    seed: false,
    frozen: false,
    legs,
    totalOdds: 4,
    firstKick: Math.min(...legs.map((leg) => leg.kickMs)),
    lastKick: Math.max(...legs.map((leg) => leg.kickMs)),
    ...patch,
  };
}

function writeBank(dir, codes, order) {
  mkdirSync(join(dir, 'banker'), { recursive: true });
  writeFileSync(join(dir, 'banker', 'state.json'), JSON.stringify({
    version: 1,
    since: '2026-12-18T08:00:00.000Z',
    ready: true,
    readAt: '2026-12-18T11:00:00.000Z',
    codes,
    order,
    empty: {},
    notices: [],
    pending: [],
    sent: {},
  }));
}

test('unstarted codes with a missing country or a stale table are rebuilt, and a started code is not', async () => {
  const board = [
    live({ eventId: 'sr:match:900111', home: 'Persija Jakarta', away: 'Persib Bandung', league: 'Super League', country: 'Indonesia', hpos: 6, apos: 11, tableN: 18 }),
    live({ eventId: 'sr:match:222', home: 'NAC Breda', away: 'Roda JC', country: 'Netherlands', league: 'Eredivisie', hpos: 2, apos: 5, tableN: 20 }),
    live({ eventId: 'sr:match:900444', home: 'Colwyn Bay', away: 'The New Saints FC', country: 'Wales', league: 'Cymru Premier', hpos: 4, apos: 1, tableN: 12 }),
    live({ eventId: 'sr:match:900333', home: 'Rapperswil-Jona', away: 'Étoile Carouge', country: 'Switzerland', league: 'Challenge League', hpos: 9, apos: 8, tableN: 10 }),
    live({ eventId: 'sr:match:555', home: 'Wil', away: 'Lausanne-Ouchy', country: 'Switzerland', league: 'Challenge League', hpos: 5, apos: 1, tableN: 10 }),
    live({ eventId: 'sr:match:1', home: 'Young Boys', away: 'Basel', league: 'Super League', country: 'Switzerland', hpos: 3, apos: 10, tableN: 12 }),
    live({ eventId: 'sr:match:2', home: 'Shanghai Port', away: 'Shandong', league: 'Chinese Super League', country: 'China', hpos: 2, apos: 8, tableN: 16 }),
    live({ eventId: 'sr:match:3', home: 'Mumbai City', away: 'Goa', league: 'Indian Super League', country: 'India', hpos: 4, apos: 9, tableN: 12 }),
  ];
  const combo = slip('80WC1P', 'nerdycombo', [
    ...[1, 2, 3, 4, 5].map((id) => storedLeg(id)),
    storedLeg(111, { home: 'Persija Jakarta', away: 'Persib Bandung', league: 'Super League', country: '', eventId: 'sr:match:111' }),
    storedLeg(222, { home: 'NAC Breda', away: 'Roda JC', country: 'Netherlands', league: 'Eredivisie', hpos: 9, apos: 14, tableN: 18, tableSource: 'reconstructed' }),
    storedLeg(444, { home: 'The New Saints', away: 'Colwyn Bay', country: 'Wales', league: 'Cymru Premier', hpos: 6, apos: 7, tableN: 12, eventId: 'sr:match:444' }),
  ]);
  const sure = slip('AXAWY8', 'sure100', [
    ...[11, 12, 13, 14, 15].map((id) => storedLeg(id)),
    storedLeg(333, { home: 'FC Rapperswil-Jona', away: 'Etoile Carouge', country: 'Switzerland', league: 'Challenge League', eventId: 'sr:match:333' }),
    storedLeg(555, { home: 'FC Wil', away: 'Lausanne Ouchy', country: 'Switzerland', league: 'Challenge League' }),
  ]);
  const keep = slip('SWISS1', 'sure80', [
    storedLeg(1, { eventId: 'sr:match:1', home: 'Young Boys', away: 'Basel', league: 'Super League', country: '' }),
    storedLeg(2, { eventId: 'sr:match:2', home: 'Shanghai Port', away: 'Shandong', league: 'Chinese Super League', country: '' }),
    storedLeg(3, { eventId: 'sr:match:3', home: 'Mumbai City', away: 'Goa', league: 'Indian Super League', country: '' }),
    storedLeg(16),
    storedLeg(17),
  ]);
  const short = slip('SHORT1', 'sure100', [
    storedLeg(21),
    storedLeg(22),
    storedLeg(555, { home: 'FC Wil', away: 'Lausanne Ouchy', country: 'Switzerland', league: 'Challenge League', eventId: 'sr:match:8555' }),
  ], { short: true, label: '~100 odds · SHORT' });
  const started = slip('LOCKED1', 'nerdycombo', [
    ...[31, 32, 33, 34, 35].map((id) => storedLeg(id, { kickMs: PAST })),
    storedLeg(111, { home: 'Persija Jakarta', away: 'Persib Bandung', league: 'Super League', country: '', kickMs: PAST }),
  ], { firstKick: PAST, lastKick: PAST });
  const dir = mkdtempSync(join(tmpdir(), 'saved-leg-'));
  writeBank(dir, { '80WC1P': combo, AXAWY8: sure, SWISS1: keep, SHORT1: short, LOCKED1: started }, {
    [`nerdycombo:daily:${DAY}`]: ['80WC1P', 'LOCKED1'],
    [`sure100:daily:${DAY}`]: ['AXAWY8', 'SHORT1'],
    [`sure80:daily:${DAY}`]: ['SWISS1'],
  });
  const booked = [];
  const banker = createBanker({
    dir,
    now: () => NOW,
    book: true,
    request: async () => ({}),
    coverage: () => board,
    extraBoard: async () => [],
    bookAgree: async (group) => {
      booked.push(group);
      return [{ code: `NEW${booked.length}`, football: false, footballCode: '', legs: group }];
    },
  });
  await banker.ensureExtraStrategies(DAY);
  const bad = /Persija|NAC Breda|Roda JC|Colwyn Bay|New Saints|Rapperswil|Etoile Carouge|Étoile|FC Wil|Lausanne/;
  assert.ok(booked.length >= 3);
  for (const group of booked) {
    assert.equal(group.some((leg) => bad.test(`${leg.home} ${leg.away}`)), false);
  }
  const saved = JSON.parse(readFileSync(join(dir, 'banker', 'state.json'), 'utf8'));
  assert.equal(saved.codes['80WC1P'].superseded, true);
  assert.equal(saved.codes.AXAWY8.superseded, true);
  assert.equal(saved.codes.SHORT1.superseded, true);
  assert.equal(saved.codes.SWISS1.superseded, false);
  assert.equal(saved.codes.SWISS1.code, 'SWISS1');
  assert.equal(saved.codes.SWISS1.legs.find((leg) => leg.home === 'Young Boys').country, 'Switzerland');
  assert.equal(saved.codes.SWISS1.legs.find((leg) => leg.home === 'Shanghai Port').country, 'China');
  assert.equal(saved.codes.SWISS1.legs.find((leg) => leg.home === 'Mumbai City').country, 'India');
  assert.equal(saved.codes.LOCKED1.superseded, false);
  assert.equal(saved.codes.LOCKED1.legs.some((leg) => leg.home === 'Persija Jakarta'), true);
  assert.equal(saved.codes.LOCKED1.legs.find((leg) => leg.home === 'Persija Jakarta').country, '');
  const rebuilt = Object.values(saved.codes).filter((row) => String(row.code).startsWith('NEW') && row.readOk && !row.superseded);
  assert.ok(rebuilt.length >= 3);
  const shortCode = rebuilt.find((row) => row.short === true);
  assert.ok(shortCode);
  assert.equal(shortCode.legs.length, 2);
  const view = JSON.stringify(banker.view());
  assert.equal(view.includes('NAC Breda'), false);
  assert.equal(view.includes('Rapperswil'), false);
  assert.equal(view.includes('LOCKED1'), true);
  const locked = banker.view().strategies.find((row) => row.id === 'nerdycombo').today.parts.find((part) => part.code === 'LOCKED1');
  assert.equal(locked.legs.some((leg) => leg.home === 'Persija Jakarta'), true);
});
