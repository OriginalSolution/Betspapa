import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createDeviceBook, relayConfig, startPushWatch } from './push.mjs';
import { createRelay, keyMatches, upstreamFor } from '../relay/server.mjs';

test('relay is off unless both env vars are set and the URL is https', () => {
  assert.equal(relayConfig({}), null);
  assert.equal(relayConfig({ LIVE_RELAY_URL: 'https://r.example' }), null);
  assert.equal(relayConfig({ LIVE_RELAY_KEY: 'k' }), null);
  assert.equal(relayConfig({ LIVE_RELAY_URL: 'http://r.example', LIVE_RELAY_KEY: 'k' }), null);
  assert.deepEqual(relayConfig({ LIVE_RELAY_URL: 'https://r.example/', LIVE_RELAY_KEY: 'k' }), { url: 'https://r.example', key: 'k' });
});

test('relay only maps the two watcher reads and checks the key in constant time', () => {
  assert.match(upstreamFor(new URL('http://x/live')), /liveOrPrematchEvents\?sportId=sr%3Asport%3A1$/);
  assert.match(upstreamFor(new URL('http://x/event?eventId=sr:match:123')), /factsCenter\/event\?eventId=sr%3Amatch%3A123$/);
  assert.equal(upstreamFor(new URL('http://x/event?eventId=../../etc')), null);
  assert.equal(upstreamFor(new URL('http://x/anything-else')), null);
  assert.equal(keyMatches('abc', 'abc'), true);
  assert.equal(keyMatches('abd', 'abc'), false);
  assert.equal(keyMatches('abc', ''), false);
  assert.equal(keyMatches(undefined, 'abc'), false);
});

test('relay server refuses callers without the key and passes the SportyBet answer through', async () => {
  const seen = [];
  const server = createRelay({
    key: 'secret-key',
    fetchImpl: async (url) => {
      seen.push(url);
      return { ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), text: async () => '{"bizCode":19411,"message":"limited"}' };
    },
  });
  await new Promise((resolve) => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(`${base}/live`)).status, 404);
    assert.equal((await fetch(`${base}/live`, { headers: { 'x-relay-key': 'wrong' } })).status, 404);
    assert.equal((await fetch(`${base}/other`, { headers: { 'x-relay-key': 'secret-key' } })).status, 404);
    assert.equal(seen.length, 0, 'nothing reaches SportyBet without the key');
    const ok = await fetch(`${base}/live`, { headers: { 'x-relay-key': 'secret-key' } });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).bizCode, 19411);
    assert.equal(seen.length, 1);
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

function harness({ relay }) {
  const dir = mkdtempSync(join(tmpdir(), 'betspapa-relay-'));
  const book = createDeviceBook(dir);
  const state = { now: 1_000_000, relayMode: 'ok', directMode: 'ok', calls: [] };
  const rows = [{ eventId: 'sr:match:1', homeTeamName: 'Hearts', awayTeamName: 'Kotoko', matchStatus: 'H2', status: 1, setScore: '0:0', playedSeconds: '10:00' }];
  const livePayload = { data: [{ name: 'League', categoryName: 'Ghana', events: rows }] };
  const limited = { bizCode: 19411, innerMsg: 'Rate Limit Exceeded' };
  const fetchImpl = async (url, init) => {
    if (String(url).startsWith('https://relay.test')) {
      state.calls.push(['relay', init?.headers?.['x-relay-key']]);
      if (state.relayMode === 'down') throw new Error('relay asleep');
      return { ok: true, json: async () => (state.relayMode === 'limited' ? limited : livePayload) };
    }
    state.calls.push(['direct']);
    return { ok: true, json: async () => (state.directMode === 'limited' ? limited : livePayload) };
  };
  const watch = startPushWatch({
    dir, book, env: {}, fetchImpl, log() {}, now: () => state.now, relay,
    detailImpl: async () => null,
    livescore: { rows: async () => [] },
  });
  return { watch, state };
}

test('with the relay on, a good relay read means no direct read', async () => {
  const { watch, state } = harness({ relay: { url: 'https://relay.test', key: 'k1' } });
  await watch.tick();
  assert.deepEqual(state.calls, [['relay', 'k1']]);
  assert.equal(watch.stats().feedVia, 'relay');
  assert.equal(watch.stats().relayOn, true);
  assert.equal(watch.stats().feedOk, true);
});

test('when the relay is down or throttled the watcher reads directly', async () => {
  const { watch, state } = harness({ relay: { url: 'https://relay.test', key: 'k1' } });
  state.relayMode = 'down';
  await watch.tick();
  assert.deepEqual(state.calls.map((c) => c[0]), ['relay', 'direct']);
  assert.equal(watch.stats().feedVia, 'direct');
  assert.equal(watch.stats().relayFailed, 1);
  assert.match(watch.stats().relayError, /asleep/);
  state.calls.length = 0;
  state.relayMode = 'limited';
  state.now += 25_000;
  await watch.tick();
  assert.deepEqual(state.calls.map((c) => c[0]), ['relay', 'direct']);
  assert.equal(watch.stats().feedOk, true);
});

test('with the relay unset nothing changes: direct reads only', async () => {
  const { watch, state } = harness({ relay: null });
  await watch.tick();
  assert.deepEqual(state.calls, [['direct']]);
  assert.equal(watch.stats().relayOn, false);
  assert.equal(watch.stats().feedVia, 'direct');
});

test('both throttled still names the rate limit and pauses', async () => {
  const { watch, state } = harness({ relay: { url: 'https://relay.test', key: 'k1' } });
  state.relayMode = 'limited';
  state.directMode = 'limited';
  await watch.tick();
  assert.equal(watch.stats().rateLimited, true);
  assert.match(watch.stats().feedError, /19411/);
});
