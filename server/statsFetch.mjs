/**
 * JSON reads for Sportradar, ESPN and team history.
 *
 * The VPS address is refused (HTTP 403) by stats.fn.sportradar.com and the ESPN
 * scoreboard. The same URLs answer through the existing WARP SOCKS proxy on
 * 127.0.0.1:41080. Direct first; on 403, 429 or a network error, one retry
 * through that proxy. Successes are cached briefly and the cache is capped so
 * a refused path cannot hammer the proxy or grow memory.
 *
 * Tests leave the proxy off unless a caller passes `socks` or `warpFetch`.
 */
import { spawn } from 'node:child_process';

export const DEFAULT_STATS_SOCKS = 'socks5h://127.0.0.1:41080';
const CACHE_TTL_MS = 60_000;
const CACHE_MAX = 80;
const PREFER_WARP_MS = 10 * 60_000;
const DIRECT_TIMEOUT_MS = 12_000;
const WARP_TIMEOUT_S = 15;
const MAX_BODY = 8_000_000;

const cache = new Map();
const preferWarpUntil = new Map();

function normalize(proxy) {
  const text = String(proxy || '').trim();
  return /^socks5h?:\/\//i.test(text) ? text.replace(/^socks5:\/\//i, 'socks5h://') : '';
}

/** SOCKS URL for stats reads. Empty disables the WARP retry. */
export function statsSocks(env = process.env, override) {
  if (override === '') return '';
  if (typeof override === 'string' && override.trim()) return normalize(override);
  if (env.STATS_SOCKS === '' || env.LEARN_SOCKS === '') return '';
  const raw = env.STATS_SOCKS ?? env.LEARN_SOCKS;
  if (typeof raw === 'string' && raw.trim()) return normalize(raw);
  if (env.NODE_TEST_CONTEXT) return '';
  return DEFAULT_STATS_SOCKS;
}

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

function cacheGet(url, clock) {
  const hit = cache.get(url);
  if (!hit) return undefined;
  if (clock - hit.at >= CACHE_TTL_MS) {
    cache.delete(url);
    return undefined;
  }
  return hit.body;
}

function cacheSet(url, body, clock) {
  cache.set(url, { at: clock, body });
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}

export function resetStatsFetch() {
  cache.clear();
  preferWarpUntil.clear();
}

export function statsFetchCacheSize() {
  return cache.size;
}

function curlJson(url, socks, timeoutS = WARP_TIMEOUT_S) {
  return new Promise((resolve) => {
    const args = ['-sS', '-m', String(timeoutS), '-H', 'Accept: application/json', '-A', 'Mozilla/5.0'];
    if (socks) args.push('-x', socks);
    args.push(url);
    const child = spawn('curl', args, { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
    }, (timeoutS + 2) * 1000);
    child.stdout.on('data', (buf) => {
      out += buf;
      if (out.length > MAX_BODY) {
        try { child.kill('SIGKILL'); } catch { /* already gone */ }
      }
    });
    child.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.on('close', () => {
      clearTimeout(timer);
      try {
        resolve(JSON.parse(out));
      } catch {
        resolve(null);
      }
    });
  });
}

function abortSignal(timeoutMs, signal) {
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!signal) return timeout;
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([signal, timeout]);
  return timeout;
}

async function directJson(url, fetchImpl, timeoutMs, signal) {
  const response = await fetchImpl(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; Betspapa results)' },
    signal: abortSignal(timeoutMs, signal),
  });
  if (!response.ok) {
    const error = new Error(`Stats returned ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

async function warpJson(url, { proxy, warpFetch }) {
  if (typeof warpFetch === 'function') {
    const body = await warpFetch(url);
    if (body && typeof body.json === 'function') {
      if (!body.ok) {
        const error = new Error(`Stats returned ${body.status}`);
        error.status = body.status;
        throw error;
      }
      return body.json();
    }
    return body ?? null;
  }
  if (!proxy) return null;
  return curlJson(url, proxy);
}

function refused(error) {
  const status = Number(error?.status);
  return status === 403 || status === 429 || !status;
}

/**
 * Read one JSON URL. Direct fetch first, then one WARP retry when the direct
 * path is refused. `socks: ''` disables the retry. `warpFetch` is the test stand-in
 * for the proxy read.
 */
export async function fetchStatsJson(url, {
  fetchImpl = fetch,
  socks,
  warpFetch,
  now = () => Date.now(),
  timeoutMs = DIRECT_TIMEOUT_MS,
  signal,
  cache: useCache = !process.env.NODE_TEST_CONTEXT,
  env = process.env,
} = {}) {
  if (signal?.aborted) throw signal.reason || new DOMException('The operation was aborted.', 'AbortError');
  const clock = now();
  if (useCache) {
    const hit = cacheGet(url, clock);
    if (hit !== undefined) return hit;
  }
  const proxy = statsSocks(env, socks);
  const canWarp = Boolean(proxy) || typeof warpFetch === 'function';
  const host = hostOf(url);
  const preferWarp = canWarp && (preferWarpUntil.get(host) || 0) > clock;

  let body = null;
  let directError = null;
  if (!preferWarp) {
    try {
      body = await directJson(url, fetchImpl, timeoutMs, signal);
    } catch (error) {
      directError = error;
      if (!canWarp || !refused(error)) throw error;
    }
  }
  if (body == null && canWarp) {
    try {
      body = await warpJson(url, { proxy, warpFetch });
    } catch (error) {
      if (directError) throw directError;
      throw error;
    }
    if (body == null) {
      if (directError) throw directError;
      const error = new Error('Stats returned empty');
      throw error;
    }
    if (host) preferWarpUntil.set(host, clock + PREFER_WARP_MS);
  }
  if (body == null) {
    if (directError) throw directError;
    throw new Error('Stats returned empty');
  }
  if (useCache) cacheSet(url, body, clock);
  return body;
}
