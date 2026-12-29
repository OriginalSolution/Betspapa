/**
 * Optional egress for the bookmaker hosts (SportyBet, Football.com).
 *
 * SportyBet answers 19411 "Rate limit exceeded" to the Sheba VPS address (and earlier to Render's). When
 * SPORTY_SOCKS is set (for example socks5h://127.0.0.1:41080, the VPS's Cloudflare WARP tunnel) every
 * request to those hosts goes out through that SOCKS5 proxy with curl. Everything else, including
 * Sportradar, NerdyTips and FCM, is untouched. Unset SPORTY_SOCKS to switch it off.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const HOSTS = /(^|\.)(sportybet|football)\.com$/i;

export function socksFor(urlString, env = process.env) {
  const proxy = String(env.SPORTY_SOCKS || '').trim();
  if (!/^socks5h?:\/\//i.test(proxy)) return '';
  try {
    return HOSTS.test(new URL(urlString).hostname) ? proxy : '';
  } catch {
    return '';
  }
}

/** curl arguments that send one request through the proxy; the body is passed on stdin. */
export function curlArgs({ url, method = 'GET', headers = {}, hasBody = false, proxy, timeout = 30 }) {
  const args = ['-sS', '-m', String(timeout), '-x', proxy.replace(/^socks5:\/\//i, 'socks5h://'), '-X', method, '-w', '%{http_code}'];
  for (const [key, value] of Object.entries(headers)) {
    if (value != null) args.push('-H', `${key}: ${value}`);
  }
  if (hasBody) args.push('--data-binary', '@-');
  args.push(url);
  return args;
}

function headersOf(init, input) {
  const out = {};
  const source = init?.headers || (typeof input === 'object' && input?.headers) || {};
  if (typeof source.forEach === 'function' && !Array.isArray(source)) source.forEach((value, key) => { out[key] = value; });
  else if (Array.isArray(source)) for (const [key, value] of source) out[key] = value;
  else Object.assign(out, source);
  return out;
}

export function proxiedFetch(input, init = {}, proxy) {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const body = init.body == null ? null : typeof init.body === 'string' ? init.body : String(init.body);
  const args = curlArgs({
    url,
    method: String(init.method || 'GET').toUpperCase(),
    headers: headersOf(init, input),
    hasBody: body !== null,
    proxy,
  });
  return new Promise((resolve, reject) => {
    const child = spawn('curl', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const chunks = [];
    let stderr = '';
    const abort = () => { child.kill('SIGKILL'); reject(init.signal?.reason || new DOMException('The operation was aborted.', 'AbortError')); };
    if (init.signal) {
      if (init.signal.aborted) { abort(); return; }
      init.signal.addEventListener('abort', abort, { once: true });
    }
    child.stdout.on('data', (buf) => chunks.push(buf));
    child.stderr.on('data', (buf) => { stderr += buf; });
    child.on('error', (error) => reject(new TypeError(`fetch failed: ${error.message}`)));
    child.on('close', (code) => {
      init.signal?.removeEventListener?.('abort', abort);
      const raw = Buffer.concat(chunks);
      if (code !== 0 || raw.length < 3) {
        reject(new TypeError(`fetch failed: curl exited ${code}${stderr ? ` (${stderr.trim().slice(0, 120)})` : ''}`));
        return;
      }
      const status = Number(raw.subarray(raw.length - 3).toString('latin1')) || 502;
      const payload = raw.subarray(0, raw.length - 3);
      const noBody = status === 204 || status === 304;
      resolve(new Response(noBody ? null : payload, { status, headers: { 'content-type': 'application/json; charset=utf-8', 'x-egress': 'socks' } }));
    });
    if (body !== null) child.stdin.end(body); else child.stdin.end();
  });
}

const FEED_PATH = /\/factsCenter\//;
const PACE_GAP_MS = 1000;
/** A caller never waits longer than this for a pacer slot. A longer queue used to stall settlement. */
export const PACE_MAX_WAIT_MS = 15_000;
const CATALOGUE_TTL_MS = 240_000;
const CATALOGUE_PATH = /\/factsCenter\/pcUpcomingEvents$/;
const COOL_STEPS_MS = [180_000, 420_000, 900_000];

/** One shared pacer for every SportyBet fact-centre read, whichever feature makes it. */
function abortError(signal) {
  return signal?.reason || new DOMException('The operation was aborted.', 'AbortError');
}

async function abortableSleep(ms, signal, sleep) {
  if (!(ms > 0)) return;
  if (signal?.aborted) throw abortError(signal);
  let onAbort;
  try {
    await Promise.race([
      sleep(ms),
      new Promise((_, reject) => {
        if (!signal) return;
        onAbort = () => reject(abortError(signal));
        signal.addEventListener('abort', onAbort, { once: true });
      }),
    ]);
  } finally {
    if (signal && onAbort) signal.removeEventListener('abort', onAbort);
  }
}

export function createFeedPacer({ now = () => Date.now(), sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), gapMs = PACE_GAP_MS, maxWaitMs = PACE_MAX_WAIT_MS, file = '' } = {}) {
  let next = 0;
  let coolUntil = 0;
  let strikes = 0;
  // A restart must not probe a throttled IP at once: every probe lengthens SportyBet's penalty.
  try {
    if (file && existsSync(file)) {
      const saved = JSON.parse(readFileSync(file, 'utf8'));
      if (Number(saved.coolUntil) > now()) { coolUntil = Number(saved.coolUntil); strikes = Number(saved.strikes) || 0; }
    }
  } catch { /* start clean */ }
  const persist = () => { try { if (file) writeFileSync(file, JSON.stringify({ coolUntil, strikes })); } catch { /* best effort */ } };
  return {
    /** Wait for this caller's turn. Returns false while SportyBet is cooling or the queue is longer than maxWaitMs. */
    async turn(signal) {
      if (now() < coolUntil) return false;
      if (signal?.aborted) throw abortError(signal);
      const at = Math.max(now(), next);
      const wait = at - now();
      if (wait > maxWaitMs) return false;
      next = at + gapMs;
      if (wait > 0) await abortableSleep(wait, signal, sleep);
      if (signal?.aborted) throw abortError(signal);
      return now() >= coolUntil;
    },
    limited() {
      coolUntil = now() + COOL_STEPS_MS[Math.min(strikes, COOL_STEPS_MS.length - 1)];
      strikes += 1;
      persist();
    },
    ok() { if (strikes) { strikes = 0; persist(); } },
    state: () => ({ coolUntil, strikes }),
  };
}

export let pacer = createFeedPacer();

export function localLimitBody() {
  return JSON.stringify({ bizCode: 19411, innerMsg: 'Rate Limit Exceeded', message: 'Betspapa is backing off after a SportyBet rate limit; no request was sent.' });
}

export function isFeedUrl(url) {
  try {
    const parsed = new URL(url);
    return /(^|\.)sportybet\.com$/i.test(parsed.hostname) && FEED_PATH.test(parsed.pathname);
  } catch {
    return false;
  }
}

let installed = false;

/**
 * Wrap global fetch once: (1) pace and back off SportyBet fact-centre reads so the server stops hammering a
 * throttled IP (SPORTY_PACE=0 turns this off); (2) optionally send bookmaker hosts through SPORTY_SOCKS.
 */
export function installSportyProxy(env = process.env) {
  if (installed) return false;
  const socksOn = /^socks5h?:\/\//i.test(String(env.SPORTY_SOCKS || '').trim());
  const paceOn = String(env.SPORTY_PACE || '1') !== '0';
  if (!socksOn && !paceOn) return false;
  installed = true;
  if (env.ENGINE_DATA_DIR) pacer = createFeedPacer({ file: join(env.ENGINE_DATA_DIR, 'sporty-cool.json') });
  const original = globalThis.fetch.bind(globalThis);
  const send = (input, init, url) => {
    const proxy = socksFor(url, env);
    return proxy ? proxiedFetch(input, init || {}, proxy) : original(input, init);
  };
  const catalogue = new Map();
  const stats = { sent: 0, cached: 0, limited: 0, since: Date.now() };
  const report = () => {
    if (Date.now() - stats.since < 300_000) return;
    console.info(`[egress] SportyBet reads in the last ${Math.round((Date.now() - stats.since) / 60000)} min: ${stats.sent} sent, ${stats.cached} from the 4-min catalogue cache, ${stats.limited} rate limited`);
    stats.sent = 0; stats.cached = 0; stats.limited = 0; stats.since = Date.now();
  };
  const read = async (input, init, url) => {
    if (!(await pacer.turn(init?.signal))) {
      stats.limited += 1;
      return new Response(localLimitBody(), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    stats.sent += 1;
    const response = await send(input, init, url);
    let limited = false;
    try {
      const head = (await response.clone().text()).slice(0, 400);
      limited = /"bizCode":\s*19411/.test(head);
    } catch { /* body unreadable */ }
    if (limited) { pacer.limited(); stats.limited += 1; } else pacer.ok();
    return response;
  };
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url;
    if (!paceOn || !isFeedUrl(url)) return send(input, init, url);
    report();
    const method = String(init?.method || 'GET').toUpperCase();
    if (method !== 'GET' || !CATALOGUE_PATH.test(new URL(url).pathname)) return read(input, init, url);
    // Several features page the same catalogue; share one read of each page for a few minutes.
    const now = Date.now();
    for (const [key, hit] of catalogue) if (now - hit.at > CATALOGUE_TTL_MS) catalogue.delete(key);
    let hit = catalogue.get(url);
    if (hit && hit.ok) {
      stats.cached += 1;
      return new Response(hit.text, { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' } });
    }
    const response = await read(input, init, url);
    try {
      const text = await response.clone().text();
      if (response.status === 200 && /^\s*\{\s*"bizCode":\s*10000/.test(text.slice(0, 80))) catalogue.set(url, { at: Date.now(), ok: true, text });
    } catch { /* not cached */ }
    return response;
  };
  console.info(`[egress] SportyBet reads are paced${socksOn ? '; bookmaker hosts go through SPORTY_SOCKS' : ''}`);
  return true;
}

/**
 * The same pacer for the curl client (server/curl-request.mjs), which the codes booking uses for the SportyBet
 * board and the share calls. Returns a synthetic 19411 body while cooling; otherwise null, and the caller then
 * reports the answer with `reportCurl`.
 */
export async function curlFeedGate(method, url, env = process.env) {
  if (!installed || String(env.SPORTY_PACE || '1') === '0') return null;
  if (String(method || 'GET').toUpperCase() !== 'GET' || !isFeedUrl(url)) return null;
  if (await pacer.turn()) return null;
  return JSON.parse(localLimitBody());
}

export function reportCurl(method, url, payload, env = process.env) {
  if (!installed || String(env.SPORTY_PACE || '1') === '0') return;
  if (String(method || 'GET').toUpperCase() !== 'GET' || !isFeedUrl(url)) return;
  if (Number(payload?.bizCode) === 19411) pacer.limited();
  else if (payload && Object.keys(payload).length) pacer.ok();
}
