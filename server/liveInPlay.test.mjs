import assert from 'node:assert/strict';
import test from 'node:test';
import { LIVE_DIRECT_TIMEOUT_MS, LIVE_RELAY_TIMEOUT_MS, readLiveInPlay } from './liveInPlay.mjs';

const livePayload = { data: [{ name: 'League', events: [{ eventId: 'sr:match:1' }] }] };
const env = { LIVE_RELAY_URL: 'https://relay.test', LIVE_RELAY_KEY: 'k1' };

test('relay timeouts match the goal-alert watcher', () => {
  assert.equal(LIVE_RELAY_TIMEOUT_MS, 20_000);
  assert.equal(LIVE_DIRECT_TIMEOUT_MS, 45_000);
});

test('when the relay is configured a good relay read skips SportyBet', async () => {
  const calls = [];
  const payload = await readLiveInPlay({
    env,
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), key: init?.headers?.['x-relay-key'], signal: init?.signal });
      return { ok: true, json: async () => livePayload };
    },
  });
  assert.deepEqual(payload, livePayload);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://relay.test/live');
  assert.equal(calls[0].key, 'k1');
  assert.ok(calls[0].signal);
});

test('when the relay is down or returns no list, /api/live falls back to SportyBet', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(String(url));
    if (String(url).startsWith('https://relay.test')) {
      if (calls.filter((item) => item.startsWith('https://relay.test')).length === 1) throw new Error('relay asleep');
      return { ok: true, json: async () => ({ bizCode: 19411, message: 'limited' }) };
    }
    assert.ok(init?.signal);
    return { ok: true, json: async () => livePayload };
  };
  const down = await readLiveInPlay({ env, fetchImpl });
  assert.deepEqual(down, livePayload);
  assert.deepEqual(calls, ['https://relay.test/live', 'https://www.sportybet.com/api/gh/factsCenter/liveOrPrematchEvents?sportId=sr%3Asport%3A1']);

  calls.length = 0;
  const limited = await readLiveInPlay({ env, fetchImpl });
  assert.deepEqual(limited, livePayload);
  assert.equal(calls[0], 'https://relay.test/live');
  assert.match(calls[1], /liveOrPrematchEvents/);
});

test('with the relay unset the direct SportyBet read is unchanged', async () => {
  const calls = [];
  const payload = await readLiveInPlay({
    env: {},
    fetchImpl: async (url, init) => {
      calls.push(String(url));
      assert.ok(init?.signal);
      return { ok: true, json: async () => livePayload };
    },
  });
  assert.deepEqual(payload, livePayload);
  assert.equal(calls.length, 1);
  assert.match(calls[0], /liveOrPrematchEvents/);
});
