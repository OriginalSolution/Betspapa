import assert from 'node:assert/strict';
import { randomBytes, scryptSync } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import test from 'node:test';
import { passwordMatchesHash } from './adminAuth.mjs';
import {
  OWNER_ATTEMPT_LIMIT,
  OWNER_CODE_HASH,
  OWNER_CODE_MIN_LENGTH,
  OWNER_EMAIL,
  OWNER_EXPIRY_MS,
  OWNER_PRODUCT_ID,
  clearOwnerFailures,
  normalizeOwnerCode,
  ownerAttemptAllowed,
  recordOwnerFailure,
  rememberOwnerGrant,
  resetOwnerAttempts,
  verifyOwnerGrant,
} from './ownerPro.mjs';

const FIXTURE = 'FIXTUREOWNERCODE1234';

function hashOf(code) {
  const salt = randomBytes(16).toString('hex');
  return `scrypt$${salt}$${scryptSync(normalizeOwnerCode(code), salt, 64).toString('hex')}`;
}

test('the owner email and code grant Pro forever and count as yearly', () => {
  const hash = hashOf(FIXTURE);
  const typed = `  ${FIXTURE.slice(0, 7).toLowerCase()}-${FIXTURE.slice(7)}  `;
  const ok = verifyOwnerGrant({ email: '  RiddimBossit@gmail.com ', code: typed, hash });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.entitled, true);
  assert.equal(ok.body.productId, OWNER_PRODUCT_ID);
  assert.equal(ok.body.expiryMs, Date.UTC(9999, 0, 1));
  assert.equal(ok.body.email, OWNER_EMAIL);
  assert.equal(ok.body.forever, true);
  assert.equal(ok.body.yearly, true);
  assert.equal(JSON.stringify(ok).includes(FIXTURE), false);
  assert.equal(JSON.stringify(ok).includes(hash), false);
});

test('a different email or a wrong code is refused the same way', () => {
  const hash = hashOf(FIXTURE);
  const wrongEmail = verifyOwnerGrant({ email: 'other@gmail.com', code: FIXTURE, hash });
  const wrongCode = verifyOwnerGrant({ email: OWNER_EMAIL, code: 'NOT-THE-FIXTURE-CODE', hash });
  const empty = verifyOwnerGrant({ email: OWNER_EMAIL, code: '   ', hash });
  assert.equal(wrongEmail.status, 401);
  assert.equal(wrongCode.status, 401);
  assert.equal(empty.status, 401);
  assert.equal(wrongEmail.body.error, wrongCode.body.error);
  assert.equal(wrongEmail.body.entitled, false);
  assert.equal(JSON.stringify(wrongCode).includes('NOT-THE-FIXTURE-CODE'), false);
});

test('an underscore stays in the code, and a code at the minimum length is accepted', () => {
  assert.equal(OWNER_CODE_MIN_LENGTH, 11);
  assert.equal(normalizeOwnerCode('ab_cd-ef'), 'AB_CDEF');
  const typed = 'abcd_ef1234';
  assert.equal(normalizeOwnerCode(typed).length, OWNER_CODE_MIN_LENGTH);
  const hash = hashOf(typed);
  const ok = verifyOwnerGrant({ email: OWNER_EMAIL, code: '  Abcd_EF1234  ', hash });
  assert.equal(ok.status, 200);
  const dropped = verifyOwnerGrant({ email: OWNER_EMAIL, code: 'abcdef1234', hash });
  assert.equal(dropped.status, 401);
  assert.equal(normalizeOwnerCode('abcd_ef123').length, 10);
  const shorter = verifyOwnerGrant({ email: OWNER_EMAIL, code: 'abcd_ef123', hash });
  assert.equal(shorter.status, 401);
});

test('the stored owner hash is scrypt and rejects guessable codes', () => {
  assert.match(OWNER_CODE_HASH, /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
  assert.equal(passwordMatchesHash('owner-code-length', OWNER_CODE_HASH), false);
  for (const guess of ['password', 'betspapa', 'forever', 'riddimbossit']) {
    const result = verifyOwnerGrant({ email: OWNER_EMAIL, code: guess });
    assert.equal(result.status, 401);
    assert.equal(result.body.entitled, false);
    assert.equal(JSON.stringify(result).includes(guess), false);
  }
});

test('a successful grant is stored against the owner email and not the code', () => {
  const book = rememberOwnerGrant({ version: 1, items: { keep: { productId: 'betspapa_pro_weekly', token: 'play' } } }, '2026-12-16T02:13:00.000Z');
  const again = rememberOwnerGrant(book, '2026-12-16T02:14:00.000Z');
  assert.equal(again.items.keep.productId, 'betspapa_pro_weekly');
  assert.equal(Object.keys(again.items).length, 2);
  const stored = JSON.stringify(again);
  assert.match(stored, new RegExp(OWNER_EMAIL));
  assert.match(stored, new RegExp(OWNER_PRODUCT_ID));
  assert.equal(stored.includes(OWNER_CODE_HASH), false);
  assert.equal(stored.includes(FIXTURE), false);
  const row = Object.values(again.items).find((item) => item.productId === OWNER_PRODUCT_ID);
  assert.equal(row.token, '');
  assert.equal(row.expiryMs, OWNER_EXPIRY_MS);
  assert.equal(row.email, OWNER_EMAIL);
  assert.equal(row.state, 'owner');
});

test('eight failures from one address then a wait, and a success clears it', () => {
  resetOwnerAttempts();
  const ip = '203.0.113.16';
  const start = Date.parse('2026-12-16T02:00:00.000Z');
  for (let i = 0; i < OWNER_ATTEMPT_LIMIT; i += 1) {
    assert.equal(ownerAttemptAllowed(ip, start).limited, false);
    recordOwnerFailure(ip, start);
  }
  const blocked = ownerAttemptAllowed(ip, start + 1000);
  assert.equal(blocked.limited, true);
  assert.ok(blocked.retryAfter >= 60);
  assert.equal(ownerAttemptAllowed(ip, start + 15 * 60 * 1000).limited, false);
  clearOwnerFailures(ip);
  assert.equal(ownerAttemptAllowed(ip, start).limited, false);
});

test('the code hash is not in the client, the hand-off, or the commit surface', () => {
  const root = new URL('..', import.meta.url).pathname;
  const skip = new Set(['server/ownerPro.mjs']);
  const hits = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name === 'dist' || name === '.git') continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        walk(path);
        continue;
      }
      if (!/\.(mjs|js|ts|tsx|md|json|html|css|java|xml|gradle|yml)$/.test(name)) continue;
      const rel = relative(root, path);
      if (skip.has(rel)) continue;
      const text = readFileSync(path, 'utf8');
      if (text.includes(OWNER_CODE_HASH)) hits.push(rel);
    }
  };
  walk(root);
  assert.deepEqual(hits, []);
  const index = readFileSync(new URL('./index.mjs', import.meta.url), 'utf8');
  assert.match(index, /\/api\/pro\/owner/);
  assert.match(index, /verifyOwnerGrant/);
  assert.match(index, /rememberOwnerGrant/);
  const handoff = readFileSync(new URL('../HANDOFF.md', import.meta.url), 'utf8');
  assert.match(handoff, /riddimbossit@gmail.com/);
  assert.match(handoff, /owner forever/i);
  assert.equal(handoff.includes(OWNER_CODE_HASH), false);
});
