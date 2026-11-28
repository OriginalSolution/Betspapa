/**
 * Response reuse for heavy GET payloads. The record view for a busy day is
 * many megabytes of JSON. Building, hashing and compressing it on every
 * request held the event loop for seconds, which slowed every other endpoint.
 */
import { createHash } from 'node:crypto';
import { encodePayload } from './bandwidth.mjs';

export function encodingKind(accept) {
  const text = String(accept || '');
  if (/\bbr\b/.test(text)) return 'br';
  if (/\bgzip\b/.test(text)) return 'gzip';
  return '';
}

/** Compressed bodies by ETag and encoding, so the same payload is compressed once. */
export function createEncodeCache(limit = 48) {
  const map = new Map();
  function encode(etag, payload, accept) {
    const kind = encodingKind(accept);
    if (!kind || !etag || payload.length < 800) return encodePayload(payload, kind);
    const key = `${etag}|${kind}`;
    const hit = map.get(key);
    if (hit) {
      map.delete(key);
      map.set(key, hit);
      return hit;
    }
    const out = encodePayload(payload, kind);
    map.set(key, out);
    while (map.size > limit) map.delete(map.keys().next().value);
    return out;
  }
  encode.size = () => map.size;
  return encode;
}

/** A built body as JSON bytes plus its ETag, reused for ttlMs. */
export function createBodyMemo({ ttlMs = 15_000, limit = 4, now = () => Date.now() } = {}) {
  const map = new Map();
  function memo(key, build) {
    const clock = now();
    for (const [old, row] of map) if (clock - row.at >= ttlMs) map.delete(old);
    const hit = map.get(key);
    if (hit) return hit;
    const json = Buffer.from(JSON.stringify(build()));
    const row = { at: clock, json, etag: `"${createHash('sha1').update(json).digest('hex')}"` };
    map.set(key, row);
    while (map.size > limit) map.delete(map.keys().next().value);
    return row;
  }
  memo.size = () => map.size;
  return memo;
}

/** The record view without per-code rows, for screens that only grade legs. */
export function picksOnlyView(view) {
  if (!view || typeof view !== 'object') return view;
  return { ...view, codes: [] };
}
