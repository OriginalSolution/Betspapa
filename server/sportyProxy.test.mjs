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
  clock += 75_001;
  assert.equal(await pacer.turn(), true);
  pacer.limited();
  pacer.limited();
  clock += 100_000;
  assert.equal(await pacer.turn(), false, 'repeat limits back off longer');
});
