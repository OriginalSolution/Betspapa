/**
 * Fixtures where both teams' real last 10 agree. Nothing here is invented.
 * Every board tip is packed into booking codes of 50, with no odds-band filter.
 */
import { agreedRows, nearestMiss, quoteAgreeCard } from './agreeMarkets.mjs';
import { withoutDc12 } from './dc12.mjs';
import { agreeSideOffers, strongerSide } from './strongerSide.mjs';
import { fetchTeamLast10 } from './matchInsight.mjs';
import { attachTableSides } from './tableSides.mjs';
import { excludeTableClashes, logStandingsMisses, standingsNotes } from './standingsFilter.mjs';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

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
    market,
    also,
    miss: nearestMiss(home.markets, away.markets),
    quote: quoteAgreeCard(market, also, event.odds),
  };
}

export function buildAgreeBoard(events, sides, now = Date.now()) {
  const selected = selectFixtures(events, now);
  const clash = excludeTableClashes(selected);
  const fixtures = [];
  for (const event of clash.events) {
    const row = agreeFixture(event, sides.get(competitorUid(event.homeId)), sides.get(competitorUid(event.awayId)));
    if (row) fixtures.push(row);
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
  teamCache.set(uid, { at: now, side, failed: false, good: side, goodAt: now });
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
export function holdBoard(fresh, previous, now = Date.now()) {
  const failed = Number(fresh?.failedSides) || 0;
  const teams = Number(fresh?.teams) || 0;
  if (!previous?.fixtures?.length || !failed || !teams) return fresh;
  const freshCount = fresh.fixtures?.length || 0;
  if (failed < teams / 4 && freshCount > 0) return fresh;
  const kept = previous.fixtures.filter((row) => Date.parse(row.kickoff) > now);
  if (kept.length <= freshCount) return fresh;
  console.log(`[agree] stats feed refused ${failed} of ${teams} teams; keeping the last board (${kept.length} fixtures) instead of ${freshCount}.`);
  return { ...previous, fixtures: kept, held: true, failedSides: failed, teams };
}

// The last good board survives a redeploy, because a fresh server rebuilds every team's form at once and is the most likely to be throttled.
const savedPath = () => process.env.AGREE_BOARD_FILE || join(process.env.ENGINE_DATA_DIR || join(process.cwd(), 'data', 'engine'), 'agree-board.json');
let savedChecked = false;

function readSaved() {
  if (savedChecked) return null;
  savedChecked = true;
  try {
    const body = JSON.parse(readFileSync(savedPath(), 'utf8'));
    return Array.isArray(body?.fixtures) ? body : null;
  } catch {
    return null;
  }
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
  const age = now - boardCache.at;
  if (boardCache.body && age < BOARD_TTL_MS) return boardCache.body;
  const stale = boardCache.body && age < BOARD_STALE_MS ? boardCache.body : null;
  if (boardCache.pending) return stale || boardCache.pending;
  boardCache.pending = loadBothAgree({ ...options, now })
    .then((built) => {
      const body = holdBoard(built, boardCache.body || readSaved(), now);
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
    return stale;
  }
  return boardCache.pending;
}

export function clearAgreeCache() {
  teamCache.clear();
  boardCache.at = 0;
  boardCache.body = null;
  boardCache.pending = null;
  savedChecked = false;
}

export function peekAgreeBoard() {
  return boardCache.body;
}
