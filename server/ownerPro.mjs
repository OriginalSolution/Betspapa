/**
 * Owner forever Pro. The master code is not in this repo. The server stores
 * only a scrypt hash (same shape as admin passwords in adminAuth.mjs) and
 * checks it when the Play app posts the email and the code. This is not a
 * Play subscription and it does not charge anyone.
 */
import { emailsMatch, passwordMatchesHash } from './adminAuth.mjs';
import { tokenKey } from './proBilling.mjs';

export const OWNER_EMAIL = 'riddimbossit@gmail.com';
export const OWNER_PRODUCT_ID = 'betspapa_pro_owner';
/** 1 Jan 9999 UTC. The grant does not expire. */
export const OWNER_EXPIRY_MS = Date.UTC(9999, 0, 1);
export const OWNER_ATTEMPT_LIMIT = 8;
/** Shortest code the check will hash. Joe's chosen code is this long. */
export const OWNER_CODE_MIN_LENGTH = 11;
const WINDOW_MS = 15 * 60 * 1000;

/**
 * scrypt$<saltHex>$<hashHex> of the owner code, hashed after normalizeOwnerCode.
 * The salt is the hex string itself, matching passwordMatchesHash.
 * Replaced 16 Dec 2026 when Joe chose a memorable code. The previous code no longer matches.
 */
export const OWNER_CODE_HASH = 'scrypt$4d014624c5288be367198fff3541a06b$4248426d14990b580b87861293ac09003127f6fa0d127772312e0f1371f7887e8655d7032daa795ed37d68675abadeefc4a72f0b6a78de5abca4ac83206a481b';

const attempts = new Map();

export function resetOwnerAttempts() {
  attempts.clear();
}

export function ownerAttemptAllowed(ip, now = Date.now()) {
  const row = attempts.get(String(ip || 'local'));
  if (!row || now - row.start >= WINDOW_MS) return { limited: false, retryAfter: 0 };
  if (row.count < OWNER_ATTEMPT_LIMIT) return { limited: false, retryAfter: 0 };
  const retryAfter = Math.max(1, Math.ceil((row.start + WINDOW_MS - now) / 1000));
  return { limited: true, retryAfter };
}

export function recordOwnerFailure(ip, now = Date.now()) {
  const key = String(ip || 'local');
  const row = attempts.get(key);
  if (!row || now - row.start >= WINDOW_MS) {
    attempts.set(key, { start: now, count: 1 });
    return;
  }
  row.count += 1;
}

export function clearOwnerFailures(ip) {
  attempts.delete(String(ip || 'local'));
}

/** Hyphens, spaces and line breaks are typing aids. An underscore stays part of the code. */
export function normalizeOwnerCode(code) {
  const text = String(code ?? '');
  if (text.length > 200) return '';
  return text.trim().replace(/[\s\u2010-\u2015-]+/g, '').toUpperCase();
}

export function verifyOwnerGrant({ email, code, hash = OWNER_CODE_HASH } = {}) {
  const normalized = normalizeOwnerCode(code);
  const emailOk = emailsMatch(email, OWNER_EMAIL);
  const lengthOk = normalized.length >= OWNER_CODE_MIN_LENGTH && normalized.length <= 64;
  // A wrong email still pays for the slow check, so the answer does not reveal which part failed.
  const codeOk = lengthOk && passwordMatchesHash(normalized, hash);
  if (!lengthOk) passwordMatchesHash('owner-code-length', hash);
  if (!emailOk || !codeOk) {
    return { status: 401, body: { entitled: false, error: 'That code was not accepted.' } };
  }
  return {
    status: 200,
    body: {
      entitled: true,
      productId: OWNER_PRODUCT_ID,
      expiryMs: OWNER_EXPIRY_MS,
      email: OWNER_EMAIL,
      forever: true,
      yearly: true,
    },
  };
}

/** Records that this email holds forever Pro. The code is not written. */
export function rememberOwnerGrant(book, at = new Date().toISOString()) {
  const key = tokenKey(`owner:${OWNER_EMAIL}`);
  const next = { version: 1, items: { ...(book?.items || {}) } };
  next.items[key] = {
    productId: OWNER_PRODUCT_ID,
    expiryMs: OWNER_EXPIRY_MS,
    state: 'owner',
    token: '',
    email: OWNER_EMAIL,
    updatedAt: at,
  };
  return next;
}
