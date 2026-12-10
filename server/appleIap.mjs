/**
 * Apple in-app purchase checks for Betspapa Pro on iOS (App Store Server API).
 * Mirrors proBilling.mjs (Google Play). Product ids are the same as Play.
 *
 * Render env (nothing is checked while any is missing):
 *   APPSTORE_ISSUER_ID     App Store Connect API issuer id (UUID)
 *   APPSTORE_KEY_ID        In-App Purchase key id (10 characters)
 *   APPSTORE_PRIVATE_KEY   the .p8 text (or its base64)
 *   APPSTORE_BUNDLE_ID     optional, default com.betspapa.scores
 *
 * The phone sends the StoreKit 2 transaction id. The server asks Apple for that
 * transaction (production first, then sandbox for TestFlight and review), and
 * grants Pro only for a known product, our bundle id, not revoked, not expired.
 */
import { es256Jwt, jwsPayload, readP8 } from './appleJwt.mjs';
import { PLAY_PRODUCTS } from './proBilling.mjs';

export const APPLE_PRODUCTS = [...PLAY_PRODUCTS];
export const APPLE_BUNDLE_ID = 'com.betspapa.scores';
const HOSTS = ['https://api.storekit.itunes.apple.com', 'https://api.storekit-sandbox.itunes.apple.com'];

export function appleConfig(env = process.env) {
  const key = readP8(env.APPSTORE_PRIVATE_KEY);
  const issuer = String(env.APPSTORE_ISSUER_ID || '').trim();
  const keyId = String(env.APPSTORE_KEY_ID || '').trim();
  if (!key || !/^[0-9a-f-]{36}$/i.test(issuer) || !/^[A-Z0-9]{10}$/.test(keyId)) return null;
  return { key, issuer, keyId, bundleId: String(env.APPSTORE_BUNDLE_ID || APPLE_BUNDLE_ID).trim() };
}

export function appleToken(config, nowSec = Math.floor(Date.now() / 1000)) {
  return es256Jwt(config.key, { kid: config.keyId, typ: 'JWT' }, {
    iss: config.issuer,
    iat: nowSec,
    exp: nowSec + 20 * 60,
    aud: 'appstoreconnect-v1',
    bid: config.bundleId,
  });
}

/** Decision from a decoded JWSTransactionDecodedPayload. */
export function readTransaction(tx, { productId, bundleId, nowMs = Date.now() }) {
  if (!tx || typeof tx !== 'object') return { entitled: false, reason: 'unreadable' };
  if (tx.bundleId !== bundleId) return { entitled: false, reason: 'bundle' };
  if (tx.productId !== productId) return { entitled: false, reason: 'product' };
  if (tx.revocationDate) return { entitled: false, reason: 'revoked' };
  const expiryMs = Number(tx.expiresDate);
  if (!Number.isFinite(expiryMs) || expiryMs <= nowMs) return { entitled: false, reason: 'expired', expiryMs: Number.isFinite(expiryMs) ? expiryMs : 0 };
  return { entitled: true, expiryMs, environment: String(tx.environment || ''), originalTransactionId: String(tx.originalTransactionId || '') };
}

export async function verifyAppleTransaction({ productId, transactionId, env = process.env, fetchImpl = fetch, nowMs = Date.now() }) {
  if (!APPLE_PRODUCTS.includes(productId)) return { status: 400, body: { entitled: false, error: 'Unknown product.' } };
  if (!/^\d{1,30}$/.test(String(transactionId || ''))) return { status: 400, body: { entitled: false, error: 'Missing transaction id.' } };
  const config = appleConfig(env);
  if (!config) return { status: 503, body: { entitled: false, error: 'App Store purchases are not configured.' } };
  const token = appleToken(config, Math.floor(nowMs / 1000));
  for (const host of HOSTS) {
    const response = await fetchImpl(`${host}/inApps/v1/transactions/${encodeURIComponent(transactionId)}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    });
    if (response.status === 404) continue;
    if (!response.ok) return { status: 502, body: { entitled: false, error: 'The App Store did not confirm this purchase.' } };
    const json = await response.json();
    const decision = readTransaction(jwsPayload(json?.signedTransactionInfo), { productId, bundleId: config.bundleId, nowMs });
    if (!decision.entitled) return { status: 402, body: { entitled: false, productId } };
    const original = decision.originalTransactionId || String(transactionId);
    return {
      status: 200,
      body: { entitled: true, productId, expiryMs: decision.expiryMs },
      store: { token: `apple:${original}`, productId, expiryMs: decision.expiryMs, state: `APPLE_${decision.environment || 'Production'}`.toUpperCase() },
    };
  }
  return { status: 402, body: { entitled: false, productId } };
}
