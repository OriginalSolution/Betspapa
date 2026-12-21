import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBanker } from './banker.mjs';
import {
  MAX_RECORDS_SLIPS,
  RECORDS_COMBINED,
  RECORDS_WEEK,
  RECORDS_YESTERDAY,
  addDaysIso,
  buildDistinctSlips,
  collectOpenRecordsLegs,
  collectSettledLegs,
  isRateLimited,
  lastWeekDays,
  planRecordsCompilations,
  publicRecordsView,
  qualifyRecordsLegs,
  readRecordsState,
  recheckRecordsState,
  resolveYesterdayWindow,
  runRecordsPass,
  slipSignature,
  windowInsights,
} from './recordsCompilation.mjs';

const TODAY = '2026-12-20';
const NOW = Date.parse('2026-12-20T10:00:00.000Z');

function openLeg(n, patch = {}) {
  return {
    eventId: `sr:match:${n}`,
    home: `Home ${n}`,
    away: `Away ${n}`,
    league: patch.league || 'League One',
    country: patch.country || 'England',
    market: patch.market || 'home',
    odds: patch.odds ?? 1.28,
    kickMs: NOW + 6 * 3600_000,
    kickoff: new Date(NOW + 6 * 3600_000).toISOString(),
    open: true,
    hpos: patch.hpos ?? 3,
    apos: patch.apos ?? 18,
    tableN: patch.tableN ?? 20,
    tableSource: 'live',
    homeId: patch.homeId || `sr:competitor:${n}`,
    awayId: patch.awayId || `sr:competitor:${200 + n}`,
    source: patch.source || 'classic',
    ...patch,
  };
}

function formHistories(legs, kickMs = NOW + 6 * 3600_000) {
  const map = new Map();
  for (const leg of legs || []) {
    for (const id of [leg.homeId, leg.awayId]) {
      const uid = Number(String(id || '').replace(/\D/g, ''));
      if (!uid || map.has(uid)) continue;
      map.set(uid, [1, 2, 3, 4, 5].map((n) => ({
        teamIsHome: true,
        ftHome: 2,
        ftAway: 0,
        uts: Math.floor(kickMs / 1000) - n * 86400,
        matchId: uid * 10 + n,
      })));
    }
  }
  return map;
}

function settledLeg(n, patch = {}) {
  return {
    eventId: `sr:match:s${n}`,
    market: patch.market || 'home',
    strategy: patch.strategy || 'classic',
    league: patch.league || 'League One',
    day: patch.day || '2026-12-19',
    status: patch.status || 'won',
    odds: 1.28,
  };
}

test('yesterday falls back to the most recent settled day when yesterday settled nothing', () => {
  const settled = [settledLeg(1, { day: '2026-12-17' }), settledLeg(2, { day: '2026-12-17', status: 'lost' })];
  const window = resolveYesterdayWindow(settled, TODAY);
  assert.equal(window.day, '2026-12-17');
  assert.equal(window.fallback, true);
  const hit = resolveYesterdayWindow([settledLeg(3, { day: '2026-12-19' })], TODAY);
  assert.equal(hit.day, '2026-12-19');
  assert.equal(hit.fallback, false);
});

test('last week is the previous 7 GMT days, and insights rank by hit rate and volume', () => {
  assert.deepEqual(lastWeekDays(TODAY), ['2026-12-19', '2026-12-18', '2026-12-17', '2026-12-16', '2026-12-15', '2026-12-14', '2026-12-13']);
  const settled = [
    ...Array.from({ length: 8 }, (_, i) => settledLeg(i, { strategy: 'gold', market: 'over15', status: 'won', day: '2026-12-19' })),
    ...Array.from({ length: 2 }, (_, i) => settledLeg(20 + i, { strategy: 'gold', market: 'over15', status: 'lost', day: '2026-12-18' })),
    ...Array.from({ length: 3 }, (_, i) => settledLeg(40 + i, { strategy: 'shield', market: 'btts', status: 'lost', day: '2026-12-19' })),
  ];
  const insight = windowInsights(settled, lastWeekDays(TODAY));
  assert.equal(insight.strategies[0].id, 'gold');
  assert.ok(insight.strategies[0].rate > insight.strategies[1].rate);
  assert.equal(insight.markets[0].id, 'over15');
});

test('collectSettledLegs reads banker grades and skips voids', () => {
  const rows = [{
    readOk: true,
    strategy: 'classic',
    code: 'ABC123',
    legs: [
      { eventId: 'sr:match:1', market: 'home', grade: 'home', league: 'League One', kickoff: '2026-12-19T15:00:00.000Z', gradeStatus: 'won', odds: 1.3 },
      { eventId: 'sr:match:2', market: 'home', grade: 'home', league: 'League One', kickoff: '2026-12-19T17:00:00.000Z', gradeStatus: 'void', odds: 1.3 },
    ],
  }];
  const settled = collectSettledLegs(rows);
  assert.equal(settled.length, 1);
  assert.equal(settled[0].strategy, 'classic');
  assert.equal(settled[0].day, '2026-12-19');
});

test('collectOpenRecordsLegs keeps live Not start legs and plans all three Records compilations', () => {
  const liveOpen = (n, patch = {}) => openLeg(n, {
    gradeStatus: '',
    status: 'Not start',
    ...patch,
  });
  const rows = [{
    readOk: true,
    strategy: 'classic',
    code: 'LIVE01',
    legs: [
      ...Array.from({ length: 8 }, (_, i) => liveOpen(i + 1)),
      liveOpen(20, { status: 'not started' }),
      liveOpen(21, { status: 'open' }),
      liveOpen(22, { status: '' }),
      liveOpen(23, { status: undefined }),
      liveOpen(24, { gradeStatus: 'won', status: 'Ended' }),
      liveOpen(25, { gradeStatus: 'lost', status: 'Ended' }),
      liveOpen(26, { gradeStatus: 'void', status: 'Ended' }),
      liveOpen(27, { gradeStatus: '', status: 'cancelled' }),
      liveOpen(28, { gradeStatus: '', status: 'postponed' }),
      liveOpen(29, { gradeStatus: 'half-won', status: 'Ended' }),
      liveOpen(30, { gradeStatus: 'half-lost', status: 'Ended' }),
      liveOpen(31, { kickMs: NOW - 60_000, kickoff: new Date(NOW - 60_000).toISOString() }),
      liveOpen(32, { status: 'H1' }),
    ],
  }];
  const collected = collectOpenRecordsLegs(rows, { day: TODAY, now: NOW });
  const ids = collected.map((leg) => leg.eventId).sort();
  assert.deepEqual(ids, [
    'sr:match:1', 'sr:match:2', 'sr:match:20', 'sr:match:21', 'sr:match:22', 'sr:match:23',
    'sr:match:3', 'sr:match:4', 'sr:match:5', 'sr:match:6', 'sr:match:7', 'sr:match:8',
  ].sort());
  assert.equal(collected.every((leg) => leg.status === 'Not start' || leg.status === 'not started' || leg.status === 'open' || leg.status === '' || leg.status == null), true);

  const qualified = qualifyRecordsLegs(collected, { now: NOW, histories: formHistories(collected) });
  assert.ok(qualified.length >= 5);
  assert.equal(qualified.every((leg) => collected.some((row) => row.eventId === leg.eventId)), true);

  const planned = planRecordsCompilations({
    today: TODAY,
    settled: Array.from({ length: 6 }, (_, i) => settledLeg(i)),
    openLegs: collected,
    histories: formHistories(collected),
    now: NOW,
  });
  assert.deepEqual(planned.map((row) => row.id), [RECORDS_YESTERDAY, RECORDS_WEEK, RECORDS_COMBINED]);
  assert.ok(planned.every((row) => row.slipCount > 0 && row.slips.length > 0));
  assert.ok(planned.every((row) => row.slips.every((slip) => slip.legs.every((leg) => ids.includes(leg.eventId)))));
});

test('qualifyRecordsLegs drops blacklist, DC 12, odds breaches, table clashes, and never keeps free', () => {
  const kept = qualifyRecordsLegs([
    openLeg(1),
    openLeg(2, { country: 'Vietnam', league: 'V League' }),
    openLeg(3, { country: 'Indonesia', league: 'Liga 1' }),
    openLeg(4, { country: 'Israel', league: 'Ligat HaAl' }),
    openLeg(13, { country: 'Greece', league: 'Super League', home: 'Olympiacos', away: 'PAOK' }),
    openLeg(5, { market: 'dc-12', odds: 1.22 }),
    openLeg(6, { odds: 1.51 }),
    openLeg(7, { odds: 1.46 }),
    openLeg(8, { hpos: 2, apos: 3, tableN: 20 }),
    openLeg(9, { hpos: 19, apos: 20, tableN: 20 }),
    openLeg(10, { market: 'dc-x2', odds: 1.24, league: 'Premier League', country: 'England', source: 'nerdytips' }),
    openLeg(11, { free: true, odds: 1.62 }),
    openLeg(12, { market: 'home', odds: 1.22 }),
  ], { now: NOW, histories: formHistories([openLeg(1), openLeg(12)]) });
  const ids = kept.map((leg) => leg.eventId);
  assert.deepEqual(ids.sort(), ['sr:match:1', 'sr:match:12']);
  assert.equal(kept.every((leg) => leg.free !== true), true);
});

test('a full pool publishes 50 distinct slips of 5 to 10 legs, safest first', () => {
  const legs = Array.from({ length: 12 }, (_, i) => ({ ...openLeg(i + 1, { odds: 1.22 + (i % 5) * 0.02 }), recordsScore: 1 - i * 0.02 }));
  const slips = buildDistinctSlips(legs, { now: NOW, histories: formHistories(legs) });
  assert.equal(slips.length, MAX_RECORDS_SLIPS);
  const sigs = new Set(slips.map((slip) => slip.sig));
  assert.equal(sigs.size, 50);
  for (const slip of slips) {
    assert.ok(slip.legCount >= 5 && slip.legCount <= 10);
    const events = slip.legs.map((leg) => leg.eventId);
    assert.equal(new Set(events).size, events.length);
    assert.equal(slip.sig, slipSignature(slip.legs));
  }
  assert.ok(slips[0].score >= slips[49].score);
});

test('a lean day publishes every distinct valid slip and never pads', () => {
  const six = Array.from({ length: 6 }, (_, i) => ({ ...openLeg(i + 1), recordsScore: 0.8 }));
  const slips = buildDistinctSlips(six, { now: NOW, histories: formHistories(six) });
  assert.ok(slips.length > 0 && slips.length < 50);
  assert.equal(new Set(slips.map((slip) => slip.sig)).size, slips.length);
  assert.ok(slips.every((slip) => slip.legCount >= 5 && slip.legs.every((leg) => Number(leg.eventId.split(':').at(-1)) <= 6)));
  const four = Array.from({ length: 4 }, (_, i) => ({ ...openLeg(i + 1), recordsScore: 0.8 }));
  assert.deepEqual(buildDistinctSlips(four, { now: NOW, histories: formHistories(four) }), []);
});

test('the three compilations score from yesterday, last week, and the blend', () => {
  const settled = [
    ...Array.from({ length: 6 }, (_, i) => settledLeg(i, { strategy: 'classic', market: 'home', day: '2026-12-19', status: 'won' })),
    ...Array.from({ length: 6 }, (_, i) => settledLeg(20 + i, { strategy: 'gold', market: 'over15', day: '2026-12-16', status: 'won' })),
    ...Array.from({ length: 4 }, (_, i) => settledLeg(40 + i, { strategy: 'shield', market: 'btts', day: '2026-12-19', status: 'lost' })),
  ];
  const openLegs = [
    ...Array.from({ length: 8 }, (_, i) => openLeg(i + 1, { source: 'classic', market: 'home', odds: 1.28 })),
    ...Array.from({ length: 8 }, (_, i) => openLeg(20 + i, { source: 'gold', market: 'over15', odds: 1.24 })),
  ];
  const planned = planRecordsCompilations({ today: TODAY, settled, openLegs, histories: formHistories(openLegs), now: NOW });
  assert.deepEqual(planned.map((row) => row.id), [RECORDS_YESTERDAY, RECORDS_WEEK, RECORDS_COMBINED]);
  assert.ok(planned.every((row) => row.slipCount > 0 && row.slipCount <= 50));
  assert.match(planned[0].insight.summary, /classic|Yesterday/i);
  const yesterdayTop = planned[0].slips[0].legs[0];
  assert.equal(yesterdayTop.source, 'classic');
});

test('paced booking persists each code, resumes without rebooking, and backs off on 19411', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'records-'));
  const file = join(dir, 'records-compilations.json');
  const openLegs = Array.from({ length: 8 }, (_, i) => openLeg(i + 1));
  const settled = Array.from({ length: 5 }, (_, i) => settledLeg(i));
  const booked = [];
  let calls = 0;
  const sleeps = [];
  const bookSlip = async (legs) => {
    calls += 1;
    if (calls === 2) return { bizCode: 19411, error: 'Rate Limit Exceeded' };
    const code = `RC${String(calls).padStart(4, '0')}`;
    booked.push(code);
    return { code, legs, link: `https://example.test/${code}` };
  };
  let state = await runRecordsPass({
    state: readRecordsState(file, TODAY),
    file,
    day: TODAY,
    settled,
    openLegs,
    histories: formHistories(openLegs),
    now: NOW,
    bookSlip,
    sleep: async (ms) => { sleeps.push(ms); },
    random: () => 0,
    budget: 6,
    coreReady: true,
  });
  assert.equal(calls, 2);
  assert.equal(booked.length, 1);
  assert.equal(state.booking.lastError, 'rate-limit');
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  const firstCodes = Object.values(saved.compilations).flatMap((row) => (row.booked || []).map((slip) => slip.code));
  assert.deepEqual(firstCodes, ['RC0001']);

  state.booking.backoffUntil = 0;
  const before = calls;
  state = await runRecordsPass({
    state,
    file,
    day: TODAY,
    settled,
    openLegs,
    histories: formHistories(openLegs),
    now: NOW + 60_000,
    bookSlip: async (legs) => {
      calls += 1;
      return { code: `RC${String(calls).padStart(4, '0')}`, legs };
    },
    sleep: async (ms) => { sleeps.push(ms); },
    random: () => 0.5,
    budget: 3,
    coreReady: true,
  });
  assert.equal(calls, before + 3);
  const again = JSON.parse(readFileSync(file, 'utf8'));
  const codes = Object.values(again.compilations).flatMap((row) => (row.booked || []).map((slip) => slip.code));
  assert.equal(codes.includes('RC0001'), true);
  assert.equal(new Set(codes).size, codes.length);
  assert.ok(sleeps.length >= 1);
  assert.ok(sleeps.every((ms) => ms >= 1600));
  const view = publicRecordsView(again, { day: TODAY });
  assert.equal(view.compilations.length, 3);
  assert.ok(view.compilations[0].slipCount >= 1);
});

test('Records booking waits until core strategies are ready', async () => {
  let calls = 0;
  const state = await runRecordsPass({
    state: readRecordsState(join(mkdtempSync(join(tmpdir(), 'records-wait-')), 'x.json'), TODAY),
    day: TODAY,
    settled: [settledLeg(1)],
    openLegs: Array.from({ length: 8 }, (_, i) => openLeg(i + 1)),
    histories: formHistories(Array.from({ length: 8 }, (_, i) => openLeg(i + 1))),
    now: NOW,
    bookSlip: async () => {
      calls += 1;
      return { code: 'NOPE' };
    },
    coreReady: false,
  });
  assert.equal(calls, 0);
  assert.equal(state.day, TODAY);
});

test(' /api/codes view keeps strategies and adds the three Records compilations', () => {
  const dir = mkdtempSync(join(tmpdir(), 'records-view-'));
  const banker = createBanker({ dir, book: false, now: () => NOW });
  const view = banker.view();
  assert.ok(Array.isArray(view.strategies));
  assert.equal(view.recordsCompilations.compilations.length, 3);
  assert.deepEqual(view.recordsCompilations.compilations.map((row) => row.id), [RECORDS_YESTERDAY, RECORDS_WEEK, RECORDS_COMBINED]);
  assert.equal(view.strategies.some((row) => String(row.id).startsWith('records-')), false);
});

function bookedCounts(state) {
  return RECORDS_COMPILATIONS_IDS.map((id) => (state.compilations?.[id]?.booked || []).filter((slip) => slip.code).length);
}

const RECORDS_COMPILATIONS_IDS = [RECORDS_YESTERDAY, RECORDS_WEEK, RECORDS_COMBINED];

async function bookAll(openLegs, { budget = 200 } = {}) {
  let calls = 0;
  const state = await runRecordsPass({
    state: readRecordsState(join(mkdtempSync(join(tmpdir(), 'records-lock-')), 'x.json'), TODAY),
    day: TODAY,
    settled: Array.from({ length: 6 }, (_, i) => settledLeg(i)),
    openLegs,
    histories: formHistories(openLegs),
    now: NOW,
    bookSlip: async (legs) => {
      calls += 1;
      return { code: `LK${String(calls).padStart(4, '0')}`, legs };
    },
    sleep: async () => {},
    budget,
    coreReady: true,
  });
  return { state, calls };
}

test('a kickoff keeps every booked Records slip and does not rebook it', async () => {
  const openLegs = Array.from({ length: 12 }, (_, i) => openLeg(i + 1));
  const first = await bookAll(openLegs);
  assert.deepEqual(bookedCounts(first.state), [50, 50, 50]);
  assert.equal(first.calls, 150);
  const codes = Object.values(first.state.compilations).flatMap((row) => row.booked.map((slip) => slip.code));

  const afterKick = openLegs
    .map((leg) => (leg.eventId === 'sr:match:1' ? { ...leg, kickMs: NOW - 60_000, kickoff: new Date(NOW - 60_000).toISOString() } : leg))
    .filter((leg) => Number(leg.kickMs) > NOW);
  let rebooks = 0;
  const second = await runRecordsPass({
    state: first.state,
    day: TODAY,
    settled: Array.from({ length: 6 }, (_, i) => settledLeg(i)),
    openLegs: afterKick,
    histories: formHistories(openLegs),
    now: NOW,
    bookSlip: async (legs) => {
      rebooks += 1;
      return { code: `NEW${rebooks}`, legs };
    },
    sleep: async () => {},
    budget: 200,
    coreReady: true,
  });
  assert.deepEqual(bookedCounts(second), [50, 50, 50]);
  assert.equal(rebooks, 0);
  const kept = Object.values(second.compilations).flatMap((row) => row.booked.map((slip) => slip.code));
  assert.deepEqual(kept, codes);
  const view = publicRecordsView(second, { day: TODAY });
  assert.deepEqual(view.compilations.map((row) => row.slips.filter((slip) => slip.code).length), [50, 50, 50]);
});

test('a new qualifying leg does not discard booked slips, and only missing slots are filled', async () => {
  const twelve = Array.from({ length: 12 }, (_, i) => openLeg(i + 1));
  const full = await bookAll(twelve);
  const fullCodes = Object.values(full.state.compilations).flatMap((row) => row.booked.map((slip) => slip.code));
  let extraCalls = 0;
  const afterNew = await runRecordsPass({
    state: full.state,
    day: TODAY,
    settled: Array.from({ length: 6 }, (_, i) => settledLeg(i)),
    openLegs: [...twelve, openLeg(13)],
    histories: formHistories([...twelve, openLeg(13)]),
    now: NOW,
    bookSlip: async (legs) => {
      extraCalls += 1;
      return { code: `NX${extraCalls}`, legs };
    },
    sleep: async () => {},
    budget: 200,
    coreReady: true,
  });
  assert.equal(extraCalls, 0);
  assert.deepEqual(bookedCounts(afterNew), [50, 50, 50]);
  assert.deepEqual(Object.values(afterNew.compilations).flatMap((row) => row.booked.map((slip) => slip.code)), fullCodes);

  const six = Array.from({ length: 6 }, (_, i) => openLeg(i + 1));
  const lean = await bookAll(six);
  const leanCounts = bookedCounts(lean.state);
  assert.ok(leanCounts.every((n) => n > 0 && n < 50));
  const leanCodes = Object.fromEntries(RECORDS_COMPILATIONS_IDS.map((id) => [id, (lean.state.compilations[id].booked || []).map((slip) => slip.code)]));
  let fillCalls = 0;
  const filled = await runRecordsPass({
    state: lean.state,
    day: TODAY,
    settled: Array.from({ length: 6 }, (_, i) => settledLeg(i)),
    openLegs: Array.from({ length: 12 }, (_, i) => openLeg(i + 1)),
    histories: formHistories(Array.from({ length: 12 }, (_, i) => openLeg(i + 1))),
    now: NOW,
    bookSlip: async (legs) => {
      fillCalls += 1;
      return { code: `FL${String(fillCalls).padStart(4, '0')}`, legs };
    },
    sleep: async () => {},
    budget: 200,
    coreReady: true,
  });
  assert.deepEqual(bookedCounts(filled), [50, 50, 50]);
  for (const id of RECORDS_COMPILATIONS_IDS) {
    const codes = (filled.compilations[id].booked || []).map((slip) => slip.code);
    for (const code of leanCodes[id]) assert.equal(codes.includes(code), true);
    assert.equal(codes.length, 50);
  }
  assert.equal(fillCalls, 150 - lean.calls);
});

test('an unstarted standing breach retires that slip, while a started slip stays locked', async () => {
  const openLegs = Array.from({ length: 8 }, (_, i) => openLeg(i + 1));
  const booked = await bookAll(openLegs, { budget: 200 });
  const target = booked.state.compilations[RECORDS_YESTERDAY].booked[0];
  assert.ok(target?.code);
  target.legs = target.legs.map((leg, index) => (index === 0 ? { ...leg, country: 'Vietnam', league: 'V League' } : leg));

  const started = booked.state.compilations[RECORDS_WEEK].booked[0];
  started.legs = started.legs.map((leg, index) => (index === 0
    ? { ...leg, country: 'Vietnam', league: 'V League', kickMs: NOW - 60_000, kickoff: new Date(NOW - 60_000).toISOString() }
    : leg));

  const beforeYesterday = booked.state.compilations[RECORDS_YESTERDAY].booked.length;
  const startedCode = started.code;
  recheckRecordsState(booked.state, { now: NOW, histories: formHistories(openLegs) });
  assert.equal(booked.state.compilations[RECORDS_YESTERDAY].booked.some((slip) => slip.code === target.code), false);
  assert.equal(booked.state.compilations[RECORDS_YESTERDAY].booked.length, beforeYesterday - 1);
  assert.equal(booked.state.compilations[RECORDS_WEEK].booked.some((slip) => slip.code === startedCode), true);

  let refill = 0;
  const after = await runRecordsPass({
    state: booked.state,
    day: TODAY,
    settled: Array.from({ length: 6 }, (_, i) => settledLeg(i)),
    openLegs,
    histories: formHistories(openLegs),
    now: NOW,
    bookSlip: async (legs) => {
      refill += 1;
      return { code: `RF${refill}`, legs };
    },
    sleep: async () => {},
    budget: 20,
    coreReady: true,
  });
  assert.ok(refill >= 1);
  assert.equal(after.compilations[RECORDS_WEEK].booked.some((slip) => slip.code === startedCode), true);
  assert.equal(after.compilations[RECORDS_YESTERDAY].booked.some((slip) => slip.legs?.some((leg) => leg.country === 'Vietnam')), false);
});

test('an unstarted Greece Records slip is retired, while a started Greece slip stays locked', async () => {
  const openLegs = Array.from({ length: 8 }, (_, i) => openLeg(i + 1));
  const booked = await bookAll(openLegs, { budget: 200 });
  const target = booked.state.compilations[RECORDS_YESTERDAY].booked[0];
  assert.ok(target?.code);
  target.legs = target.legs.map((leg, index) => (index === 0 ? { ...leg, country: 'Greece', league: 'Super League', home: 'Olympiacos', away: 'PAOK' } : leg));

  const started = booked.state.compilations[RECORDS_WEEK].booked[0];
  started.legs = started.legs.map((leg, index) => (index === 0
    ? { ...leg, country: 'Greece', league: 'Super League', home: 'Olympiacos', away: 'PAOK', kickMs: NOW - 60_000, kickoff: new Date(NOW - 60_000).toISOString() }
    : leg));

  const beforeYesterday = booked.state.compilations[RECORDS_YESTERDAY].booked.length;
  const startedCode = started.code;
  recheckRecordsState(booked.state, { now: NOW, histories: formHistories(openLegs) });
  assert.equal(booked.state.compilations[RECORDS_YESTERDAY].booked.some((slip) => slip.code === target.code), false);
  assert.equal(booked.state.compilations[RECORDS_YESTERDAY].booked.length, beforeYesterday - 1);
  assert.equal(booked.state.compilations[RECORDS_WEEK].booked.some((slip) => slip.code === startedCode), true);

  let refill = 0;
  const after = await runRecordsPass({
    state: booked.state,
    day: TODAY,
    settled: Array.from({ length: 6 }, (_, i) => settledLeg(i)),
    openLegs,
    histories: formHistories(openLegs),
    now: NOW,
    bookSlip: async (legs) => {
      refill += 1;
      return { code: `GR${refill}`, legs };
    },
    sleep: async () => {},
    budget: 20,
    coreReady: true,
  });
  assert.ok(refill >= 1);
  assert.equal(after.compilations[RECORDS_WEEK].booked.some((slip) => slip.code === startedCode), true);
  assert.equal(after.compilations[RECORDS_YESTERDAY].booked.some((slip) => slip.legs?.some((leg) => leg.country === 'Greece' || leg.home === 'Olympiacos')), false);
});

test('runRecordsPass drops unstarted pedigree breaches, rebooks clean slips, and leaves clean and started slips alone', async () => {
  const openLegs = Array.from({ length: 8 }, (_, i) => openLeg(i + 1));
  const booked = await bookAll(openLegs, { budget: 200 });
  const yesterday = booked.state.compilations[RECORDS_YESTERDAY];
  const clean = yesterday.booked.find((slip) => slip.code);
  const violating = yesterday.booked.find((slip) => slip.code && slip.code !== clean.code);
  const started = booked.state.compilations[RECORDS_WEEK].booked[0];
  assert.ok(clean?.code && violating?.code && started?.code);

  violating.legs = violating.legs.map((leg, index) => (index === 0
    ? { ...leg, hpos: 8, apos: 12, tableN: 20, tableSource: 'live', market: 'over15', odds: 1.22 }
    : leg));
  violating.sig = slipSignature(violating.legs);

  started.legs = started.legs.map((leg, index) => (index === 0
    ? { ...leg, hpos: 3, apos: 10, market: 'home', odds: 1.28, kickMs: NOW - 60_000, kickoff: new Date(NOW - 60_000).toISOString() }
    : leg));
  started.firstKick = new Date(NOW - 60_000).toISOString();

  const cleanCode = clean.code;
  const violatingCode = violating.code;
  const startedCode = started.code;
  const cleanSig = clean.sig;

  let rebooks = 0;
  const after = await runRecordsPass({
    state: booked.state,
    day: TODAY,
    settled: Array.from({ length: 6 }, (_, i) => settledLeg(i)),
    openLegs,
    histories: formHistories(openLegs),
    now: NOW,
    bookSlip: async (legs) => {
      rebooks += 1;
      return { code: `PD${rebooks}`, legs };
    },
    sleep: async () => {},
    budget: 200,
    coreReady: true,
  });

  assert.equal(after.compilations[RECORDS_YESTERDAY].booked.some((slip) => slip.code === violatingCode), false);
  assert.equal(after.compilations[RECORDS_YESTERDAY].booked.some((slip) => slip.code === cleanCode && slip.sig === cleanSig), true);
  assert.equal(after.compilations[RECORDS_WEEK].booked.some((slip) => slip.code === startedCode), true);
  assert.ok(rebooks >= 1);
  assert.equal(after.compilations[RECORDS_YESTERDAY].booked.some((slip) => (slip.legs || []).some((leg) => Number(leg.hpos) === 8 && Number(leg.apos) === 12)), false);

  const keptClean = after.compilations[RECORDS_YESTERDAY].booked.map((slip) => slip.code);
  let churn = 0;
  const again = await runRecordsPass({
    state: after,
    day: TODAY,
    settled: Array.from({ length: 6 }, (_, i) => settledLeg(i)),
    openLegs,
    histories: formHistories(openLegs),
    now: NOW,
    bookSlip: async (legs) => {
      churn += 1;
      return { code: `CH${churn}`, legs };
    },
    sleep: async () => {},
    budget: 200,
    coreReady: true,
  });
  assert.equal(churn, 0);
  assert.deepEqual(again.compilations[RECORDS_YESTERDAY].booked.map((slip) => slip.code), keptClean);
  assert.equal(again.compilations[RECORDS_WEEK].booked.some((slip) => slip.code === startedCode), true);
});

test('a thin clean pool publishes fewer than 50 Records slips and never pads', async () => {
  const dirty = Array.from({ length: 8 }, (_, i) => openLeg(i + 1, { hpos: 8, apos: 12, market: 'over15', odds: 1.22 }));
  const booked = await bookAll(Array.from({ length: 8 }, (_, i) => openLeg(i + 1)), { budget: 200 });
  for (const compilation of Object.values(booked.state.compilations)) {
    compilation.booked = (compilation.booked || []).map((slip) => ({
      ...slip,
      legs: slip.legs.map((leg) => ({ ...leg, hpos: 8, apos: 12, market: 'over15', odds: 1.22 })),
      sig: slipSignature(slip.legs.map((leg) => ({ ...leg, hpos: 8, apos: 12, market: 'over15', odds: 1.22 }))),
    }));
  }
  const clean = Array.from({ length: 6 }, (_, i) => openLeg(i + 1));
  let calls = 0;
  const after = await runRecordsPass({
    state: booked.state,
    day: TODAY,
    settled: Array.from({ length: 6 }, (_, i) => settledLeg(i)),
    openLegs: [...clean, ...dirty.slice(6)],
    histories: formHistories([...clean, ...dirty]),
    now: NOW,
    bookSlip: async (legs) => {
      calls += 1;
      return { code: `LN${calls}`, legs };
    },
    sleep: async () => {},
    budget: 200,
    coreReady: true,
  });
  for (const id of RECORDS_COMPILATIONS_IDS) {
    const slips = after.compilations[id].booked || [];
    assert.ok(slips.length > 0 && slips.length < 50);
    assert.equal(slips.every((slip) => (slip.legs || []).every((leg) => Number(leg.hpos) !== 8 || Number(leg.apos) !== 12)), true);
  }
});

test('rate-limit helper recognises 429 and 19411', () => {
  assert.equal(isRateLimited({ bizCode: 19411 }), true);
  assert.equal(isRateLimited({ status: 429 }), true);
  assert.equal(isRateLimited({ code: 'ABC' }), false);
  assert.equal(addDaysIso(TODAY, -1), '2026-12-19');
});
