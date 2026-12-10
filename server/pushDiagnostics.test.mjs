import assert from 'node:assert/strict';
import test from 'node:test';
import { pushDiagnostics } from './pushDiagnostics.mjs';

test('push diagnostics list phones by token tail and never return a token', () => {
  const token = 'abcdefghijklmnopqrstuvwxyz0123456789SECRET';
  const out = pushDiagnostics({
    fcm: () => true,
    book: { list: () => [{ token, country: 'GH', appVersion: '0.4.61', follows: { matches: ['a'], teams: [{ id: 't' }] }, trends: ['x'], sent: ['1', '2'], lastSeenAt: '2026-12-10T12:00:00.000Z' }] },
    watch: {
      stats: () => ({ feedOk: true, lastFeedOkAt: '2026-12-10T12:00:00.000Z', startedAt: '2026-12-10T11:00:00.000Z', reads1h: 10, failed1h: 2, sentOk: 3 }),
      ledger: { list: () => [{ at: '2026-12-10T12:01:00.000Z', phone: token.slice(-6), kind: 'goal', result: 'accepted', http: 200 }] },
    },
  }, { now: Date.parse('2026-12-10T12:05:00.000Z') });
  assert.equal(out.devices[0].phone, 'SECRET');
  assert.equal(out.devices[0].followMatches, 1);
  assert.equal(out.devices[0].lastDelivery.result, 'accepted');
  assert.equal(out.deliveries24h.accepted, 1);
  assert.equal(out.process.uptimeMin, 65);
  assert.ok(!JSON.stringify(out).includes(token));
});
