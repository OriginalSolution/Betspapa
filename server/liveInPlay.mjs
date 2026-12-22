/**
 * Public /api/live read. Prefer the live relay when it is configured, then the
 * same direct SportyBet path the endpoint already used.
 */
import { relayConfig } from './push.mjs';

const LIVE = 'https://www.sportybet.com/api/gh/factsCenter/liveOrPrematchEvents?sportId=sr%3Asport%3A1';
const LIVE_HEADERS = {
  Accept: 'application/json',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36',
  Referer: 'https://www.sportybet.com/gh/sport/football',
};

export const LIVE_RELAY_TIMEOUT_MS = 20_000;
export const LIVE_DIRECT_TIMEOUT_MS = 45_000;

async function readDirect(fetchImpl, timeoutMs) {
  const response = await fetchImpl(LIVE, {
    headers: LIVE_HEADERS,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`In-play scores returned ${response.status}`);
  return response.json();
}

/**
 * Relay first (20 s, same as the goal-alert watcher), then the direct SportyBet
 * read. A relay miss, timeout, HTTP error, or body without a data list falls
 * through. The returned JSON is SportyBet's raw live payload.
 */
export async function readLiveInPlay({
  fetchImpl = fetch,
  env = process.env,
  relayTimeoutMs = LIVE_RELAY_TIMEOUT_MS,
  timeoutMs = LIVE_DIRECT_TIMEOUT_MS,
} = {}) {
  const relay = relayConfig(env);
  if (relay) {
    try {
      const response = await fetchImpl(`${relay.url}/live`, {
        headers: { 'x-relay-key': relay.key },
        signal: AbortSignal.timeout(relayTimeoutMs),
      });
      if (!response.ok) throw new Error(`Relay returned ${response.status}`);
      const payload = await response.json();
      if (Array.isArray(payload?.data)) return payload;
    } catch {
      // fall through to the direct read
    }
  }
  return readDirect(fetchImpl, timeoutMs);
}
