import assert from 'node:assert/strict';
import test from 'node:test';
import { brotliDecompressSync } from 'node:zlib';
import { createBodyMemo, createEncodeCache, encodingKind, picksOnlyView } from './responseMemo.mjs';

test('encodings are picked from Accept-Encoding', () => {
  assert.equal(encodingKind('gzip, deflate, br'), 'br');
  assert.equal(encodingKind('gzip'), 'gzip');
  assert.equal(encodingKind(''), '');
});

test('the same payload is compressed once per encoding', () => {
  const encode = createEncodeCache(2);
  const payload = Buffer.from(JSON.stringify({ rows: Array.from({ length: 400 }, (_, i) => ({ i, name: `row ${i}` })) }));
  const first = encode('"a"', payload, 'br');
  const second = encode('"a"', payload, 'br');
  assert.equal(first, second);
  assert.equal(first.encoding, 'br');
  assert.deepEqual(JSON.parse(brotliDecompressSync(first.body).toString()), JSON.parse(payload.toString()));
  encode('"b"', payload, 'br');
  encode('"c"', payload, 'br');
  assert.equal(encode.size(), 2);
});

test('a built body is reused until it expires', () => {
  let clock = 0;
  let builds = 0;
  const memo = createBodyMemo({ ttlMs: 1000, now: () => clock });
  const build = () => {
    builds += 1;
    return { n: builds };
  };
  const a = memo('day', build);
  const b = memo('day', build);
  assert.equal(a, b);
  assert.equal(builds, 1);
  assert.match(a.etag, /^"[0-9a-f]{40}"$/);
  clock = 1500;
  const c = memo('day', build);
  assert.equal(builds, 2);
  assert.notEqual(c.etag, a.etag);
});

test('the picks-only view drops the code rows and keeps the picks', () => {
  const view = picksOnlyView({ day: '2026-11-28', picks: [{ key: 'a' }], codes: [{ id: 'x' }] });
  assert.deepEqual(view.codes, []);
  assert.equal(view.picks.length, 1);
});
