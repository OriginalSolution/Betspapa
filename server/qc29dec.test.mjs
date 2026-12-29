import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createResults } from './results.mjs';
import { createScoreResolver } from './scoreSources.mjs';
import { loadHistories } from './history.mjs';
import { captureBooked, learnPath, readJsonl, settleBooked } from './learnLog.mjs';
import { resetStatsFetch } from './statsFetch.mjs';

const KICK = Date.parse('2026-12-28T15:00:00.000Z');

function pick(id, market, extra = {}) {
  return {
    key: `banker:X:sr:match:${id}|${market}`,
    eventId: `sr:match:${id}`,
    market,
    odds: 1.25,
    strategy: 'oneup',
    kickoff: extra.kickoff || new Date(KICK).toISOString(),
    home: extra.home || 'Chelmsford',
    away: extra.away || 'Braintree',
  };
}

function results(resolver, clock, hooks = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'bp-qc29-'));
  return createResults({ dir, now: () => clock.value, resolver, log: { log() {}, error() {} }, ...hooks });
}

function refused() {
  return { ok: false, status: 403, json: async () => ({}) };
}

function srDayBody(id, ft, home = 'Chelmsford', away = 'Braintree') {
  return {
    doc: [{
      data: [{
        _sid: 1,
        realcategories: [{
          tournaments: [{
            matches: [{
              _id: id,
              status: { _id: 100, name: 'Ended' },
              periods: { ft, p1: { home: 1, away: 0 } },
              teams: { home: { name: home }, away: { name: away } },
            }],
          }],
        }],
      }],
    }],
  };
}

function srInfoBody(id, ft, home = 'Chelmsford', away = 'Braintree') {
  return {
    doc: [{
      data: {
        match: {
          _id: id,
          status: { _id: 100, name: 'Ended' },
          periods: { ft, p1: { home: ft.home, away: 0 } },
          teams: { home: { name: home }, away: { name: away } },
        },
      },
    }],
  };
}

function espnBody(home, away, hs, as) {
  return {
    events: [{
      id: 'e1',
      date: new Date(KICK).toISOString(),
      competitions: [{
        status: { type: { name: 'STATUS_FULL_TIME' } },
        competitors: [
          { homeAway: 'home', score: String(hs), team: { displayName: home } },
          { homeAway: 'away', score: String(as), team: { displayName: away } },
        ],
      }],
    }],
  };
}

function lastXBody(uid) {
  return {
    doc: [{
      data: {
        matches: [{
          _id: 9001,
          teams: { home: { uid, name: 'Chelmsford' }, away: { uid: uid + 1, name: 'Braintree' } },
          result: { home: 2, away: 3 },
          periods: { ft: { home: 2, away: 3 }, p1: { home: 1, away: 1 } },
          time: { uts: 1_700_000_000 },
        }],
      },
    }],
  };
}

test('a resolver that never returns is abandoned, waiters are released, and the next tick updates lastRunAt', async () => {
  resetStatsFetch();
  const clock = { value: KICK + 3 * 3600_000 };
  let hang = true;
  let late = false;
  const releases = [];
  const logs = [];
  const resolver = {
    resolveMany: async () => {
      if (hang) await new Promise((resolve) => { releases.push(resolve); });
      const ft = late ? { home: 9, away: 9 } : { home: 2, away: 3 };
      return new Map([[15, { kind: 'final', ft, ht: { home: 1, away: 1 }, source: 'livescore' }]]);
    },
    status: () => ({}),
  };
  const rec = results(resolver, clock, {
    settleStuckMs: 40,
    settlePassMs: 5_000,
    log: { log() {}, error: (line) => logs.push(String(line)) },
  });
  rec.recordBanker({ code: { id: 'banker:x:H1', strategy: 'x', code: 'H1' }, picks: [pick(15, 'over15')] });
  const first = rec.settle();
  const waitHang = Date.now();
  while (releases.length < 1 && Date.now() - waitHang < 500) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(releases.length, 1);
  assert.equal(rec.health().lastRunAt, '');
  clock.value += 80;
  hang = false;
  const graded = await rec.settle();
  assert.equal(graded, 1);
  assert.ok(rec.health().lastRunAt, 'the recovering tick updates lastRunAt');
  assert.equal(Object.values(rec.record.picks)[0].ft, '2-3');
  assert.equal(await first, 0, 'the abandoned waiter is released');
  late = true;
  releases[0]();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(Object.values(rec.record.picks)[0].ft, '2-3', 'a late abandoned pass cannot rewrite the later grade');
  assert.match(logs.join('\n'), /Settlement pass hung/);
});

test('a timeline lookup that never returns is abandoned and the next tick updates lastRunAt', async () => {
  resetStatsFetch();
  const clock = { value: KICK + 3 * 3600_000 };
  let hangTimeline = true;
  const rec = createResults({
    dir: mkdtempSync(join(tmpdir(), 'bp-qc29-tl-')),
    now: () => clock.value,
    settleStuckMs: 40,
    settlePassMs: 80,
    log: { log() {}, error() {} },
    resolver: {
      resolveMany: async () => new Map([[21, { kind: 'final', ft: { home: 1, away: 2 }, ht: { home: 1, away: 0 }, source: 'livescore' }]]),
      status: () => ({}),
    },
    fetchImpl: async (url) => {
      if (String(url).includes('match_timeline') && hangTimeline) await new Promise(() => {});
      return { ok: true, json: async () => ({ doc: [{ data: { events: [{ type: 'goal', result: { home: 1, away: 0 } }, { type: 'goal', result: { home: 1, away: 1 } }, { type: 'goal', result: { home: 1, away: 2 } }] } }] }) };
    },
  });
  rec.recordBanker({ code: { id: 'banker:oneup:T1', strategy: 'oneup', code: 'T1' }, picks: [pick(21, '1up-home')] });
  const first = rec.settle();
  await new Promise((resolve) => setTimeout(resolve, 20));
  clock.value += 50;
  hangTimeline = false;
  const recovered = await Promise.race([
    rec.settle(),
    new Promise((_, reject) => setTimeout(() => reject(new Error('recovery tick did not finish')), 1_000)),
  ]);
  assert.equal(typeof recovered, 'number');
  assert.ok(rec.health().lastRunAt, 'the next tick updates lastRunAt after a hung timeline');
  await Promise.race([first, new Promise((resolve) => setTimeout(resolve, 200))]);
});

test('health reports a settlement loop that has stopped running', async () => {
  const clock = { value: KICK };
  const rec = results({ resolveMany: async () => new Map(), status: () => ({}) }, clock);
  rec.recordBanker({ code: { id: 'banker:x:L1', strategy: 'x', code: 'L1' }, picks: [pick(3, 'over15')] });
  await rec.settle();
  clock.value += 11 * 60_000;
  const health = rec.health();
  assert.equal(health.loopStopped, true);
  assert.equal(health.stalled, true);
  assert.match(health.reason, /stopped running/);
});

test('direct 403 with WARP success reads Sportradar day, match_info, ESPN, timeline and team history, and grades a 1UP leg', async () => {
  resetStatsFetch();
  const clock = { value: KICK + 4 * 3600_000 };
  const warpCalls = [];
  const fetchImpl = async (url) => {
    if (String(url).includes('livescore')) return { ok: true, json: async () => ({ Stages: [] }) };
    return refused();
  };
  const warpFetch = async (url) => {
    const text = String(url);
    warpCalls.push(text);
    if (text.includes('event_fullfeed')) return srDayBody(31, { home: 2, away: 1 });
    if (text.includes('match_info')) return srInfoBody(32, { home: 0, away: 1 });
    if (text.includes('espn.com')) return espnBody('Chelmsford', 'Braintree', 2, 3);
    if (text.includes('match_timeline')) {
      return { doc: [{ data: { events: [
        { type: 'goal', result: { home: 1, away: 0 } },
        { type: 'goal', result: { home: 1, away: 1 } },
        { type: 'goal', result: { home: 1, away: 2 } },
      ] } }] };
    }
    if (text.includes('stats_team_lastx')) return lastXBody(55);
    return null;
  };

  const dayResolver = createScoreResolver({ fetchImpl, warpFetch, socks: 'socks5h://127.0.0.1:41080', now: () => clock.value, log: { error() {} }, relay: null });
  const dayVerdict = await dayResolver.resolveMany([{ id: 31, home: 'Chelmsford', away: 'Braintree', kickMs: KICK }]);
  assert.equal(dayVerdict.get(31).kind, 'final');
  assert.deepEqual(dayVerdict.get(31).ft, { home: 2, away: 1 });
  assert.ok(warpCalls.some((url) => url.includes('event_fullfeed')), 'Sportradar day feed used WARP after 403');

  resetStatsFetch();
  const matchResolver = createScoreResolver({
    fetchImpl: async (url) => {
      if (String(url).includes('event_fullfeed')) return { ok: true, json: async () => ({ doc: [{ data: [] }] }) };
      if (String(url).includes('livescore')) return { ok: true, json: async () => ({ Stages: [] }) };
      return refused();
    },
    warpFetch,
    socks: 'socks5h://127.0.0.1:41080',
    now: () => clock.value,
    log: { error() {} },
    relay: null,
  });
  const matchVerdict = await matchResolver.resolveMany([{ id: 32, home: 'Chelmsford', away: 'Braintree', kickMs: KICK }]);
  assert.equal(matchVerdict.get(32).kind, 'final');
  assert.deepEqual(matchVerdict.get(32).ft, { home: 0, away: 1 });
  assert.ok(warpCalls.some((url) => url.includes('match_info/32')), 'Sportradar match_info used WARP after 403');

  resetStatsFetch();
  const espnResolver = createScoreResolver({
    fetchImpl: async (url) => {
      if (String(url).includes('sportradar')) return { ok: true, json: async () => ({ doc: [{ data: [] }] }) };
      if (String(url).includes('livescore')) return { ok: true, json: async () => ({ Stages: [] }) };
      return refused();
    },
    warpFetch,
    socks: 'socks5h://127.0.0.1:41080',
    now: () => clock.value,
    log: { error() {} },
    relay: null,
  });
  const espnVerdict = await espnResolver.resolveMany([{ id: 33, home: 'Chelmsford', away: 'Braintree', kickMs: KICK }]);
  assert.equal(espnVerdict.get(33).kind, 'final');
  assert.deepEqual(espnVerdict.get(33).ft, { home: 2, away: 3 });
  assert.equal(espnVerdict.get(33).source, 'espn');
  assert.ok(warpCalls.some((url) => url.includes('espn.com')), 'ESPN used WARP after 403');

  resetStatsFetch();
  const rec = createResults({
    dir: mkdtempSync(join(tmpdir(), 'bp-qc29-1up-')),
    now: () => clock.value,
    fetchImpl,
    warpFetch,
    socks: 'socks5h://127.0.0.1:41080',
    log: { log() {}, error() {} },
    resolver: {
      resolveMany: async () => new Map([[34, { kind: 'final', ft: { home: 1, away: 2 }, ht: { home: 1, away: 0 }, source: 'livescore' }]]),
      status: () => ({}),
    },
  });
  rec.recordBanker({ code: { id: 'banker:oneup:U1', strategy: 'oneup', code: 'U1' }, picks: [pick(34, '1up-home')] });
  await rec.settle();
  const row = Object.values(rec.record.picks)[0];
  assert.equal(row.status, 'won', 'home 1UP won because the timeline shows a one-goal lead');
  assert.equal(row.ft, '1-2');
  assert.ok(warpCalls.some((url) => url.includes('match_timeline/34')), 'timeline used WARP after 403');

  resetStatsFetch();
  const loaded = await loadHistories([55], {
    fetchImpl: async () => refused(),
    warpFetch,
    socks: 'socks5h://127.0.0.1:41080',
    scoresOnly: true,
    cache: { teams: new Map(), stats: new Map() },
    log() {},
  });
  assert.equal(loaded.teamErrors, 0);
  assert.equal(loaded.histories.get(55)[0].ftHome, 2);
  assert.equal(loaded.histories.get(55)[0].ftAway, 3);
});

test('learn settlement grades an Ended match with no Sportradar score from the results record and does not invent a score', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'learn-qc29-'));
  const kickMs = Date.parse('2026-12-26T15:00:00Z');
  captureBooked({
    dataDir: dir,
    state: {
      codes: {
        a: {
          code: 'QC29AA',
          strategy: 'classic',
          day: '2026-12-26',
          legs: [{
            eventId: 'sr:match:2619',
            home: 'Chelmsford',
            away: 'Braintree',
            league: 'National League',
            kickMs,
            market: 'over15',
            label: 'over15',
            bookedOdds: 1.22,
            odds: 1.22,
          }],
        },
        b: {
          code: 'QC29BB',
          strategy: 'classic',
          day: '2026-12-26',
          legs: [{
            eventId: 'sr:match:9999',
            home: 'Other Town',
            away: 'Nowhere',
            league: 'National League',
            kickMs,
            market: 'over15',
            label: 'over15',
            bookedOdds: 1.22,
            odds: 1.22,
          }],
        },
      },
    },
  });
  mkdirSync(join(dir, 'results'), { recursive: true });
  writeFileSync(join(dir, 'results', 'record.json'), JSON.stringify({
    since: '2026-12-01T00:00:00.000Z',
    picks: {
      'banker:x:sr:match:2619|over15': {
        eventId: 'sr:match:2619',
        home: 'Chelmsford',
        away: 'Braintree',
        ft: '2-3',
        ht: '1-1',
        status: 'won',
        source: 'livescore',
      },
    },
    codes: {},
  }));
  const fetchImpl = async (url) => {
    const text = String(url);
    if (text.includes('match_info/2619')) {
      return {
        ok: true,
        json: async () => ({
          doc: [{ data: { match: { _id: 2619, status: { _id: 100, name: 'Ended' }, teams: { home: { name: 'Chelmsford' }, away: { name: 'Braintree' } } } } }],
        }),
      };
    }
    if (text.includes('match_info/9999')) {
      return {
        ok: true,
        json: async () => ({
          doc: [{ data: { match: { _id: 9999, status: { _id: 100, name: 'Ended' }, teams: { home: { name: 'Other Town' }, away: { name: 'Nowhere' } } } } }],
        }),
      };
    }
    return { ok: false, status: 403, json: async () => ({}) };
  };
  const summary = await settleBooked({
    dataDir: dir,
    fetchImpl,
    now: () => kickMs + 5 * 3600_000,
    resolveScores: false,
  });
  assert.equal(summary.settled, 1);
  assert.equal(summary.waiting, 1, 'a fixture with no reliable score stays waiting');
  const rows = readJsonl(learnPath(dir, 'results.jsonl'));
  const graded = rows.find((row) => row.type === 'leg' && row.code === 'QC29AA');
  assert.equal(graded.outcome, 'won');
  assert.equal(graded.ft, '2-3');
  assert.equal(rows.some((row) => row.code === 'QC29BB'), false);
});
