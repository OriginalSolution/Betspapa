/**
 * Admin view of the push pipeline: process age, live-feed health, every registered phone (token tail only)
 * and the delivery ledger. Never returns a full token, a service account, or an access token.
 */
export function pushDiagnostics(ctx, { now = Date.now() } = {}) {
  const watch = ctx?.watch;
  const stats = watch?.stats?.() || {};
  const ledger = watch?.ledger?.list?.() || [];
  const lastByPhone = new Map();
  for (const row of ledger) if (!lastByPhone.has(row.phone)) lastByPhone.set(row.phone, row);
  const devices = (ctx?.book?.list?.() || [])
    .map((device) => {
      const phone = String(device.token || '').slice(-6);
      const last = lastByPhone.get(phone) || null;
      return {
        phone,
        country: device.country || null,
        version: device.appVersion || '',
        firstSeenAt: device.firstSeenAt || null,
        lastSeenAt: device.lastSeenAt || device.updatedAt || null,
        followMatches: device.follows?.matches?.length || 0,
        followTeams: device.follows?.teams?.length || 0,
        trends: device.trends?.length || 0,
        slips: device.builderSlips?.length || 0,
        bells: device.slipBells?.length || 0,
        settings: {
          goal: device.settings?.goal !== false,
          kickoff: device.settings?.kickoff !== false,
          goalSound: device.settings?.goalSound || '',
          promos: device.settings?.promos === true,
        },
        sentIds: device.sent?.length || 0,
        lastDelivery: last ? { at: last.at, kind: last.kind, result: last.result, http: last.http || 0 } : null,
      };
    })
    .sort((a, b) => String(b.lastSeenAt || '').localeCompare(String(a.lastSeenAt || '')));
  const day = new Date(now - 24 * 60 * 60 * 1000).toISOString();
  const summary = {};
  for (const row of ledger) {
    if (row.at < day) continue;
    summary[row.result] = (summary[row.result] || 0) + 1;
  }
  const started = Date.parse(stats.startedAt || '');
  return {
    generatedAt: new Date(now).toISOString(),
    fcm: Boolean(ctx?.fcm?.()),
    process: { startedAt: stats.startedAt || null, uptimeMin: Number.isFinite(started) ? Math.round((now - started) / 60000) : null },
    feed: {
      ok: stats.feedOk,
      lastOkAt: stats.lastFeedOkAt || null,
      lastError: stats.feedError || null,
      rateLimited: Boolean(stats.rateLimited),
      lastRateLimitAt: stats.lastRateLimitAt || null,
      consecutiveFailures: stats.consecutiveFeedFailures || 0,
      reads1h: stats.reads1h || 0,
      failed1h: stats.failed1h || 0,
      fallbackOkAt: stats.fallbackOkAt || null,
      fallbackRows: stats.fallbackRows || 0,
      fallbackError: stats.fallbackError || null,
      via: stats.feedVia || null,
      relay: { on: Boolean(stats.relayOn), reads: stats.relayReads || 0, failed: stats.relayFailed || 0, lastOkAt: stats.relayOkAt || null, lastError: stats.relayError || null },
    },
    sends: { ok: stats.sentOk || 0, error: stats.sentError || 0, lastOkAt: stats.lastSendOkAt || null },
    deliveries24h: summary,
    devices,
    ledger: ledger.slice(0, 100),
  };
}
