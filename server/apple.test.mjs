import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createVerify, createPublicKey } from 'node:crypto';
import { es256Jwt, jwsPayload, readP8 } from './appleJwt.mjs';
import { apnsConfig, apnsDead, apnsPayload, looksLikeApnsToken, sendApns } from './apns.mjs';
import { appleConfig, readTransaction, verifyAppleTransaction } from './appleIap.mjs';
import { acceptDevice, messageFor } from './push.mjs';

const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const apnsToken = 'a'.repeat(64);

test('ES256 JWT verifies with the matching public key and reads back', () => {
  const key = readP8(Buffer.from(pem).toString('base64'));
  assert.ok(key);
  const jwt = es256Jwt(key, { kid: 'ABCDEFGHIJ' }, { iss: 'TEAM123456', iat: 1 });
  const [h, b, s] = jwt.split('.');
  const verify = createVerify('SHA256');
  verify.update(`${h}.${b}`);
  assert.equal(verify.verify({ key: createPublicKey(privateKey), dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')), true);
  assert.deepEqual(jwsPayload(jwt), { iss: 'TEAM123456', iat: 1 });
  assert.equal(readP8('not a key'), null);
});

test('APNs stays off until key, key id and team id are all set', () => {
  assert.equal(apnsConfig({}), null);
  assert.equal(apnsConfig({ APNS_KEY_P8: pem, APNS_KEY_ID: 'ABCDEFGHIJ' }), null);
  const config = apnsConfig({ APNS_KEY_P8: pem, APNS_KEY_ID: 'ABCDEFGHIJ', APNS_TEAM_ID: 'TEAM123456' });
  assert.equal(config.topic, 'com.betspapa.scores');
  assert.equal(config.host, 'https://api.push.apple.com');
  assert.equal(apnsConfig({ APNS_KEY_P8: pem, APNS_KEY_ID: 'ABCDEFGHIJ', APNS_TEAM_ID: 'TEAM123456', APNS_ENV: 'sandbox' }).mode, 'sandbox');
});

test('only an APNs-shaped token sent as ios is stored as an iOS phone', () => {
  assert.equal(looksLikeApnsToken(apnsToken), true);
  assert.equal(looksLikeApnsToken('fcm:APA91b-token-with-colon'), false);
  assert.equal(acceptDevice({ token: apnsToken, platform: 'ios' }).device.platform, 'ios');
  assert.equal(acceptDevice({ token: 'fcm-token-abcdefghijklmnop:xyz', platform: 'ios' }).device.platform, 'android');
  assert.equal(acceptDevice({ token: 'fcm-token-abcdefghijklmnop:xyz' }).device.platform, 'android');
});

test('Android messages are unchanged; iOS messages are marked for APNs', () => {
  const note = { id: 'g1', kind: 'goal', title: 'Goal', body: 'Arsenal 1-0', matchId: 'm1', match: { home: 'Arsenal', away: 'Spurs' } };
  const android = messageFor(note, { token: 'x'.repeat(30), settings: {} });
  assert.equal(android.platform, undefined);
  assert.ok(android.message.android);
  const ios = messageFor(note, { token: apnsToken, platform: 'ios', settings: {} });
  assert.equal(ios.platform, 'ios');
  const payload = apnsPayload(ios.message.data);
  assert.equal(payload.aps.alert.title, 'Goal');
  assert.equal(payload.aps.sound, 'default');
  assert.equal(payload.matchId, 'm1');
  assert.ok(!JSON.stringify(payload).includes('sportybet.com'));
});

test('sendApns maps Apple answers to the FCM result shape', async () => {
  const env = { APNS_KEY_P8: pem, APNS_KEY_ID: 'ABCDEFGHIJ', APNS_TEAM_ID: 'TEAM123456' };
  const payload = { platform: 'ios', message: { token: apnsToken, android: { ttl: '600s' }, data: { id: 'n1', title: 'T', body: 'B' } } };
  let seen;
  const ok = await sendApns(payload, { env, postImpl: async (config, token, body, headers) => { seen = { token, body, headers }; return { status: 200, text: '' }; } });
  assert.equal(ok.ok, true);
  assert.equal(seen.token, apnsToken);
  assert.equal(seen.headers['apns-collapse-id'], 'n1');
  assert.ok(Number(seen.headers['apns-expiration']) > 0);
  const dead = await sendApns(payload, { env, postImpl: async () => ({ status: 410, text: '{"reason":"Unregistered"}' }) });
  assert.equal(dead.dropped, true);
  await assert.rejects(sendApns(payload, { env, postImpl: async () => ({ status: 503, text: '{"reason":"ServiceUnavailable"}' }) }), (e) => e.retryable === true);
  await assert.rejects(sendApns(payload, { env: {} }), (e) => e.retryable === false);
  assert.equal(apnsDead(400, 'BadDeviceToken'), true);
  assert.equal(apnsDead(400, 'PayloadTooLarge'), false);
});

test('App Store purchases: dormant without keys, then strict on bundle, product, revocation and expiry', async () => {
  assert.equal(appleConfig({}), null);
  const off = await verifyAppleTransaction({ productId: 'betspapa_pro_weekly', transactionId: '2000000123', env: {} });
  assert.equal(off.status, 503);
  const bad = await verifyAppleTransaction({ productId: 'other', transactionId: '1', env: {} });
  assert.equal(bad.status, 400);
  const now = Date.UTC(2026, 11, 10);
  const base = { bundleId: 'com.betspapa.scores', productId: 'betspapa_pro_weekly', expiresDate: now + 86400000, environment: 'Sandbox', originalTransactionId: '2000000100' };
  assert.equal(readTransaction(base, { productId: 'betspapa_pro_weekly', bundleId: 'com.betspapa.scores', nowMs: now }).entitled, true);
  assert.equal(readTransaction({ ...base, bundleId: 'x' }, { productId: 'betspapa_pro_weekly', bundleId: 'com.betspapa.scores', nowMs: now }).reason, 'bundle');
  assert.equal(readTransaction({ ...base, revocationDate: now }, { productId: 'betspapa_pro_weekly', bundleId: 'com.betspapa.scores', nowMs: now }).reason, 'revoked');
  assert.equal(readTransaction({ ...base, expiresDate: now - 1 }, { productId: 'betspapa_pro_weekly', bundleId: 'com.betspapa.scores', nowMs: now }).reason, 'expired');

  const env = { APPSTORE_PRIVATE_KEY: pem, APPSTORE_KEY_ID: 'ABCDEFGHIJ', APPSTORE_ISSUER_ID: '57246542-96fe-1a63-e053-0824d011072a' };
  const signed = es256Jwt(privateKey, {}, base);
  const urls = [];
  const fetchImpl = async (url, init) => {
    urls.push(url);
    assert.match(init.headers.Authorization, /^Bearer /);
    if (url.includes('sandbox')) return { ok: true, status: 200, json: async () => ({ signedTransactionInfo: signed }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const result = await verifyAppleTransaction({ productId: 'betspapa_pro_weekly', transactionId: '2000000123', env, fetchImpl, nowMs: now });
  assert.equal(result.status, 200);
  assert.equal(result.body.entitled, true);
  assert.equal(result.store.token, 'apple:2000000100');
  assert.equal(urls.length, 2);
});
