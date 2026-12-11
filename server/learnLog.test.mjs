import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { badLuckFlags, captureBooked, learnPath, parseReason, priceBand, readJsonl, readScorecard, reviewMarkdown, scorecard, settleBooked, weeklyReview } from './learnLog.mjs';

const KICK = Date.parse('2026-12-10T17:45:00Z');
const leg = (id, market, extra = {}) => ({
  eventId: `sr:match:${id}`, home: `H${id}`, away: `A${id}`, league: 'UEFA Europa Conference League', kickMs: KICK, market, label: market,
  marketId: '1', specifier: '', outcomeId: '3', bookedOdds: 1.18, odds: 1.2,
  reason: 'NerdyTips best tip “x”, confidence 8/10. History index: 85% expected hit rate, from Jordan League (45 past tips).', ...extra,
});
const state = () => ({ codes: {
  a: { code: 'AAA111', strategy: 'nerdyladder', day: '2026-12-10', rung: 10, part: 1, footballCode: 'FFF', legs: [leg(1, 'dc-x2'), leg(2, 'over15')] },
  b: { code: 'BBB222', strategy: 'classic', day: '2026-12-10', legs: [leg(3, 'home', { reason: '' })] },
  c: { code: 'CCC333', strategy: 'nerdytips', day: '2026-12-10', legs: [] },
} });

const matchBody = (ft, p1 = ft, status = 100) => ({ doc: [{ data: { match: { status: { _id: status }, periods: { ft: { home: ft[0], away: ft[1] }, p1: { home: p1[0], away: p1[1] } } } } }] });
const timelineBody = (events) => ({ doc: [{ data: { events } }] });
function fakeFetch(matches, timelines = {}) {
  return async (url) => {
    const id = Number(String(url).match(/(\d+)$/)[1]);
    const body = String(url).includes('match_timeline') ? timelineBody(timelines[id] || []) : matches[id];
    return { ok: Boolean(body), json: async () => body };
  };
}

test('parseReason reads confidence and expected rate', () => {
  assert.deepEqual(parseReason('NerdyTips best tip, confidence 8/10. History index: 85% expected hit rate, from X (45 past tips).'), { confidence: 8, expected: 0.85, sample: 45 });
  assert.deepEqual(parseReason(''), { confidence: null, expected: null, sample: null });
});

test('captureBooked logs each code once, with full legs, skipping empty rows', () => {
  const dir = mkdtempSync(join(tmpdir(), 'learn-'));
  assert.equal(captureBooked({ dataDir: dir, state: state() }), 2);
  assert.equal(captureBooked({ dataDir: dir, state: state() }), 0);
  const rows = readJsonl(learnPath(dir, 'booked-legs.jsonl'));
  assert.equal(rows.length, 2);
  const ladder = rows.find((r) => r.strategy === 'nerdyladder');
  assert.equal(ladder.bookmakers.footballcom, 'FFF');
  assert.equal(ladder.rung, 10);
  assert.equal(ladder.legs[0].confidence, 8);
  assert.equal(ladder.legs[0].expected, 0.85);
  assert.equal(ladder.legs[0].price, 1.18);
  assert.equal(rows.find((r) => r.strategy === 'classic').legs[0].expected, null);
});

test('badLuckFlags finds a saved penalty, a red card and a late ruled-out goal', () => {
  const flags = badLuckFlags([
    { type: 'goalkeeper_saved', name: 'Penalty saved', penalty: true, time: 90, injurytime: 1, team: 'home' },
    { type: 'card', card: 'yellowred', time: 84, team: 'home' },
    { type: 'goal', disabled: 1, time: 88, team: 'away' },
    { type: 'goal', disabled: 0, time: 15, team: 'away' },
    { type: 'card', card: 'yellow', time: 20 },
  ]);
  assert.deepEqual(flags.map((f) => f.kind), ['penalty-missed', 'red-card', 'goal-disallowed']);
  assert.equal(flags[0].minute, "90+1'");
});

test('settleBooked grades legs, flags bad luck, records the code result and misses, and does not repeat', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'learn-'));
  captureBooked({ dataDir: dir, state: state() });
  const now = () => KICK + 5 * 3600000;
  const fetchImpl = fakeFetch({ 1: matchBody([0, 1]), 2: matchBody([0, 1]), 3: matchBody([2, 0]) }, {
    2: [{ type: 'goalkeeper_saved', name: 'Penalty saved', penalty: true, time: 90, injurytime: 1 }],
  });
  const summary = await settleBooked({ dataDir: dir, fetchImpl, now });
  assert.equal(summary.settled, 2);
  const rows = readJsonl(learnPath(dir, 'results.jsonl'));
  const ladderCode = rows.find((r) => r.type === 'code' && r.strategy === 'nerdyladder');
  assert.equal(ladderCode.result, 'lost');
  assert.equal(ladderCode.missedBy, 1);
  assert.equal(ladderCode.onlyBadLuck, true);
  const bust = rows.find((r) => r.type === 'leg' && r.outcome === 'bust');
  assert.equal(bust.market, 'over15');
  assert.equal(bust.badLuck[0].kind, 'penalty-missed');
  assert.equal(rows.find((r) => r.type === 'leg' && r.market === 'dc-x2').outcome, 'won');
  assert.equal(rows.find((r) => r.type === 'code' && r.strategy === 'classic').result, 'won');
  assert.equal((await settleBooked({ dataDir: dir, fetchImpl, now })).settled, 0);
});

test('a 403 from the direct feed falls back to the proxy path and still settles nothing without one', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'learn-'));
  captureBooked({ dataDir: dir, state: state() });
  const blocked = async () => ({ ok: false, status: 403, json: async () => null });
  const summary = await settleBooked({ dataDir: dir, fetchImpl: blocked, now: () => KICK + 5 * 3600000 });
  assert.equal(summary.settled, 0);
  assert.equal(summary.waiting, 2);
});

test('settleBooked waits for games to finish and for open legs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'learn-'));
  captureBooked({ dataDir: dir, state: state() });
  assert.equal((await settleBooked({ dataDir: dir, fetchImpl: fakeFetch({}), now: () => KICK + 3600000 })).waiting, 2);
  const live = fakeFetch({ 1: matchBody([0, 0], [0, 0], 6), 2: matchBody([0, 1]), 3: matchBody([2, 0]) });
  const summary = await settleBooked({ dataDir: dir, fetchImpl: live, now: () => KICK + 5 * 3600000 });
  assert.equal(summary.settled, 1);
  assert.equal(summary.waiting, 1);
});

const rows = (() => {
  const out = [];
  const add = (day, strategy, outcome, extra = {}) => out.push({ type: 'leg', day, strategy, outcome, league: 'L', market: 'over15', price: 1.25, expected: 0.8, ...extra });
  for (let i = 0; i < 10; i += 1) add('2026-12-09', 'nerdytips', i < 4 ? 'bust' : 'won', { league: 'Bad League' });
  add('2026-12-09', 'nerdytips', 'bust', { league: 'Pen League', badLuck: [{ kind: 'penalty-missed', minute: "90'" }] });
  out.push({ type: 'code', day: '2026-12-09', strategy: 'nerdytips', result: 'lost', missedBy: 1, onlyBadLuck: true });
  out.push({ type: 'code', day: '2026-12-09', strategy: 'nerdytips', result: 'won', missedBy: 0 });
  out.push({ type: 'code', day: '2026-12-09', strategy: 'nerdyladder', result: 'lost', missedBy: 2 });
  return out;
})();

test('scorecard: hit rate vs expected, codes won, near misses', () => {
  const card = scorecard(rows, { today: '2026-12-10' });
  const nt = card.find((c) => c.strategy === 'nerdytips');
  assert.equal(nt.legs, 11);
  assert.equal(nt.won, 6);
  assert.equal(nt.legHitRate, 54.5);
  assert.equal(nt.expectedRate, 80);
  assert.equal(nt.codes, 2);
  assert.equal(nt.codesWon, 1);
  assert.equal(nt.nearMiss1, 1);
  assert.equal(nt.badLuckBusts, 1);
  assert.equal(nt.lostOnlyToBadLuck, 1);
  assert.equal(card.find((c) => c.strategy === 'nerdyladder').nearMiss2, 1);
  assert.equal(scorecard(rows, { windowDays: 1, today: '2026-12-10' }).length, 0);
});

test('weekly review separates bad luck from data busts, only suggests, and renders', () => {
  const review = weeklyReview(rows, { today: '2026-12-10', minN: 8 });
  assert.equal(review.badLuckBusts.length, 1);
  assert.ok(review.suggestions.some((s) => /Bad League/.test(s) && /Consider dropping/.test(s)));
  assert.ok(!review.suggestions.some((s) => /Pen League/.test(s)));
  assert.match(review.note, /Suggestions only/);
  assert.match(reviewMarkdown(review), /Suggested rule changes \(owner approves; nothing is applied\)/);
  assert.equal(priceBand(1.25), '1.20-1.29');
});

test('readScorecard works on an empty data dir', () => {
  const dir = mkdtempSync(join(tmpdir(), 'learn-'));
  const card = readScorecard(dir, '2026-12-10');
  assert.equal(card.rows, 0);
  assert.deepEqual(card.all, []);
  assert.equal(readFileSync(new URL('./learnLog.mjs', import.meta.url), 'utf8').includes('writeFileSync'), false);
});
