import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import test from 'node:test';
import { betikaChallenged, betikaJson, betikaLogLine, betikaSocks, isBetikaShare, resetBetikaRoute, socksConnect } from './betikaHttp.mjs';

test('only Betika share calls leave curl', () => {
  assert.equal(isBetikaShare('https://api.betika.com.gh/v2/share/encode'), true);
  assert.equal(isBetikaShare('https://api.betika.com.gh/v2/share/decode?code=REAL1'), true);
  assert.equal(isBetikaShare('https://www.sportybet.com/api/gh/orders/share'), false);
  assert.equal(isBetikaShare('https://betika.com/en-gh/share/REAL1'), false);
  assert.equal(betikaSocks({}), 'socks5h://127.0.0.1:41080');
  assert.equal(betikaSocks({ BETIKA_SOCKS: 'off' }), '');
  assert.equal(betikaSocks({ BETIKA_SOCKS: 'socks5://10.0.0.1:1080' }), 'socks5h://10.0.0.1:1080');
});

test('a Cloudflare challenge is logged with status and a short body, then retried through WARP', async () => {
  resetBetikaRoute();
  const lines = [];
  const calls = [];
  const html = '<!DOCTYPE html><title>Attention Required! | Cloudflare</title>';
  const json = await betikaJson('POST', 'https://api.betika.com.gh/v2/share/encode', {
    body: { betslip: [] },
    env: { BETIKA_SOCKS: 'socks5h://127.0.0.1:41080' },
    log: (line) => lines.push(line),
    send: async (via) => {
      calls.push(via);
      if (via === 'direct') return { status: 403, text: html, json: null };
      return { status: 201, text: '{"code":"REAL1"}', json: { code: 'REAL1' } };
    },
  });
  assert.deepEqual(calls, ['direct', 'warp']);
  assert.equal(json.code, 'REAL1');
  assert.match(lines[0], /\[betika\] POST \/v2\/share\/encode 403 via direct/);
  assert.match(lines[0], /Attention Required/);
  assert.match(lines[1], /201 via warp code REAL1/);
  assert.equal(betikaChallenged({ status: 403, json: null }), true);
  assert.equal(betikaLogLine('GET', 'https://api.betika.com.gh/v2/share/decode', { status: 200, text: '{}', json: {} }, 'direct').includes('200'), true);
});

test('a direct share code is not sent through the proxy', async () => {
  resetBetikaRoute();
  const calls = [];
  const json = await betikaJson('POST', 'https://api.betika.com.gh/v2/share/encode', {
    env: { BETIKA_SOCKS: 'off' },
    log() {},
    send: async (via) => {
      calls.push(via);
      return { status: 201, text: '{"code":"DIRECT1"}', json: { code: 'DIRECT1' } };
    },
  });
  assert.deepEqual(calls, ['direct']);
  assert.equal(json.code, 'DIRECT1');
});

test('the SOCKS greeting asks the proxy for the Betika host', async () => {
  const seen = [];
  const server = createServer((socket) => {
    socket.once('data', (greeting) => {
      seen.push([...greeting]);
      socket.write(Buffer.from([0x05, 0x00]));
      socket.once('data', (request) => {
        const length = request[4];
        seen.push(request.subarray(5, 5 + length).toString());
        const reply = Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0]);
        socket.end(reply);
      });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    await socksConnect(`socks5h://127.0.0.1:${port}`, 'api.betika.com.gh', 443, 2000);
  } catch {
    /* the fake proxy closes after the reply, before TLS */
  }
  server.close();
  assert.deepEqual(seen[0], [5, 1, 0]);
  assert.equal(seen[1], 'api.betika.com.gh');
});
