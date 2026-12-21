/**
 * Fixtures where both teams' real last 10 agree. Nothing here is invented.
 * Every board tip is packed into booking codes of 50, with no odds-band filter.
 */
import { agreedRows, agreeEngineId, nearestMiss, quoteAgreeCard } from './agreeMarkets.mjs';
import { isDc12, withoutDc12 } from './dc12.mjs';
import { agreeSideOffers, strongerSide } from './strongerSide.mjs';
import { fetchTeamLast10 } from './matchInsight.mjs';
import { attachTableSides } from './tableSides.mjs';
import { isExcludedCountryMatch } from '../src/lib/excludedCountry.mjs';
import { holdQualified, isBlockedLeague } from './leagueBlacklist.mjs';
import { excludeTableClashes, logStandingsMisses, standingsNotes } from './standingsFilter.mjs';
import { loseMarketVerdict, pedigreeGameVerdict } from './pedigreeGate.mjs';
import { agreeEngineMarket } from './strongerSide.mjs';
import { HARD_CAP, priceAllowed } from './oddsRange.mjs';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HORIZON_MS = 36 * 60 * 60 * 1000;
const FIXTURE_LIMIT = 80;
const TEAM_TTL_MS = 20 * 60_000;
const BOARD_TTL_MS = 3 * 60_000;
// A refused stats call is retried after 2 minutes, and the team's last good form is used for up to 6 hours meanwhile.
const FAILED_TTL_MS = 2 * 60_000;
const KEEP_GOOD_MS = 6 * 60 * 60_000;
const FETCH_LIMIT = 8;

const teamCache = new Map();
const boardCache = { at: 0, body: null, pending: null };
// Team last-10 form is saved to disk, so the match page's Last 10 can still be built when Sportradar refuses
// stats calls from the server (403 on 10 Dec, 10:11 GMT).
const teamsPath = () => process.env.AGREE_TEAMS_FILE || join(process.env.ENGINE_DATA_DIR || join(process.cwd(), 'data', 'engine'), 'agree-teams.json');
let teamsLoaded = false;
let teamsDirty = false;

function loadTeams() {
  if (teamsLoaded) return;
  teamsLoaded = true;
  try {
    let saved = {};
    try {
      // Seed shipped with the server: team form (with half-time lines) captured while Sportradar answered the box.
      saved = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'seed', 'agree-form-seed.json'), 'utf8'));
    } catch {
      saved = {};
    }
    try {
      saved = { ...saved, ...JSON.parse(readFileSync(teamsPath(), 'utf8')) };
    } catch {
      /* none saved yet */
    }
    for (const [uid, row] of Object.entries(saved || {})) {
      if (row?.good && !teamCache.has(uid)) teamCache.set(uid, { at: 0, side: row.good, failed: true, good: row.good, goodAt: row.goodAt || 0 });
    }
  } catch {
    /* first run */
  }
}

function saveTeams(now) {
  if (!teamsDirty) return;
  teamsDirty = false;
  try {
    const out = {};
    for (const [uid, row] of teamCache) {
      if (row.good) out[uid] = { good: row.good, goodAt: row.goodAt };
    }
    const file = teamsPath();
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, JSON.stringify(out));
    renameSync(`${file}.tmp`, file);
  } catch (error) {
    console.error(`[agree] could not save team form: ${error instanceof Error ? error.message : error}`);
  }
}

/** Saved last-10 form of one team (by competitor uid), or null. */
export function savedTeamSide(teamUid, now = Date.now()) {
  loadTeams();
  const row = teamCache.get(competitorUid(teamUid));
  if (!row?.good || now - (row.goodAt || 0) > 3 * 86_400_000) return null;
  return row.good;
}

export function competitorUid(value) {
  const text = String(value || '').trim();
  const named = text.match(/competitor:(\d+)/);
  if (named) return named[1];
  return /^\d+$/.test(text) ? text : '';
}

export function selectFixtures(events, now = Date.now(), horizonMs = HORIZON_MS, limit = FIXTURE_LIMIT) {
  const clock = now instanceof Date ? now.getTime() : Number(now);
  return (events || [])
    .filter((event) => {
      const kick = Date.parse(event?.kickoff || '');
      if (!Number.isFinite(kick) || kick < clock || kick > clock + horizonMs) return false;
      if (isExcludedCountryMatch(event)) return false;
      return Boolean(competitorUid(event?.homeId) && competitorUid(event?.awayId) && event?.eventId);
    })
    .sort((a, b) => String(a.kickoff).localeCompare(String(b.kickoff)))
    .slice(0, limit);
}

export function agreeFixture(event, home, away) {
  if (!home?.markets?.length || !away?.markets?.length) return null;
  const agreed = withoutDc12(agreeSideOffers(agreedRows(home.markets, away.markets), strongerSide(event.hpos, event.apos)));
  if (!agreed.length) return null;
  const [market, ...also] = agreed;
  return {
    id: String(event.eventId),
    home: home.name || String(event.home || ''),
    away: away.name || String(event.away || ''),
    homeId: String(event.homeId || ''),
    awayId: String(event.awayId || ''),
    kickoff: String(event.kickoff || ''),
    competition: String(event.tournament || ''),
    league: String(event.league || event.tournament || ''),
    tournament: String(event.tournament || event.league || ''),
    country: String(event.country || ''),
    hpos: event.hpos,
    apos: event.apos,
    tableN: event.tableN,
    tableSource: event.tableSource,
    odds: event.odds,
    market,
    also,
    miss: nearestMiss(home.markets, away.markets),
    quote: quoteAgreeCard(market, also, event.odds),
  };
}

function indexAgreeEvents(events) {
  const byId = new Map();
  for (const event of Array.isArray(events) ? events : []) {
    const id = String(event?.eventId || event?.id || '');
    if (id) byId.set(id, event);
    const num = id.replace(/^sr:match:/, '');
    if (num) byId.set(`sr:match:${num}`, event);
  }
  return byId;
}

function enrichAgreeFixture(row, byId) {
  const event = byId.get(String(row?.id || row?.eventId || '')) || {};
  return {
    ...row,
    home: row?.home || event.home || '',
    away: row?.away || event.away || '',
    country: row?.country || event.country || '',
    league: row?.league || event.league || event.tournament || row?.competition || '',
    tournament: row?.tournament || event.tournament || row?.league || row?.competition || '',
    competition: row?.competition || event.tournament || event.league || '',
    hpos: row?.hpos || event.hpos,
    apos: row?.apos || event.apos,
    tableN: row?.tableN || event.tableN,
    tableSource: row?.tableSource || event.tableSource,
    odds: row?.odds || event.odds,
  };
}

function agreeMarketId(marketRow) {
  if (!marketRow) return '';
  return agreeEngineId(marketRow) || String(marketRow.market || marketRow.id || '');
}

function agreeMarketAllowed(fixture, marketRow) {
  if (!marketRow) return false;
  const engine = agreeMarketId(marketRow);
  if (isDc12(engine) || isDc12(marketRow.id) || isDc12(marketRow.market)) return false;
  const lose = loseMarketVerdict({ ...fixture, market: engine || marketRow.id, side: marketRow.side });
  if (lose.applies && lose.drop) return false;
  if (engine && holdQualified({ ...fixture, eventId: fixture.id || fixture.eventId, market: engine }, engine)) return false;
  return true;
}

function agreeQuoteAllowed(fixture, quote) {
  if (!quote) return true;
  const market = String(quote.market || '');
  const odds = Number(quote.odds);
  if (!market || isDc12(market)) return false;
  if (!Number.isFinite(odds) || odds > HARD_CAP + 1e-9) return false;
  if (!priceAllowed(market, odds)) return false;
  const lose = loseMarketVerdict({ ...fixture, market });
  if (lose.applies && lose.drop) return false;
  return true;
}

/**
 * Standing filter for a both-agree board, including a board restored from
 * `agree-board.json` or held after a stats-feed refusal. A cached fallback
 * never keeps a fixture or quote that fails the pedigree gate, the
 * bottom-team loser rule, excluded countries, odds ranges, the 1.50 cap,
 * or Double Chance 12.
 */
export function filterAgreeBoard(body, { events = [], now = Date.now() } = {}) {
  if (!body || !Array.isArray(body.fixtures)) return body;
  const clock = now instanceof Date ? now.getTime() : Number(now);
  const byId = indexAgreeEvents(events);
  const fixtures = [];
  for (const raw of body.fixtures) {
    const kick = Date.parse(raw?.kickoff || '');
    if (!Number.isFinite(kick) || kick <= clock) continue;
    const row = enrichAgreeFixture(raw, byId);
    if (isExcludedCountryMatch(row) || isBlockedLeague(row)) continue;
    if (pedigreeGameVerdict(row).drop) continue;
    const leadOk = agreeMarketAllowed(row, row.market);
    const also = (Array.isArray(row.also) ? row.also : []).filter((market) => agreeMarketAllowed(row, market));
    const market = leadOk ? row.market : also[0];
    if (!market) continue;
    const rest = leadOk ? also : also.slice(1);
    let quote = row.quote && agreeQuoteAllowed(row, row.quote) ? row.quote : null;
    if (!quote && row.odds) quote = quoteAgreeCard(market, rest, row.odds);
    if (quote && !agreeQuoteAllowed(row, quote)) quote = null;
    fixtures.push({ ...row, market, also: rest, quote });
  }
  if (body.fixtures.standings) fixtures.standings = body.fixtures.standings;
  else if (body.standings) fixtures.standings = body.standings;
  return { ...body, fixtures };
}

async function eventsWithTables(events, fetchImpl = fetch) {
  const list = (Array.isArray(events) ? events : []).map((row) => ({ ...row }));
  if (!list.length) return list;
  const needsTables = list.some((event) => !(Number(event?.hpos) && Number(event?.apos) && Number(event?.tableN)));
  if (!needsTables) return list;
  try {
    await attachTableSides(list, fetchImpl);
  } catch {
    /* positions stay blank; the pedigree gate then drops unverified fixtures */
  }
  return list;
}

export function buildAgreeBoard(events, sides, now = Date.now()) {
  const selected = selectFixtures(events, now);
  const clash = excludeTableClashes(selected);
  const fixtures = [];
  for (const event of clash.events) {
    const row = agreeFixture(event, sides.get(competitorUid(event.homeId)), sides.get(competitorUid(event.awayId)));
    if (!row) continue;
    const market = row.market?.id || row.market?.market || 'agree';
    const engineMarket = agreeEngineMarket(row.market?.id, row.market?.side) || market;
    const lose = loseMarketVerdict({ ...event, market: engineMarket, side: row.market?.side });
    if (lose.applies && lose.drop) continue;
    if (holdQualified({ ...event, market }, market)) continue;
    fixtures.push(row);
  }
  const standings = { dropped: clash.dropped, missing: clash.missing, notes: standingsNotes(clash, 'both-agree fixtures') };
  const rank = { '100': 0, '90': 1, '80': 2 };
  fixtures.sort((a, b) => rank[a.market.tier] - rank[b.market.tier] || a.kickoff.localeCompare(b.kickoff) || a.home.localeCompare(b.home));
  fixtures.standings = standings;
  return fixtures;
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      out[index] = await fn(items[index]);
    }
  });
  await Promise.all(workers);
  return out;
}

async function cachedSide(uid, fetchImpl, now, failures) {
  loadTeams();
  const hit = teamCache.get(uid);
  if (hit && now - hit.at < (hit.failed ? FAILED_TTL_MS : TEAM_TTL_MS)) {
    if (hit.failed) failures.count += 1;
    return hit.side;
  }
  const { side, failed } = await fetchTeamLast10(uid, fetchImpl);
  if (failed) {
    failures.count += 1;
    const keep = hit?.good && now - hit.goodAt < KEEP_GOOD_MS ? hit.good : null;
    teamCache.set(uid, { at: now, side: keep, failed: true, good: hit?.good || null, goodAt: hit?.goodAt || 0 });
    return keep;
  }
  if (side) teamsDirty = true;
  teamCache.set(uid, { at: now, side, failed: false, good: side || hit?.good || null, goodAt: side ? now : hit?.goodAt || 0 });
  return side;
}

export async function loadBothAgree({ events, fetchImpl = fetch, now = Date.now() } = {}) {
  const chosen = selectFixtures(events, now);
  await attachTableSides(chosen, fetchImpl);
  const uids = [...new Set(chosen.flatMap((event) => [competitorUid(event.homeId), competitorUid(event.awayId)]))];
  const sides = new Map();
  const failures = { count: 0 };
  await mapLimit(uids, FETCH_LIMIT, async (uid) => {
    sides.set(uid, await cachedSide(uid, fetchImpl, now, failures));
  });
  const fixtures = buildAgreeBoard(events, sides, now);
  saveTeams(Number(now instanceof Date ? now.getTime() : now));
  logStandingsMisses(fixtures.standings?.missing, (line) => console.log(line));
  if (fixtures.standings?.notes?.length) {
    for (const line of fixtures.standings.notes) console.log(`[standings] ${line}`);
  }
  return { fixtures, standings: fixtures.standings || null, failedSides: failures.count, teams: uids.length };
}

/**
 * When the stats feed refuses calls (Sportradar throttles the server after a burst), a fresh build can come back
 * empty or nearly empty. Then the last good board is kept, minus fixtures that have kicked off.
 */
export function holdBoard(fresh, previous, now = Date.now(), events = []) {
  const failed = Number(fresh?.failedSides) || 0;
  const teams = Number(fresh?.teams) || 0;
  const cleanFresh = filterAgreeBoard(fresh, { events, now }) || fresh;
  if (!previous?.fixtures?.length || !failed || !teams) return cleanFresh;
  const freshCount = cleanFresh.fixtures?.length || 0;
  if (failed < teams / 4 && freshCount > 0) return cleanFresh;
  const held = filterAgreeBoard(previous, { events, now });
  const kept = held?.fixtures || [];
  if (kept.length <= freshCount) return cleanFresh;
  console.log(`[agree] stats feed refused ${failed} of ${teams} teams; keeping the last board (${kept.length} fixtures) instead of ${freshCount}.`);
  return { ...held, fixtures: kept, held: true, failedSides: failed, teams };
}

// The last good board survives a redeploy, because a fresh server rebuilds every team's form at once and is the most likely to be throttled.
const savedPath = () => process.env.AGREE_BOARD_FILE || join(process.env.ENGINE_DATA_DIR || join(process.cwd(), 'data', 'engine'), 'agree-board.json');
let savedChecked = false;
let savedBoard = null;

function readSaved(events = [], now = Date.now()) {
  if (savedChecked && !events.length) return savedBoard ? filterAgreeBoard(savedBoard, { events, now }) : null;
  if (!savedChecked) {
    savedChecked = true;
    try {
      const body = JSON.parse(readFileSync(savedPath(), 'utf8'));
      savedBoard = Array.isArray(body?.fixtures) ? body : null;
    } catch {
      savedBoard = null;
    }
  }
  return savedBoard ? filterAgreeBoard(savedBoard, { events, now }) : null;
}

function saveBoard(body) {
  if (body?.held || !body?.fixtures?.length) return;
  try {
    const file = savedPath();
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, JSON.stringify({ fixtures: body.fixtures, standings: body.standings || null }));
    renameSync(`${file}.tmp`, file);
  } catch (error) {
    console.error(`[agree] could not save the board: ${error instanceof Error ? error.message : error}`);
  }
}

// After the TTL a stale board is still served while a fresh one builds, so no caller waits seconds for the rebuild.
const BOARD_STALE_MS = 30 * 60_000;

export async function cachedBothAgree(options, now = Date.now()) {
  const events = await eventsWithTables(options?.events, options?.fetchImpl || fetch);
  const serve = (body) => filterAgreeBoard(body, { events, now });
  const age = now - boardCache.at;
  if (boardCache.body && age < BOARD_TTL_MS) return serve(boardCache.body);
  const stale = boardCache.body && age < BOARD_STALE_MS ? boardCache.body : null;
  if (boardCache.pending) return stale ? serve(stale) : boardCache.pending.then(serve);
  boardCache.pending = loadBothAgree({ ...options, events, now })
    .then((built) => {
      const previous = boardCache.body || readSaved(events, now);
      const body = serve(holdBoard(built, previous, now, events));
      saveBoard(body);
      boardCache.body = body;
      boardCache.at = now;
      return body;
    })
    .finally(() => {
      boardCache.pending = null;
    });
  if (stale) {
    boardCache.pending.catch(() => {});
    return serve(stale);
  }
  return boardCache.pending;
}

export function clearAgreeCache() {
  teamCache.clear();
  boardCache.at = 0;
  boardCache.body = null;
  boardCache.pending = null;
  savedChecked = false;
  savedBoard = null;
}

export function peekAgreeBoard(now = Date.now()) {
  const body = boardCache.body || readSaved([], now);
  return body ? filterAgreeBoard(body, { now }) : body;
}
