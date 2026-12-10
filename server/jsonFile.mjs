/**
 * Large JSON files without a second copy in memory.
 * JSON.stringify of a 100 MB record builds one 100 MB string (200 MB if a single
 * character is outside Latin-1), and writeFileSync then builds a 100 MB Buffer
 * from it. Writing the same bytes piece by piece keeps the extra memory to one
 * chunk. The file is byte-for-byte what JSON.stringify(value) would write.
 */
import { closeSync, copyFileSync, mkdirSync, openSync, renameSync, unlinkSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';

/** Small enough that the strings die young, instead of piling up as 1 MB blocks until a full GC. */
const CHUNK_CHARS = 1 << 16;
/** Objects and arrays this deep are written one entry at a time. Deeper values use JSON.stringify. */
const SPLIT_DEPTH = 2;

function isPlain(value) {
  return value !== null && typeof value === 'object' && typeof value.toJSON !== 'function';
}

/** Pieces of JSON.stringify(value), in order. undefined, functions and symbols follow JSON.stringify rules. */
function* pieces(value, depth) {
  if (!isPlain(value) || depth >= SPLIT_DEPTH) {
    const text = JSON.stringify(value);
    if (text !== undefined) yield text;
    return;
  }
  if (Array.isArray(value)) {
    yield '[';
    for (let i = 0; i < value.length; i += 1) {
      if (i) yield ',';
      const text = JSON.stringify(value[i]);
      yield text === undefined ? 'null' : text;
    }
    yield ']';
    return;
  }
  yield '{';
  let first = true;
  for (const key of Object.keys(value)) {
    const item = value[key];
    if (item === undefined || typeof item === 'function' || typeof item === 'symbol') continue;
    if (!first) yield ',';
    first = false;
    yield `${JSON.stringify(key)}:`;
    yield* pieces(item, depth + 1);
  }
  yield '}';
}

/**
 * Write value as JSON to file (temp file, then rename). Returns the byte size and the
 * size of each top-level key, which the callers log when a file gets large.
 */
export function writeJsonFile(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  let fd = null;
  let bytes = 0;
  const parts = {};
  try {
    fd = openSync(tmp, 'w');
    let buffer = '';
    // One reusable buffer. A piece can be longer than a chunk (a big entry), so it grows when needed.
    let out = Buffer.allocUnsafe(CHUNK_CHARS * 3 + 64);
    const flush = () => {
      if (!buffer) return;
      const need = buffer.length * 3;
      if (need > out.length) out = Buffer.allocUnsafe(need);
      const size = out.write(buffer, 0, 'utf8');
      let at = 0;
      while (at < size) at += writeSync(fd, out, at, size - at);
      bytes += size;
      buffer = '';
    };
    const top = isPlain(value) && !Array.isArray(value) ? Object.keys(value) : null;
    if (!top) {
      for (const piece of pieces(value, 0)) {
        buffer += piece;
        if (buffer.length >= CHUNK_CHARS) flush();
      }
    } else {
      buffer = '{';
      let first = true;
      for (const key of top) {
        const item = value[key];
        if (item === undefined || typeof item === 'function' || typeof item === 'symbol') continue;
        if (!first) buffer += ',';
        first = false;
        buffer += `${JSON.stringify(key)}:`;
        const before = bytes + Buffer.byteLength(buffer, 'utf8');
        for (const piece of pieces(item, 1)) {
          buffer += piece;
          if (buffer.length >= CHUNK_CHARS) flush();
        }
        parts[key] = bytes + Buffer.byteLength(buffer, 'utf8') - before;
      }
      buffer += '}';
    }
    flush();
    closeSync(fd);
    fd = null;
    renameSync(tmp, file);
    return { bytes, parts };
  } catch (error) {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        /* already closed */
      }
    }
    try {
      unlinkSync(tmp);
    } catch {
      /* the temp file was never created */
    }
    throw error;
  }
}

/** A second copy of a file on disk, with no JSON in memory. Temp file, then rename. */
export function copyFileAtomic(from, to) {
  const tmp = `${to}.tmp`;
  try {
    copyFileSync(from, tmp);
    renameSync(tmp, to);
  } catch (error) {
    try {
      unlinkSync(tmp);
    } catch {
      /* nothing to remove */
    }
    throw error;
  }
}

/** One line for the log: "105.0 MB (events 60.1, slipCache 40.2)". */
export function sizeLine(info, top = 4) {
  const mb = (n) => (n / 1048576).toFixed(1);
  const rows = Object.entries(info?.parts || {}).sort((a, b) => b[1] - a[1]).slice(0, top);
  return `${mb(info?.bytes || 0)} MB (${rows.map(([key, size]) => `${key} ${mb(size)}`).join(', ')})`;
}
