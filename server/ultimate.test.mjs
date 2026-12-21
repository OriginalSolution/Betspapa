import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  ULT_SLIP_MIN, ULT_SLIP_MAX, ULT_MAX_SLIPS, computeCuts, marketKeyOf, parsePool, ruleDrop, selectPool, ultimateGroups, ultimateLabel,
} from './ultimate.mjs';
import { createUltimateStore } from './ultimateStore.mjs';
import { createBanker } from './banker.mjs';
import { STRATEGIES, rulesFor } from './bankerConfig.mjs';
import { samplePool } from '../scripts/ultimate-sample-pool.mjs';

const NOW = Date.parse('2026-12-11T08:00:00.000Z');
const DAY = '2026-12-11';

function rawLeg(i, extra = {}) {
  return {
    event_id: `sr:match:${50000000 + i}`,
    home: `Homeside ${i} FC`,
    away: `Awayside ${i} FC`,
    league: 'Test League',
    ko_utc: `${DAY}T15:00:00Z`,
    market_id: '18',
    specifier: 'total=1.5',
    outcome_id: '12',
    label: 'Over 1.5',
    odds: 1.3,
    evidence_a: 'scores in 9 of 10',
    evidence_b: 'concedes in 8 of 10',
    comparables: true,
    hpos: 3,
    apos: 18,
    tableN: 20,
    tableSource: 'live',
    ...extra,
  };
}
const pool = (legs, meta = {}) => ({ meta: { date: DAY, busy: false, short: false, ...meta }, legs });
const reasonFor = (extra) => {
  const parsed = parsePool(pool([rawLeg(1, extra)]));
  if (parsed.invalid.length) return `invalid: ${parsed.invalid[0].reason}`;
  return ruleDrop(parsed.legs[0], { now: NOW });
};
const legsN = (n) => Array.from({ length: n }, (_, i) => ({ eventId: `sr:match:${70000000 + i}`, rank: i + 1, odds: 1.3 }));

test('the pool is validated defensively', () => {
  assert.throws(() => parsePool(null), /JSON object/);
  assert.throws(() => parsePool({ legs: [] }), /no meta/);
  assert.throws(() => parsePool({ meta: { date: '11/12/2026' }, legs: [] }), /YYYY-MM-DD/);
  assert.throws(() => parsePool({ meta: { date: DAY }, legs: {} }), /no legs array/);
  assert.throws(() => parsePool({ meta: { date: DAY }, legs: Array(601).fill({}) }), /most accepted/);
  const parsed = parsePool(pool([rawLeg(1), { home: 'x' }, rawLeg(3, { event_id: 'abc' }), rawLeg(4, { ko_utc: 'soon' })]));
  assert.equal(parsed.legs.length, 1);
  assert.equal(parsed.invalid.length, 3);
  assert.equal(parsed.meta.test, false);
  assert.equal(parsePool({ ...pool([]), meta: { date: DAY, test: true } }).meta.test, true);
  // A bare numeric id and a bare line are accepted.
  const bare = parsePool(pool([rawLeg(5, { event_id: '61234567', specifier: '1.5' })])).legs[0];
  assert.equal(bare.eventId, 'sr:match:61234567');
  assert.equal(bare.market, 'over15');
});

test('SportyBet selections map to Betspapa market keys', () => {
  assert.equal(marketKeyOf('18', 'total=1.5', '12'), 'over15');
  assert.equal(marketKeyOf('18', 'total=2.5', '13'), 'under25');
  assert.equal(marketKeyOf('19', 'total=0.5', '12'), 'home-score');
  assert.equal(marketKeyOf('20', '0.5', '12'), 'away-score');
  assert.equal(marketKeyOf('60100', '', '1'), '2up-home');
  assert.equal(marketKeyOf('999', '', '1'), '');
});

test('v1 rules drop every banned leg and keep the clean ones', () => {
  assert.equal(reasonFor({}), '');
  assert.equal(reasonFor({ market_id: '19', specifier: 'total=0.5', label: 'Home over 0.5' }), '');
  assert.equal(reasonFor({ market_id: '20', specifier: 'total=0.5', label: 'Away over 0.5' }), '');
  assert.match(reasonFor({ market_id: '1', specifier: '', outcome_id: '3', label: 'Away' }), /away win/);
  assert.match(reasonFor({ market_id: '60100', specifier: '', outcome_id: '3', label: 'Away 2UP' }), /away win/);
  assert.match(reasonFor({ market_id: '1', specifier: '', outcome_id: '1', label: 'Home' }), /2UP/);
  assert.match(reasonFor({ outcome_id: '13', label: 'Under 1.5' }), /no Unders/);
  assert.match(reasonFor({ market_id: '19', specifier: 'total=1.5', outcome_id: '13', label: 'Home under 1.5' }), /no Unders/);
  assert.match(reasonFor({ market_id: '29', specifier: '', outcome_id: '76', label: 'NG' }), /NG/);
  assert.match(reasonFor({ market_id: '10', specifier: '', outcome_id: '9', label: 'DC 1X' }), /double chance/);
  assert.match(reasonFor({ market_id: '16', specifier: 'hcp=0', outcome_id: '1714', label: 'AH 0' }), /AH \+0\.5 \/ AH 0/);
  assert.match(reasonFor({ market_id: '16', specifier: 'hcp=0.5', outcome_id: '1714', label: 'AH +0.5' }), /AH \+0\.5 \/ AH 0/);
  assert.match(reasonFor({ market_id: '11', specifier: '', outcome_id: '4', label: 'DNB home' }), /draw no bet/);
  assert.match(reasonFor({ market_id: '60180', specifier: '', outcome_id: '1', label: 'x' }), /60180/);
  assert.match(reasonFor({ comparables: false }), /no league price comparables/);
  assert.match(reasonFor({ comparables: undefined }), /comparables flag missing/);
  assert.match(reasonFor({ ko_utc: '2026-12-11T07:59:00Z' }), /kicked off/);
  assert.match(reasonFor({ odds: 1.18 }), /outside 1\.20–1\.45/);
  assert.match(reasonFor({ odds: 1.5 }), /outside 1\.20–1\.45/);
  assert.match(reasonFor({ home: 'Homeside U21' }), /youth|U-age/);
  assert.match(reasonFor({ away: 'Awayside B' }), /reserve/);
  assert.match(reasonFor({ league: 'Women Premier' }), /women/);
  assert.match(reasonFor({ league: 'Cymru North' }), /amateur/);
  assert.match(reasonFor({ league: 'Liga Alef North' }), /Israel/);
  assert.match(reasonFor({ country: 'Greece', league: 'Super League', home: 'Olympiacos', away: 'PAOK' }), /Greece/);
  assert.match(reasonFor({ market_id: '18', specifier: 'total=0.5', outcome_id: '12', label: 'Over 0.5' }), /published odds table/);
});

test('2UP is booked only for a home favourite', () => {
  const up = { market_id: '60100', specifier: '', outcome_id: '1', label: 'Home 2UP' };
  assert.equal(reasonFor({ ...up, home_odds: 1.4, away_odds: 6 }), '');
  assert.match(reasonFor({ ...up, home_odds: 3.2, away_odds: 2.1 }), /away favourite/);
  assert.match(reasonFor({ ...up }), /prices unknown/);
  const parsed = parsePool(pool([rawLeg(1, up)]));
  const catalogueEvent = { eventId: 'sr:match:50000001', odds: { home: 1.5, away: 5.5, draw: 4 } };
  assert.equal(ruleDrop(parsed.legs[0], { now: NOW, catalogueEvent }), '');
  assert.match(ruleDrop(parsed.legs[0], { now: NOW, catalogueEvent: { odds: { home: 4, away: 1.8, draw: 3.4 } } }), /away favourite/);
});

test('a selection missing from the SportyBet fixture list is unbookable', () => {
  const parsed = parsePool(pool([rawLeg(1)]));
  const catalogueEvent = { eventId: 'sr:match:50000001', odds: { home: 1.5, away: 5.5, draw: 4, 'over-25': 1.8 } };
  assert.match(ruleDrop(parsed.legs[0], { now: NOW, catalogueEvent }), /unbookable/);
  assert.equal(ruleDrop(parsed.legs[0], { now: NOW, catalogueEvent: { odds: { ...catalogueEvent.odds, 'over-15': 1.28 } } }), '');
});

test('Ra’s rank order is kept, one leg per match, with reasons and HIGH RISK', () => {
  const raw = [rawLeg(3), rawLeg(1, { high_risk: true, high_risk_reason: 'thin sample' }), rawLeg(2, { market_id: '1', specifier: '', outcome_id: '3' }), rawLeg(3, { market_id: '19', specifier: 'total=0.5' })];
  const out = selectPool(parsePool(pool(raw)), { now: NOW });
  assert.deepEqual(out.kept.map((leg) => leg.eventId), ['sr:match:50000003', 'sr:match:50000001']);
  assert.equal(out.kept[1].highRisk, true);
  assert.match(out.kept[1].reason, /HIGH RISK: thin sample/);
  assert.match(out.kept[0].reason, /Homeside 3 FC: scores in 9 of 10 · Awayside 3 FC: concedes in 8 of 10/);
  assert.equal(out.kept[0].free, undefined);
  assert.equal(out.dropped.length, 2);
  assert.match(out.dropped.find((row) => row.rank === 4).reason, /same match/);
});

test('quiet day: one SHORT slip of what qualifies, plus a top-10 code from 10 legs, never padded', () => {
  assert.deepEqual(ultimateGroups(legsN(4)), []);
  const eight = ultimateGroups(legsN(8));
  assert.deepEqual(eight.map((g) => [g.rung, g.legs.length, g.label]), [[101, 8, 'Slip 1 · SHORT']]);
  const eighteen = ultimateGroups(legsN(18));
  assert.deepEqual(eighteen.map((g) => [g.rung, g.legs.length, g.label]), [[101, 18, 'Slip 1 · SHORT'], [10, 10, 'Top 10']]);
  assert.deepEqual(eighteen[1].legs, eighteen[0].legs.slice(0, 10));
  const twentyNine = ultimateGroups(legsN(29));
  assert.deepEqual(twentyNine.map((g) => [g.rung, g.legs.length]), [[101, 29], [10, 10]]);
});

test('full day: a 30+ slip plus top-10 and top-20 codes from slip 1', () => {
  const thirty = ultimateGroups(legsN(30));
  assert.deepEqual(thirty.map((g) => [g.rung, g.legs.length, g.label]), [[101, 30, 'Slip 1'], [10, 10, 'Top 10'], [20, 20, 'Top 20']]);
  const fiftyFive = ultimateGroups(legsN(55));
  assert.deepEqual(fiftyFive.map((g) => [g.rung, g.legs.length]), [[101, 50], [10, 10], [20, 20]]);
  assert.deepEqual(fiftyFive[0].legs.map((leg) => leg.rank), Array.from({ length: 50 }, (_, i) => i + 1));
});

test('busy day: several 30+ slips; a match on at most 2 slips; slip 2+ never reuses slip 1’s top 10', () => {
  for (const n of [60, 61, 95, 149, 151, 260, 400]) {
    const groups = ultimateGroups(legsN(n));
    const slips = groups.filter((g) => g.rung > 100);
    assert.equal(slips.length, Math.min(ULT_MAX_SLIPS, Math.floor(n / ULT_SLIP_MIN)), `n=${n}`);
    for (const slip of slips) {
      assert.ok(slip.legs.length >= ULT_SLIP_MIN && slip.legs.length <= ULT_SLIP_MAX, `n=${n} size ${slip.legs.length}`);
      assert.equal(new Set(slip.legs.map((leg) => leg.eventId)).size, slip.legs.length);
    }
    const top10 = new Set(slips[0].legs.slice(0, 10).map((leg) => leg.eventId));
    for (const slip of slips.slice(1)) assert.ok(slip.legs.every((leg) => !top10.has(leg.eventId)));
    const counts = new Map();
    for (const slip of slips) for (const leg of slip.legs) counts.set(leg.eventId, (counts.get(leg.eventId) || 0) + 1);
    assert.ok([...counts.values()].every((c) => c <= 2));
    // Rank order: slip 1 holds the best ranks, every slip is in rank order.
    assert.equal(slips[0].legs[0].rank, 1);
    for (const slip of slips) assert.deepEqual(slip.legs.map((l) => l.rank), [...slip.legs.map((l) => l.rank)].sort((a, b) => a - b));
    assert.deepEqual(groups.filter((g) => g.rung < 100).map((g) => g.rung), [10, 20]);
  }
});

test('labels follow the booked size (a read-back drop under 30 shows SHORT)', () => {
  assert.equal(ultimateLabel(101, 34), 'Slip 1');
  assert.equal(ultimateLabel(102, 29), 'Slip 2 · SHORT');
  assert.equal(ultimateLabel(10, 10), 'Top 10');
});

test('weekly bucket cut: below 90% over 20+ settled legs, fixed for the week', () => {
  const hits = [];
  for (let i = 0; i < 20; i += 1) hits.push({ day: '2026-12-02', market: 'over25', league: 'League A', status: i < 17 ? 'won' : 'lost' });
  for (let i = 0; i < 19; i += 1) hits.push({ day: '2026-12-03', market: 'home-score', league: 'League B', status: i < 10 ? 'won' : 'lost' });
  for (let i = 0; i < 30; i += 1) hits.push({ day: '2026-12-04', market: 'over15', league: 'League C', status: i < 28 ? 'won' : 'lost' });
  hits.push({ day: '2026-12-10', market: 'over15', league: 'League C', status: 'lost' }); // this week: not counted yet
  const cuts = computeCuts(hits, { now: Date.parse('2026-12-11T09:00:00Z') });
  assert.equal(cuts.week, '2026-12-07');
  assert.deepEqual(Object.keys(cuts.markets), ['over25']);
  assert.deepEqual(Object.keys(cuts.leagues), ['league a']);
  assert.equal(cuts.markets.over25.rate, 0.85);
  const parsed = parsePool(pool([rawLeg(1, { specifier: 'total=2.5', label: 'Over 2.5' }), rawLeg(2, { league: 'League A' }), rawLeg(3)]));
  const out = selectPool(parsed, { now: NOW, cuts });
  assert.deepEqual(out.kept.map((leg) => leg.eventId), ['sr:match:50000003']);
  assert.match(out.dropped[0].reason, /bucket cut: over25 hit 85% over 20/);
  assert.match(out.dropped[1].reason, /bucket cut: League A/);
});

test('the store keeps pools, hits and one cut per week', () => {
  let clock = NOW;
  const dir = mkdtempSync(join(tmpdir(), 'ult-store-'));
  const store = createUltimateStore(dir, { now: () => clock, log: {} });
  const parsed = parsePool(pool([rawLeg(1)]));
  assert.ok(store.savePool(parsed));
  assert.equal(store.readPool(DAY).legs.length, 1);
  assert.equal(store.readPool('2026-12-12'), null);
  assert.equal(store.addHits([{ key: 'a', day: '2026-12-02', market: 'over15', league: 'X', status: 'won' }, { key: 'b', day: '2026-12-02', market: 'over15', league: 'X', status: 'open' }]), 1);
  assert.equal(store.addHits([{ key: 'a', day: '2026-12-02', market: 'over15', league: 'X', status: 'won' }]), 0);
  assert.equal(store.cuts().week, '2026-12-07');
  clock += 7 * 86400000;
  assert.equal(store.cuts().week, '2026-12-14');
  assert.ok(store.readStatus().log.some((line) => /weekly bucket cut for week of 2026-12-14/.test(line)));
  assert.ok(store.deletePool(DAY));
  assert.equal(store.readPool(DAY), null);
});

test('Ultimate is a registered daily strategy with its rules', () => {
  const row = STRATEGIES.find((item) => item.id === 'ultimate');
  assert.deepEqual(row, { id: 'ultimate', code: 'ULT', name: 'Ultimate', week: false });
  assert.ok(rulesFor('ultimate').some((rule) => /SHORT/.test(rule)));
});

function bankerWith({ clock, booked = [] }) {
  let n = 0;
  const engine = createBanker({
    dir: mkdtempSync(join(tmpdir(), 'ult-banker-')),
    now: () => clock.value,
    book: true,
    request: async () => ({}),
    fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}), text: async () => '' }),
    coverage: () => [],
    nerdyFeed: null,
    log: { error() {}, log() {} },
    bookAgree: async (group) => {
      n += 1;
      booked.push(group.map((leg) => leg.eventId));
      return [{ code: `ULT${String(n).padStart(3, '0')}`, football: false, footballCode: '', legs: group.map((leg) => ({ ...leg, open: true })) }];
    },
  });
  return engine;
}

test('booking: the sample pool books slip 1 + top 10 + top 20, stays stable, and shows in /api/codes', async () => {
  const clock = { value: NOW };
  const booked = [];
  const engine = bankerWith({ clock, booked });
  const parsed = parsePool({ ...samplePool(DAY, 34), meta: { ...samplePool(DAY, 34).meta, test: false } });
  const plan = await engine.ultimate.plan(parsed, { clock: NOW });
  assert.equal(plan.usable, 34);
  assert.equal(plan.dropped.length, 13);
  assert.deepEqual(plan.groups.map((g) => [g.label, g.legs]), [['Slip 1', 34], ['Top 10', 10], ['Top 20', 20]]);
  assert.equal(booked.length, 0, 'planning books nothing');
  engine.ultimate.store.savePool(parsed);
  const result = await engine.ultimate.book(DAY);
  assert.equal(result.state, 'booked');
  assert.equal(booked.length, 3);
  assert.deepEqual(result.codes.map((row) => [row.label, row.legs]), [['Slip 1', 34], ['Top 10', 10], ['Top 20', 20]]);
  assert.equal(result.codes[0].link, 'https://www.sportybet.com/gh/?shareCode=ULT001');
  // Stable: the same day is not re-booked by a second pass.
  await engine.ultimate.book(DAY);
  assert.equal(booked.length, 3);
  const view = engine.view();
  const today = view.dailies[DAY].ultimate;
  assert.equal(today.parts.length, 3);
  const slip = today.parts.find((part) => part.rung === 101);
  assert.equal(slip.label, 'Slip 1');
  assert.equal(slip.highRisk, true);
  assert.match(slip.highRiskWhy, /legs marked HIGH RISK/);
  assert.ok(slip.legs.some((leg) => leg.highRisk && /thin sample/.test(leg.highRiskWhy)));
  assert.ok(slip.legs.every((leg) => leg.reason));
  // A leg that becomes unavailable before kick-off re-books.
  engine.state.codes.ULT001.legs[3].open = false;
  await engine.ultimate.book(DAY);
  assert.ok(booked.length > 3);
  // Clean-up retires the unstarted codes.
  const dropped = engine.ultimate.drop(DAY);
  assert.ok(dropped.retired.length >= 3);
  assert.equal(engine.view().dailies[DAY].ultimate.parts.length, 0);
});

test('booking: a quiet day books one SHORT slip and a top-10 code', async () => {
  const clock = { value: NOW };
  const booked = [];
  const engine = bankerWith({ clock, booked });
  const sample = samplePool(DAY, 18);
  engine.ultimate.store.savePool(parsePool({ ...sample, meta: { ...sample.meta, test: false } }));
  const result = await engine.ultimate.book(DAY);
  assert.deepEqual(result.codes.map((row) => [row.label, row.legs, row.short]), [['Slip 1 · SHORT', 18, true], ['Top 10', 10, false]]);
  const slip = engine.view().dailies[DAY].ultimate.parts.find((part) => part.rung === 101);
  assert.equal(slip.short, true);
  assert.match(slip.highRiskWhy, /SHORT slip: only 18 legs qualified/);
});

test('the pool API needs the operator session or a token, and a test pool is only dry-run', async () => {
  const { EventEmitter } = await import('node:events');
  const { handleUltimateApi, ultimateAuthorized } = await import('./ultimateHttp.mjs');
  assert.equal(ultimateAuthorized({ headers: {} }, {}), false);
  assert.equal(ultimateAuthorized({ headers: { authorization: 'Bearer short' } }, { ENGINE_RUN_TOKEN: 'short' }), false);
  assert.equal(ultimateAuthorized({ headers: { authorization: `Bearer ${'k'.repeat(32)}` } }, { ULTIMATE_POOL_TOKEN: 'k'.repeat(32) }), true);
  const call = async (method, path, body, headers = {}) => {
    const req = new EventEmitter();
    req.method = method;
    req.headers = headers;
    req.destroy = () => {};
    const res = { status: 0, body: '', writeHead(status) { this.status = status; }, end(data) { this.body = String(data || ''); } };
    const run = handleUltimateApi(req, res, new URL(`http://x${path}`), { banker: engine, now: () => NOW });
    setImmediate(() => { if (body !== undefined) req.emit('data', Buffer.from(JSON.stringify(body))); req.emit('end'); });
    await run;
    return { status: res.status, json: JSON.parse(res.body || '{}') };
  };
  const clock = { value: NOW };
  const booked = [];
  const engine = bankerWith({ clock, booked });
  assert.equal((await call('POST', '/api/ultimate/pool', samplePool(DAY))).status, 401);
  const token = 'u'.repeat(32);
  process.env.ULTIMATE_POOL_TOKEN = token;
  try {
    const auth = { authorization: `Bearer ${token}` };
    const dry = await call('POST', '/api/ultimate/pool', samplePool(DAY), auth);
    assert.equal(dry.status, 200);
    assert.equal(dry.json.dryRun, true);
    assert.equal(dry.json.stored, false);
    assert.equal(dry.json.plan.usable, 34);
    assert.equal(engine.ultimate.store.readPool(DAY), null);
    assert.equal(booked.length, 0);
    const old = await call('POST', '/api/ultimate/pool', { ...samplePool('2026-12-01'), meta: { ...samplePool('2026-12-01').meta, test: false } }, auth);
    assert.equal(old.status, 400);
    assert.equal((await call('POST', '/api/ultimate/pool', { meta: {} }, auth)).status, 400);
    const status = await call('GET', `/api/ultimate/status?day=${DAY}`, undefined, auth);
    assert.equal(status.status, 200);
    assert.equal(status.json.pool, null);
  } finally {
    delete process.env.ULTIMATE_POOL_TOKEN;
  }
});
