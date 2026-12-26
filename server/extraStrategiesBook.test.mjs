import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBanker } from './banker.mjs';
import { collectMatches } from './leagueStats.mjs';
import { hasDuplicateEvents } from './packSlips.mjs';
import { rulesFor, STRATEGIES } from './bankerConfig.mjs';

const START = Date.parse('2026-09-01T15:00:00.000Z');
const DAY = 86_400_000;
const now = Date.parse('2026-11-29T06:00:00.000Z');

test('S11–S36 are registered daily Codes strategies with rules', () => {
  const extras = [
    'fortress', 'lategoals', 'youth', 'safety', 'bounce', 'congestion', 'sleepers', 'dnb', 'h2h', 'movers', 'nowin', 'totalgoals', 'under25', 'perfect', 'home2plus', 'similar', 'handicap', 'nerdytips', 'nerdyladder', 'nerdytreble', 'nerdyasc', 'nerdydesc', 'nerdyconf', 'nerdycombo', 'sure80', 'sure100',
  ];
  // S37 (nerdybest) and S38-S52 (nerdym-*) are checked in nerdyMarket.test.mjs; they sit between S34 and S35 in the card order.
  const ids = STRATEGIES.filter((row) => !String(row.id).startsWith('master-') && row.id !== 'nerdybest' && !String(row.id).startsWith('nerdym-')).map((row) => row.id);
  assert.deepEqual(ids.slice(ids.indexOf('fortress'), ids.indexOf('fortress') + 26), extras);
  assert.equal(STRATEGIES.find((row) => row.id === 'sure80').code, 'S35');
  assert.equal(STRATEGIES.find((row) => row.id === 'sure100').code, 'S36');
  assert.equal(STRATEGIES.find((row) => row.id === 'nerdytips').code, 'S28');
  assert.equal(STRATEGIES.find((row) => row.id === 'nerdytips').name, 'Expert 50');
  assert.equal(STRATEGIES.find((row) => row.id === 'nerdytips').id, 'nerdytips');
  assert.equal(STRATEGIES.find((row) => row.id === 'fortress').code, 'S11');
  assert.equal(STRATEGIES.find((row) => row.id === 'safety').code, 'S14');
  assert.equal(STRATEGIES.find((row) => row.id === 'bounce').code, 'S15');
  assert.equal(STRATEGIES.find((row) => row.id === 'movers').code, 'S20');
  assert.equal(STRATEGIES.find((row) => row.id === 'nowin').code, 'S21');
  assert.equal(STRATEGIES.find((row) => row.id === 'totalgoals').code, 'S22');
  assert.equal(STRATEGIES.find((row) => row.id === 'under25').code, 'S23');
  assert.equal(STRATEGIES.find((row) => row.id === 'perfect').code, 'S24');
  assert.equal(STRATEGIES.find((row) => row.id === 'perfect').name, 'Perfect record');
  assert.equal(STRATEGIES.find((row) => row.id === 'home2plus').code, 'S25');
  assert.equal(STRATEGIES.find((row) => row.id === 'home2plus').name, 'Home win or 2+');
  assert.equal(STRATEGIES.find((row) => row.id === 'similar').code, 'S26');
  assert.equal(STRATEGIES.find((row) => row.id === 'similar').name, 'Similar opponents');
  assert.equal(STRATEGIES.find((row) => row.id === 'handicap').code, 'S27');
  assert.equal(STRATEGIES.find((row) => row.id === 'handicap').name, 'Handicap balance');
  for (const id of extras) {
    const rules = rulesFor(id);
    assert.ok(rules.some((line) => /standing rule|bottom-3/i.test(line)));
    assert.ok(rules.length >= 2);
    assert.equal(rules.some((line) => /testing/i.test(line)), false);
  }
  const masters = STRATEGIES.filter((row) => String(row.id).startsWith('master-'));
  assert.ok(masters.some((row) => row.id === 'master-asc' && row.code === 'ASC'));
  assert.ok(masters.some((row) => row.id === 'master-serious' && row.section === 'master' && row.week === false));
  for (const row of masters) {
    const rules = rulesFor(row.id);
    assert.ok(rules.some((line) => /standing rule|bottom-3/i.test(line)));
    assert.equal(rules.some((line) => /testing/i.test(line)), false);
  }
});

function historyRows() {
  const events = [];
  // Enough 2nd-half goals in one league for late goals, and a fortress home run.
  for (let i = 0; i < 40; i += 1) {
    const kick = START + i * DAY;
    events.push({
      eventId: `sr:match:${2000 + i}`,
      kickoff: new Date(kick).toISOString(),
      status: 'finished',
      home: 'H',
      away: 'A',
      homeId: `sr:competitor:${10 + (i % 8)}`,
      awayId: `sr:competitor:${20 + (i % 8)}`,
      homeScore: 1,
      awayScore: 1,
      htHome: 0,
      htAway: 0,
      tournament: 'Primeira Liga',
      country: 'Portugal',
    });
  }
  for (let club = 1; club <= 5; club += 1) {
    for (let i = 0; i < 10; i += 1) {
      events.push({
        eventId: `sr:match:${3000 + club * 20 + i}`,
        kickoff: new Date(START + (20 + i) * DAY).toISOString(),
        status: 'finished',
        home: `Home ${['Alpha','Bravo','Porto','Benfica','Sporting'][club - 1]}`,
        away: `Opp ${club}-${i}`,
        homeId: `sr:competitor:${club}`,
        awayId: `sr:competitor:${80 + club * 10 + i}`,
        homeScore: 2,
        awayScore: 0,
        htHome: 1,
        htAway: 0,
        tournament: 'Primeira Liga',
        country: 'Portugal',
      });
      events.push({
        eventId: `sr:match:${4000 + club * 20 + i}`,
        kickoff: new Date(START + (20 + i) * DAY + 3600_000).toISOString(),
        status: 'finished',
        home: `Host ${club}-${i}`,
        away: `Away ${['Alpha','Bravo','Porto','Benfica','Sporting'][club - 1]}`,
        homeId: `sr:competitor:${200 + club * 10 + i}`,
        awayId: `sr:competitor:${50 + club}`,
        homeScore: 1,
        awayScore: 0,
        htHome: 0,
        htAway: 0,
        tournament: 'Primeira Liga',
        country: 'Portugal',
      });
    }
  }
  return collectMatches({ events, now });
}

function pricedEvent(eventId, home, away, homeId, awayId, kickoff) {
  return {
    eventId,
    home,
    away,
    homeId,
    awayId,
    tournament: 'Primeira Liga',
    country: 'Portugal',
    kickoff,
    hpos: 6,
    apos: 14,
    tableN: 18,
    odds: { 'dc-1x': 1.25, home: 1.40, 'sh-over-05': 1.22, 'sh-over-15': 1.9 },
  };
}

function board(kickoff = '2026-11-29T16:00:00.000Z', startId = 9001) {
  return Array.from({ length: 5 }, (_, i) => pricedEvent(
    `sr:match:${startId + i}`,
    `Home ${['Alpha','Bravo','Porto','Benfica','Sporting'][i]}`,
    `Away ${['Alpha','Bravo','Porto','Benfica','Sporting'][i]}`,
    `sr:competitor:${i + 1}`,
    `sr:competitor:${51 + i}`,
    kickoff,
  ));
}

test('extra strategies book priced legs with no duplicate event on a slip', async () => {
  const booked = [];
  const engine = createBanker({
    dir: mkdtempSync(join(tmpdir(), 'extra-book-')),
    now: () => now,
    book: true,
    request: async () => ({}),
    extraBoard: async () => board(),
    statsHistory: async () => historyRows(),
    bookAgree: async (group) => {
      booked.push(group);
      assert.equal(hasDuplicateEvents(group), false);
      return [{ code: `X${booked.length}CODE`, football: false, footballCode: '', legs: group }];
    },
  });
  await engine.ensureExtraStrategies('2026-11-29');
  const view = engine.view();
  const fortress = view.strategies.find((row) => row.id === 'fortress');
  const late = view.strategies.find((row) => row.id === 'lategoals');
  assert.ok(fortress, 'fortress strategy present');
  assert.ok(late, 'late goals strategy present');
  const fortressParts = fortress.today.parts;
  const lateParts = late.today.parts;
  assert.ok(fortressParts.length + lateParts.length >= 1, 'expected at least one booked extra code');
  for (const part of [...fortressParts, ...lateParts]) {
    assert.ok(part.code);
    assert.equal(hasDuplicateEvents(part.legs), false);
    assert.ok(part.legs.every((leg) => leg.reason || leg.label));
  }
});

test('extra strategies book the next calendar day when called after 21:00 GMT', async () => {
  const booked = [];
  const evening = Date.parse('2026-11-30T21:05:00.000Z');
  const engine = createBanker({
    dir: mkdtempSync(join(tmpdir(), 'extra-due-')),
    now: () => evening,
    book: true,
    request: async () => ({}),
    extraBoard: async () => board('2026-12-01T16:00:00.000Z', 9002),
    statsHistory: async () => historyRows(),
    bookAgree: async (group) => {
      booked.push(group);
      return [{ code: `TUE${booked.length}`, football: false, footballCode: '', legs: group }];
    },
  });
  await engine.ensureExtraStrategies();
  const view = engine.view();
  const tuesday = view.dailies['2026-12-01'];
  assert.ok(tuesday, 'Tuesday dailies slot exists');
  const extraParts = ['fortress', 'lategoals', 'home2plus', 'nowin', 'perfect']
    .flatMap((id) => tuesday[id]?.parts || []);
  assert.ok(extraParts.length >= 1 || booked.length >= 1, 'expected a Tuesday extra code after 21:00');
  const monday = view.dailies['2026-11-30'];
  const mondayParts = Object.values(monday || {}).flatMap((slot) => slot?.parts || []);
  assert.equal(mondayParts.some((part) => (part.legs || []).some((leg) => String(leg.eventId || '').startsWith('sr:match:900'))), false);
});

test('extra strategies use the coverage board for the due day, not only today', async () => {
  const booked = [];
  const evening = Date.parse('2026-11-30T21:05:00.000Z');
  const monday = pricedEvent('sr:match:8901', 'Home Alpha', 'Away Alpha', 'sr:competitor:1', 'sr:competitor:51', '2026-11-30T22:00:00.000Z');
  const tuesdays = board('2026-12-01T16:00:00.000Z', 9002);
  const engine = createBanker({
    dir: mkdtempSync(join(tmpdir(), 'extra-cov-')),
    now: () => evening,
    book: true,
    request: async () => ({}),
    coverage: () => [monday, ...tuesdays],
    statsHistory: async () => historyRows(),
    bookAgree: async (group) => {
      booked.push(group);
      return [{ code: `COV${booked.length}`, football: false, footballCode: '', legs: group }];
    },
  });
  await engine.ensureExtraStrategies();
  const view = engine.view();
  const tueParts = Object.values(view.dailies['2026-12-01'] || {}).flatMap((slot) => slot?.parts || []);
  assert.ok(tueParts.length >= 1 || booked.length >= 1, 'expected Tuesday extras from the coverage board');
  const ids = new Set(tueParts.flatMap((part) => (part.legs || []).map((leg) => leg.eventId)));
  if (ids.size) assert.equal(ids.has('sr:match:8901'), false);
  if (ids.size) assert.equal(ids.has('sr:match:9002'), true);
});
