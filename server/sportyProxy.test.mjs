import test from 'node:test';
import assert from 'node:assert/strict';
import { curlArgs, socksFor } from './sportyProxy.mjs';

test('only bookmaker hosts use the SOCKS egress, and only when SPORTY_SOCKS is set', () => {
  const env = { SPORTY_SOCKS: 'socks5h://127.0.0.1:41080' };
  assert.equal(socksFor('https://www.sportybet.com/api/gh/factsCenter/event', env), 'socks5h://127.0.0.1:41080');
  assert.equal(socksFor('https://www.football.com/api/gh/orders/share', env), 'socks5h://127.0.0.1:41080');
  assert.equal(socksFor('https://stats.fn.sportradar.com/x', env), '');
  assert.equal(socksFor('https://nerdytips.com/login', env), '');
  assert.equal(socksFor('https://www.sportybet.com/api', {}), '');
  assert.equal(socksFor('https://www.sportybet.com/api', { SPORTY_SOCKS: 'http://x' }), '');
});

test('curl arguments resolve DNS through the proxy and read the body from stdin', () => {
  const args = curlArgs({ url: 'https://www.sportybet.com/a', method: 'POST', headers: { Accept: 'application/json' }, hasBody: true, proxy: 'socks5://127.0.0.1:41080' });
  assert.ok(args.includes('socks5h://127.0.0.1:41080'));
  assert.ok(args.includes('@-'));
  assert.equal(args.at(-1), 'https://www.sportybet.com/a');
});

import { createFeedPacer } from './sportyProxy.mjs';

test('the pacer spaces reads out and stops all traffic while SportyBet is cooling', async () => {
  let clock = 1000;
  const waits = [];
  const pacer = createFeedPacer({ now: () => clock, sleep: async (ms) => { waits.push(ms); clock += ms; }, gapMs: 400 });
  assert.equal(await pacer.turn(), true);
  assert.equal(await pacer.turn(), true);
  assert.deepEqual(waits, [400]);
  pacer.limited();
  assert.equal(await pacer.turn(), false);
  clock += 180_001;
  assert.equal(await pacer.turn(), true);
  pacer.limited();
  pacer.limited();
  clock += 300_000;
  assert.equal(await pacer.turn(), false, 'repeat limits back off longer');
});

test('the pacer refuses a slot rather than waiting without bound, and abort releases a waiter', async () => {
  let clock = 1000;
  const pacer = createFeedPacer({
    now: () => clock,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    gapMs: 10_000,
    maxWaitMs: 50,
  });
  assert.equal(await pacer.turn(), true);
  assert.equal(await pacer.turn(), false, 'a wait longer than the ceiling is refused');
  const ac = new AbortController();
  const waiting = createFeedPacer({
    now: () => clock,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    gapMs: 40,
    maxWaitMs: 1_000,
  });
  assert.equal(await waiting.turn(), true);
  const pending = waiting.turn(ac.signal);
  ac.abort();
  await assert.rejects(pending, /abort/i);
});

import { installSportyProxy } from './sportyProxy.mjs';

test('the installed wrapper shares one catalogue page read and backs off after a 19411', async () => {
  let calls = 0;
  let body = JSON.stringify({ bizCode: 10000, data: { totalNum: 1, tournaments: [] } });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { calls += 1; return new Response(body, { status: 200 }); };
  try {
    assert.equal(installSportyProxy({}), true);
    const url = 'https://www.sportybet.com/api/gh/factsCenter/pcUpcomingEvents?pageNum=1';
    const first = await (await fetch(url)).json();
    const second = await (await fetch(url)).json();
    assert.equal(first.bizCode, 10000);
    assert.equal(second.bizCode, 10000);
    assert.equal(calls, 1, 'the second read came from the cache');
    body = JSON.stringify({ bizCode: 19411, innerMsg: 'Rate Limit Exceeded' });
    const limited = await (await fetch('https://www.sportybet.com/api/gh/factsCenter/event?eventId=sr:match:1')).json();
    assert.equal(limited.bizCode, 19411);
    const before = calls;
    const backoff = await (await fetch('https://www.sportybet.com/api/gh/factsCenter/event?eventId=sr:match:2')).json();
    assert.equal(backoff.bizCode, 19411);
    assert.equal(calls, before, 'no request is sent while cooling');
    await fetch('https://stats.fn.sportradar.com/x');
    assert.equal(calls, before + 1, 'other hosts are untouched');
  } finally {
    globalThis.fetch = realFetch;
  }
});
