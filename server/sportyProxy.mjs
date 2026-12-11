/**
 * Optional egress for the bookmaker hosts (SportyBet, Football.com).
 *
 * SportyBet answers 19411 "Rate limit exceeded" to the Sheba VPS address (and earlier to Render's). When
 * SPORTY_SOCKS is set (for example socks5h://127.0.0.1:41080, the VPS's Cloudflare WARP tunnel) every
 * request to those hosts goes out through that SOCKS5 proxy with curl. Everything else, including
 * Sportradar, NerdyTips and FCM, is untouched. Unset SPORTY_SOCKS to switch it off.
 */
import { spawn } from 'node:child_process';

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
const PACE_GAP_MS = 400;
const COOL_STEPS_MS = [75_000, 150_000, 300_000];

/** One shared pacer for every SportyBet fact-centre read, whichever feature makes it. */
export function createFeedPacer({ now = () => Date.now(), sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), gapMs = PACE_GAP_MS } = {}) {
  let next = 0;
  let coolUntil = 0;
  let strikes = 0;
  return {
    /** Wait for this caller's turn. Returns false while SportyBet is cooling (the caller must not hit the network). */
    async turn(signal) {
      if (now() < coolUntil) return false;
      const at = Math.max(now(), next);
      next = at + gapMs;
      if (at > now()) await sleep(at - now());
      if (signal?.aborted) throw signal.reason || new DOMException('The operation was aborted.', 'AbortError');
      return now() >= coolUntil;
    },
    limited() {
      coolUntil = now() + COOL_STEPS_MS[Math.min(strikes, COOL_STEPS_MS.length - 1)];
      strikes += 1;
    },
    ok() { strikes = 0; },
    state: () => ({ coolUntil, strikes }),
  };
}

export const pacer = createFeedPacer();

export function localLimitBody() {
  return JSON.stringify({ bizCode: 19411, innerMsg: 'Rate Limit Exceeded', message: 'Betspapa is backing off after a SportyBet rate limit; no request was sent.' });
}

function isFeedUrl(url) {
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
  const original = globalThis.fetch.bind(globalThis);
  const send = (input, init, url) => {
    const proxy = socksFor(url, env);
    return proxy ? proxiedFetch(input, init || {}, proxy) : original(input, init);
  };
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url;
    if (!paceOn || !isFeedUrl(url)) return send(input, init, url);
    if (!(await pacer.turn(init?.signal))) {
      return new Response(localLimitBody(), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    const response = await send(input, init, url);
    try {
      const head = (await response.clone().text()).slice(0, 400);
      if (/"bizCode":\s*19411/.test(head)) pacer.limited(); else pacer.ok();
    } catch { /* body unreadable: leave the pacer as it was */ }
    return response;
  };
  console.info(`[egress] SportyBet reads are paced${socksOn ? '; bookmaker hosts go through SPORTY_SOCKS' : ''}`);
  return true;
}
