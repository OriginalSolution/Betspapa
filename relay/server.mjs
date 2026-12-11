/**
 * Betspapa live-feed relay (free Render instance in another region).
 *
 * SportyBet rate-limits the main API's outbound IP (bizCode 19411). This tiny service
 * makes the same two no-login GET reads from a different IP and hands the raw answer back.
 * It proxies ONLY the two reads the goal-alert watcher uses, and only for callers that send
 * the shared secret in the `x-relay-key` header (env RELAY_KEY, same value on the API).
 * No dependencies, so the build step is empty.
 *
 * Two ways to run it:
 *  - Render (old, retired 11 Dec 2026): plain `node relay/server.mjs`, egress is Render's own IP.
 *  - Hostinger VPS (current): env UPSTREAM_SOCKS=127.0.0.1:41080 sends every SportyBet read through the
 *    Cloudflare WARP SOCKS5 proxy (pm2 app `warp-proxy`, owned by the Sheba project, never touched here) using
 *    curl, so SportyBet sees a WARP IP and not the VPS IP. HOST=127.0.0.1 keeps it loopback-only.
 * Gentle on purpose: identical reads within a few seconds share one upstream call, and after a 19411 the
 * relay stops asking SportyBet for a short cool-down. While limited it replays the last good answer for up to
 * 90 s (header x-relay-stale: 1), so a short throttle costs the watcher a slightly late score, not a failed read.
 */
import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { execFile } from 'node:child_process';

const BASE = 'https://www.sportybet.com/api/gh/factsCenter';
const HEADERS = {
  Accept: 'application/json',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36',
  Referer: 'https://www.sportybet.com/gh/sport/football',
};

export function keyMatches(given, expected) {
  if (!expected || typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Maps a relay path to the one SportyBet URL it may fetch; null for anything else. */
export function upstreamFor(url) {
  if (url.pathname === '/live') return `${BASE}/liveOrPrematchEvents?sportId=sr%3Asport%3A1`;
  if (url.pathname === '/event') {
    const id = url.searchParams.get('eventId') || '';
    if (/^sr:match:\d{1,12}$/.test(id)) return `${BASE}/event?eventId=${encodeURIComponent(id)}`;
  }
  return null;
}

/** fetch-alike that goes through a SOCKS5 proxy with the system curl (Node's fetch has no SOCKS support). */
export function socksFetch(socks, { curl = 'curl', exec = execFile } = {}) {
  return (target, { headers = {}, signal } = {}) =>
    new Promise((resolve, reject) => {
      const args = ['-sS', '--max-time', '30', '--socks5-hostname', socks, '-w', '\n%{http_code}', '--compressed'];
      for (const [name, value] of Object.entries(headers)) args.push('-H', `${name}: ${value}`);
      args.push(target);
      const child = exec(curl, args, { maxBuffer: 32 * 1024 * 1024 }, (error, stdout) => {
        if (error) return reject(error);
        const cut = stdout.lastIndexOf('\n');
        const status = Number(stdout.slice(cut + 1)) || 502;
        const text = stdout.slice(0, cut);
        resolve({ ok: status >= 200 && status < 300, status, headers: new Headers({ 'content-type': 'application/json' }), text: async () => text });
      });
      signal?.addEventListener?.('abort', () => child.kill());
    });
}

export function createRelay({ key = process.env.RELAY_KEY, fetchImpl = fetch, shareMs = 8_000, coolMs = 20_000, staleMs = 90_000, now = Date.now } = {}) {
  const stats = { reads: 0, upstream: 0, ok: 0, limited: 0, stale: 0, failed: 0, since: new Date().toISOString() };
  const shared = new Map(); // upstream URL -> { at, promise|result }
  let coolUntil = 0;
  let lastLimited = null;
  const lastGood = new Map(); // upstream URL -> { at, out }: newest real answer, replayed (marked stale) while SportyBet limits the relay IP
  const staleFor = (target, limitedOut) => {
    const good = lastGood.get(target);
    if (good && now() - good.at < staleMs) { stats.stale += 1; return { ...good.out, stale: true }; }
    return limitedOut;
  };
  /** One upstream read, shared between callers asking within shareMs; honours the 19411 cool-down. */
  async function read(target) {
    const hit = shared.get(target);
    if (hit && now() - hit.at < shareMs) return hit.result;
    if (now() < coolUntil && lastLimited) return staleFor(target, lastLimited);
    const result = (async () => {
      stats.upstream += 1;
      const upstream = await fetchImpl(target, { headers: HEADERS, signal: AbortSignal.timeout(30_000) });
      const body = await upstream.text();
      const limited = /"bizCode":19411/.test(body.slice(0, 400));
      if (upstream.ok && limited) stats.limited += 1;
      else if (upstream.ok) stats.ok += 1;
      else stats.failed += 1;
      const out = { status: upstream.status, type: upstream.headers.get('content-type') || 'application/json', body, limited: upstream.ok && limited };
      if (out.limited) { coolUntil = now() + coolMs; lastLimited = out; shared.delete(target); return staleFor(target, out); }
      if (upstream.ok) lastGood.set(target, { at: now(), out });
      return out;
    })();
    shared.set(target, { at: now(), result });
    result.catch(() => { if (shared.get(target)?.result === result) shared.delete(target); });
    if (shared.size > 200) for (const k of shared.keys()) { shared.delete(k); if (shared.size <= 100) break; }
    return result;
  }
  const server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://relay');
    if (url.pathname === '/healthz') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('ok');
      return;
    }
    if (req.method !== 'GET' || !keyMatches(String(req.headers['x-relay-key'] || ''), key)) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
      return;
    }
    if (url.pathname === '/stats') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(stats));
      return;
    }
    const target = upstreamFor(url);
    if (!target) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
      return;
    }
    stats.reads += 1;
    try {
      const out = await read(target);
      res.writeHead(out.status, { 'content-type': out.type, 'x-relay': '1', ...(out.stale ? { 'x-relay-stale': '1' } : {}) });
      res.end(out.body);
    } catch (error) {
      stats.failed += 1;
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'upstream failed' }));
    }
  });
  server.stats = stats;
  return server;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  if (!process.env.RELAY_KEY) {
    console.error('RELAY_KEY is not set; refusing to start.');
    process.exit(1);
  }
  const port = Number(process.env.PORT) || 10000;
  const socks = String(process.env.UPSTREAM_SOCKS || '').trim();
  const host = String(process.env.HOST || '').trim() || undefined;
  const relay = createRelay(socks ? { fetchImpl: socksFetch(socks) } : {});
  let lastLine = '';
  relay.listen(port, host, () => console.log(`[relay] listening on ${host || '*'}:${port} egress=${socks ? `socks5 ${socks}` : 'direct'}`));
  // One line a minute (only when something changed) so the pm2 log shows how the relay is doing.
  setInterval(() => {
    const { reads, upstream, ok, limited, stale, failed } = relay.stats;
    const line = `reads=${reads} upstream=${upstream} ok=${ok} limited=${limited} stale=${stale} failed=${failed}`;
    if (line !== lastLine) console.log(`[relay] ${new Date().toISOString()} ${line}`);
    lastLine = line;
  }, 60_000).unref();
}
