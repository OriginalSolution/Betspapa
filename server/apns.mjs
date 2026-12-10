/**
 * Direct Apple Push Notification service (APNs) for the iOS app.
 * Android keeps data-only FCM (server/push.mjs). iOS gets visible alert pushes,
 * because iOS does not wake an app for data-only messages reliably.
 *
 * Render env (all four needed; nothing is sent while any is missing):
 *   APNS_KEY_P8     the .p8 auth key text (or its base64)
 *   APNS_KEY_ID     10-character key id
 *   APNS_TEAM_ID    10-character Apple Team ID
 *   APNS_BUNDLE_ID  optional, default com.betspapa.scores
 *   APNS_ENV        optional, "production" (App Store and TestFlight, default) or "sandbox" (Xcode debug builds)
 */
import { connect } from 'node:http2';
import { es256Jwt, readP8 } from './appleJwt.mjs';

export const APNS_BUNDLE_ID = 'com.betspapa.scores';
const HOSTS = { production: 'https://api.push.apple.com', sandbox: 'https://api.sandbox.push.apple.com' };

export function apnsConfig(env = process.env) {
  const key = readP8(env.APNS_KEY_P8);
  const keyId = String(env.APNS_KEY_ID || '').trim();
  const teamId = String(env.APNS_TEAM_ID || '').trim();
  if (!key || !/^[A-Z0-9]{10}$/.test(keyId) || !/^[A-Z0-9]{10}$/.test(teamId)) return null;
  const mode = String(env.APNS_ENV || 'production').trim().toLowerCase() === 'sandbox' ? 'sandbox' : 'production';
  return { key, keyId, teamId, topic: String(env.APNS_BUNDLE_ID || APNS_BUNDLE_ID).trim(), host: HOSTS[mode], mode };
}

export function apnsConfigured(env = process.env) {
  return Boolean(apnsConfig(env));
}

/** An APNs device token is 64+ hex characters. FCM tokens contain ':' and are longer. */
export function looksLikeApnsToken(token) {
  return /^[0-9a-f]{64,200}$/i.test(String(token || ''));
}

/** Turns the FCM data block (server/push.mjs messageFor) into an APNs alert payload. */
export function apnsPayload(data = {}) {
  const title = String(data.title || 'Betspapa').slice(0, 120);
  const body = String(data.body || '').slice(0, 600);
  const quiet = data.channel === 'silent' || data.kind === 'promo';
  const aps = {
    alert: { title, body },
    sound: quiet ? undefined : 'default',
    'thread-id': String(data.matchId || data.slipId || data.kind || 'betspapa'),
    'mutable-content': data.image ? 1 : undefined,
  };
  const keep = ['id', 'matchId', 'kind', 'trendId', 'route', 'slipId', 'code', 'image', 'sentAt'];
  const extra = Object.fromEntries(keep.filter((k) => data[k]).map((k) => [k, String(data[k])]));
  return JSON.parse(JSON.stringify({ aps, ...extra }));
}

export function apnsDead(status, reason) {
  if (status === 410) return true;
  return status === 400 && ['BadDeviceToken', 'DeviceTokenNotForTopic', 'Unregistered'].includes(String(reason || ''));
}

let cachedJwt = { value: '', at: 0, keyId: '' };

export function providerToken(config, nowMs = Date.now()) {
  if (cachedJwt.value && cachedJwt.keyId === config.keyId && nowMs - cachedJwt.at < 45 * 60 * 1000) return cachedJwt.value;
  const value = es256Jwt(config.key, { kid: config.keyId }, { iss: config.teamId, iat: Math.floor(nowMs / 1000) });
  cachedJwt = { value, at: nowMs, keyId: config.keyId };
  return value;
}

let session = null;
function sessionFor(host) {
  if (session && !session.closed && !session.destroyed && session.host === host) return session.client;
  const client = connect(host);
  client.on('error', () => {
    session = null;
  });
  client.on('goaway', () => {
    session = null;
  });
  client.unref();
  session = { client, host, closed: false, destroyed: false };
  client.on('close', () => {
    session = null;
  });
  return client;
}

function post(config, token, payload, headers) {
  return new Promise((resolve, reject) => {
    const client = sessionFor(config.host);
    const request = client.request({
      ':method': 'POST',
      ':path': `/3/device/${token}`,
      authorization: `bearer ${providerToken(config)}`,
      'apns-topic': config.topic,
      'apns-push-type': 'alert',
      'apns-priority': '10',
      ...headers,
      'content-type': 'application/json',
    });
    let status = 0;
    let text = '';
    request.setTimeout(20_000, () => request.close());
    request.on('response', (head) => {
      status = Number(head[':status']) || 0;
    });
    request.setEncoding('utf8');
    request.on('data', (chunk) => {
      text += chunk;
    });
    request.on('end', () => resolve({ status, text }));
    request.on('error', reject);
    request.end(JSON.stringify(payload));
  });
}

/**
 * Same result shape as push.mjs sendMessage: { dropped, ok, status, body }.
 * Throws with retryable set like sendMessage does.
 */
export async function sendApns(fcmPayload, { env = process.env, postImpl = post } = {}) {
  const config = apnsConfig(env);
  const message = fcmPayload?.message || {};
  if (!config) {
    const error = new Error('APNs is not configured');
    error.retryable = false;
    error.status = 503;
    throw error;
  }
  const ttl = Number.parseInt(String(message.android?.ttl || '0'), 10);
  const headers = {};
  if (Number.isFinite(ttl) && ttl > 0) headers['apns-expiration'] = String(Math.floor(Date.now() / 1000) + ttl);
  if (message.data?.id) headers['apns-collapse-id'] = String(message.data.id).slice(0, 64);
  const { status, text } = await postImpl(config, message.token, apnsPayload(message.data), headers);
  let body = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = {};
  }
  if (apnsDead(status, body.reason)) return { dropped: true, ok: false, status, body: { apns: body.reason || '' } };
  if (status < 200 || status >= 300) {
    const error = new Error(`APNs returned ${status} ${body.reason || ''}`.trim());
    error.status = status;
    error.retryable = status === 429 || status >= 500;
    throw error;
  }
  return { dropped: false, ok: true, status, body: { name: 'apns' } };
}
