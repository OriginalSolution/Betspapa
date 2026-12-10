/**
 * Betspapa live-feed relay (free Render instance in another region).
 *
 * SportyBet rate-limits the main API's outbound IP (bizCode 19411). This tiny service
 * makes the same two no-login GET reads from a different IP and hands the raw answer back.
 * It proxies ONLY the two reads the goal-alert watcher uses, and only for callers that send
 * the shared secret in the `x-relay-key` header (env RELAY_KEY, same value on the API).
 * No dependencies, so the build step is empty.
 */
import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';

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

export function createRelay({ key = process.env.RELAY_KEY, fetchImpl = fetch } = {}) {
  const stats = { reads: 0, ok: 0, limited: 0, failed: 0, since: new Date().toISOString() };
  return createServer(async (req, res) => {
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
      const upstream = await fetchImpl(target, { headers: HEADERS, signal: AbortSignal.timeout(30_000) });
      const body = await upstream.text();
      if (upstream.ok && /"bizCode":19411/.test(body.slice(0, 400))) stats.limited += 1;
      else if (upstream.ok) stats.ok += 1;
      else stats.failed += 1;
      res.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') || 'application/json', 'x-relay': '1' });
      res.end(body);
    } catch (error) {
      stats.failed += 1;
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'upstream failed' }));
    }
  });
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  if (!process.env.RELAY_KEY) {
    console.error('RELAY_KEY is not set; refusing to start.');
    process.exit(1);
  }
  const port = Number(process.env.PORT) || 10000;
  createRelay().listen(port, () => console.log(`[relay] listening on ${port}`));
}
