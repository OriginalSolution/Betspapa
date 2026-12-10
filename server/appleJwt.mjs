/**
 * ES256 tokens for Apple's APIs (APNs and the App Store Server API).
 * Keys come from the environment as the .p8 text (PEM) or its base64. Never logged, never returned.
 */
import { createPrivateKey, createSign } from 'node:crypto';

export function readP8(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const text = raw.includes('PRIVATE KEY') ? raw : Buffer.from(raw, 'base64').toString('utf8');
  if (!text.includes('PRIVATE KEY')) return null;
  try {
    return createPrivateKey(text.replace(/\\n/g, '\n'));
  } catch {
    return null;
  }
}

function b64url(value) {
  return Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
}

/** header.claims.signature with a raw (r||s) ES256 signature, as Apple expects. */
export function es256Jwt(key, header, claims) {
  const head = b64url({ alg: 'ES256', ...header });
  const body = b64url(claims);
  const signer = createSign('SHA256');
  signer.update(`${head}.${body}`);
  signer.end();
  const signature = signer.sign({ key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return `${head}.${body}.${signature}`;
}

/** Payload of a JWS Apple returned over TLS. The signature is Apple's; we read it from Apple directly. */
export function jwsPayload(jws) {
  const part = String(jws || '').split('.')[1];
  if (!part) return null;
  try {
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}
