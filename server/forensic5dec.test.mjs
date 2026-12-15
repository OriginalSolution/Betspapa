import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createResults, gradePick, settledOdds } from './results.mjs';
import {
  combineOutcomes,
  createBreaker,
  createScoreResolver,
  livescoreOutcome,
  matchByNames,
  sportradarOutcome,
  sportybetEventData,
  sportybetRelay,
} from './scoreSources.mjs';
import { frozenPrice, isLockedCode, keepAfterFailedRead, readScore } from './banker.mjs';

const KICK = Date.parse('2026-12-05T15:00:00.000Z');

function pick(id, market, extra = {}) {
  return {
    key: `banker:X:sr:match:${id}|${market}`,
    eventId: `sr:match:${id}`,
    market,
    odds: 1.25,
    strategy: 'dnb',
    kickoff: new Date(KICK).toISOString(),
    home: extra.home || 'Aston Villa',
    away: extra.away || 'Crystal Palace',
  };
}

function results(resolver, clock, hooks = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'bp-f5-'));
  return createResults({ dir, now: () => clock.value, resolver, log: { log() {}, error() {} }, ...hooks });
}

function fixed(verdicts) {
  return { resolveMany: async (matches) => new Map(matches.map((m) => [m.id, verdicts[m.id] || { kind: 'pending' }])), status: () => ({}) };
}

test('DNB draws, postponed, not-played and abandoned matches grade VOID, never lost', async () => {
  assert.equal(gradePick('dnb-home', { home: 3, away: 3 }), 'void');
  const clock = { value: KICK + 3 * 3600_000 };
  const rec = results(fixed({
    1: { kind: 'final', ft: { home: 3, away: 3 }, ht: { home: 1, away: 2 }, source: 'sportradar-day' },
    2: { kind: 'void', reason: 'Postponed', source: 'livescore' },
    3: { kind: 'void', reason: 'Not played', source: 'sportradar-day' },
    4: { kind: 'void', reason: 'Abandoned', source: 'livescore' },
  }), clock);
  rec.recordBanker({ code: { id: 'banker:dnb:C1', strategy: 'dnb', code: 'C1' }, picks: [pick(1, 'dnb-home'), pick(2, 'home', { home: 'NK Rudes', away: 'Istra' }), pick(3, 'dc-1x'), pick(4, 'away')] });
  await rec.settle();
  const states = Object.values(rec.record.picks).map((row) => row.status);
  assert.deepEqual(states, ['void', 'void', 'void', 'void']);
  assert.equal(rec.record.codes['banker:dnb:C1'].status, 'void');
});

test('a slip with void legs settles at odds 1 for those legs and still wins', () => {
  assert.equal(settledOdds([{ status: 'won', odds: 1.3 }, { status: 'void', odds: 15 }, { status: 'won', odds: 1.2 }]), 1.56);
});

test('90-minute score only: penalties and extra time are never added', () => {
  const portVale = { Eps: 'AP', Tr1: '2', Tr2: '2', Tr1OR: '2', Tr2OR: '2', Trp1: '3', Trp2: '5', Trh1: '2', Trh2: '0' };
  assert.deepEqual(livescoreOutcome(portVale, KICK, KICK + 4 * 3600_000).ft, { home: 2, away: 2 });
  const rochdale = { Eps: 'AET', Tr1: '2', Tr2: '3', Tr1OR: '2', Tr2OR: '2' };
  assert.deepEqual(livescoreOutcome(rochdale, KICK, KICK + 4 * 3600_000).ft, { home: 2, away: 2 });
  const sr = { status: { _id: 120, name: 'AP' }, periods: { ft: { home: 2, away: 2 }, p1: { home: 2, away: 0 } }, result: { home: 5, away: 7 } };
  assert.deepEqual(sportradarOutcome(sr, 'sportradar-day', KICK, KICK).ft, { home: 2, away: 2 });
});

test('in-play is pending; not started 6 h after kick-off is void; sources that disagree stay open', () => {
  assert.equal(sportradarOutcome({ status: { _id: 7, name: '2nd half' } }, 'sportradar-day', KICK, KICK + 3600_000).kind, 'pending');
  assert.equal(sportradarOutcome({ status: { _id: 0, name: 'Not started' } }, 'sportradar-day', KICK, KICK + 7 * 3600_000).reason, 'Not played');
  const verdict = combineOutcomes([
    { kind: 'final', ft: { home: 0, away: 0 }, source: 'sportradar-day' },
    { kind: 'final', ft: { home: 1, away: 0 }, source: 'livescore' },
  ]);
  assert.equal(verdict.kind, 'conflict');
});

test('a disagreement leaves the leg open and flags it', async () => {
  const clock = { value: KICK + 3 * 3600_000 };
  const rec = results(fixed({ 9: { kind: 'conflict', note: 'sportradar-day 0-0, livescore 1-0' } }), clock);
  rec.recordBanker({ code: { id: 'banker:x:C9', strategy: 'x', code: 'C9' }, picks: [pick(9, 'over15', { home: 'Cliftonville', away: 'Bangor' })] });
  await rec.settle();
  const row = Object.values(rec.record.picks)[0];
  assert.equal(row.status, 'open');
  assert.equal(row.conflict, true);
  assert.match(row.note, /disagree/);
});

test('fails over from Sportradar (403) to Livescore and grades from it', async () => {
  const clock = { value: KICK + 3 * 3600_000 };
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (String(url).includes('sportradar')) return { ok: false, status: 403, json: async () => ({}) };
    if (String(url).includes('livescore')) {
      return {
        ok: true,
        json: async () => ({ Stages: [{ Events: [{ Eid: '1', Esd: 20261205150000, T1: [{ Nm: 'Aston Villa' }], T2: [{ Nm: 'Crystal Palace' }], Eps: 'FT', Tr1OR: '3', Tr2OR: '3', Trh1: '1', Trh2: '2' }] }] }),
      };
    }
    return { ok: false, status: 500, json: async () => ({}) };
  };
  const resolver = createScoreResolver({ fetchImpl, now: () => clock.value, log: { error() {} } });
  const rec = results(resolver, clock);
  rec.recordBanker({ code: { id: 'banker:dnb:C2', strategy: 'dnb', code: 'C2' }, picks: [pick(77, 'dnb-home'), pick(77, 'over25')] });
  await rec.settle();
  const rows = Object.values(rec.record.picks);
  assert.deepEqual(rows.map((row) => row.status), ['void', 'won']);
  assert.equal(rows[1].source, 'livescore');
  assert.equal(rows[1].ft, '3-3');
  const health = rec.health();
  assert.ok(health.sources['sportradar-day'].errors >= 1);
  assert.ok(health.sources.livescore.ok >= 1);
});

test('a source that keeps failing rests on a backoff and is skipped', () => {
  let t = 0;
  const breaker = createBreaker({ threshold: 3, baseMs: 60_000, now: () => t });
  for (let i = 0; i < 3; i += 1) breaker.failure('sportradar-match', new Error('403'));
  assert.equal(breaker.allowed('sportradar-match'), false);
  assert.equal(breaker.allowed('livescore'), true);
  t = 61_000;
  assert.equal(breaker.allowed('sportradar-match'), true);
  breaker.failure('sportradar-match', new Error('403'));
  assert.equal(breaker.allowed('sportradar-match'), false);
  assert.equal(breaker.status()['sportradar-match'].errorRate, 1);
});

test('a match no source can resolve never starves newer matches', async () => {
  const clock = { value: KICK + 3 * 3600_000 };
  const seen = [];
  const resolver = { resolveMany: async (matches) => { seen.push(matches.map((m) => m.id)); return new Map(); }, status: () => ({}) };
  const rec = results(resolver, clock);
  rec.recordBanker({ code: { id: 'banker:a:A', strategy: 'a', code: 'A' }, picks: [pick(1, 'over15'), pick(2, 'over15')] });
  await rec.settle();
  clock.value += 11 * 60_000;
  rec.recordBanker({ code: { id: 'banker:a:B', strategy: 'a', code: 'B' }, picks: [pick(3, 'over15')] });
  await rec.settle();
  assert.equal(seen[1][0], 3, 'the never-checked match goes first');
});

test('stall detection: nothing settled for 3 h while matches are due raises attention and an alert', async () => {
  const clock = { value: KICK };
  const alerts = [];
  const rec = results(fixed({}), clock, { onStall: (row) => alerts.push(row) });
  rec.recordBanker({ code: { id: 'banker:a:S', strategy: 'a', code: 'S' }, picks: [pick(5, 'over15'), pick(6, 'over15'), pick(7, 'over15')] });
  clock.value = KICK + 3.5 * 3600_000;
  await rec.settle();
  assert.equal(rec.health().stalled, true);
  assert.equal(alerts.length, 1);
  clock.value += 4 * 3600_000;
  assert.ok(rec.health().openOverdue >= 1);
});

test('per-code and per-rung leg membership is stored on the record', () => {
  const clock = { value: KICK - 3600_000 };
  const rec = results(fixed({}), clock);
  const legs = [pick(1, 'over15'), pick(2, 'over15'), pick(3, 'over15')].map((row) => ({ ...row, key: `banker:nerdyladder:2026-12-05:${row.eventId}|over15` }));
  rec.recordBanker({ code: { id: 'banker:nerdyladder:R10', strategy: 'nerdyladder', code: 'R10', rung: 10 }, picks: legs.slice(0, 2) });
  rec.recordBanker({ code: { id: 'banker:nerdyladder:R15', strategy: 'nerdyladder', code: 'R15', rung: 15 }, picks: legs });
  assert.equal(rec.record.codes['banker:nerdyladder:R10'].legs.length, 2);
  assert.equal(rec.record.codes['banker:nerdyladder:R15'].legs.length, 3);
  assert.equal(rec.record.codes['banker:nerdyladder:R15'].rung, 15);
});

test('booked odds freeze at kick-off; a wild pre-kick-off jump is a bad read', () => {
  const clock = KICK + 3600_000;
  const prior = { odds: 1.28, bookedOdds: 1.28, kickMs: KICK };
  assert.equal(frozenPrice(prior, { odds: 15, kickMs: KICK }, clock).odds, 1.28);
  const early = KICK - 3600_000;
  assert.equal(frozenPrice(prior, { odds: 1.33, kickMs: KICK }, early).odds, 1.33);
  const bad = frozenPrice(prior, { odds: 17, kickMs: KICK }, early);
  assert.equal(bad.odds, 1.28);
  assert.equal(bad.suspect, true);
  assert.equal(readScore({}, { status: 'Ended AP', score: '5-7' }), '');
  assert.equal(readScore({ gradeStatus: 'won', ft: '2-2' }, { score: '5-7' }), '2-2');
});

test('a started code stays visible after a failed readback and is locked against rebuilds', () => {
  const row = { code: 'DK9Y6A', readOk: true, firstKick: KICK, legs: [{ kickMs: KICK }, { kickMs: KICK + 7200_000 }] };
  assert.equal(keepAfterFailedRead(row, KICK + 60_000), true);
  assert.equal(isLockedCode(row, KICK + 60_000), true);
  assert.equal(isLockedCode(row, KICK - 60_000), false);
});

test('names match across sources, a weak match is no match', () => {
  const rows = [{ home: 'Port Vale', away: 'Leyton Orient', kickMs: KICK }, { home: 'Port Vale U21', away: 'Wigan', kickMs: KICK }];
  assert.equal(matchByNames(rows, { home: 'Port Vale', away: 'Leyton Orient London', kickMs: KICK })?.away, 'Leyton Orient');
  assert.equal(matchByNames(rows, { home: 'Stoke', away: 'Leyton Orient', kickMs: KICK }), null);
});

import { catchUpDue } from './banker.mjs';

test('catch-up: after a boot, or when today has no code, empty daily slots are retried every 10 minutes', () => {
  const boot = Date.parse('2026-12-05T23:44:00Z');
  const midnight = Date.parse('2026-12-06T00:00:00Z');
  assert.equal(catchUpDue({ clock: midnight, bootAt: boot, lastAt: 0, todayCodes: 12 }), true, 'inside 6 h of a boot');
  assert.equal(catchUpDue({ clock: midnight + 5 * 60_000, bootAt: boot, lastAt: midnight, todayCodes: 0 }), false, 'throttled');
  assert.equal(catchUpDue({ clock: midnight + 11 * 60_000, bootAt: boot, lastAt: midnight, todayCodes: 0 }), true);
  const later = boot + 8 * 3600_000;
  assert.equal(catchUpDue({ clock: later, bootAt: boot, lastAt: 0, todayCodes: 20 }), false, 'a healthy board is left alone');
  assert.equal(catchUpDue({ clock: later, bootAt: boot, lastAt: 0, todayCodes: 0 }), true, 'an empty board is retried');
});

import { fetchUpcoming } from './bankerFeed.mjs';

test('upcoming board: one complete read is shared; a thin rate-limited read falls back to it', async () => {
  let calls = 0;
  let limited = false;
  const event = (n) => ({ eventId: `sr:match:${n}`, homeTeamName: 'H', awayTeamName: 'A', estimateStartTime: Date.now() + 3600_000, sport: { category: { tournament: { id: 't1' } } } });
  const request = async () => {
    calls += 1;
    if (limited) return null;
    return { bizCode: 10000, data: { totalNum: 3, tournaments: [{ events: [event(1), event(2), event(3)] }] } };
  };
  let clock = 1_000_000;
  const first = await fetchUpcoming(request, { now: () => clock });
  assert.equal(first.events.length, 3);
  const callsAfterFirst = calls;
  const second = await fetchUpcoming(request, { now: () => clock + 60_000 });
  assert.equal(calls, callsAfterFirst, 'the second slot reuses the read');
  assert.equal(second.events.length, first.events.length);
  limited = true;
  clock += 11 * 60_000;
  const thin = await fetchUpcoming(request, { now: () => clock });
  assert.equal(thin.events.length, first.events.length, 'a rate-limited read keeps the last complete board');
});

test('a quiet night with only old unlisted picks open is not a stall', async () => {
  const clock = { value: KICK };
  const alerts = [];
  const rec = results(fixed({}), clock, { onStall: (row) => alerts.push(row) });
  rec.recordBanker({ code: { id: 'banker:a:Q', strategy: 'a', code: 'Q' }, picks: [pick(5, 'over15'), pick(6, 'over15'), pick(7, 'over15')] });
  clock.value = KICK + 3.5 * 3600_000;
  await rec.settle();
  assert.equal(rec.health().stalled, true, 'matches that just finished and did not settle are a stall');
  // Two days later nothing new has kicked off: the same old open picks must not keep the alarm on.
  clock.value = KICK + 50 * 3600_000;
  const before = alerts.length;
  await rec.settle();
  assert.equal(rec.health().stalled, false);
  assert.equal(alerts.length, before);
  assert.ok(rec.health().openOverdue >= 3, 'old open picks are still reported as overdue');
});

test('a small-league match no other source lists settles from SportyBet event detail (90-minute score only)', async () => {
  const clock = { value: KICK + 4 * 3600_000 };
  const fetchImpl = async (url) => {
    if (String(url).includes('sportybet.com/api/gh/factsCenter/event')) {
      assert.match(String(url), /eventId=sr%3Amatch%3A88/);
      return { ok: true, status: 200, json: async () => ({ bizCode: 10000, data: { matchStatus: 'AET', setScore: '3:2', gameScore: ['1:0', '1:2', '1:0'] } }) };
    }
    return { ok: false, status: 500, json: async () => ({}) };
  };
  const resolver = createScoreResolver({ fetchImpl, now: () => clock.value, log: { error() {} } });
  const rec = results(resolver, clock);
  rec.recordBanker({ code: { id: 'banker:dnb:W1', strategy: 'dnb', code: 'W1' }, picks: [pick(88, 'over25', { home: 'Ynyshir Albions', away: 'Afan Lido' })] });
  await rec.settle();
  const row = Object.values(rec.record.picks)[0];
  assert.equal(row.status, 'won');
  assert.equal(row.ft, '2-2', 'extra time is not added');
  assert.equal(row.source, 'sportybet');
});

test('the results store keeps the Football.com code beside the SportyBet code, and picks up a later one', () => {
  const clock = { value: KICK - 3600_000 };
  const rec = results(fixed({}), clock);
  rec.recordBanker({ code: { id: 'banker:nerdytips:EAVL5Q', strategy: 'nerdytips', code: 'EAVL5Q' }, picks: [pick(11, 'over15')] });
  assert.equal(rec.record.codes['banker:nerdytips:EAVL5Q'].footballCode, '');
  rec.recordBanker({ code: { id: 'banker:nerdytips:EAVL5Q', strategy: 'nerdytips', code: 'EAVL5Q', footballCode: 'FB1234', footballLegs: 27, footballMissing: ['Mudhar vs Al Taraji'] }, picks: [pick(11, 'over15')] });
  const row = rec.record.codes['banker:nerdytips:EAVL5Q'];
  assert.equal(row.footballCode, 'FB1234');
  assert.equal(row.footballLink, 'https://www.football.com/gh/?shareCode=FB1234');
  assert.equal(row.footballLegs, 27);
  assert.deepEqual(row.footballMissing, ['Mudhar vs Al Taraji']);
});

test('SportyBet lookups rotate through a backlog instead of asking the same unlisted matches every pass', async () => {
  const clock = { value: KICK + 4 * 3600_000 };
  const asked = [];
  const fetchImpl = async (url) => {
    const found = String(url).match(/sr%3Amatch%3A(\d+)/);
    if (found && String(url).includes('sportybet.com')) {
      asked.push(Number(found[1]));
      return { ok: true, status: 200, json: async () => ({ data: { matchStatus: 'Not start' } }) };
    }
    return { ok: false, status: 500, json: async () => ({}) };
  };
  const resolver = createScoreResolver({ fetchImpl, now: () => clock.value, log: { error() {} }, sportybetLookups: 2 });
  const matches = [1, 2, 3, 4].map((id) => ({ id, home: `H${id}`, away: `A${id}`, kickMs: KICK }));
  await resolver.resolveMany(matches);
  clock.value += 10 * 60_000;
  await resolver.resolveMany(matches);
  assert.deepEqual(asked.sort(), [1, 2, 3, 4]);
});

test('a rate-limited SportyBet read (200 with bizCode 19411) is an error, not an answer, and the match is asked again in 10 minutes', async () => {
  const clock = { value: Date.parse('2026-12-15T13:00:00.000Z') + 4 * 3600_000 };
  let limited = true;
  let asked = 0;
  const fetchImpl = async (url) => {
    if (String(url).includes('sportybet.com/api/gh/factsCenter/event')) {
      asked += 1;
      if (limited) return { ok: true, status: 200, json: async () => ({ bizCode: 19411, innerMsg: 'Rate Limit Exceeded' }) };
      // CO Medenine 2-1 Stade Gabesien, Tunisia Ligue 2, 15 Dec 2026 (sr:match:77649542): halves 1:1 and 1:0.
      return { ok: true, status: 200, json: async () => ({ bizCode: 10000, data: { matchStatus: 'Ended', status: 3, setScore: '2:1', gameScore: ['1:1', '1:0'] } }) };
    }
    return { ok: false, status: 403, json: async () => ({}) };
  };
  const resolver = createScoreResolver({ fetchImpl, now: () => clock.value, log: { error() {} }, relay: null });
  const rec = results(resolver, clock);
  const leg = { ...pick(77649542, 'away', { home: 'CO Medenine', away: 'Stade Gabesien' }), kickoff: '2026-12-15T13:00:00.000Z' };
  rec.recordBanker({ code: { id: 'banker:nerdym-away:8U2JPV', strategy: 'nerdym-away', code: '8U2JPV' }, picks: [leg] });
  await rec.settle();
  let row = Object.values(rec.record.picks)[0];
  assert.equal(row.status, 'open');
  assert.equal(resolver.status().sportybet.errors, 1, 'a 19411 body counts as a failed read');
  assert.equal(resolver.status().sportybet.ok, 0);
  limited = false;
  clock.value += 11 * 60_000;
  await rec.settle();
  row = Object.values(rec.record.picks)[0];
  assert.equal(asked, 2, 'asked again after 10 minutes, not an hour');
  assert.equal(row.status, 'lost');
  assert.equal(row.ft, '2-1');
  assert.equal(row.source, 'sportybet');
});

test('SportyBet event detail goes through the WARP relay first, then the direct read', async () => {
  const clock = { value: KICK + 4 * 3600_000 };
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const text = String(url);
    if (text.startsWith('http://127.0.0.1:5710/event')) {
      calls.push('relay');
      assert.equal(init.headers['x-relay-key'], 'k1');
      assert.match(text, /eventId=sr%3Amatch%3A91/);
      return { ok: true, status: 200, json: async () => ({ bizCode: 10000, data: { matchStatus: 'Ended', setScore: '0:2', gameScore: ['0:1', '0:1'] } }) };
    }
    if (text.includes('sportybet.com')) calls.push('direct');
    return { ok: false, status: 403, json: async () => ({}) };
  };
  const resolver = createScoreResolver({ fetchImpl, now: () => clock.value, log: { error() {} }, relay: sportybetRelay({ LIVE_RELAY_URL: 'http://127.0.0.1:5710', LIVE_RELAY_KEY: 'k1' }) });
  const verdicts = await resolver.resolveMany([{ id: 91, home: 'SC Moknine', away: 'CS Korba', kickMs: KICK }]);
  assert.deepEqual(calls, ['relay']);
  assert.equal(verdicts.get(91).kind, 'final');
  assert.deepEqual(verdicts.get(91).ft, { home: 0, away: 2 });
  assert.equal(sportybetRelay({ LIVE_RELAY_URL: 'http://evil.example:5710', LIVE_RELAY_KEY: 'k' }), null, 'plain http only to this machine');
  assert.equal(sportybetEventData({ bizCode: 19411, message: 'Betspapa is backing off' }), null);
});
