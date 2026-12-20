import { installSportyProxy } from './sportyProxy.mjs';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createBodyMemo, createEncodeCache, picksOnlyView } from './responseMemo.mjs';
import { STALE_OK, encodePayload, etagMatches, NOT_LIVE_RETRY_SECONDS, publicCacheControl, staticCacheControl, takeRequest, clientIp } from './bandwidth.mjs';
import { hasSession } from './adminAuth.mjs';
import { handleAdminApi, handleAdminPage } from './adminHttp.mjs';
import { latestBooking, submitBooking } from './booking.mjs';
import { forceLiveMode, getConfig } from './config.mjs';
import { appEngineState, engineNeedsRepair, enginePersistence, getCachedEvents, getEngineRaw, getEngineSchedule, getEngineState, getEventOccurrence, onEngineBoard, onEngineCycle, paintEngineCrests, restartEngineIfHung, restoreEngine, runEngineCycle, startEngine } from './engine.mjs';
import { crestSurfaces } from './crestSurfaces.mjs';
import { attachGuardian, createGuardian, noteRequest } from './guardian.mjs';
import { gzippedBytes } from './guardianChecks.mjs';
import { appendIncident, diskBreakdown, dispatchAttention, readDiskUsage, readIncidents, relieveDisk } from './guardianOps.mjs';
import { bookAll } from './bookers.mjs';
import { createCodeHub } from './codeHub.mjs';
import { attachTableSides } from './tableSides.mjs';
import { requestJson } from './curl-request.mjs';
import { legOpen, priceInRange } from './oddsRange.mjs';
import { createClient, filterByRange, providerDates } from './football.mjs';
import { countryForRequest } from './geo.mjs';
import { fcmConfigured, pruneStaleDevices, sendTestPush, startPushWatch } from './push.mjs';
import { deletePromo, listPromos, promoPng, publicPromos, syncPromos } from './promo/service.mjs';
import { bookGroups } from './bookOnDemand.mjs';
import { slimLivePayload } from './liveSlim.mjs';
import { crestStore, scheduleNightly } from './crestStore.mjs';
import { createResults } from './results.mjs';
import { createLineups, lineupNote, lineupWanted } from './lineups.mjs';
import { bankerNote, bankerWanted, createBanker } from './banker.mjs';
import { captureBooked, readScorecard } from './learnLog.mjs';
import { startMemWatch } from './memWatch.mjs';
import { withoutExcludedCountry } from '../src/lib/excludedCountry.mjs';
import { gradeOpenShadows, openLeagueBlacklist, rememberCatalogue, syncLeagueBlacklist, withoutBlockedLeague } from './leagueBlacklist.mjs';
import { flattenPrematch, loadHandicapPrices, loadUpcomingEvents, mergePrices } from './upcoming.mjs';
import { createPastFixtures, fixturesCacheControl, isPastRange } from './pastFixtures.mjs';
import { maybeSaveOddsSnapshot } from './oddsSnapshots.mjs';
import { SHIPPED_EXTRA_IDS, NT_MARKET_IDS } from './extraStrategies.mjs';
import { loadHistories } from './history.mjs';
import { loadMarketRules } from './marketRules.mjs';
import { installDiskGuard } from './safeWrite.mjs';
import { cachedMatchInsight, sideFromRows, stampAgreement } from './matchInsight.mjs';
import { cachedBothAgree, competitorUid, peekAgreeBoard, savedTeamSide } from './bothAgree.mjs';
import { codesFromView } from './agreeCodes.mjs';
import { handleUltimateApi } from './ultimateHttp.mjs';
import { handleSureHistoryApi } from './sureHistory.mjs';
import { readEntitlements, rememberEntitlement, verifyPlayPurchase, writeEntitlements } from './proBilling.mjs';
import { clearOwnerFailures, ownerAttemptAllowed, recordOwnerFailure, rememberOwnerGrant, verifyOwnerGrant } from './ownerPro.mjs';
import { verifyAppleTransaction } from './appleIap.mjs';
installDiskGuard();
installSportyProxy();

/** When Sportradar refuses match facts, build Last 10 from the saved past fixtures (finished games with FT and HT scores). */
const ARCHIVE_LOOKBACK_MS = 120 * 86_400_000;
function archiveSide(teamId, teamName, beforeMs) {
  const want = competitorUid(teamId);
  if (!want) return null;
  const events = pastFixtures.archivedInRange(beforeMs - ARCHIVE_LOOKBACK_MS, beforeMs - 1) || [];
  const rows = [];
  for (const event of events) {
    if (!Number.isInteger(event.homeScore) || !Number.isInteger(event.awayScore)) continue;
    if (!/finish|ended|ft|aet|ap/i.test(String(event.status || 'finished'))) continue;
    const isHome = competitorUid(event.homeId) === want;
    const isAway = competitorUid(event.awayId) === want;
    if (!isHome && !isAway) continue;
    const scored = isHome ? event.homeScore : event.awayScore;
    const conceded = isHome ? event.awayScore : event.homeScore;
    let first = null;
    let second = null;
    if (Number.isInteger(event.htHome) && Number.isInteger(event.htAway)) {
      const fs = isHome ? event.htHome : event.htAway;
      const fc = isHome ? event.htAway : event.htHome;
      if (scored - fs >= 0 && conceded - fc >= 0) {
        first = { scored: fs, conceded: fc };
        second = { scored: scored - fs, conceded: conceded - fc };
      }
    }
    rows.push({ uts: Math.floor(Date.parse(event.kickoff) / 1000) || 0, atHome: isHome, neutral: false, scored, conceded, first, second });
  }
  rows.sort((a, b) => b.uts - a.uts);
  return sideFromRows(rows.slice(0, 10), teamName);
}

const HALF_LABELS = ['1st half', '2nd half', 'Scored in 1st half', 'Scored in both halves'];
const hasHalfLines = (side) => (side?.markets || []).some((market) => HALF_LABELS.some((label) => String(market.label).startsWith(label)));

/**
 * Sportradar's team last-X feed stopped sending half-time scores, so a live Last 10 can miss the half lines.
 * Fill them from the saved team form (seed file or disk) when that has them.
 */
function withHalfLines(id, body) {
  const last = body?.last10;
  if (!last || (hasHalfLines(last.home) && hasHalfLines(last.away))) return body;
  const teams = teamsForMatch(id);
  if (!teams) return body;
  const fill = (side, teamId) => {
    if (hasHalfLines(side)) return side;
    const saved = savedTeamSide(teamId);
    if (!hasHalfLines(saved)) return side;
    const have = new Set((side?.markets || []).map((market) => market.id));
    const extra = saved.markets.filter((market) => !have.has(market.id));
    return { ...(side || {}), name: side?.name || saved.name, markets: [...(side?.markets || []), ...extra] };
  };
  const merged = stampAgreement(fill(last.home, teams.homeId), fill(last.away, teams.awayId));
  return merged ? { ...body, last10: merged } : body;
}

function teamsForMatch(id) {
  const num = String(id).replace(/^sr:match:/, '');
  for (const pick of Object.values(results.record?.picks || {})) {
    if (String(pick.eventId || '').replace(/^sr:match:/, '') === num && pick.homeId && pick.awayId) {
      return { homeId: pick.homeId, awayId: pick.awayId, home: pick.home, away: pick.away, kickoff: pick.kickoff };
    }
  }
  return (peekAgreeBoard()?.fixtures || []).find((fixture) => String(fixture.id || '').replace(/^sr:match:/, '') === num) || null;
}

function savedInsight(id, body) {
  const num = String(id).replace(/^sr:match:/, '');
  let row = null;
  for (const pick of Object.values(results.record?.picks || {})) {
    if (String(pick.eventId || '').replace(/^sr:match:/, '') === num && pick.homeId && pick.awayId) {
      row = { homeId: pick.homeId, awayId: pick.awayId, home: pick.home, away: pick.away, kickoff: pick.kickoff };
      break;
    }
  }
  if (!row) {
    const fixture = (peekAgreeBoard()?.fixtures || []).find((fixture) => String(fixture.id || '').replace(/^sr:match:/, '') === num);
    if (fixture) row = fixture;
  }
  if (!row) return body;
  const before = Math.min(Date.parse(row.kickoff) || Date.now(), Date.now());
  const home = savedTeamSide(row.homeId) || archiveSide(row.homeId, row.home, before);
  const away = savedTeamSide(row.awayId) || archiveSide(row.awayId, row.away, before);
  const last10 = stampAgreement(home, away);
  if (!last10) return body;
  return { ...(body || {}), last10, saved: true };
}

loadMarketRules();

const dataDir = process.env.ENGINE_DATA_DIR || join(process.cwd(), 'data', 'engine');
openLeagueBlacklist(dataDir);
/** Sent flyers older than a week are never opened again. Their images filled the data disk and pushed crests out. */
const PROMO_KEEP_DAYS = 7;
function pruneOldPromos(days = PROMO_KEEP_DAYS) {
  const cutoff = Date.now() - days * 86_400_000;
  let removed = 0;
  try {
    for (const item of listPromos().items || []) {
      const at = Date.parse(item.createdAt || '');
      if (Number.isFinite(at) && at < cutoff && deletePromo(item.id)) removed += 1;
    }
  } catch (error) {
    console.error(`[promos] prune failed: ${error instanceof Error ? error.message : error}`);
  }
  return removed;
}
const bootPruned = pruneOldPromos();
if (bootPruned) console.log(`[promos] Removed ${bootPruned} promos older than ${PROMO_KEEP_DAYS} days.`);
const diskRelief = relieveDisk(dataDir);
{
  const beforePct = diskRelief.before.total ? Math.round((100 * (diskRelief.before.total - diskRelief.before.free)) / diskRelief.before.total) : 0;
  const after = readDiskUsage(dataDir);
  const afterPct = after.total ? Math.round((100 * (after.total - after.free)) / after.total) : beforePct;
  const biggest = (diskRelief.largest.length ? diskRelief.largest : diskBreakdown(dataDir)).slice(0, 8).map((row) => `${row.name} ${Math.round(row.bytes / (1024 * 1024))}MB`).join(', ');
  console.log(`[disk] ${beforePct}% full before cleanup (${biggest || 'no files'}). Removed ${diskRelief.removed.length} cache files, ${Math.round(diskRelief.freed / (1024 * 1024))}MB. Now ${afterPct}% full, ${Math.round((after.free || 0) / (1024 * 1024))}MB free.`);
}

function diskHealth() {
  const usage = readDiskUsage(dataDir);
  const total = Number(usage.total) || 0;
  const free = Number(usage.free) || 0;
  return {
    usedPct: total ? Math.round((100 * (total - free)) / total) : null,
    freeMb: Math.round(free / (1024 * 1024)),
    totalMb: Math.round(total / (1024 * 1024)),
  };
}
const results = createResults({
  dir: dataDir,
  crestFor: (id, name) => crests.crestFor(id, name) || null,
  // Codes tab legs take their grade from the record as soon as it settles.
  onGraded: () => banker?.refreshGrades?.(),
  // Nothing settled for 3 hours while matches are due: log, keep an incident, and alert the admin channel.
  onStall: (row) => {
    const incident = { at: new Date().toISOString(), code: 'settle-stalled', level: 'attention', message: `Results settling stalled. ${row.reason} ${row.openOverdue} open picks are 6 h past kick-off.`, fixed: false };
    try {
      appendIncident(dataDir, incident);
    } catch {
      /* best-effort */
    }
    dispatchAttention(incident).catch(() => {});
  },
});
const pastFixtures = createPastFixtures({ dir: dataDir });
onEngineBoard((state) => {
  results.ingest(state);
  pastFixtures.rememberEvents(state?.events || []);
});

async function tinySelfTest() {
  let parsed = false;
  try {
    const view = JSON.parse(JSON.stringify(engineView()));
    parsed = Boolean(view && typeof view === 'object' && ('master' in view || Array.isArray(view.tiers)));
  } catch {
    parsed = false;
  }
  const raw = getEngineRaw();
  const pool = [...(raw?.legs || []), ...(raw?.master?.legs || [])];
  const leg = pool.find((item) => legOpen(item) && priceInRange(item?.market, item?.odds, item));
  if (!leg) return { ok: parsed, message: parsed ? 'App view parses. No open leg for a desk test.' : 'App view did not parse.' };
  const books = await bookAll([leg], requestJson);
  const coded = Object.entries(books || {}).filter(([, book]) => (book?.parts || []).some((part) => part?.code)).map(([desk]) => desk);
  return { ok: parsed, message: `Desk test ${coded.length ? `booked ${coded.join(', ')}` : 'returned no code'}. App view ${parsed ? 'parses' : 'failed'}.` };
}
forceLiveMode();
const crests = crestStore();
/** Fill the past week's archive soon after start, so the first tap on an older day is quick. */
async function warmPastWeek() {
  const dayMs = 86_400_000;
  const start = Date.parse(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Accra' }).format(new Date())}T00:00:00.000Z`);
  for (let back = 1; back <= 7; back++) {
    const fromMs = start - back * dayMs;
    try {
      await pastFixtures.fixturesForRange({ fromMs, toMs: fromMs + dayMs - 1, known: [], resultsView: (day) => results.view(day) });
    } catch (error) {
      console.error(`[fixtures] Past-week warm failed: ${error instanceof Error ? error.message : error}`);
    }
  }
}
if (!process.env.NODE_TEST_CONTEXT) {
  scheduleNightly(() => warmPastWeek(), { bootDelayMs: 20_000, hour: 0 });
  scheduleNightly(async () => {
    try {
      crests.prewarm(await loadUpcomingEvents(), { days: 7 });
    } catch (error) {
      console.error(`[crests] Nightly pre-warm failed: ${error instanceof Error ? error.message : error}`);
    }
  });
}
function engineView() {
  const full = getEngineState();
  return paintEngineCrests(appEngineState(full), full?.events || getCachedEvents(), (id, name) => crests.crestFor(id, name) || '');
}

onEngineCycle(() => {
  try {
    const extra = [];
    for (const row of Object.values(banker?.state?.codes || {})) {
      for (const leg of row.legs || []) {
        extra.push({
          home: leg.home,
          away: leg.away,
          homeId: leg.homeId,
          awayId: leg.awayId,
          kickoff: leg.kickMs ? new Date(leg.kickMs).toISOString() : new Date().toISOString(),
          country: '',
          tournament: '',
        });
      }
    }
    crests.prewarm([...getCachedEvents(), ...extra], { days: 2 });
  } catch {
    /* the nightly pass still runs */
  }
});

/** Board, search and live rows carry our own crest URL for each side. */
function withCrests(events) {
  crests.remember(events);
  return events.map((event) => {
    const homeCrest = crests.crestFor(event.homeId, event.home);
    const awayCrest = crests.crestFor(event.awayId, event.away);
    return homeCrest || awayCrest ? { ...event, homeCrest: homeCrest || undefined, awayCrest: awayCrest || undefined } : event;
  });
}

const pushWatch = startPushWatch();
let prunedTokens = 0;
const guardian = createGuardian({
  dir: join(dataDir, 'health'),
  dataDir,
  getState: getEngineState,
  getRaw: getEngineRaw,
  booking: () => Boolean(getEngineSchedule().running),
  persistence: enginePersistence,
  needsRepair: engineNeedsRepair,
  runCycle: runEngineCycle,
  restore: restoreEngine,
  fcm: fcmConfigured,
  mode: () => getConfig().mode,
  forceLive: () => forceLiveMode(),
  restartHung: restartEngineIfHung,
  selfTest: tinySelfTest,
  deviceCount: () => pushWatch.book.list().length,
  push: () => ({ ...pushWatch.stats(), pruned: prunedTokens }),
  crests: () => {
    const cover = crests.coverage({ hours: 48 });
    const look = (id, name) => crests.crestFor(id, name) || '';
    try {
      cover.surfaces = crestSurfaces({
        events: getCachedEvents(),
        engine: getEngineState(),
        codes: banker?.view?.() || null,
        crestFor: look,
      });
    } catch {
      cover.surfaces = [];
    }
    return cover;
  },
  healCrests: () => crests.healMisses({ hours: 48 }),
  payloadBytes: () => gzippedBytes(engineView()),
  pruneDevices: async () => {
    prunedTokens = pruneStaleDevices(pushWatch.book);
    return prunedTokens;
  },
  prunePromos: async () => pruneOldPromos(),
  probe: async () => {
    const started = Date.now();
    const state = getEngineState();
    return [{ path: '/api/engine', ms: Date.now() - started, ok: Boolean(state) && typeof state.eventCount === 'number' && 'master' in state }];
  },
});
attachGuardian(guardian);
onEngineCycle(() => guardian.check());
const pushBook = pushWatch.book;
const lineups = createLineups({
  dir: dataDir,
  crestFor: (id, name) => crests.crestFor(id, name) || '',
});
async function publishLineups(events) {
  let fresh = [];
  try {
    fresh = await lineups.scan(events);
  } catch (error) {
    console.error(`[lineups] ${error instanceof Error ? error.message : error}`);
    return;
  }
  for (const announcement of fresh) {
    for (const device of pushBook.list()) {
      if (!lineupWanted(device, announcement)) continue;
      await pushWatch.post(lineupNote(announcement, device), device);
    }
  }
}
onEngineBoard(() => {
  rememberCatalogue(getCachedEvents());
  void publishLineups(getCachedEvents());
  maybeSaveOddsSnapshot(dataDir, getCachedEvents());
});
const banker = createBanker({
  dir: dataDir,
  request: requestJson,
  book: process.env.NODE_TEST_CONTEXT ? false : undefined,
  fetchImpl: fetch,
  results,
  coverage: () => getCachedEvents(),
  // Handicap balance (S27) reads European handicap prices, loaded on their own.
  extraBoard: async () => mergePrices(await loadUpcomingEvents(), await loadHandicapPrices()),
  crestFor: (id, name) => crests.crestFor(id, name) || '',
  pastMatches: (fromMs, toMs) => pastFixtures.archivedInRange(fromMs, toMs),
  loadPast: (fromMs, toMs) => pastFixtures.fixturesForRange({ fromMs, toMs }),
  loadHistories: (ids, opts = {}) => loadHistories(ids, { fetchImpl: opts.fetchImpl || fetch, now: opts.now, cache: opts.cache, scoresOnly: opts.scoresOnly }),
});
const codeHub = createCodeHub({
  dir: dataDir,
  request: requestJson,
  book: process.env.NODE_TEST_CONTEXT ? false : (legs, desks, opts = {}) => bookAll(legs, requestJson, null, desks, opts),
  catalogue: () => getCachedEvents(),
  attachTables: (events) => attachTableSides(events, fetch),
  loadHistories: (ids, opts = {}) => loadHistories(ids, { fetchImpl: fetch, now: opts.now, scoresOnly: true }),
  log: (line) => console.log(line),
});
async function publishCodes(forceRead = false) {
  try {
    if (forceRead) await banker.refresh();
    else await banker.tick();
    for (const alert of banker.drain()) {
      for (const device of pushBook.list()) {
        if (!bankerWanted(device, alert)) continue;
        await pushWatch.post(bankerNote(alert), device);
      }
    }
  } catch (error) {
    console.error(`[codes] ${error instanceof Error ? error.message : error}`);
  }
}
const pushAlerts = pushWatch.alerts;
const config = getConfig();
const dist = join(process.cwd(), 'dist');
const PUBLIC_SITE = 'https://betspapa.com';
const port = Number(process.env.PORT) || 8787;
const cache = new Map();
const codesMemo = createBodyMemo({ ttlMs: 15_000, limit: 2 });
let lastCodesView = null;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.ico': 'image/x-icon',
};

function send(req, res, status, body, cacheControl, extraHeaders = {}) {
  const startedAt = Date.now();
  const path = String(req?.url || '/').split('?')[0];
  const json = JSON.stringify(body);
  const etag = `"${createHash('sha1').update(json).digest('hex')}"`;
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': cacheControl || ((req?.method || 'GET') === 'GET' ? publicCacheControl(path, status) : 'private, no-store'),
    ETag: etag,
    'Access-Control-Allow-Origin': '*',
    Vary: 'Accept-Encoding',
    ...extraHeaders,
  };
  if ((status === 200 || status === 409) && etagMatches(req?.headers?.['if-none-match'], etag)) {
    headers['Content-Length'] = 0;
    res.writeHead(304, headers);
    res.end();
    noteRequest(path, Date.now() - startedAt, 0);
    return;
  }
  let payload = Buffer.from(json);
  const encoded = status === 200 ? encodeOnce(etag, payload, req?.headers?.['accept-encoding']) : { body: payload, encoding: '' };
  payload = encoded.body;
  if (encoded.encoding) headers['Content-Encoding'] = encoded.encoding;
  headers['Content-Length'] = payload.length;
  res.writeHead(status, headers);
  res.end(payload);
  noteRequest(path, Date.now() - startedAt, payload.length);
}

const encodeOnce = createEncodeCache(48);
const resultsMemo = createBodyMemo({ ttlMs: 15_000, limit: 4 });

/** Like send(), for a body that resultsMemo already turned into JSON and an ETag. */
function sendBuilt(req, res, row, cacheControl) {
  const startedAt = Date.now();
  const path = String(req?.url || '/').split('?')[0];
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': cacheControl,
    ETag: row.etag,
    'Access-Control-Allow-Origin': '*',
    Vary: 'Accept-Encoding',
  };
  if (etagMatches(req?.headers?.['if-none-match'], row.etag)) {
    headers['Content-Length'] = 0;
    res.writeHead(304, headers);
    res.end();
    noteRequest(path, Date.now() - startedAt, 0);
    return;
  }
  const encoded = encodeOnce(row.etag, row.json, req?.headers?.['accept-encoding']);
  if (encoded.encoding) headers['Content-Encoding'] = encoded.encoding;
  headers['Content-Length'] = encoded.body.length;
  res.writeHead(200, headers);
  res.end(encoded.body);
  noteRequest(path, Date.now() - startedAt, encoded.body.length);
}

function sendNotLive(req, res, error) {
  send(req, res, 409, { error }, `public, max-age=${NOT_LIVE_RETRY_SECONDS}`, { 'Retry-After': String(NOT_LIVE_RETRY_SECONDS) });
}

function pruneHttpCache(now = Date.now()) {
  for (const [key, row] of cache) {
    if (!row || row.expires <= now) cache.delete(key);
  }
}

async function cached(key, ttl, fn) {
  const now = Date.now();
  pruneHttpCache(now);
  const hit = cache.get(key);
  if (hit && hit.expires > now) return hit.value;
  const value = await fn();
  cache.set(key, { value, expires: now + ttl });
  return value;
}

async function loadInPlay() {
  return cached('inplay-football', 20_000, async () => {
    const response = await fetch(
      'https://www.sportybet.com/api/gh/factsCenter/liveOrPrematchEvents?sportId=sr%3Asport%3A1',
      {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36',
          Referer: 'https://www.sportybet.com/gh/sport/football',
        },
        signal: AbortSignal.timeout(45_000),
      },
    );
    if (!response.ok) throw new Error(`In-play scores returned ${response.status}`);
    return response.json();
  });
}

function withOccurrence(events) {
  const table = getEventOccurrence();
  return events.map((event) => {
    const rows = table?.[event.eventId];
    return Array.isArray(rows) && rows.length ? { ...event, occurrence: rows } : event;
  });
}

function client() {
  return createClient({ token: config.token });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 256_000) {
        reject(new Error('Booking request is too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Booking request must be JSON.'));
      }
    });
    req.on('error', reject);
  });
}

async function handleApi(req, res, url) {
  if (req.method === 'GET') {
    const limit = takeRequest(clientIp(req), url.pathname);
    if (limit.limited) {
      send(req, res, 429, { error: 'Slow down.' }, 'private, no-store', { 'Retry-After': String(limit.retryAfter) });
      return;
    }
  }
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    });
    res.end();
    return;
  }
  if (url.pathname === '/api/book') {
    if (req.method === 'GET') {
      send(req, res, 200, latestBooking());
      return;
    }
    if (req.method !== 'POST') {
      send(req, res, 405, { error: 'Method not allowed' });
      return;
    }
    try {
      const body = await readJson(req);
      if (Array.isArray(body.groups)) {
        const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'local').split(',')[0].trim();
        const { requestJson } = await import('./curl-request.mjs');
        const catalogue = typeof getCachedEvents === 'function' ? (getCachedEvents() || []) : [];
        const ids = [];
        for (const event of catalogue) {
          if (event?.homeId) ids.push(event.homeId);
          if (event?.awayId) ids.push(event.awayId);
        }
        let histories = new Map();
        try {
          const loaded = ids.length ? await loadHistories(ids, { scoresOnly: true }) : null;
          if (loaded?.histories instanceof Map) histories = loaded.histories;
          else if (loaded instanceof Map) histories = loaded;
        } catch {
          histories = new Map();
        }
        send(req, res, 200, await bookGroups(body.groups, requestJson, new Date(), ip, { catalogue, histories }));
        return;
      }
      send(req, res, 200, submitBooking(body.legs));
    } catch (error) {
      send(req, res, error.status === 429 ? 429 : 400, { error: error.message || 'Invalid booking request' });
    }
    return;
  }
  if (url.pathname.startsWith('/api/admin/')) {
    await handleAdminApi(req, res, url, { book: pushBook, alerts: pushAlerts, fcm: fcmConfigured, crests, watch: pushWatch });
    return;
  }
  if (url.pathname === '/api/devices/test') {
    if (req.method !== 'POST') {
      send(req, res, 405, { error: 'Method not allowed' });
      return;
    }
    const engineToken = process.env.ENGINE_RUN_TOKEN || '';
    const engineAuth = Boolean(engineToken) && req.headers.authorization === `Bearer ${engineToken}`;
    if (!engineAuth && !hasSession(req)) {
      send(req, res, 401, { error: 'Admin session required.' });
      return;
    }
    try {
      const body = await readJson(req);
      const result = await sendTestPush(pushBook, body, (message) => console.log(message));
      if (result.error) {
        send(req, res, result.status, { error: result.error, fcm: result.fcm || null });
        return;
      }
      send(req, res, 200, { ok: true, fcm: result.fcm });
    } catch (error) {
      send(req, res, 400, { error: error.message || 'Invalid test push' });
    }
    return;
  }
  if (url.pathname === '/api/devices') {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      res.end();
      return;
    }
    if (req.method === 'DELETE') {
      try {
        const body = await readJson(req);
        const token = typeof body?.token === 'string' ? body.token.trim() : '';
        if (token.length < 20 || token.length > 4096) {
          send(req, res, 400, { error: 'That registration could not be removed.' });
          return;
        }
        pushBook.drop(token);
        send(req, res, 200, { ok: true });
      } catch (error) {
        send(req, res, 400, { error: error.message || 'That registration could not be removed.' });
      }
      return;
    }
    if (req.method !== 'POST') {
      send(req, res, 405, { error: 'Method not allowed' });
      return;
    }
    try {
      const body = await readJson(req);
      const country = await countryForRequest(req);
      const result = pushBook.register(body, { country });
      if (result.error) {
        send(req, res, 400, { error: result.error });
        return;
      }
      const data = JSON.stringify(result);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
        'Content-Length': Buffer.byteLength(data),
      });
      res.end(data);
    } catch (error) {
      send(req, res, 400, { error: error.message || 'Invalid device registration' });
    }
    return;
  }
  if (url.pathname === '/api/engine/run') {
    if (req.method !== 'POST') {
      send(req, res, 405, { error: 'Method not allowed' });
      return;
    }
    const token = process.env.ENGINE_RUN_TOKEN || '';
    if (!token || req.headers.authorization !== `Bearer ${token}`) {
      send(req, res, 401, { error: 'Engine run is not authorized.' });
      return;
    }
    try {
      send(req, res, 200, await runEngineCycle());
    } catch (error) {
      console.error(`[engine] Cycle failed: ${error.message || error}`);
      send(req, res, 500, { error: error.message || 'Engine cycle failed' });
    }
    return;
  }
  // Ultimate pool (admin): POST / DELETE / GET, so it sits above the GET-only guard.
  if (url.pathname.startsWith('/api/ultimate/')) {
    if (await handleUltimateApi(req, res, url, { banker })) return;
  }
  // Team history for 80% Sure / 100-odds Sure, pushed by the build box (admin). POST, so above the GET-only guard.
  if (url.pathname === '/api/sure/history') {
    if (await handleSureHistoryApi(req, res, url, { banker })) return;
  }
  // Purchase checks are POST, so this route sits above the GET-only guard too (it sat below it and answered 405).
  if (url.pathname === '/api/pro/verify') {
    if (req.method !== 'POST') {
      send(req, res, 405, { error: 'Method not allowed' });
      return;
    }
    const limit = takeRequest(clientIp(req), url.pathname);
    if (limit.limited) {
      send(req, res, 429, { error: 'Slow down.' }, 'private, no-store', { 'Retry-After': String(limit.retryAfter) });
      return;
    }
    try {
      const body = await readJson(req);
      const result = await verifyPlayPurchase({
        productId: String(body?.productId || ''),
        purchaseToken: String(body?.purchaseToken || ''),
      });
      if (result.store) {
        const file = join(dataDir, 'pro-entitlements.json');
        const book = rememberEntitlement(readEntitlements(file), result.store);
        writeEntitlements(file, book);
      }
      send(req, res, result.status, result.body, 'private, no-store');
    } catch (error) {
      send(req, res, 400, { entitled: false, error: error instanceof Error ? error.message : 'Purchase could not be checked.' });
    }
    return;
  }
  // Owner forever Pro. The code is checked against a hash and is not logged or stored.
  if (url.pathname === '/api/pro/owner') {
    if (req.method !== 'POST') {
      send(req, res, 405, { error: 'Method not allowed' });
      return;
    }
    const ip = clientIp(req);
    const limit = ownerAttemptAllowed(ip);
    if (limit.limited) {
      send(req, res, 429, { entitled: false, error: 'Too many tries. Wait a few minutes and try again.' }, 'private, no-store', { 'Retry-After': String(limit.retryAfter) });
      return;
    }
    try {
      const body = await readJson(req);
      const result = verifyOwnerGrant({ email: body?.email, code: body?.code });
      if (result.status !== 200) recordOwnerFailure(ip);
      else {
        clearOwnerFailures(ip);
        try {
          const file = join(dataDir, 'pro-entitlements.json');
          writeEntitlements(file, rememberOwnerGrant(readEntitlements(file)));
        } catch {
          /* the hash check already passed; a file problem must not take Pro away */
        }
      }
      send(req, res, result.status, result.body, 'private, no-store');
    } catch {
      recordOwnerFailure(ip);
      send(req, res, 400, { entitled: false, error: 'The code could not be checked.' });
    }
    return;
  }
  // Codes read back with POST, so the route sits above the GET-only guard.
  if (url.pathname === '/api/code-hub') {
    if (req.method !== 'GET') {
      send(req, res, 405, { error: 'Method not allowed' });
      return;
    }
    send(req, res, 200, codeHub.view(), 'public, max-age=60');
    return;
  }
  if (url.pathname === '/api/codes') {
    if (req.method === 'GET') {
      const row = codesMemo('codes', () => {
        lastCodesView = banker.view();
        return lastCodesView;
      });
      sendBuilt(req, res, row, `public, max-age=30, ${STALE_OK}`);
      const view = lastCodesView || {};
      const stats = view.strategies?.find((item) => item.id === 'leaguestats');
      if (!stats?.today?.parts?.length) void banker.ensureLeagueStats();
      // The by-market NerdyTips cards are often empty by design; they book in the same pass as NerdyTips 50, so they never trigger a pass alone.
      const extras = SHIPPED_EXTRA_IDS.filter((id) => !NT_MARKET_IDS.includes(id));
      if (extras.some((id) => !view.strategies?.find((item) => item.id === id)?.today?.parts?.length)) {
        void banker.ensureExtraStrategies();
      }
      void banker.ensureMasterSlips();
      return;
    }
    if (req.method === 'POST') {
      const limit = takeRequest(clientIp(req), url.pathname);
      if (limit.limited) {
        send(req, res, 429, { error: 'Slow down.' }, 'private, no-store', { 'Retry-After': String(limit.retryAfter) });
        return;
      }
      send(req, res, 200, await banker.refresh(), 'no-store');
      for (const alert of banker.drain()) {
        for (const device of pushBook.list()) {
          if (!bankerWanted(device, alert)) continue;
          await pushWatch.post(bankerNote(alert), device);
        }
      }
      return;
    }
    send(req, res, 405, { error: 'Method not allowed' });
    return;
  }
  if (req.method !== 'GET') {
    send(req, res, 405, { error: 'Method not allowed' });
    return;
  }
  const promoFile = url.pathname.match(/^\/api\/promos\/(.+)\.png$/);
  if (promoFile) {
    const png = promoPng(decodeURIComponent(promoFile[1]));
    if (!png) {
      send(req, res, 404, { error: 'Promo art was not found.' });
      return;
    }
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=300', 'Content-Length': png.length });
    res.end(png);
    return;
  }
  if (url.pathname === '/api/promos') {
    const origin = `${req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${req.headers.host || 'localhost'}`;
    send(req, res, 200, { promos: publicPromos(origin) });
    return;
  }
  if (url.pathname === '/api/health/full') {
    if (!hasSession(req)) {
      send(req, res, 401, { error: 'Admin session required.' });
      return;
    }
    send(req, res, 200, guardian.status());
    return;
  }
  if (url.pathname === '/api/learn/scorecard') {
    send(req, res, 200, readScorecard(dataDir), 'no-store');
    return;
  }
  if (url.pathname === '/api/health') {
    const live = getConfig();
    const watch = guardian.status();
    const settle = results.health();
    send(req, res, 200, {
      ok: true,
      mode: live.mode,
      provider: live.provider,
      fixtures: 'live',
      push: fcmConfigured(),
      guardian: watch.ok && !settle.stalled ? 'ok' : 'attention',
      reason: settle.stalled ? settle.reason : watch.reason,
      devices: watch.devices,
      checks: [...(watch.checks || []), { id: 'settle', ok: !settle.stalled, level: settle.stalled ? 'attention' : 'ok', message: settle.stalled ? settle.reason : `Results settle. ${settle.settled24h} picks settled in 24 h; ${settle.openOverdue} open 6 h past kick-off.` }],
      settle,
      disk: diskHealth(),
      // NerdyTips 50 (S28): configured = login present in env (never the values); reachable = public GET of nerdytips.com/login.
      nerdytips: banker.nerdyStatus?.() || null,
    });
    return;
  }
  if (url.pathname === '/api/guardian/incidents') {
    send(req, res, 200, { incidents: readIncidents(dataDir) });
    return;
  }
  if (url.pathname === '/api/guardian') {
    if (String(getConfig().mode) !== 'live') forceLiveMode();
    send(req, res, 200, guardian.status());
    return;
  }
  if (url.pathname === '/api/lineups') {
    if (req.method !== 'GET') {
      send(req, res, 405, { error: 'Method not allowed' });
      return;
    }
    send(req, res, 200, { lineups: lineups.list() }, 'public, max-age=30');
    return;
  }
  if (url.pathname === '/api/results') {
    if (req.method !== 'GET') {
      send(req, res, 405, { error: 'Method not allowed' });
      return;
    }
    const day = url.searchParams.get('day') || '';
    const only = url.searchParams.get('only') === 'picks' ? 'picks' : '';
    const row = resultsMemo(`${day}|${only}`, () => (only ? picksOnlyView(results.view(day)) : results.view(day)));
    sendBuilt(req, res, row, 'public, max-age=15');
    return;
  }
  if (url.pathname === '/api/engine') {
    if (req.method !== 'GET') {
      send(req, res, 405, { error: 'Method not allowed' });
      return;
    }
    const full = getEngineState();
    send(req, res, 200, url.searchParams.get('view') === 'app' ? engineView() : full);
    return;
  }
  if (url.pathname === '/api/config') {
    send(req, res, 200, {
      mode: 'sporty',
      provider: 'Betspapa fixtures',
      pollMs: 120000,
      reason: null,
    });
    return;
  }
  if (url.pathname === '/api/pro/verify-apple') {
    // iOS Pro (App Store in-app purchase). Dormant until the APPSTORE_* env is set; see server/appleIap.mjs.
    if (req.method !== 'POST') {
      send(req, res, 405, { error: 'Method not allowed' });
      return;
    }
    const limit = takeRequest(clientIp(req), url.pathname);
    if (limit.limited) {
      send(req, res, 429, { error: 'Slow down.' }, 'private, no-store', { 'Retry-After': String(limit.retryAfter) });
      return;
    }
    try {
      const body = await readJson(req);
      const result = await verifyAppleTransaction({
        productId: String(body?.productId || ''),
        transactionId: String(body?.transactionId || ''),
      });
      if (result.store) {
        const file = join(dataDir, 'pro-entitlements.json');
        writeEntitlements(file, rememberEntitlement(readEntitlements(file), result.store));
      }
      send(req, res, result.status, result.body, 'private, no-store');
    } catch (error) {
      send(req, res, 400, { entitled: false, error: error instanceof Error ? error.message : 'Purchase could not be checked.' });
    }
    return;
  }
  if (url.pathname === '/api/match-insight') {
    const id = url.searchParams.get('id') || '';
    if (!/^(sr:match:)?\d+$/.test(id)) {
      send(req, res, 400, { error: 'id must be a match id.' });
      return;
    }
    try {
      const body = await cachedMatchInsight(id);
      send(req, res, 200, withHalfLines(id, body?.last10 ? body : savedInsight(id, body)), 'public, max-age=30');
    } catch (error) {
      send(req, res, 502, { error: error.message || 'Match facts failed' });
    }
    return;
  }
  if (url.pathname === '/api/both-agree') {
    try {
      const body = await cachedBothAgree({ events: await loadUpcomingEvents({ force: url.searchParams.get('force') === '1' }) });
      const fixtures = (body.fixtures || []).map((row) => ({
        ...row,
        homeCrest: crests.crestFor(row.homeId, row.home) || '',
        awayCrest: crests.crestFor(row.awayId, row.away) || '',
      }));
      const codes = codesFromView(banker.view());
      send(req, res, 200, { fixtures, codes }, 'public, max-age=60');
      if (!codes.length) void banker.ensureBothAgree();
    } catch (error) {
      send(req, res, 502, { error: error.message || 'Both-teams board failed' });
    }
    return;
  }
  if (url.pathname === '/api/live') {
    try {
      const events = await loadInPlay();
      send(req, res, 200, slimLivePayload(events, (id, name) => crests.crestFor(id, name)), 'public, max-age=20');
    } catch (error) {
      send(req, res, 502, { error: error.message || 'In-play scores failed' });
    }
    return;
  }
  if (url.pathname === '/api/sportybet/upcoming') {
    // Public fixture feed the Android app reads directly. Real fixtures only.
    try {
      const events = withoutBlockedLeague(withoutExcludedCountry(await loadUpcomingEvents({ force: url.searchParams.get('force') === '1', warm: true })));
      const decorated = withCrests(withOccurrence(events));
      send(req, res, 200, { source: 'betspapa', generatedAt: new Date().toISOString(), count: decorated.length, events: decorated }, 'public, max-age=60');
    } catch (error) {
      send(req, res, 502, { error: error.message || 'Fixture feed failed' });
    }
    return;
  }
  if (url.pathname === '/api/fixtures') {
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    if (!from || !to || Number.isNaN(new Date(from).getTime()) || Number.isNaN(new Date(to).getTime())) {
      send(req, res, 400, { error: 'from and to must be ISO timestamps.' });
      return;
    }
    try {
      const fromMs = new Date(from).getTime();
      const toMs = new Date(to).getTime();
      const past = isPastRange(fromMs, toMs);
      let catalogue = [];
      try {
        // A past day never needs a fresh catalogue: use what is already in memory.
        catalogue = past ? getCachedEvents() : await loadUpcomingEvents({ warm: true });
      } catch (error) {
        const saved = getCachedEvents();
        if (saved.length) {
          console.error(`[fixtures] Fixture catalogue failed: ${error.message}. Serving ${saved.length} cached events.`);
          catalogue = saved;
        } else if (!past) {
          throw error;
        }
      }
      pastFixtures.rememberEvents(catalogue);
      maybeSaveOddsSnapshot(dataDir, catalogue);
      const filtered = catalogue.filter((event) => {
        const kick = new Date(event.kickoff).getTime();
        return kick >= fromMs && kick <= toMs;
      });
      const seen = new Set(filtered.map((event) => event.eventId));
      try {
        const live = past ? [] : flattenPrematch(await loadInPlay());
        pastFixtures.rememberEvents(live);
        for (const event of live) {
          const kick = new Date(event.kickoff).getTime();
          if (!event.eventId || seen.has(event.eventId) || kick < fromMs || kick > toMs) continue;
          filtered.push(event);
          seen.add(event.eventId);
        }
      } catch (error) {
        console.error(`[fixtures] In-play list was not merged: ${error instanceof Error ? error.message : error}`);
      }
      const events = withoutBlockedLeague(withoutExcludedCountry(past
        ? await pastFixtures.fixturesForRange({
            fromMs,
            toMs,
            known: filtered,
            resultsView: (day) => results.view(day),
          })
        : pastFixtures.mergeToday(filtered, fromMs, toMs)));
      send(req, res, 200, { source: 'betspapa', events: withCrests(withOccurrence(events)) }, fixturesCacheControl(fromMs, toMs));
    } catch (error) {
      send(req, res, 502, { error: error.message || 'Fixture feed failed' });
    }
    return;
  }
  if (getConfig().mode !== 'live') {
    forceLiveMode();
  }
  if (getConfig().mode !== 'live') {
    sendNotLive(req, res, 'Not live.');
    return;
  }
  if (url.pathname.startsWith('/api/matches') && !config.footballData) {
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    const dates = from && to ? providerDates(from, to) : null;
    const saved = dates ? cache.get(`list:${dates.dateFrom}:${dates.dateTo}`) : null;
    if (saved && Array.isArray(saved.value)) {
      send(req, res, 200, { matches: saved.value, stale: true }, 'public, max-age=60');
      return;
    }
    sendNotLive(req, res, 'Not live.');
    return;
  }

  try {
    if (url.pathname === '/api/matches') {
      const from = url.searchParams.get('from');
      const to = url.searchParams.get('to');
      const dates = from && to ? providerDates(from, to) : null;
      if (!dates) {
        send(req, res, 400, { error: 'from and to must be ISO timestamps.' });
        return;
      }
      const all = await cached(`list:${dates.dateFrom}:${dates.dateTo}`, 15_000, () => client().matches(dates.dateFrom, dates.dateTo));
      const matches = filterByRange(all, from, to).sort((a, b) => a.utcDate.localeCompare(b.utcDate));
      send(req, res, 200, { matches });
      return;
    }
    const detail = url.pathname.match(/^\/api\/matches\/([^/]+)$/);
    if (detail) {
      const id = decodeURIComponent(detail[1]);
      const match = await cached(`match:${id}`, 12_000, () => client().match(id));
      send(req, res, 200, { match });
      return;
    }
    send(req, res, 404, { error: 'Not found' });
  } catch (error) {
    const status = error.status === 429 ? 429 : error.status === 400 ? 400 : 502;
    send(req, res, status, { error: error.message || 'football-data.org request failed' });
  }
}

function publicAsset(requested) {
  const allowed = requested === '/favicon.svg'
    || requested === '/manifest.webmanifest'
    || requested.startsWith('/bookies/')
    || requested.startsWith('/crests/')
    || requested.startsWith('/icons/');
  if (!allowed) return '';
  const root = join(process.cwd(), 'public');
  const file = normalize(join(root, requested));
  if (file !== root && !file.startsWith(root + sep)) return '';
  if (!existsSync(file) || statSync(file).isDirectory()) return '';
  return file;
}

function streamFile(res, file, requested) {
  const ext = extname(file);
  const hashed = requested.startsWith('/assets/');
  const frozen = staticCacheControl(requested);
  res.writeHead(200, {
    'Content-Type': TYPES[ext] || 'application/octet-stream',
    'Cache-Control': frozen || (hashed ? 'public, max-age=31536000, immutable' : ext === '.html' ? 'no-cache' : 'public, max-age=3600'),
    // Bundled badges can be read with CORS, so the web app's worker can keep them on the phone.
    ...(requested.startsWith('/crests/') ? { 'Access-Control-Allow-Origin': '*' } : {}),
  });
  createReadStream(file).pipe(res);
}

function isStaticPath(pathname) {
  return pathname === '/favicon.svg'
    || pathname === '/favicon.ico'
    || pathname === '/manifest.webmanifest'
    || pathname === '/sw.js'
    || pathname.startsWith('/bookies/')
    || pathname.startsWith('/crests/')
    || pathname.startsWith('/icons/')
    || pathname.startsWith('/assets/')
    || pathname.startsWith('/sounds/')
    || extname(pathname) !== '';
}

function redirectToSite(res) {
  res.writeHead(302, {
    Location: PUBLIC_SITE,
    'Cache-Control': 'no-store',
    'Content-Length': 0,
  });
  res.end();
}

function serveCrest(req, res, pathname) {
  if (pathname === '/crests/id/index.json') {
    send(req, res, 200, crests.publicList(), 'public, max-age=300');
    return true;
  }
  const match = pathname.match(/^\/crests\/id\/(\d{1,12})\.png$/);
  if (!match) return false;
  const file = crests.imagePath(match[1]);
  if (!file) {
    res.writeHead(404, { 'Cache-Control': 'no-store', 'Content-Length': 9, 'Access-Control-Allow-Origin': '*' });
    res.end('Not found');
    return true;
  }
  const size = statSync(file).size;
  res.writeHead(200, {
    'Content-Type': 'image/png',
    'Content-Length': size,
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Access-Control-Allow-Origin': '*',
  });
  if (req.method === 'HEAD') res.end();
  else createReadStream(file).pipe(res);
  noteRequest('/crests/id', 0, size);
  return true;
}

function serveStatic(req, res, url) {
  const requested = decodeURIComponent(url.pathname);
  if (requested.startsWith('/crests/id/') && serveCrest(req, res, requested)) return;
  const bundled = publicAsset(requested);
  if (bundled) {
    streamFile(res, bundled, requested);
    return;
  }
  if (!existsSync(dist)) {
    if (isStaticPath(requested)) {
      res.writeHead(404, { 'Cache-Control': 'no-store', 'Content-Length': 9 });
      res.end('Not found');
      return;
    }
    redirectToSite(res);
    return;
  }
  const safe = normalize(requested).replace(/^(\.\.[/\\])+/, '');
  let file = join(dist, safe);
  if (!file.startsWith(dist)) {
    res.writeHead(400);
    res.end('Bad path');
    return;
  }
  if (!existsSync(file) || statSync(file).isDirectory()) {
    if (extname(safe)) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    file = join(dist, 'index.html');
  }
  streamFile(res, file, requested);
}

/** Settles once the saved engine is back in memory after a restart. */
let bootReady = Promise.resolve();

async function onRequest(req, res) {
  const url = new URL(req.url || '/', 'http://localhost');
  try {
    if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) {
      await handleAdminPage(req, res, url);
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      if (url.pathname !== '/api/health') await bootReady;
      await handleApi(req, res, url);
      return;
    }
    serveStatic(req, res, url);
  } catch (error) {
    console.error(`[http] ${error instanceof Error ? error.message : error}`);
    if (!res.headersSent) send(req, res, 500, { error: 'Request failed' });
  }
}

export function createBetspapaServer() {
  return createServer((req, res) => {
    void onRequest(req, res);
  });
}

const invoked = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invoked) {
  const server = createBetspapaServer();
  // Open the port first. Render keeps the API dark from the old instance
  // stopping until this port answers (the data disk allows one instance at a
  // time), and restoring the saved engine took ~8 s. API calls that arrive
  // meanwhile wait for the restore instead of getting a 502.
  server.listen(port, '0.0.0.0', () => console.log(`[boot] Port ${port} open, restoring the saved engine.`));
  bootReady = restoreEngine().finally(() => {
  // The starters below hold the event loop for ~10 s (engine, guardian, push,
  // results). Let Render see the port answer first so the API goes live
  // sooner; they start a moment later.
  setTimeout(() => {
  try {
    results.ingest(getEngineRaw());
  } catch (error) {
    console.error(`[results] Could not record the board already in memory: ${error instanceof Error ? error.message : error}`);
  }
  startMemWatch();
  try { syncLeagueBlacklist(results.record); } catch (error) { console.error(`[league] ${error instanceof Error ? error.message : error}`); }
  void results.settle().then(() => syncLeagueBlacklist(results.record)).catch(() => {});
  const settleTimer = setInterval(() => {
    void results.settle().then(async () => {
      try {
        rememberCatalogue(getCachedEvents());
        syncLeagueBlacklist(results.record);
        await gradeOpenShadows({ fetchImpl: fetch });
      } catch (error) {
        console.error(`[league] ${error instanceof Error ? error.message : error}`);
      }
      return banker.lateReads?.();
    }).catch((error) => console.error(`[results] settle tick: ${error instanceof Error ? error.message : error}`));
  }, 3 * 60 * 1000);
  settleTimer.unref?.();
  const lineupTimer = setInterval(() => {
    void publishLineups(getCachedEvents());
  }, 2 * 60 * 1000);
  lineupTimer.unref?.();
  void publishLineups(getCachedEvents());
  const learnTimer = setInterval(() => {
    try { captureBooked({ dataDir, state: banker.state }); } catch (error) { console.error(`[learn] capture: ${error instanceof Error ? error.message : error}`); }
  }, 5 * 60 * 1000);
  learnTimer.unref?.();
  const codeTimer = setInterval(() => {
    void publishCodes(false);
  }, 60 * 1000);
  codeTimer.unref?.();
  void publishCodes(false);
  const codeHubTimer = setInterval(() => {
    void codeHub.tick().catch((error) => console.error(`[code-hub] ${error instanceof Error ? error.message : error}`));
  }, 10 * 60 * 1000);
  codeHubTimer.unref?.();
  setTimeout(() => {
    void codeHub.tick().catch((error) => console.error(`[code-hub] ${error instanceof Error ? error.message : error}`));
  }, 3 * 60 * 1000).unref?.();
  (() => {
    console.log(`Betspapa listening on http://0.0.0.0:${port} (fixtures: live catalogue)`);
    loadUpcomingEvents()
      .then((events) => {
        rememberCatalogue(events);
        console.log(`[fixtures] Warm cache: ${events.length} real fixtures.`);
      })
      .catch((error) => console.error(`[fixtures] Warm-up failed: ${error.message}`));
  startEngine();
  guardian.start();
  pushWatch.start();
  const promoTimer = setInterval(() => {
    syncPromos({ engine: getEngineState(), events: getCachedEvents(), book: pushBook, origin: `http://127.0.0.1:${port}` }).catch((error) => {
      console.error(`[promo] ${error instanceof Error ? error.message : error}`);
    });
  }, 60_000);
  promoTimer.unref?.();
})();
  }, 1500);
  // After a deploy the first visitor used to pay for building and compressing the big
  // responses. Ask for them ourselves once the starters have settled so the caches are hot.
  setTimeout(() => {
    for (const path of ['/api/engine?view=app', '/api/codes', '/api/health']) {
      fetch(`http://127.0.0.1:${port}${path}`, { headers: { 'Accept-Encoding': 'gzip, br' }, signal: AbortSignal.timeout(60_000) })
        .then((response) => response.arrayBuffer())
        .catch(() => undefined);
    }
  }, 20_000).unref?.();
  });
}
