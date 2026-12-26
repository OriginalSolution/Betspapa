/**
 * Banker Codes. SportyBet and Football.com share codes only.
 * Seeded codes are read back and never rebooked. The refresh button
 * only reads back. Predict2u is not called.
 */
import { strategySplit } from './homeAway.mjs';
import { readFileSync } from 'node:fs';
import { sizeLine, writeJsonFile } from './jsonFile.mjs';
import { join } from 'node:path';
import {
  DAILY_ODDS_TARGET,
  FOOTBALL_SHARE,
  HIGH_RISK_UNDER,
  HIGH_RISK_WARNING,
  ODDS_LABEL,
  DRIFT_CHECK_EVERY_MS,
  READBACK_BEFORE_KO_MS,
  READBACK_EVERY_MS,
  READBACK_FROM_HOUR,
  READBACK_TO_HOUR,
  SEED_CODES,
  SPORTY_SHARE,
  STRATEGIES,
  CAPPED_CAP,
  MIN_LEG,
  U45_LEG_MAX,
  U45_PART,
  U45_RULES,
  WEEK_BOOK_HOUR,
  WEEK_BOOK_MINUTE,
  addDays,
  isUnder45Strategy,
  dueDaily,
  dueWeek,
  gmtParts,
  isoDay,
  parseDay,
  rulesFor,
  shortDow,
  slotKey,
  strategyById,
  weekDays,
  weekMonday,
} from './bankerConfig.mjs';
import { boardIsThin, collectCandidates, collectUnder45, coverageFromEvents, mapPool } from './bankerFeed.mjs';
import { collectOutsideBox } from './outsideBoxFeed.mjs';
import { OUTSIDE_PART } from './outsideBox.mjs';
import { AGREE_STRATEGY, agreeBookableLegs, agreeLegKey, freshAgreeLegs, packAgreeParts } from './agreeCodes.mjs';
import {
  HISTORY_DAYS,
  STATS_STRATEGY,
  collectMatches,
  freshStatsLegs,
  packStatsParts,
  pickFixtures,
  statsLegKey,
  todayEvents,
} from './leagueStats.mjs';
import {
  SHIPPED_EXTRA,
  UNDER25_RULES,
  extraLegKey,
  extraPriceOf,
  freshExtraLegs,
  isExtraStrategy,
  packExtraParts,
  pickStrategy,
  buildSafetySlip,
  buildIndexes,
  under25OpenLegs,
  ntLegRuleReason,
} from './extraStrategies.mjs';
import { loadDaySnapshots } from './oddsSnapshots.mjs';
import { createNerdyFeed, NT_STRATEGY, NT_MAX_LEGS } from './nerdyTips.mjs';
import { NT_FAMILY, NT_CAPPED_STRATEGIES, NT_COMBOS, NT_COMBO_STRATEGY, NT_BEST_STRATEGY, NT_MARKET_STRATEGIES, NT_MARKET_IDS, nerdyComboPicks } from './extraStrategies.mjs';
import { LADDER_STRATEGY, TREBLE_STRATEGY, TREBLE_SIZE, ladderGroups, ladderPickKey, rankLadder, trebleGroups } from './nerdyLadder.mjs';
import { teamUid } from './occurrence.mjs';
import { hasDuplicateEvents, packCleanParts, CODES_PART, MIN_SLIP_LEGS, planPackedRebook, slipHasStarted, shouldPublishEmpty } from './packSlips.mjs';
import { isMasterStrategy, collectSourceLegs, buildMasterGroups } from './masterSlips.mjs';
import { filterCodesLegs } from './codesFilters.mjs';
import { guardPublishedLegs, inspectSlip } from './slipValidator.mjs';
import { rangeReason } from './oddsRange.mjs';
import { attachTableSides } from './tableSides.mjs';
import { refreshTablePositions, tablePositionsCached } from './ntTablePositions.mjs';
import { PEDIGREE_REFRESH_BATCH, TABLE_PEDIGREE_ID, TABLE_PEDIGREE_NAME, pedigreeRefreshIds, stampPedigreePositions } from './tablePedigree.mjs';
import { VENUE_GOALS_ID, VENUE_GOALS_NAME, VENUE_GOALS_REFRESH_BATCH, stampVenueGoals, venueGoalsRefreshIds, venueGoalsSummary } from './venueGoals.mjs';
import { NT_TABLE_RULES_DAY, ntTableRulesActive } from './ntRules.mjs';
import { enrichSavedLeg, hasLeagueTable, indexLiveFixtures, isLowerLeagueException, knownStandingBreach } from './standingsFilter.mjs';
import { lastFiveVerdict } from './lastFiveFilter.mjs';
import { pruneHistoryCache } from './history.mjs';
import { peekAgreeBoard } from './bothAgree.mjs';
import { toSelection } from './selection.mjs';
import { bookBody, bookShare, readCode, readDesk, sameSelections, selectionKey } from './bankerRead.mjs';
import { assemble, priceStillOk, productOdds, unstartedLegOutsideBand } from './bankerRules.mjs';
import { isExcludedCountryMatch } from '../src/lib/excludedCountry.mjs';
import { customerText, isBlockedLeague, reviseStandingBookings, standingShareVerdict } from './leagueBlacklist.mjs';
import { rebrandPublicPayload, withoutSourceBrand } from './sourceBrand.mjs';
import { excludedLiveFixtures } from './upcoming.mjs';
import { legFixture, legList, legScore } from '../src/lib/noteCopy.mjs';
import { SURE80, SURE100, SURE_STRATEGIES, SURE_CODE_MIN_TOTAL, SURE_CODE_MAX_LEGS, SURE100_MIN_ACCEPT, SURE_MAX_CODES_PER_MATCH, SURE_SHORT_MIN_LEGS, pickSureDay, sure80Groups, sure100Group, sureSkipWhy } from './sureStrategies.mjs';
import { ULTIMATE_STRATEGY, ULT_SLIP_MIN, ULT_SLIP_RUNG, selectPool, ultimateGroups, ultimateLabel } from './ultimate.mjs';
import { createUltimateStore } from './ultimateStore.mjs';
import { createSureHistoryStore, extraMatchesFor } from './sureHistory.mjs';
import {
  collectOpenRecordsLegs,
  collectSettledLegs,
  planRecordsCompilations,
  publicRecordsView,
  readRecordsState,
  recheckRecordsState,
  recordsFile,
  runRecordsPass,
  writeRecordsState,
} from './recordsCompilation.mjs';

/** Shown on S37 and S38-S52 when no NerdyTips tip could be tied to a fixture (a fresh restart with an empty, rate-limited fixture board). */
const NT_BOARD_WAIT = 'waiting for today’s fixtures and prices (the fixture board is empty after a restart or a SportyBet rate limit); it books as soon as they load';

const isNested = (id) => id === LADDER_STRATEGY || id === NT_COMBO_STRATEGY || id === ULTIMATE_STRATEGY;

function isPackedDaily(id) {
  return id === AGREE_STRATEGY || id === STATS_STRATEGY || isExtraStrategy(id) || isMasterStrategy(id) || id === ULTIMATE_STRATEGY;
}

function emptyState(now) {
  return {
    version: 1,
    since: new Date(now).toISOString(),
    codes: {},
    order: {},
    empty: {},
    notices: [],
    pending: [],
    sent: {},
    readAt: '',
    ready: false,
  };
}

function uniqueCodes(list) {
  const out = [];
  const seen = new Set();
  for (const code of list || []) {
    const id = String(code || '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function tidyOrders(state) {
  for (const [key, list] of Object.entries(state.order || {})) {
    const next = uniqueCodes(list);
    if (next.length !== (list || []).length) state.order[key] = next;
  }
  return state;
}

/**
 * Today's (or tonight's due) unstarted retired daily can still be restored and
 * rebooked. Every other superseded row is dead weight: started, replaced, frozen,
 * a week slip, or a previous day. Live and settled non-superseded codes stay.
 */
export function restoreEligibleRetired(row, clock = Date.now()) {
  if (!row?.superseded || row.seed || row.slot !== 'daily') return false;
  const today = isoDay(clock);
  const due = dueDaily(clock);
  if (row.day !== today && !(due && row.day === due)) return false;
  if (row.replaced || row.frozen) return false;
  return !slipHasStarted(row, clock);
}

/** Drop dead superseded codes and strip those keys from `state.order`. Never touches a live row. */
export function pruneSupersededCodes(state, clock = Date.now()) {
  if (!state?.codes || typeof state.codes !== 'object') return 0;
  const drop = [];
  for (const [code, row] of Object.entries(state.codes)) {
    if (!row?.superseded) continue;
    if (restoreEligibleRetired(row, clock)) continue;
    drop.push(code);
  }
  for (const code of drop) delete state.codes[code];
  const live = state.codes;
  for (const [key, list] of Object.entries(state.order || {})) {
    const next = uniqueCodes(list).filter((code) => live[code]);
    if (next.length !== (list || []).length) state.order[key] = next;
  }
  return drop.length;
}

function readState(file, now) {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (parsed?.codes && parsed?.order) return tidyOrders({ ...emptyState(now), ...parsed });
  } catch {
    /* first run */
  }
  return emptyState(now);
}

function writeState(file, state) {
  // Piece by piece: the store is ~80 MB, and one JSON.stringify plus a Buffer is two more copies of it.
  return writeJsonFile(file, state);
}

function sportyLink(code) {
  return `https://www.sportybet.com/gh/?shareCode=${code}`;
}

function footballLink(code) {
  return `https://www.football.com/gh/?shareCode=${code}`;
}

function mixOf(legs) {
  const mix = {};
  for (const leg of legs) {
    const label = /2UP/.test(leg.label) ? '2UP' : /1UP/.test(leg.label) ? '1UP' : /Over 2\.5/.test(leg.label) ? 'Over 2.5' : /2\+/.test(leg.label) ? 'team 2+' : leg.label;
    mix[label] = (mix[label] || 0) + 1;
  }
  return mix;
}

function codeStatus(legs) {
  const states = legs.map((leg) => leg.gradeStatus || 'open');
  if (!states.length) return 'open';
  if (states.includes('lost')) return 'lost';
  if (states.every((state) => state === 'void')) return 'void';
  if (states.every((state) => state === 'won' || state === 'void')) return 'won';
  return 'open';
}

/** Slip odds with void legs at 1, the way a bookmaker settles them. */
function settledOddsOf(legs) {
  let total = 1;
  for (const leg of legs || []) {
    if (leg.gradeStatus === 'void') continue;
    const odds = Number(leg.odds);
    total *= Number.isFinite(odds) && odds > 1 ? odds : 1;
  }
  return Math.round(total * 100) / 100;
}

/** A started code keeps its last good read when a later readback fails. */
export function keepAfterFailedRead(row, clock) {
  return Boolean(row?.readOk && (row.legs || []).length && slipHasStarted(row, clock));
}

/** Once any leg has kicked off, a code (S29 rung, S30 treble, any slip) is locked: never replaced or retired. */
export function isLockedCode(row, clock) {
  return Boolean(row && !row.seed && (row.legs || []).length && slipHasStarted(row, clock));
}

/** A read-back price this far from the booked price is a bad read, not drift. */
export const READBACK_JUMP = 2.5;

/**
 * Price kept on a leg after a share readback. After kick-off the share code returns the
 * live in-play price (Villa DNB 15 at 3-3 on 5 Dec), so a kicked-off leg keeps its last
 * pre-kick-off price. Before kick-off a drifted price is kept (the drift guard rebooks it),
 * unless it jumped more than READBACK_JUMP times from the booked price.
 */
export function frozenPrice(prior, leg, clock) {
  const read = Number(leg?.odds) || 0;
  const kick = Number(leg?.kickMs || prior?.kickMs) || 0;
  const kicked = kick > 0 && kick <= clock;
  const booked = Number(prior?.bookedOdds || prior?.odds) || 0;
  if (!prior || !(booked > 1)) return { odds: read, bookedOdds: read, kicked, suspect: false };
  if (kicked) return { odds: Number(prior.odds) || booked, bookedOdds: booked, kicked, suspect: false };
  if (!(read > 1) || read / booked > READBACK_JUMP || booked / read > READBACK_JUMP) return { odds: Number(prior.odds) || booked, bookedOdds: booked, kicked, suspect: true };
  return { odds: read, bookedOdds: booked, kicked, suspect: false };
}

/** Score shown on a leg: the graded 90-minute score wins; a share score after extra time or penalties is never shown. */
export function readScore(prior, leg) {
  if (prior?.gradeStatus && prior.gradeStatus !== 'open') return prior.ft || prior.score || '';
  if (/pen|AP\b|AET|extra/i.test(String(leg?.status || ''))) return '';
  return leg?.score || '';
}

function settledCount(legs) {
  return legs.filter((leg) => (leg.gradeStatus || 'open') !== 'open').length;
}

function weekLabel(monday) {
  const end = addDays(monday, 6);
  const fmt = (iso) => {
    const date = new Date(parseDay(iso));
    return { day: date.getUTCDate(), month: date.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' }) };
  };
  const left = fmt(monday);
  const right = fmt(end);
  return left.month === right.month ? `Week ${left.day}–${right.day} ${right.month}` : `Week ${left.day} ${left.month}–${right.day} ${right.month}`;
}

function dailyEmpty(day, now) {
  const bookAt = parseDay(addDays(day, -1)) + 21 * 3600000;
  const today = shortDow(day);
  const next = shortDow(addDays(day, 1));
  if (now < bookAt) return `Books ${shortDow(addDays(day, -1))} 21:00 GMT`;
  return `No ${today} code · ${next} books ${today} 21:00 GMT`;
}

function weekEmpty(monday, now) {
  const bookAt = parseDay(monday) + WEEK_BOOK_HOUR * 3600000 + WEEK_BOOK_MINUTE * 60000;
  if (now < bookAt) return "This week's codes book Mon 00:05 GMT";
  return 'No week code in the log.';
}

function publicLeg(leg, crestFor) {
  const status = leg.gradeStatus || 'open';
  return {
    eventId: leg.eventId,
    home: leg.home,
    away: leg.away,
    homeId: leg.homeId || '',
    awayId: leg.awayId || '',
    homeCrest: crestFor ? crestFor(leg.homeId, leg.home) || '' : leg.homeCrest || '',
    awayCrest: crestFor ? crestFor(leg.awayId, leg.away) || '' : leg.awayCrest || '',
    league: leg.league || '',
    country: leg.country || '',
    tournamentId: leg.tournamentId || '',
    market: leg.grade || '',
    label: leg.label,
    hpos: leg.hpos || null,
    apos: leg.apos || null,
    ...(leg.hposS > 0 ? { hposS: leg.hposS, aposS: leg.aposS, gap: leg.gap } : {}),
    tableN: leg.tableN || null,
    tableSource: leg.tableSource || '',
    odds: leg.odds,
    reason: customerText(leg.reason || ''),
    confidence: Number.isFinite(Number(leg.confidence)) ? Number(leg.confidence) : undefined,
    highRisk: leg.highRisk === true ? true : undefined,
    kickoff: leg.kickMs ? new Date(leg.kickMs).toISOString() : '',
    score: leg.score || leg.ft || '',
    status,
    mismatch: Boolean(leg.mismatch),
    ...(leg.highRisk ? { highRisk: true, highRiskWhy: customerText(leg.highRiskWhy || '') } : {}),
    ...(isLowerLeagueException(leg) ? { lowerLeague: true } : {}),
  };
}

/** Code alert wording. Legs are named by their real fixtures, e.g. "3 legs: Arsenal v Chelsea, Real Madrid v Getafe and 1 more." */
export function codeNoticeCopy(row, kind, name, when = '') {
  let title = `${name} ${when}${row.code} booked`;
  const legs = row.legs || [];
  const count = `${legs.length} ${legs.length === 1 ? 'leg' : 'legs'}`;
  const fixtures = legList(legs, legFixture, 2);
  let body = fixtures ? `${count}: ${fixtures}.` : `${count}.`;
  if (kind === 'rebooked') {
    title = `${name} ${row.replaced} replaced by ${row.code}`;
    body = `Open ${row.code}. The previous code is no longer current.`;
  } else if (kind === 'settled') {
    const lost = (row.legs || []).find((leg) => leg.gradeStatus === 'lost');
    if (lost) {
      title = `${name} ${when}${row.code} lost`;
      body = `${legScore(lost)} missed ${lost.label}.`.replace(/\s+/g, ' ').trim();
    } else {
      title = `${name} ${when}${row.code} won`;
      const scores = legList(legs, (leg) => legScore(leg), 2);
      body = scores ? `${count} landed: ${scores}.` : `All ${count} landed.`;
    }
  }
  return { title, body };
}

export function bankerNote(alert) {
  return {
    id: alert.id,
    kind: 'code',
    title: withoutSourceBrand(alert.title),
    body: withoutSourceBrand(alert.body),
    route: 'codes',
    fixture: alert.strategy,
    code: alert.code,
    match: {
      id: '',
      home: alert.home || '',
      away: alert.away || '',
      homeCrest: alert.homeCrest || '',
      awayCrest: alert.awayCrest || '',
      status: alert.kind === 'settled' ? 'finished' : 'scheduled',
    },
  };
}

export function bankerWanted(device, alert) {
  const chosen = device?.settings?.bankerCodes;
  return Array.isArray(chosen) && chosen.includes(alert?.strategy);
}

const REFRESH_COOLDOWN_MS = 60 * 1000;
const CATCH_UP_EVERY_MS = 10 * 60 * 1000;
const CATCH_UP_AFTER_BOOT_MS = 6 * 60 * 60 * 1000;

/**
 * Whether to retry today's empty daily slots outside the 21:00–24:00 booking window.
 * Yes for 6 h after a boot, or whenever today has no booked code at all; at most every 10 minutes.
 */
export function catchUpDue({ clock, bootAt = 0, lastAt = 0, todayCodes = 0 }) {
  if (clock - (Number(lastAt) || 0) < CATCH_UP_EVERY_MS) return false;
  return clock - bootAt < CATCH_UP_AFTER_BOOT_MS || todayCodes === 0;
}
const LATE_READ_AFTER_MS = 150 * 60 * 1000;
const LATE_READ_EVERY_MS = 20 * 60 * 1000;
const LATE_READ_UNTIL_MS = 36 * 60 * 60 * 1000;

export function createBanker(options = {}) {
  const now = options.now || (() => Date.now());
  const request = options.request;
  const fetchImpl = options.fetchImpl || fetch;
  const log = options.log || console;
  // Tests pass options.nerdyFeed; the live server builds one from env. null switches S28 off.
  const nerdyFeed = options.nerdyFeed !== undefined ? options.nerdyFeed : (process.env.NODE_TEST_CONTEXT ? null : createNerdyFeed({ fetchImpl, log, dataDir: options.dir || process.env.ENGINE_DATA_DIR || '' }));
  const file = join(options.dir || join(process.cwd(), 'data', 'engine'), 'banker', 'state.json');
  const recordsPath = recordsFile(options.dir || join(process.cwd(), 'data', 'engine'));
  let recordsState = readRecordsState(recordsPath);
  const bookEnabled = options.book !== false && process.env.BANKER_BOOK !== '0';
  let state = readState(file, now());
  const bootPruned = pruneSupersededCodes(state, now());
  const bootAt = now();
  let busy = false;
  let busyAt = 0;
  let busyGen = 0;
  const busyStuckMs = options.busyStuckMs ?? 20 * 60 * 1000;
  let coverageSet = new Set();
  const formHistoryCache = { teams: new Map(), stats: new Map() };
  let formHistories = new Map();
  let formHistoriesAt = 0;
  if (typeof options.loadHistories !== 'function' && process.env.NODE_TEST_CONTEXT) {
    options.loadHistories = async (ids, opts = {}) => {
      const clock = Number(opts.now) || now();
      const histories = new Map();
      for (const id of ids || []) {
        const uid = teamUid(id);
        if (uid == null) continue;
        histories.set(uid, [1, 2, 3, 4, 5].map((n) => ({
          teamIsHome: true,
          ftHome: 2,
          ftAway: 0,
          uts: Math.floor(clock / 1000) - n * 86400,
          matchId: 800000 + uid * 10 + n,
        })));
      }
      return { histories };
    };
  }

  function collectFormTeamIds() {
    const ids = new Set();
    const add = (value) => {
      const uid = teamUid(value);
      if (Number.isFinite(uid)) ids.add(uid);
    };
    try {
      for (const event of (typeof options.coverage === 'function' ? options.coverage() || [] : [])) {
        add(event.homeId);
        add(event.awayId);
      }
    } catch { /* coverage is best-effort */ }
    for (const row of Object.values(state.codes || {})) {
      if (row?.superseded) continue;
      for (const leg of row.legs || []) {
        add(leg.homeId);
        add(leg.awayId);
      }
    }
    return [...ids];
  }


  async function attachMissingTables(rows) {
    const need = [];
    const seen = new Set();
    for (const row of rows || []) {
      const id = String(row?.eventId || row?.id || '');
      if (!id || seen.has(id)) continue;
      if (hasLeagueTable(row) && row.tableSource === 'live') {
        seen.add(id);
        continue;
      }
      seen.add(id);
      need.push({
        eventId: id,
        homeId: row.homeId,
        awayId: row.awayId,
        home: row.home,
        away: row.away,
        league: row.league || row.tournament,
        tournament: row.tournament || row.league,
      });
    }
    if (!need.length) return [];
    try {
      await attachTableSides(need, fetchImpl);
    } catch (error) {
      log.error?.(`[codes] league table: ${error instanceof Error ? error.message : error}`);
    }
    return need;
  }

  async function ensureFormHistories(clock, extraIds = []) {
    if (formHistoriesAt === clock && formHistories && !extraIds.length) return formHistories;
    if (typeof options.loadHistories !== 'function') {
      formHistories = new Map();
      formHistoriesAt = clock;
      return formHistories;
    }
    const ids = [...new Set([...collectFormTeamIds(), ...extraIds.map((id) => teamUid(id)).filter((uid) => Number.isFinite(uid))])];
    if (!ids.length) {
      formHistories = new Map();
      formHistoriesAt = clock;
      return formHistories;
    }
    try {
      const loaded = await options.loadHistories(ids, {
        now: clock,
        fetchImpl,
        cache: formHistoryCache,
        scoresOnly: true,
      });
      formHistories = loaded?.histories || loaded || new Map();
    } catch (error) {
      log.error?.(`[codes] form history: ${error instanceof Error ? error.message : error}`);
      if (!formHistories) formHistories = new Map();
    }
    pruneHistoryCache(formHistoryCache, { keepIds: ids, now: clock });
    formHistoriesAt = clock;
    return formHistories;
  }

  // Each distinct drop line is written once per process, so a one-minute tick does not repeat itself.
  const loggedOnce = new Set();
  function logOnce(line) {
    if (loggedOnce.has(line)) return;
    if (loggedOnce.size > 5000) loggedOnce.clear();
    loggedOnce.add(line);
    log.error?.(line);
  }
  function legTag(leg) {
    const row = leg?.event && typeof leg.event === 'object' ? leg.event : leg || {};
    const name = row.match || `${row.home || '?'} vs ${row.away || '?'}`;
    const odds = Number(row.odds) > 1 ? ` @${row.odds}` : '';
    const market = row.market || row.grade || row.marketId;
    return market || odds ? `${name} [${market || ''}${odds}]` : name;
  }
  function logLegDrops(tag, kind, rows, why) {
    for (const row of (rows || []).slice(0, 80)) {
      const reason = typeof why === 'function' ? why(row) : why;
      logOnce(`[codes] ${tag} ${kind} ${legTag(row)}: ${reason}`);
    }
  }

  let sizeLoggedAt = 0;
  function save() {
    try {
      const info = writeState(file, state);
      const stamp = Date.now();
      if (info && stamp - sizeLoggedAt >= 3_600_000) {
        sizeLoggedAt = stamp;
        log.log?.(`[mem] banker store ${sizeLine(info)}; ${Object.keys(state.codes || {}).length} codes.`);
      }
    } catch (error) {
      log.error?.(`[codes] Could not save: ${error instanceof Error ? error.message : error}`);
    }
  }

  function ensureSeed() {
    for (const seed of SEED_CODES) {
      const id = seed.slot === 'week' ? seed.week : seed.day;
      const key = slotKey(seed.strategy, seed.slot, id);
      if (!state.codes[seed.code]) {
        state.codes[seed.code] = {
          code: seed.code,
          strategy: seed.strategy,
          slot: seed.slot,
          week: seed.week || weekMonday(parseDay(seed.day)),
          day: seed.day || '',
          cap: seed.cap || null,
          part: seed.part || 1,
          frozen: true,
          seed: true,
          readOk: false,
          legs: [],
        };
      }
      const list = state.order[key] || [];
      if (!list.includes(seed.code)) state.order[key] = [...list, seed.code].sort((a, b) => (state.codes[a].part || 1) - (state.codes[b].part || 1));
    }
  }

  function applyRead(row, read) {
    const previous = new Map((row.legs || []).map((leg) => [`${leg.eventId}|${leg.marketId}`, leg]));
    const clock = now();
    row.legs = read.sporty.legs.map((leg) => {
      const prior = previous.get(`${leg.eventId}|${leg.marketId}`);
      const price = frozenPrice(prior, leg, clock);
      return {
        ...leg,
        odds: price.odds,
        bookedOdds: price.bookedOdds,
        liveOdds: Number(leg.odds) || 0,
        oddsSuspect: price.suspect || Boolean(prior?.oddsSuspect && price.kicked),
        score: readScore(prior, leg),
        gradeStatus: prior?.gradeStatus || '',
        ft: prior?.ft || '',
        mismatch: prior?.mismatch || false,
        reason: prior?.reason || leg.reason || '',
        league: prior?.league || leg.league || '',
        country: prior?.country || leg.country || '',
        confidence: prior?.confidence ?? leg.confidence,
        grade: prior?.grade || leg.grade,
        label: prior?.label || leg.label,
        homeId: prior?.homeId || leg.homeId || '',
        awayId: prior?.awayId || leg.awayId || '',
        side: prior?.side || leg.side || '',
        backedSide: prior?.backedSide || leg.backedSide || '',
        hpos: prior?.hpos ?? leg.hpos ?? null,
        apos: prior?.apos ?? leg.apos ?? null,
        tableN: prior?.tableN ?? leg.tableN ?? null,
        tableSource: prior?.tableSource || leg.tableSource || '',
        tournament: prior?.tournament || leg.tournament || '',
        market: prior?.market || prior?.grade || leg.market || leg.grade || '',
        ...(prior?.highRisk ? { highRisk: true, highRiskWhy: prior.highRiskWhy || '' } : {}),
        ...(row.strategy === ULTIMATE_STRATEGY && prior ? { rank: prior.rank } : {}),
      };
    });
    row.totalOdds = productOdds(row.legs);
    // A separate Football.com code (some legs not on Football.com) is kept here and checked in footballUpkeep.
    if (read.football?.ok || !(row.football && row.footballCode && row.footballCode !== row.code)) {
      row.football = Boolean(read.football?.ok);
      row.footballCode = read.football?.code || '';
      delete row.footballLegs;
      delete row.footballMissing;
    }
    row.readOk = true;
    row.readAt = new Date(now()).toISOString();
    row.fail = '';
    const kicks = row.legs.map((leg) => leg.kickMs).filter(Boolean);
    row.firstKick = kicks.length ? Math.min(...kicks) : 0;
    row.lastKick = kicks.length ? Math.max(...kicks) : 0;
  }

  async function readOne(row) {
    try {
      const read = await readCode(request, row.code);
      if (!read.sporty.ok) {
        row.readAt = new Date(now()).toISOString();
        row.fail = read.sporty.reason || 'readback failed';
        // A booked code whose games have started keeps its last good read: it is graded from the
        // record, and hiding it showed "0 qualified" on the Codes tab after kick-off (5 Dec forensic).
        if (keepAfterFailedRead(row, now())) return;
        if (keepThroughFailedRead(row, read.sporty)) return;
        row.readOk = false;
        return;
      }
      delete row.failCount;
      delete row.failSince;
      const before = codeStatus(row.legs || []);
      applyRead(row, read);
      try {
        await footballUpkeep(row, read);
      } catch (error) {
        logOnce(`[codes] ${row.strategy} ${row.code}: Football.com upkeep failed (${error instanceof Error ? error.message : error})`);
      }
      const after = codeStatus(row.legs);
      if ((after === 'lost' || after === 'won') && before !== after) rememberNotice(row, 'settled');
      else if ((after === 'lost' || after === 'won') && !state.sent[`code:${row.code}:settled`]) rememberNotice(row, 'settled');
    } catch (error) {
      row.fail = error instanceof Error ? error.message : 'readback failed';
      if (!keepAfterFailedRead(row, now()) && !keepThroughFailedRead(row, null)) row.readOk = false;
    }
  }

  /**
   * An unstarted booked code survives a failed read-back (timeout, rate limit, a SportyBet hiccup) so the Codes
   * tab never flips to "0 qualified" while the code exists. It is hidden only when SportyBet answers that the
   * code is gone (a refusal with a bizCode) three times in a row over at least 30 minutes.
   */
  function keepThroughFailedRead(row, sporty) {
    if (!row?.readOk || !(row.legs || []).length) return false;
    const clock = now();
    row.failCount = (Number(row.failCount) || 0) + 1;
    if (!row.failSince) row.failSince = clock;
    const answered = sporty && sporty.bizCode != null && sporty.bizCode !== 19411;
    if (!answered) return true;
    if (row.failCount < 3 || clock - Number(row.failSince) < 30 * 60 * 1000) return true;
    logOnce(`[codes] ${row.strategy} ${row.code}: SportyBet refused the read-back ${row.failCount} times since ${new Date(Number(row.failSince)).toISOString()} (${row.fail}); hiding it`);
    return false;
  }

  function faceOf(row) {
    const lost = (row.legs || []).find((leg) => leg.gradeStatus === 'lost');
    return lost || row.legs?.[0] || {};
  }

  function rememberNotice(row, kind) {
    const id = `code:${row.code}:${kind}`;
    if (state.sent[id]) return;
    state.sent[id] = new Date(now()).toISOString();
    const meta = strategyById(row.strategy);
    const name = (meta?.name || row.strategy).replace('Banker ', '');
    const face = faceOf(row);
    const when = row.slot === 'daily' && row.day ? `${shortDow(row.day)} ` : '';
    const { title, body } = codeNoticeCopy(row, kind, name, when);
    const alert = {
      id,
      strategy: row.strategy,
      kind,
      title,
      body,
      code: row.code,
      home: face.home || '',
      away: face.away || '',
      homeCrest: face.homeCrest || '',
      awayCrest: face.awayCrest || '',
    };
    state.notices = [alert, ...state.notices.filter((item) => item.id !== id)].slice(0, 30);
    state.pending.push(alert);
  }

  function coverageList() {
    try {
      return typeof options.coverage === 'function' ? (options.coverage() || []) : [];
    } catch {
      return [];
    }
  }

  function syncStandingBoard() {
    return [...coverageList(), ...excludedLiveFixtures()];
  }

  let viewMemo = null;

  function standingIndex(board) {
    if (viewMemo?.board === board && viewMemo.index) return viewMemo.index;
    return board.length ? indexLiveFixtures(board) : null;
  }

  /** Unstarted legs judged with the live country and official table. Started codes are not rewritten. */
  function judgedRow(row, board = syncStandingBoard(), index = null) {
    if (!row || row.seed || slipHasStarted(row, now())) return row;
    if (!board.length) return row;
    const idx = index || standingIndex(board);
    const legs = (row.legs || []).map((leg) => enrichSavedLeg(leg, board, idx));
    return legs.some((leg, i) => leg !== row.legs[i]) ? { ...row, legs } : row;
  }

  function standingMin(row) {
    const own = Number(row?.minLegs);
    if (own >= 2) return own;
    if (row?.short === true) return SURE_SHORT_MIN_LEGS;
    if (row?.strategy === TREBLE_STRATEGY) return TREBLE_SIZE;
    return MIN_SLIP_LEGS;
  }

  function shown(key) {
    if (viewMemo?.shown.has(key)) return viewMemo.shown.get(key);
    const rows = uniqueCodes(state.order[key] || []).map((code) => state.codes[code]).filter((row) => row?.readOk);
    const board = viewMemo?.board || syncStandingBoard();
    const index = standingIndex(board);
    const judged = rows.map((row) => judgedRow(row, board, index)).filter((row) => {
      if (!row || row.seed || slipHasStarted(row, now())) return true;
      return !(row.legs || []).some((leg) => knownStandingBreach(leg) || unstartedLegFailsRules(leg, row, now()));
    });
    // A share code that still contains an excluded-country leg is never served. The legs stay
    // intact on the stored row until that code is retired or replaced.
    const served = reviseStandingBookings(judged, { now: now(), minLegs: MIN_SLIP_LEGS }).serve;
    if (viewMemo) viewMemo.shown.set(key, served);
    return served;
  }

  function excludedBookingDays(clock) {
    const days = new Set([isoDay(clock)]);
    const due = dueDaily(clock);
    if (due) days.add(due);
    return days;
  }

  function nerdyStoredStrategy(strategy) {
    return NT_FAMILY.includes(strategy) || strategy === LADDER_STRATEGY || strategy === TREBLE_STRATEGY || strategy === NT_COMBO_STRATEGY;
  }

  /**
   * A daily slip retired for a Vietnam leg is superseded with readOk false, and it may
   * also have been taken off the day's order. Put today's unstarted slips back when at
   * least 5 clean legs have not kicked off, so the next pass can book them again.
   * A day that already has a clean live code is left as it is.
   */
  function restoreRetiredExcluded(clock = now()) {
    const days = excludedBookingDays(clock);
    const byKey = new Map();
    for (const row of Object.values(state.codes || {})) {
      if (!row?.code || row.seed || row.slot !== 'daily' || !days.has(row.day)) continue;
      const key = slotKey(row.strategy, 'daily', row.day);
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(row);
    }
    let changed = false;
    for (const [key, rows] of byKey) {
      const liveClean = rows.some((row) => row.readOk && !row.superseded && standingShareVerdict(row, { now: clock, minLegs: MIN_SLIP_LEGS }).action === 'keep');
      if (liveClean) continue;
      for (const row of rows) {
        if ((row.readOk && !row.superseded) || row.replaced || row.frozen || slipHasStarted(row, clock)) continue;
        const verdict = standingShareVerdict(row, { now: clock, minLegs: MIN_SLIP_LEGS });
        if (verdict.action !== 'rebook') continue;
        row.superseded = false;
        row.readOk = true;
        const order = state.order[key] || [];
        if (!order.includes(row.code)) state.order[key] = [...order, row.code];
        delete state.empty[key];
        changed = true;
        logOnce(`[codes] ${row.strategy} ${row.code}: restored today's retired slip so ${verdict.clean.length} unstarted legs can be rebooked without the excluded-country leg`);
      }
    }
    if (changed) save();
    return changed;
  }

  function storedShareKey(row) {
    if (row?.slot === 'week') return slotKey(row.strategy, 'week', row.week);
    return slotKey(row.strategy, 'daily', row.day);
  }

  function standingShareInWindow(row, clock, days) {
    if (!row) return false;
    if (row.slot === 'week') return row.week === weekMonday(clock);
    return row.slot === 'daily' && days.has(row.day);
  }

  async function replaceExcludedShare(row, clean, clock, minLegs = MIN_SLIP_LEGS) {
    const key = storedShareKey(row);
    const floor = Math.max(2, Number(minLegs) || MIN_SLIP_LEGS);
    const bookable = clean.map((leg) => ({ ...leg, market: leg.market || leg.grade || '' }));
    if (bookable.length < floor) return false;
    let placed = [];
    try {
      const out = await placeAgree(bookable, { minLegs: floor, short: row.short === true });
      placed = Array.isArray(out) ? out : out ? [out] : [];
    } catch (error) {
      log.error?.(`[codes] ${row.strategy} ${row.code}: excluded-country rebook failed (${error instanceof Error ? error.message : error})`);
      return false;
    }
    const first = placed[0];
    const legs = first?.legs || [];
    if (!first?.code || legs.length < floor || legs.some((leg) => isExcludedCountryMatch(leg) || isBlockedLeague(leg) || knownStandingBreach(leg))) {
      logOnce(`[codes] ${row.strategy} ${row.code}: standing rebook did not return a clean code (${legs.length} legs)`);
      return false;
    }
    const kicks = legs.map((leg) => Number(leg.kickMs) || 0).filter(Boolean);
    if (first.code === row.code) {
      row.legs = legs;
      row.totalOdds = productOdds(legs);
      row.readOk = true;
      row.superseded = false;
      row.readAt = new Date(clock).toISOString();
      if (kicks.length) {
        row.firstKick = Math.min(...kicks);
        row.lastKick = Math.max(...kicks);
      }
      delete state.empty[key];
      logOnce(`[codes] ${row.strategy} ${row.code}: removed the excluded-country leg from the open slip (${legs.length} legs)`);
      return true;
    }
    state.codes[first.code] = {
      ...row,
      code: first.code,
      legs,
      totalOdds: productOdds(legs),
      readOk: true,
      superseded: false,
      frozen: false,
      seed: false,
      replaced: row.code,
      football: first.football,
      footballCode: first.footballCode,
      ...footballMeta(first),
      readAt: new Date(clock).toISOString(),
      firstKick: kicks.length ? Math.min(...kicks) : row.firstKick,
      lastKick: kicks.length ? Math.max(...kicks) : row.lastKick,
    };
    retireRow(key, row.strategy, row, first.code);
    const order = (state.order[key] || []).filter((code) => code !== row.code && code !== first.code);
    state.order[key] = [...order, first.code];
    delete state.empty[key];
    rememberNotice(state.codes[first.code], 'rebooked');
    logOnce(`[codes] ${row.strategy} ${row.code} replaced by ${first.code}: standing-rule leg removed, ${legs.length} unstarted legs rebooked`);
    return true;
  }

  /**
   * Live fixtures for the unstarted recheck: the engine board, the upcoming board,
   * and excluded fixtures kept only so a saved Indonesian or Israeli league can be recognised.
   * Outside tests, a saved leg that still has no official table is filled from the
   * season table (direct read, then the WARP proxy).
   */
  async function standingBoard(savedLegs = []) {
    const rows = [...coverageList(), ...excludedLiveFixtures()];
    if (typeof options.extraBoard === 'function') {
      try {
        const extra = await options.extraBoard();
        const list = Array.isArray(extra) ? extra : (extra?.fixtures || extra?.events || []);
        if (Array.isArray(list)) rows.push(...list);
      } catch { /* the bookable board is optional here */ }
    }
    if (!process.env.NODE_TEST_CONTEXT && savedLegs.length) {
      const copies = savedLegs
        .filter((leg) => !(leg?.tableSource === 'live' && hasLeagueTable(leg)))
        .map((leg) => ({
          eventId: leg.eventId,
          homeId: leg.homeId,
          awayId: leg.awayId,
          home: leg.home,
          away: leg.away,
          kickMs: leg.kickMs,
          kickoff: leg.kickoff,
        }));
      if (copies.length) {
        try { await attachTableSides(copies, fetchImpl); } catch { /* official table is best-effort */ }
        rows.push(...copies.filter((row) => row.tableSource === 'live'));
      }
    }
    return rows;
  }

  function writeLiveFacts(row, board, clock, index = null) {
    if (!row || row.seed || slipHasStarted(row, clock) || !board.length) return false;
    const idx = index || indexLiveFixtures(board);
    let changed = false;
    const legs = (row.legs || []).map((leg) => {
      const next = enrichSavedLeg(leg, board, idx);
      if (next !== leg) changed = true;
      return next;
    });
    if (!changed) return false;
    row.legs = legs;
    return true;
  }

  /**
   * Book today's open slips again without an excluded-country leg or a known table clash.
   * Saved legs are matched to the live fixture list first, so a missing country and a stale
   * table are filled before the check. A code that has already kicked off is not rewritten.
   * A retired slip whose clean games have not kicked off is put back and booked again.
   */
  async function rebookExcludedCountryShares(clock = now()) {
    if (!bookEnabled || !request) return 0;
    const days = excludedBookingDays(clock);
    const stampRows = [];
    for (const row of Object.values(state.codes || {})) {
      if (!row?.code || row.seed || row.frozen) continue;
      if (!standingShareInWindow(row, clock, days)) continue;
      if (slipHasStarted(row, clock)) continue;
      stampRows.push(row);
    }
    let stamped = false;
    if (stampRows.length) {
      const board = await standingBoard(stampRows.flatMap((row) => row.legs || []));
      const index = board.length ? indexLiveFixtures(board) : null;
      for (const row of stampRows) if (writeLiveFacts(row, board, clock, index)) stamped = true;
      if (stamped) save();
    }
    restoreRetiredExcluded(clock);
    const pending = [];
    const seen = new Set();
    for (const row of Object.values(state.codes || {})) {
      if (!row?.code || row.seed || row.frozen || row.superseded || !row.readOk) continue;
      if (!standingShareInWindow(row, clock, days)) continue;
      if (slipHasStarted(row, clock)) continue;
      const min = standingMin(row);
      const verdict = standingShareVerdict(row, { now: clock, minLegs: min });
      const fails = (leg) => knownStandingBreach(leg) || unstartedLegFailsRules(leg, row, clock);
      let clean = null;
      if (verdict.action === 'rebook') clean = verdict.clean.filter((leg) => !fails(leg));
      else if (verdict.action === 'keep' && (row.legs || []).some((leg) => fails(leg))) {
        clean = (row.legs || []).filter((leg) => !fails(leg));
      }
      if (!clean || seen.has(row.code)) continue;
      seen.add(row.code);
      pending.push({ row, clean, min });
    }
    let booked = 0;
    let retired = false;
    for (const item of pending) {
      if (item.clean.length >= item.min) {
        if (await replaceExcludedShare(item.row, item.clean, clock, item.min)) booked += 1;
        continue;
      }
      if (isLockedCode(item.row, clock)) continue;
      retireRow(storedShareKey(item.row), item.row.strategy, item.row);
      retired = true;
      logOnce(`[codes] ${item.row.strategy} ${item.row.code}: standing breach on an unstarted code; retired (${item.clean.length} clean legs, below ${item.min})`);
    }
    if (booked || retired) save();
    return booked;
  }

  /**
   * Invalidate stored share codes that contain a Vietnam leg. An unstarted slip with at
   * least 5 clean legs is hidden until those legs are booked again. Fewer than 5 clean
   * legs, or a settled slip that has not kicked off, is retired. A started code cannot
   * be replaced, so it is only kept out of the served list.
   */
  function quarantineExcludedShares() {
    const clock = now();
    restoreRetiredExcluded(clock);
    let changed = false;
    for (const [key, codes] of Object.entries(state.order || {})) {
      const rows = uniqueCodes(codes || []).map((code) => state.codes[code]).filter((row) => row && row.readOk && !row.superseded);
      const plan = reviseStandingBookings(rows, { now: clock, minLegs: MIN_SLIP_LEGS });
      for (const item of plan.drop) {
        const row = item.row;
        if (!row || row.seed || isLockedCode(row, clock)) continue;
        retireRow(key, row.strategy, row);
        changed = true;
        const clean = (item.legs || []).length;
        const why = clean < MIN_SLIP_LEGS ? `${clean} clean legs, below ${MIN_SLIP_LEGS}` : 'a leg has started or settled';
        logOnce(`[codes] ${row.strategy} ${row.code}: excluded-country leg on a booked code; retired (${why})`);
      }
      for (const item of plan.rebook) {
        logOnce(`[codes] ${item.row?.strategy} ${item.code}: excluded-country leg on a booked code; hidden until rebook (${(item.legs || []).length} clean legs)`);
      }
    }
    if (changed) save();
    return changed;
  }

  function partOf(row) {
    const legs = row.legs || [];
    const reasons = [];
    if (row.slot === 'week') reasons.push('Week code');
    if (!(row.totalOdds >= HIGH_RISK_UNDER)) reasons.push('Under 25 total odds');
    const riskyLegs = legs.filter((leg) => leg.highRisk === true).length;
    if (riskyLegs) reasons.push(`${riskyLegs} borderline ${riskyLegs === 1 ? 'leg' : 'legs'} marked HIGH RISK`);
    const lost = legs.find((leg) => leg.gradeStatus === 'lost');
    const ultimate = row.strategy === ULTIMATE_STRATEGY;
    const sureShort = row.short === true && SURE_STRATEGIES.includes(row.strategy);
    if (sureShort) {
      // S35/S36 lean day: the under-25 flag is replaced by the SHORT note (every qualifier, nothing padded).
      reasons.length = 0;
      const target = row.strategy === SURE100 ? 'about 100' : String(SURE_CODE_MIN_TOTAL);
      reasons.push(`SHORT code: only ${legs.length} ${legs.length === 1 ? 'leg' : 'legs'} qualified (${Number(row.totalOdds || 0).toFixed(2)} total odds, below the ${target} target)`);
      if (riskyLegs) reasons.push(`${riskyLegs} borderline ${riskyLegs === 1 ? 'leg' : 'legs'} marked HIGH RISK`);
    }
    if (ultimate) {
      // Ultimate: the odds-under-25 flag does not apply; SHORT slips and Ra's flagged legs do.
      reasons.length = 0;
      const isSlip = Number(row.rung) > ULT_SLIP_RUNG;
      if (isSlip && legs.length < ULT_SLIP_MIN) reasons.push(`SHORT slip: only ${legs.length} legs qualified (a full slip has ${ULT_SLIP_MIN}+)`);
      const flagged = legs.filter((leg) => leg.highRisk).length;
      if (flagged) reasons.push(`${flagged} ${flagged === 1 ? 'leg' : 'legs'} marked HIGH RISK`);
    }
    return {
      code: row.code,
      cap: row.cap,
      tier: row.tier || '',
      rung: Number(row.rung) > 0 ? Number(row.rung) : undefined,
      label: ultimate ? ultimateLabel(row.rung, legs.length) : row.label || undefined,
      short: sureShort || (ultimate && Number(row.rung) > ULT_SLIP_RUNG && legs.length < ULT_SLIP_MIN) ? true : undefined,
      legs: legs.map((leg) => publicLeg(leg, options.crestFor)),
      legCount: legs.length,
      totalOdds: row.totalOdds,
      highRisk: reasons.length > 0,
      highRiskWhy: reasons.join(' · '),
      link: sportyLink(row.code),
      football: Boolean(row.football),
      footballCode: row.football && row.footballCode && row.footballCode !== row.code ? row.footballCode : row.football ? row.code : '',
      footballLink: row.football ? footballLink(row.footballCode || row.code) : '',
      footballLegs: row.football && row.footballCode && row.footballCode !== row.code && Number(row.footballLegs) > 0 ? Number(row.footballLegs) : undefined,
      footballMissing: row.football && row.footballCode && row.footballCode !== row.code && Array.isArray(row.footballMissing) && row.footballMissing.length ? row.footballMissing : undefined,
      status: codeStatus(legs),
      settled: settledCount(legs),
      voidLegs: legs.filter((leg) => leg.gradeStatus === 'void').length,
      settledOdds: settledOddsOf(legs),
      mix: mixOf(legs),
      marketIds: [...new Set(legs.map((leg) => leg.marketId))],
      openCount: legs.filter((leg) => leg.open).length,
      firstKick: row.firstKick ? new Date(row.firstKick).toISOString() : '',
      lastKick: row.lastKick ? new Date(row.lastKick).toISOString() : '',
      readAt: row.readAt || '',
      missed: lost ? `${lost.home} ${lost.score || lost.ft || ''} ${lost.away}`.replace(/\s+/g, ' ').trim() : '',
    };
  }

  function slotView(strategy, slot, id, clock) {
    const key = slotKey(strategy.id, slot, id);
    // A code under the 5-pick minimum is old or broken. Keep it out of the app (the record still counts it).
    const parts = shown(key).filter((row) => row.seed || (row.legs || []).length >= (Number(row.minLegs) || MIN_SLIP_LEGS)).map(partOf);
    if (parts.length) return { parts, empty: '' };
    if ((strategy.id === 'ladder' || isPackedDaily(strategy.id)) && slot === 'week') {
      const name = strategyById(strategy.id)?.name || strategy.id;
      return { parts: [], empty: `${name} has dailies only. There is no week code.` };
    }
    if (state.empty[key]?.sameAs) return { parts: [], empty: state.empty[key].sameAs };
    if (state.empty[key]?.closest) return { parts: [], empty: `0 qualified. Closest miss: ${state.empty[key].closest.match}, ${state.empty[key].closest.reason}.` };
    if (strategy.id === ULTIMATE_STRATEGY) return { parts: [], empty: slot === 'week' ? 'Ultimate has dailies only. There is no week code.' : 'Waiting for the day’s Ultimate pool (it arrives by 09:00 GMT; codes book about 09:20 GMT).' };
    if (slot === 'daily' && (isPackedDaily(strategy.id) || strategy.id === AGREE_STRATEGY || strategy.id === STATS_STRATEGY)) {
      const name = strategyById(strategy.id)?.name || strategy.id;
      if (strategy.id === TREBLE_STRATEGY) return { parts: [], empty: `0 qualified. Closest miss: ${name}, fewer than ${TREBLE_SIZE} tips qualify.` };
      return { parts: [], empty: `0 qualified. Closest miss: ${name}, not enough qualifying games (minimum ${MIN_SLIP_LEGS} picks).` };
    }
    if (slot === 'daily') return { parts: [], empty: dailyEmpty(id, clock) };
    return { parts: [], empty: weekEmpty(id, clock) };
  }

  function nextRead(clock) {
    const parts = gmtParts(clock);
    const hour = parts.hour;
    let next = clock;
    if (hour < READBACK_FROM_HOUR) next = Date.UTC(parts.year, parts.month, parts.date, READBACK_FROM_HOUR);
    else if (hour >= READBACK_TO_HOUR) next = Date.UTC(parts.year, parts.month, parts.date + 1, READBACK_FROM_HOUR);
    else next = Date.UTC(parts.year, parts.month, parts.date, hour + 1);
    return new Date(next).toISOString();
  }

  function tallyLegs(legs) {
    const list = Array.isArray(legs) ? legs : [];
    const won = list.filter((leg) => leg.gradeStatus === 'won').length;
    const lost = list.filter((leg) => leg.gradeStatus === 'lost').length;
    const voided = list.filter((leg) => leg.gradeStatus === 'void').length;
    const decided = won + lost;
    return {
      won,
      lost,
      void: voided,
      open: list.length - won - lost - voided,
      mismatch: list.filter((leg) => leg.mismatch).length,
      rate: decided ? won / decided : null,
    };
  }

  function listedWeeks(clock) {
    const current = weekMonday(clock);
    const found = new Set([current]);
    for (const key of Object.keys(state.order || {})) {
      const parts = String(key).split(':');
      const slot = parts[1];
      const id = parts.slice(2).join(':');
      if (!id) continue;
      if (slot === 'week') found.add(id);
      else if (slot === 'daily') found.add(weekMonday(parseDay(id)));
    }
    for (const row of Object.values(state.codes || {})) {
      if (row?.superseded) continue;
      if (row?.week) found.add(row.week);
      if (row?.day) found.add(weekMonday(parseDay(row.day)));
    }
    return [...found].filter((id) => /^\d{4}-\d{2}-\d{2}$/.test(id) && id <= current).sort().reverse();
  }

  /** Nested ladder codes hold the same tip many times; the record counts each tip once, a settled copy first. */
  function uniqueLadderLegs(legs) {
    const byKey = new Map();
    for (const leg of legs || []) {
      const key = `${leg.eventId}|${leg.grade || leg.marketId}`;
      const prior = byKey.get(key);
      const settled = (leg.gradeStatus || 'open') !== 'open';
      const priorSettled = prior && (prior.gradeStatus || 'open') !== 'open';
      if (!prior || (settled && !priorSettled)) byKey.set(key, leg);
    }
    return [...byKey.values()];
  }

  function weekTally(strategy, monday) {
    const days = weekDays(monday);
    const weekLegs = [slotKey(strategy.id, 'week', monday), ...days.map((day) => slotKey(strategy.id, 'daily', day))]
      .flatMap((key) => shown(key)).flatMap((row) => row.legs || []);
    const tally = (legs) => tallyLegs(isNested(strategy.id) ? uniqueLadderLegs(legs) : legs);
    const uniqueWeek = isNested(strategy.id) ? uniqueLadderLegs(weekLegs) : weekLegs;
    return {
      id: monday,
      label: weekLabel(monday),
      ...tally(weekLegs),
      days: days.map((day) => ({ id: day, ...tally(shown(slotKey(strategy.id, 'daily', day)).flatMap((row) => row.legs || [])) })),
      legs: uniqueWeek,
    };
  }

  let recordsPreview = null;

  function recordsView(day, clock) {
    if (recordsState?.day === day && recordsState?.plannedAt) {
      recordsPreview = null;
      return publicRecordsView(recordsState, { day, now: clock });
    }
    const stamp = `${day}|${state.readAt || ''}|${Object.keys(state.codes || {}).length}|${recordsState?.plannedAt || ''}`;
    if (recordsPreview?.stamp === stamp) return recordsPreview.view;
    const planned = planRecordsCompilations({
      today: day,
      settled: collectSettledLegs(state.codes, options.results),
      openLegs: collectOpenRecordsLegs(state.codes, { day, now: clock }),
      catalogue: typeof options.coverage === 'function' ? (options.coverage() || []) : [],
      histories: formHistories,
      now: clock,
    });
    const preview = { day, plannedAt: '', compilations: {} };
    for (const row of planned) {
      preview.compilations[row.id] = { ...row, planned: row.slips, booked: [] };
    }
    const view = publicRecordsView(preview, { day, now: clock });
    recordsPreview = { stamp, view };
    return view;
  }

  function pruneDeadCodes(clock = now()) {
    const dropped = pruneSupersededCodes(state, clock);
    if (dropped) {
      recordsPreview = null;
      log.log?.(`[mem] pruned ${dropped} superseded banker code(s); ${Object.keys(state.codes || {}).length} kept.`);
    }
    return dropped;
  }

  function view() {
    quarantineExcludedShares();
    const clock = now();
    const board = syncStandingBoard();
    viewMemo = { shown: new Map(), board, index: board.length ? indexLiveFixtures(board) : null };
    try {
      return rebrandPublicPayload(buildView(clock));
    } finally {
      viewMemo = null;
    }
  }

  function buildView(clock) {
    const monday = weekMonday(clock);
    const today = isoDay(clock);
    const days = weekDays(monday);
    const pastWeeks = listedWeeks(clock);
    const strategies = STRATEGIES.map((strategy) => ({
      id: strategy.id,
      code: strategy.code,
      name: strategy.name,
      rules: rulesFor(strategy.id),
      week: state.ready ? slotView(strategy, 'week', monday, clock) : { parts: [], empty: '' },
      today: state.ready ? slotView(strategy, 'daily', today, clock) : { parts: [], empty: '' },
    }));
    const dailies = {};
    for (const day of days) {
      dailies[day] = {};
      for (const strategy of STRATEGIES) dailies[day][strategy.id] = state.ready ? slotView(strategy, 'daily', day, clock) : { parts: [], empty: '' };
    }
    const record = { since: state.since, strategies: [] };
    for (const strategy of STRATEGIES) {
      const weeks = pastWeeks.map((id) => weekTally(strategy, id));
      const current = weeks.find((row) => row.id === monday) || weekTally(strategy, monday);
      const todayAll = shown(slotKey(strategy.id, 'daily', today)).flatMap((row) => row.legs || []);
      const todayLegs = isNested(strategy.id) ? uniqueLadderLegs(todayAll) : todayAll;
      const { legs: weekLegs, days: weekDaysList, ...weekMeta } = current;
      record.strategies.push({
        id: strategy.id,
        won: weekMeta.won,
        lost: weekMeta.lost,
        void: weekMeta.void,
        open: weekMeta.open,
        mismatch: weekMeta.mismatch,
        rate: weekMeta.rate,
        week: { id: weekMeta.id, label: weekMeta.label, won: weekMeta.won, lost: weekMeta.lost, void: weekMeta.void, open: weekMeta.open, mismatch: weekMeta.mismatch, rate: weekMeta.rate },
        weeks: weeks.map(({ legs, ...row }) => row),
        today: { id: today, ...tallyLegs(todayLegs) },
        days: weekDaysList,
        split: strategySplit(weekLegs),
      });
    }
    return {
      oddsLabel: ODDS_LABEL,
      warning: HIGH_RISK_WARNING,
      target: DAILY_ODDS_TARGET,
      reading: !state.ready,
      readAt: state.readAt,
      nextReadAt: nextRead(clock),
      week: { id: monday, from: monday, to: addDays(monday, 6), label: weekLabel(monday) },
      today,
      strategies,
      days,
      dailies,
      record,
      notices: state.notices.slice(0, 8),
      recordsCompilations: recordsView(today, clock),
    };
  }

  async function readAll() {
    ensureSeed();
    const rows = Object.values(state.codes).filter((row) => !row.superseded);
    await mapPool(rows, 3, (row) => readOne(row));
    state.readAt = new Date(now()).toISOString();
    state.driftReadAt = state.readAt;
    state.ready = true;
    syncResults();
    save();
  }

  /**
   * Late and in-play games are read again after full time (kick-off + 2.5 h, every 20 minutes
   * until every leg is graded, up to 36 h) instead of waiting for the next morning read.
   */
  async function lateReads(budget = 12) {
    if (!request) return 0;
    const clock = now();
    const rows = Object.values(state.codes).filter((row) => {
      if (!row?.readOk || row.superseded || !row.code || !(row.legs || []).length) return false;
      const open = row.legs.filter((leg) => (leg.gradeStatus || 'open') === 'open' && leg.kickMs && clock - leg.kickMs >= LATE_READ_AFTER_MS && clock - leg.kickMs <= LATE_READ_UNTIL_MS);
      if (!open.length) return false;
      const last = Date.parse(row.lateReadAt || '') || 0;
      return clock - last >= LATE_READ_EVERY_MS;
    }).slice(0, budget);
    for (const row of rows) {
      row.lateReadAt = new Date(clock).toISOString();
      await readOne(row);
    }
    if (rows.length) {
      syncResults();
      save();
    }
    return rows.length;
  }

  function unstartedRows(clock = now()) {
    return Object.values(state.codes).filter((row) => {
      if (!row || row.superseded || row.seed || row.frozen || !row.code) return false;
      if (row.firstKick && row.firstKick <= clock) return false;
      return true;
    });
  }

  async function readUnstarted(clock = now()) {
    quarantineExcludedShares();
    const rows = unstartedRows(clock);
    if (rows.length) await mapPool(rows, 3, (row) => readOne(row));
    state.driftReadAt = new Date(clock).toISOString();
  }

  function driftDue(clock) {
    const last = Date.parse(state.driftReadAt || state.readAt || '');
    if (!Number.isFinite(last)) return true;
    return clock - last >= DRIFT_CHECK_EVERY_MS;
  }

  function syncResults() {
    const record = options.results;
    if (!record?.recordBanker) return;
    for (const row of Object.values(state.codes)) {
      if (!row.readOk || row.superseded || !row.legs?.length) continue;
      record.recordBanker({
        code: {
          id: `banker:${row.strategy}:${row.code}`,
          strategy: row.strategy,
          name: strategyById(row.strategy)?.name || row.strategy,
          code: row.code,
          link: sportyLink(row.code),
          totalOdds: row.totalOdds,
          firstKickoff: row.firstKick ? new Date(row.firstKick).toISOString() : '',
          rung: Number(row.rung) || null,
          part: Number(row.part) || null,
          slot: row.slot || '',
          footballCode: row.football ? (row.footballCode || row.code) : '',
          footballLink: row.football ? footballLink(row.footballCode || row.code) : '',
          footballLegs: row.football && row.footballCode && row.footballCode !== row.code ? Number(row.footballLegs) || null : null,
          footballMissing: row.football && row.footballCode && row.footballCode !== row.code ? row.footballMissing || [] : [],
        },
        picks: row.legs.map((leg) => ({
          key: isNested(row.strategy) ? ladderPickKey(row, leg) : `banker:${row.code}:${leg.eventId}|${leg.grade || leg.marketId}`,
          eventId: leg.eventId,
          market: leg.grade || leg.marketId,
          strategy: row.strategy,
          odds: leg.odds,
          kickoff: leg.kickMs ? new Date(leg.kickMs).toISOString() : '',
          home: leg.home,
          away: leg.away,
          country: leg.country || '',
          tournament: leg.tournament || leg.league || '',
          league: leg.league || leg.tournament || '',
          homeCrest: leg.homeCrest,
          awayCrest: leg.awayCrest,
          bookResult: leg.bookResult || '',
        })),
      });
    }
  }

  function pullGrades() {
    const record = options.results?.record;
    if (!record?.picks) return;
    for (const row of Object.values(state.codes)) {
      if (!row.legs) continue;
      const before = codeStatus(row.legs);
      for (const leg of row.legs) {
        const pick = record.picks[isNested(row.strategy) ? ladderPickKey(row, leg) : `banker:${row.code}:${leg.eventId}|${leg.grade || leg.marketId}`];
        if (!pick) continue;
        // Repair a price that a post-kick-off readback overwrote with a live in-play price:
        // the record first saw this leg before kick-off, at its booked price.
        if (leg.kickMs && leg.kickMs <= now() && Date.parse(pick.firstSeen || '') < Date.parse(pick.kickoff || '') && Number(pick.odds) > 1
          && Math.abs(Number(pick.odds) - Number(leg.odds)) > 0.005 && !leg.bookedOdds) {
          leg.liveOdds = Number(leg.odds) || 0;
          leg.odds = Number(pick.odds);
          leg.bookedOdds = Number(pick.odds);
          row.totalOdds = productOdds(row.legs);
        }
        if (pick.status === 'open') {
          if (pick.conflict) leg.note = pick.note || '';
          continue;
        }
        leg.gradeStatus = pick.status;
        leg.note = pick.note || '';
        leg.ft = pick.ft || leg.score || '';
        leg.mismatch = Boolean(pick.mismatch);
        if (pick.formFav) leg.formFav = pick.formFav;
        if (pick.ft) leg.score = pick.ft;
        else if (pick.status === 'void') leg.score = '';
      }
      const after = codeStatus(row.legs);
      if ((after === 'lost' || after === 'won') && after !== before) rememberNotice(row, 'settled');
    }
  }

  function eventCounts(strategy, weekId, except = '') {
    const skip = except instanceof Set ? except : new Set(except ? [except] : []);
    const counts = new Map();
    const keys = [slotKey(strategy, 'week', weekId), ...weekDays(weekId).map((day) => slotKey(strategy, 'daily', day))];
    for (const key of keys) {
      for (const code of state.order[key] || []) {
        if (skip.has(code)) continue;
        const row = state.codes[code];
        if (!row?.readOk) continue;
        for (const leg of row.legs || []) counts.set(leg.eventId, (counts.get(leg.eventId) || 0) + 1);
      }
    }
    return counts;
  }

  function packBankerParts(strategy, legs, size) {
    const width = Number.isFinite(Number(size)) && Number(size) > 0 ? Number(size) : CODES_PART;
    return packCleanParts(legs, width);
  }

  /**
   * NerdyTips codes are stable once booked for the day (owner, 10 Dec 2026: S28–S34 re-booked 12–35 times a day).
   * A booked code is replaced only when one of its unstarted legs became unavailable on the read-back (suspended,
   * closed or withdrawn). New tips, re-ranking or price moves do not re-book it. A code whose first game has started
   * is locked as before, and no new code is added beside a day's booked codes.
   */
  const NT_STABLE = new Set([...NT_FAMILY, LADDER_STRATEGY, TREBLE_STRATEGY, NT_COMBO_STRATEGY, ULTIMATE_STRATEGY, ...SURE_STRATEGIES]);
  function openStandingBreach(row, clock) {
    if (!row || row.seed || slipHasStarted(row, clock)) return false;
    const judged = judgedRow(row);
    return (judged.legs || []).some((leg) => knownStandingBreach(leg));
  }
  function hasUnavailableLeg(row, clock) {
    return (row?.legs || []).some((leg) => {
      const kick = Number(leg?.kickMs) || 0;
      return leg?.open === false && !(kick > 0 && kick <= clock);
    });
  }
  function ntRulesApply(strategy) {
    return nerdyStoredStrategy(strategy) || isMasterStrategy(strategy) || strategy === LADDER_STRATEGY || strategy === TREBLE_STRATEGY || strategy === NT_COMBO_STRATEGY;
  }

  function unstartedLegFailsRules(leg, row, clock) {
    if (!leg) return false;
    const kick = Number(leg.kickMs) || Date.parse(leg.kickoff || '');
    if (Number.isFinite(kick) && kick <= clock) return false;
    if (knownStandingBreach(leg)) return true;
    if (unstartedLegOutsideBand(leg, { strategy: row?.strategy, cap: row?.cap, now: clock })) return true;
    if (ntRulesApply(row?.strategy) && ntLegRuleReason(leg)) return true;
    if (formHistoriesAt && lastFiveVerdict(leg, formHistories, clock).drop) return true;
    return false;
  }

  function openRuleBreach(row, clock) {
    if (!row || row.seed || slipHasStarted(row, clock)) return false;
    const judged = judgedRow(row);
    return (judged.legs || []).some((leg) => unstartedLegFailsRules(leg, judged, clock));
  }

  function stableDay(strategy, live, clock, force) {
    if (force || !NT_STABLE.has(strategy) || !live.length) return false;
    if (live.some((row) => openStandingBreach(row, clock) || openRuleBreach(row, clock))) return false;
    if (live.some((row) => !row.seed && !slipHasStarted(row, clock) && standingShareVerdict(row, { now: clock, minLegs: MIN_SLIP_LEGS }).action !== 'keep')) return false;
    return !live.some((row) => !row.seed && !slipHasStarted(row, clock) && hasUnavailableLeg(row, clock));
  }

  function liveRowsForKey(key) {
    return uniqueCodes(state.order[key] || []).map((code) => state.codes[code]).filter((row) => row && row.readOk && !row.superseded);
  }

  /**
   * The share desk returns the same code for the same selections, so two strategies (S28 and a ladder rung, for example)
   * can hold one code. Retiring it for one strategy must not mark it dead for the other that still lists it.
   */
  function retireRow(key, strategy, old, replaced) {
    const row = state.codes[old.code] || old;
    // A code whose first game has kicked off is locked: it is never replaced or dropped (S30 DK9Y6A, 5 Dec).
    if (isLockedCode(row, now())) {
      logOnce(`[codes] ${strategy} kept started code ${row.code}: a kicked-off code is locked`);
      if (!(state.order[key] || []).includes(row.code)) state.order[key] = [...(state.order[key] || []), row.code];
      return;
    }
    const heldElsewhere = Object.entries(state.order).some(([other, codes]) => other !== key && (codes || []).includes(row.code));
    if (!heldElsewhere) {
      row.superseded = true;
      row.readOk = false;
      if (replaced !== undefined) row.replaced = replaced;
    }
    forgetBankerCode(strategy, row.code);
  }

  function forgetBankerCode(strategy, code) {
    if (!code || typeof options.results?.dropBankerCode !== 'function') return;
    options.results.dropBankerCode(`banker:${strategy}:${code}`);
  }

  /**
   * Book or rebook one strategy slot: fill open slips to 50 before starting
   * another, and replace unstarted leftover slips with fuller share codes of at least 5 tips.
   */
  async function commitPacked({ strategy, slot, id, weekId, desired, emptyClosest, placeGroup, cap = null, extraFields = {}, force = false, confirmEmpty = false, exactEmpty = false }) {
    const key = slotKey(strategy, slot, id);
    const clock = now();
    const live = liveRowsForKey(key);
    if (stableDay(strategy, live, clock, force)) return [];
    const catalogue = typeof options.coverage === 'function' ? (options.coverage() || []) : [];
    const sureOrUlt = strategy === SURE80 || strategy === SURE100 || strategy === ULTIMATE_STRATEGY;
    const pedigree = strategy === TABLE_PEDIGREE_ID;
    const minFloor = isUnder45Strategy(strategy) ? undefined : (strategy === 'classic' || strategy === 'gold' || strategy === 'shield' || strategy === 'ladder' || strategy === 'capped' || sureOrUlt || pedigree ? MIN_LEG : undefined);
    const maxCap = isUnder45Strategy(strategy) ? U45_LEG_MAX : (strategy === 'capped' ? (cap || CAPPED_CAP) : (sureOrUlt ? 1.45 : (pedigree ? 1.3 : cap)));
    const histories = await ensureFormHistories(clock, [...(desired || []), ...live.flatMap((row) => row.legs || [])].flatMap((leg) => [leg?.homeId, leg?.awayId]));
    const liveLegs = live.flatMap((row) => (strategy === 'under25' && !row.seed && !slipHasStarted(row, clock) ? under25OpenLegs(row, clock) : (row.legs || [])));
    const tableRows = await attachMissingTables([...(catalogue || []), ...(desired || []), ...liveLegs]);
    const tables = [...(catalogue || []), ...(desired || []), ...tableRows];
    const firstPass = filterCodesLegs(desired || [], { catalogue: tables, minFloor, maxCap, histories, now: clock });
    const filtered = guardPublishedLegs(firstPass.legs, { kind: 'pool', catalogue: tables, minFloor, maxCap, histories, now: clock });
    if ((desired || []).length) {
      logOnce(`[codes] ${strategy} ${slot} ${id}: ${(desired || []).length} legs offered, ${(filtered || []).length} kept by the standing rules`);
      logLegDrops(strategy, 'rule drop (standings)', firstPass.standingDropped, (row) => row?.reason || 'standing rule');
      logLegDrops(strategy, 'rule drop (last-5 form)', firstPass.formDropped, (row) => row?.reason || 'lost 3 or more of the last 5');
      logLegDrops(strategy, 'rule drop (odds band)', firstPass.oddsDropped, (row) => rangeReason(row?.market || row?.grade || '', row?.odds));
      const keptKeys = new Set((filtered || []).map((leg) => `${leg.eventId}|${leg.market || leg.grade || ''}`));
      logLegDrops(strategy, 'rule drop (guard)', (firstPass.legs || []).filter((leg) => !keptKeys.has(`${leg.eventId}|${leg.market || leg.grade || ''}`)), 'duplicate match or outside the guard');
    }
    const cleanedLive = live.map((row) => {
      if (row.seed || slipHasStarted(row, clock)) return row;
      const source = strategy === 'under25' ? under25OpenLegs(row, clock) : (row.legs || []);
      // Unstarted slips, including NerdyTips, are judged again on the standing rules (15 Dec 2026).
      const recheck = filterCodesLegs(source, { catalogue: tables, minFloor, maxCap, histories, now: clock });
      const ruled = ntRulesApply(strategy)
        ? (recheck.legs || []).filter((leg) => !ntLegRuleReason(leg))
        : recheck.legs;
      const legs = guardPublishedLegs(ruled, { kind: 'pool', catalogue: tables, minFloor, maxCap, histories, now: clock });
      if (legs.length !== source.length) {
        logLegDrops(strategy, `live ${row.code} drop (standings)`, recheck.standingDropped, (item) => item?.reason || 'standing rule');
        logLegDrops(strategy, `live ${row.code} drop (last-5 form)`, recheck.formDropped, (item) => item?.reason || 'lost 3 or more of the last 5');
        logLegDrops(strategy, `live ${row.code} drop (odds band)`, recheck.oddsDropped, (item) => rangeReason(item?.market || item?.grade || '', item?.odds));
      }
      return legs.length === (row.legs || []).length && legs.every((leg, i) => leg === (row.legs || [])[i]) ? row : { ...row, legs };
    });
    const plan = planPackedRebook(cleanedLive, filtered, { now: clock, size: CODES_PART });
    const stripped = live.some((row, index) => (cleanedLive[index]?.legs || []).length !== (row.legs || []).length);
    if (!plan.locked.length && !plan.groups.some((group) => group.length)) {
      const publishEmpty = shouldPublishEmpty({
        unlockedCount: plan.unlocked.length,
        filteredCount: (filtered || []).length,
        desiredCount: (desired || []).length,
        confirmEmpty: Boolean(confirmEmpty),
      });
      if (!publishEmpty) return [];
      if (plan.unlocked.length || !(state.order[key] || []).length) {
        if (plan.unlocked.length) {
          logOnce(`[codes] ${strategy} ${slot} ${id}: retiring ${plan.unlocked.map((row) => `${row.code} (${(row.legs || []).length} legs left of ${(live.find((item) => item.code === row.code)?.legs || []).length})`).join(', ')}: ${(desired || []).length} offered, ${(filtered || []).length} kept, minimum ${MIN_SLIP_LEGS}`);
        }
        for (const old of plan.unlocked) retireRow(key, strategy, old);
        state.order[key] = [];
        const hadLegs = (filtered || []).length || plan.unlocked.some((row) => (row.legs || []).length);
        const closest = hadLegs && !(exactEmpty && emptyClosest)
          ? { match: strategy, reason: `not enough qualifying games (minimum ${MIN_SLIP_LEGS} picks)` }
          : (emptyClosest || { match: strategy, reason: `not enough qualifying games (minimum ${MIN_SLIP_LEGS} picks)` });
        state.empty[key] = { closest, at: new Date(clock).toISOString() };
        save();
      }
      return [];
    }
    if (plan.unchanged && !stripped && (!force || ntReplan)) return [];
    const placedAll = [];
    for (const group of plan.groups) {
      try {
        const placed = await placeGroup(group);
        const rows = Array.isArray(placed) ? placed : placed ? [placed] : [];
        placedAll.push(...rows);
      } catch (error) {
        log.error?.(`[codes] ${strategy} book: ${error instanceof Error ? error.message : error}`);
      }
    }
    if (plan.groups.length && placedAll.length < plan.groups.length) {
      log.error?.(`[codes] ${strategy} book: the share booking did not return a code`);
      if (!live.length) {
        state.order[key] = [];
        state.empty[key] = { closest: { match: strategy, reason: 'the share booking did not return a code' }, at: new Date(clock).toISOString() };
        save();
      }
      return placedAll;
    }
    const replaced = plan.unlocked[0]?.code || '';
    for (const old of plan.unlocked) retireRow(key, strategy, old, replaced);
    const startPart = Math.max(0, ...plan.locked.map((row) => Number(row.part) || 0));
    for (const [index, placed] of placedAll.entries()) {
      const legs = placed.legs || [];
      state.codes[placed.code] = {
        code: placed.code,
        strategy,
        slot,
        week: weekId,
        day: slot === 'daily' ? id : '',
        cap,
        part: startPart + index + 1,
        frozen: false,
        seed: false,
        readOk: true,
        superseded: false,
        replaced: plan.unlocked.length ? replaced : undefined,
        football: placed.football,
        footballCode: placed.footballCode,
        ...footballMeta(placed),
        legs,
        totalOdds: productOdds(legs),
        readAt: new Date(clock).toISOString(),
        firstKick: Math.min(...legs.map((leg) => Number(leg.kickMs) || 0).filter(Boolean)),
        lastKick: Math.max(...legs.map((leg) => Number(leg.kickMs) || 0).filter(Boolean)),
        ...extraFields,
      };
      rememberNotice(state.codes[placed.code], plan.unlocked.length ? 'rebooked' : 'booked');
    }
    if (placedAll[0]?.code) {
      for (const old of plan.unlocked) (state.codes[old.code] || old).replaced = placedAll[0].code;
    }
    state.order[key] = [...plan.locked.map((row) => row.code), ...placedAll.map((row) => row.code)];
    if (state.order[key].length) delete state.empty[key];
    save();
    return placedAll;
  }

  /**
   * NerdyTips Ladder (S29): nested codes, each the top N of the day's ranked NerdyTips legs.
   * A code whose first game has kicked off is kept as booked. An unstarted code is rebooked when its
   * legs no longer match the current top N (a leg drifted out of its band or was withdrawn); a code
   * that cannot be rebooked keeps its last good booking. Nothing fills a short list.
   */
  async function commitLadder({ strategy = LADDER_STRATEGY, groupsOf = ladderGroups, minLegs = MIN_SLIP_LEGS, exact = false, independent = false, addNew = false, accept = null, id, ranked, emptyClosest, force = false, confirmEmpty = false }) {
    const slot = 'daily';
    const key = slotKey(strategy, slot, id);
    const clock = now();
    const weekId = weekMonday(parseDay(id));
    const live = liveRowsForKey(key);
    // addNew (S35 80% Sure): booked codes stay fixed, but a new code may be added beside them from legs on no code yet.
    if (!addNew && stableDay(strategy, live, clock, force)) return [];
    const stable = NT_STABLE.has(strategy) && !force && live.length > 0;
    const catalogue = typeof options.coverage === 'function' ? (options.coverage() || []) : [];
    const histories = await ensureFormHistories(clock, [...(ranked || []), ...live.flatMap((row) => row.legs || [])].flatMap((leg) => [leg?.homeId, leg?.awayId]));
    const tableRows = await attachMissingTables([...(catalogue || []), ...(ranked || []), ...live.flatMap((row) => row.legs || [])]);
    const tables = [...(catalogue || []), ...(ranked || []), ...tableRows];
    const rankOf = new Map((ranked || []).map((leg, index) => [`${leg.eventId}|${leg.market || leg.grade || ''}`, index]));
    const sureOrUlt = strategy === SURE80 || strategy === SURE100 || strategy === ULTIMATE_STRATEGY;
    const ladderFloor = sureOrUlt ? MIN_LEG : undefined;
    const ladderCap = sureOrUlt ? 1.45 : undefined;
    const rankedKept = filterCodesLegs(ranked || [], { catalogue: tables, minFloor: ladderFloor, maxCap: ladderCap, histories, now: clock }).legs;
    const rankedRuled = ntRulesApply(strategy) ? rankedKept.filter((leg) => !ntLegRuleReason(leg)) : rankedKept;
    const passed = guardPublishedLegs(rankedRuled, { kind: 'pool', catalogue: tables, minFloor: ladderFloor, maxCap: ladderCap, histories, now: clock });
    const order = [...passed].sort((a, b) => (rankOf.get(`${a.eventId}|${a.market || a.grade || ''}`) ?? 1e9) - (rankOf.get(`${b.eventId}|${b.market || b.grade || ''}`) ?? 1e9));
    const groups = groupsOf(order);
    if (!groups.length && !confirmEmpty) return [];
    const wanted = new Map(groups.map((group) => [group.rung, group.legs]));
    const shortRungs = new Set(groups.filter((group) => group.short).map((group) => group.rung));
    const lockedRows = live.filter((row) => row.seed || slipHasStarted(row, clock));
    const openRows = live.filter((row) => !(row.seed || slipHasStarted(row, clock)));
    // A pass that finds nothing never removes a code that is already booked: an empty pass is usually a thin or stale
    // fixture board, and the booked legs are still live until their first game. The empty state shows only with no code.
    if (!groups.length) {
      if (!live.length && !(state.order[key] || []).length) {
        state.empty[key] = { closest: emptyClosest || { match: strategy, reason: 'not enough qualifying games (minimum 5 picks)' }, at: new Date(clock).toISOString() };
        save();
      }
      return [];
    }
    const poolSize = order.length;
    const oddsByEvent = new Map((catalogue || []).map((event) => [event.eventId, event.odds || {}]));
    const hasBadLeg = (row) => (row.legs || []).some((leg) => unstartedLegOutsideBand(leg, {
      strategy, cap: row.cap, now: clock, eventOdds: oddsByEvent.get(leg.eventId) || oddsByEvent.get(leg.id) || null,
    }));
    const sig = (legs) => (legs || []).map((leg) => `${leg.eventId}|${leg.market || leg.grade || ''}`).sort().join(',');
    const keep = new Map();
    for (const row of lockedRows) keep.set(Number(row.rung) || (row.legs || []).length, row);
    const placedRows = [];
    const dropped = [];
    for (const row of openRows) {
      const rung = Number(row.rung) || (row.legs || []).length;
      const excludedAction = standingShareVerdict(row, { now: clock, minLegs: MIN_SLIP_LEGS }).action;
      // An unstarted slip waiting to be rebooked without its Vietnam leg stays on the day.
      // A thin pass must not retire it and leave the strategy empty.
      if (excludedAction === 'rebook') {
        keep.set(rung, row);
        continue;
      }
      if (excludedAction === 'drop') {
        dropped.push(row);
        continue;
      }
      // A known clash, Double chance 12, or weaker side is rebuilt from the filtered pool.
      // An excluded-country leg is left to the rebook path above so a thin pass cannot retire it.
      if ((row.legs || []).some((leg) => {
        const reason = knownStandingBreach(leg);
        return reason && !isExcludedCountryMatch(leg);
      })) {
        dropped.push(row);
        continue;
      }
      if (hasBadLeg(row) || (ntRulesApply(strategy) && (row.legs || []).some((leg) => ntLegRuleReason(leg)))) {
        dropped.push(row);
        continue;
      }
      // Stable day: only a code with an unavailable unstarted leg is replaced; every other booked code stays.
      if (stable) {
        // A SHORT S35/S36 code (lean day) is replaced when the pool now reaches a full code, or when more qualifiers joined it.
        const want = wanted.get(rung);
        const grown = row.short === true && want && (!shortRungs.has(rung) || want.length > (row.legs || []).length);
        if (hasUnavailableLeg(row, clock) || grown) dropped.push(row); else keep.set(rung, row);
        continue;
      }
      const target = wanted.get(rung);
      // A pool that has shrunk since this code was booked (a thin board) must not replace live legs with fewer choices.
      const shrunk = poolSize < (Number(row.poolSize) || 0);
      const bad = hasBadLeg(row);
      if (!target) { if (shrunk && !bad) keep.set(rung, row); else dropped.push(row); continue; }
      if ((!force || ntReplan) && (sig(target) === sig(row.legs) || sig(target) === row.targetSig)) { keep.set(rung, row); continue; }
      if (!force && shrunk && !bad) { keep.set(rung, row); continue; }
      dropped.push(row);
    }
    // Once a code has started, the day's ranking has lost its early games, so no new code at or below its size is added.
    const lockedMax = independent ? 0 : Math.max(0, ...lockedRows.map((row) => Number(row.rung) || (row.legs || []).length));
    const bookedPool = Math.max(0, ...live.map((row) => Number(row.poolSize) || 0));
    const thin = poolSize < bookedPool;
    for (const group of groups) {
      if (keep.has(group.rung)) continue;
      // Stable day: no new rung beside the booked ones; only a dropped (unavailable) rung is re-booked.
      if (stable && !addNew && !dropped.some((row) => (Number(row.rung) || (row.legs || []).length) === group.rung)) continue;
      // On a thin pass no new smaller code is added beside the live ones; only a code that went bad is replaced.
      // Rules re-book of the ladder: when the top rung was the NerdyTips 50 code and the pool lost a leg (29 -> 28), the old
      // top rung is gone and the new top rung (28) was blocked as "thin", so the ladder lost its top rung (15 Dec 2026).
      const ladderTopOnReplan = ntReplan && strategy === LADDER_STRATEGY && group === groups[groups.length - 1];
      if (thin && live.length && !ladderTopOnReplan && !dropped.some((row) => (Number(row.rung) || (row.legs || []).length) === group.rung)) continue;
      if (group.rung <= lockedMax) {
        const previous = openRows.find((row) => (Number(row.rung) || (row.legs || []).length) === group.rung);
        if (previous) { keep.set(group.rung, previous); const at = dropped.indexOf(previous); if (at >= 0) dropped.splice(at, 1); }
        continue;
      }
      // A tiny SHORT code (under the normal 5-leg minimum) is booked with its own small minimum.
      const groupMin = group.short && group.legs.length < MIN_SLIP_LEGS ? Math.min(minLegs, SURE_SHORT_MIN_LEGS) : minLegs;
      let placed = [];
      try {
        const out = await placeAgree(group.legs, { minLegs: groupMin, short: group.short === true });
        placed = Array.isArray(out) ? out : out ? [out] : [];
      } catch (error) {
        log.error?.(`[codes] ${strategy} rung ${group.rung}: ${error instanceof Error ? error.message : error}`);
      }
      if (placed[0]?.code && typeof accept === 'function' && !accept(placed[0], group)) {
        logOnce(`[codes] ${strategy} rung ${group.rung}: code ${placed[0].code} came back with ${(placed[0].legs || []).length} of ${group.legs.length} legs at ${productOdds(placed[0].legs || []).toFixed(2)} odds and was not published`);
        placed = [];
      }
      if (!placed[0]?.code || !(placed[0].legs || []).length || (exact && placed[0].legs.length !== group.legs.length)) {
        log.error?.(`[codes] ${strategy} rung ${group.rung}: the share booking did not return a code`);
        const previous = openRows.find((row) => (Number(row.rung) || (row.legs || []).length) === group.rung);
        if (previous) { keep.set(group.rung, previous); const at = dropped.indexOf(previous); if (at >= 0) dropped.splice(at, 1); }
        continue;
      }
      const first = placed[0];
      const legs = first.legs;
      state.codes[first.code] = {
        code: first.code,
        strategy,
        slot,
        week: weekId,
        day: id,
        cap: null,
        part: groups.findIndex((item) => item.rung === group.rung) + 1,
        rung: strategy === LADDER_STRATEGY || independent ? group.rung : undefined,
        label: group.label || undefined,
        minLegs: groupMin !== MIN_SLIP_LEGS ? groupMin : undefined,
        short: group.short ? true : undefined,
        targetSig: sig(group.legs),
        poolSize,
        frozen: false,
        seed: false,
        readOk: true,
        superseded: false,
        football: first.football,
        footballCode: first.footballCode,
        ...footballMeta(first),
        legs,
        totalOdds: productOdds(legs),
        readAt: new Date(clock).toISOString(),
        firstKick: Math.min(...legs.map((leg) => Number(leg.kickMs) || 0).filter(Boolean)),
        lastKick: Math.max(...legs.map((leg) => Number(leg.kickMs) || 0).filter(Boolean)),
      };
      const previous = openRows.find((row) => (Number(row.rung) || (row.legs || []).length) === group.rung);
      rememberNotice(state.codes[first.code], previous ? 'rebooked' : 'booked');
      if (previous) state.codes[previous.code] = { ...(state.codes[previous.code] || previous), replaced: first.code };
      keep.set(group.rung, state.codes[first.code]);
      placedRows.push(state.codes[first.code]);
    }
    for (const old of dropped) {
      const row = state.codes[old.code] || old;
      if (keep.get(Number(row.rung) || (row.legs || []).length)?.code === row.code) continue;
      retireRow(key, strategy, row);
    }
    const final = [...keep.entries()].sort((a, b) => a[0] - b[0]).map(([, row]) => row.code);
    state.order[key] = final;
    if (final.length) delete state.empty[key];
    save();
    return placedRows;
  }

  async function bookSlot(strategy, slot, id, fromMs, toMs, opts = {}) {
    if (!bookEnabled || !request) return;
    if (strategy === 'outsidebox') return bookOutsideBox(slot, id, fromMs, toMs);
    if (isPackedDaily(strategy)) return;
    if (strategy === 'ladder' && slot === 'week') return;
    const weekId = slot === 'week' ? id : weekMonday(parseDay(id));
    let candidates = [];
    try {
      candidates = isUnder45Strategy(strategy)
        ? await collectUnder45(request, fetchImpl, { fromMs, toMs })
        : await collectCandidates(request, fetchImpl, { fromMs, toMs, coverage: coverageSet });
    } catch (error) {
      log.error?.(`[codes] ${strategy} ${slot} ${id}: ${error instanceof Error ? error.message : error}`);
      return;
    }
    const built = assemble(strategy, candidates, { slot, counts: eventCounts(strategy, weekId) });
    if (!(built.legs || []).length && boardIsThin(request)) {
      logOnce(`[codes] ${strategy} ${slot} ${id}: the SportyBet board read was rate limited, not publishing an empty slot`);
      return;
    }
    await commitPacked({
      strategy,
      slot,
      id,
      weekId,
      desired: built.legs || [],
      emptyClosest: built.closest,
      cap: strategy === 'capped' ? 1.45 : null,
      extraFields: isUnder45Strategy(strategy) ? { rulesVersion: U45_RULES } : {},
      placeGroup: (group) => place(strategy, group, strategy === 'capped' ? 1.45 : null),
      force: Boolean(opts.force),
      confirmEmpty: true,
    });
  }

  async function place(strategy, legs, cap) {
    const catalogue = typeof options.coverage === 'function' ? (options.coverage() || []) : [];
    const histories = formHistories;
    const guarded = guardPublishedLegs(legs, { kind: 'codes', maxCap: cap || (strategy === 'capped' ? 1.45 : null), catalogue, histories, now: now() });
    if (!guarded.length) return null;
    legs = guarded;
    const sporty = await bookShare(request, SPORTY_SHARE, legs, { catalogue, histories, now: now() });
    if (!sporty.code) return null;
    let read = await readCode(request, sporty.code);
    let used = legs;
    const acceptable = (body, sent) => body.sporty.ok && sameSelections(sent, body.sporty.legs) && body.sporty.legs.every((leg) => leg.open && priceStillOk(strategy, leg, cap));
    if (!acceptable(read, used)) {
      const openIds = new Set((read.sporty.legs || []).filter((leg) => leg.open && priceStillOk(strategy, leg, cap)).map((leg) => `${leg.eventId}|${leg.marketId}`));
      const retryLegs = used.filter((leg) => openIds.has(`${leg.eventId}|${leg.marketId}`));
      if (!retryLegs.length) return null;
      const again = await bookShare(request, SPORTY_SHARE, retryLegs, { catalogue, histories, now: now() });
      if (!again.code) return null;
      read = await readCode(request, again.code);
      used = retryLegs;
      if (!acceptable(read, used)) return null;
    }
    const fb = read.football?.ok
      ? { football: true, footballCode: read.football.code }
      : await footballFor(read.sporty.code, used, { tag: strategy, read: read.footballRead || null });
    return { code: read.sporty.code, legs: withSentMeta(read.sporty.legs, used), ...fb };
  }

  function withSentMeta(readLegs, sent) {
    const byEvent = new Map((sent || []).map((leg) => [leg.eventId, leg]));
    return (readLegs || []).map((leg) => {
      const source = byEvent.get(leg.eventId);
      if (!source) return leg;
      return {
        ...leg,
        league: source.league || leg.league || '',
        tournamentId: source.tournamentId || leg.tournamentId || '',
        country: source.country || leg.country || '',
        grade: source.grade || source.market || leg.grade || '',
        market: source.market || source.grade || leg.market || '',
        hpos: source.hpos ?? leg.hpos ?? null,
        apos: source.apos ?? leg.apos ?? null,
        ...(source.hposS > 0 ? { hposS: source.hposS, aposS: source.aposS, gap: source.gap } : {}),
        tableN: source.tableN ?? leg.tableN ?? null,
        tableSource: source.tableSource || leg.tableSource || '',
        tournament: source.tournament || leg.tournament || '',
        reason: source.reason || leg.reason || '',
        confidence: source.confidence ?? leg.confidence,
        ...(source.highRisk === true ? { highRisk: true } : {}),
        ...(source.score != null ? { score: source.score } : {}),
        ...(source.ntMarket ? { ntMarket: source.ntMarket } : {}),
        ...(Number(source.oddsCapExclusive) > 1 ? { oddsCapExclusive: Number(source.oddsCapExclusive) } : {}),
      };
    });
  }

  function rememberPlaced(strategy, slot, id, weekId, placedAll) {
    const key = slotKey(strategy, slot, id);
    state.order[key] = placedAll.map((row) => row.code);
    for (const [index, placed] of placedAll.entries()) {
      state.codes[placed.code] = {
        code: placed.code,
        strategy,
        slot,
        week: weekId,
        day: slot === 'daily' ? id : '',
        cap: strategy === 'capped' ? 1.45 : null,
        part: index + 1,
        rulesVersion: isUnder45Strategy(strategy) ? U45_RULES : 1,
        frozen: false,
        seed: false,
        readOk: true,
        football: placed.football,
        footballCode: placed.footballCode,
        ...footballMeta(placed),
        legs: placed.legs,
        totalOdds: productOdds(placed.legs),
        readAt: new Date(now()).toISOString(),
        firstKick: Math.min(...placed.legs.map((leg) => leg.kickMs).filter(Boolean)),
        lastKick: Math.max(...placed.legs.map((leg) => leg.kickMs).filter(Boolean)),
      };
      rememberNotice(state.codes[placed.code], 'booked');
    }
  }

  /**
   * Every tick, re-filter and pack open (not yet kicked-off) slips for every
   * already-booked slot. This applies the market odds band and the 50-tip pack
   * even when a strategy board failed, and even before the 21:00 daily book.
   */
  async function repackOpenSlots() {
    if (!bookEnabled || !request) return;
    const seen = new Set();
    const packedFirst = (row) => (isPackedDaily(row?.strategy) || row?.strategy === AGREE_STRATEGY || row?.strategy === STATS_STRATEGY ? 0 : 1);
    const rows = Object.values(state.codes || {}).slice().sort((a, b) => packedFirst(a) - packedFirst(b));
    for (const row of rows) {
      if (!row?.readOk || row.superseded || row.seed || row.strategy === 'outsidebox' || isNested(row.strategy) || row.strategy === TREBLE_STRATEGY || SURE_STRATEGIES.includes(row.strategy)) continue;
      const id = row.slot === 'week' ? row.week : row.day;
      if (!id) continue;
      const key = slotKey(row.strategy, row.slot, id);
      if (seen.has(key)) continue;
      seen.add(key);
      await commitPacked({
        strategy: row.strategy,
        slot: row.slot,
        id,
        weekId: row.week || weekMonday(parseDay(id)),
        desired: [],
        cap: row.cap,
        extraFields: isUnder45Strategy(row.strategy) ? { rulesVersion: U45_RULES } : {},
        placeGroup: packedPlaceGroup(row.strategy, row.cap),
      });
    }
  }

  async function rebookDrifted() {
    if (!bookEnabled) return;
    const clock = now();
    const events = typeof options.coverage === 'function' ? (options.coverage() || []) : [];
    const oddsByEvent = new Map((events || []).map((event) => [event.eventId, event.odds || {}]));
    const seen = new Set();
    const packedDays = new Set();
    const masterDays = new Set();

    for (const row of Object.values(state.codes)) {
      if (!row.readOk || row.frozen || row.seed || row.superseded) continue;
      if (row.strategy === 'outsidebox') continue;
      if (row.firstKick && row.firstKick <= clock) {
        row.frozen = true;
        continue;
      }
      const eventOddsOf = (leg) => oddsByEvent.get(leg.eventId) || oddsByEvent.get(leg.id) || null;
      const bad = (row.legs || []).filter((leg) => unstartedLegOutsideBand(leg, {
        strategy: row.strategy,
        cap: row.cap,
        now: clock,
        eventOdds: eventOddsOf(leg),
      }));
      if (!bad.length) continue;
      if (isPackedDaily(row.strategy)) {
        if (row.day) packedDays.add(row.day);
        if (isMasterStrategy(row.strategy) && row.day) masterDays.add(row.day);
        continue;
      }
      const key = slotKey(row.strategy, row.slot, row.slot === 'week' ? row.week : row.day);
      if (seen.has(key)) continue;
      seen.add(key);
      const fromMs = row.slot === 'week' ? parseDay(row.week) : parseDay(row.day);
      const toMs = row.slot === 'week' ? parseDay(addDays(row.week, 7)) : parseDay(addDays(row.day, 1));
      const current = new Set(state.order[key] || []);
      let candidates = [];
      try {
        candidates = isUnder45Strategy(row.strategy)
          ? await collectUnder45(request, fetchImpl, { fromMs, toMs })
          : await collectCandidates(request, fetchImpl, { fromMs, toMs, coverage: coverageSet });
      } catch {
        continue;
      }
      const built = assemble(row.strategy, candidates, { slot: row.slot, cap: row.cap, counts: eventCounts(row.strategy, row.week, current) });
      if (!built.legs.length) continue;
      const groups = packBankerParts(row.strategy, built.legs, CODES_PART);
      const placedAll = [];
      for (const group of groups) {
        const placed = await place(row.strategy, group, row.cap);
        if (placed) placedAll.push(placed);
      }
      if (!placedAll.length) {
        for (const code of current) {
          const old = state.codes[code];
          if (!old || old.superseded) continue;
          old.needsReview = true;
          old.readOk = false;
        }
        continue;
      }
      const replaced = row.code;
      for (const code of current) {
        const old = state.codes[code];
        if (!old) continue;
        old.superseded = true;
        old.readOk = false;
      }
      state.order[key] = placedAll.map((item) => item.code);
      for (const [index, placed] of placedAll.entries()) {
        state.codes[placed.code] = {
          ...row,
          code: placed.code,
          part: index + 1,
          superseded: false,
          needsReview: false,
          readOk: true,
          frozen: false,
          seed: false,
          replaced,
          legs: placed.legs,
          football: placed.football,
          footballCode: placed.footballCode,
        ...footballMeta(placed),
          totalOdds: productOdds(placed.legs),
          readAt: new Date(now()).toISOString(),
          firstKick: Math.min(...placed.legs.map((leg) => leg.kickMs).filter(Boolean)),
          lastKick: Math.max(...placed.legs.map((leg) => leg.kickMs).filter(Boolean)),
        };
        rememberNotice(state.codes[placed.code], 'rebooked');
      }
      if (row.day) masterDays.add(row.day);
      if (row.slot === 'daily' && row.day) packedDays.add(row.day);
    }

    const days = new Set([...packedDays, ...masterDays]);
    for (const day of days) {
      if (packedDays.has(day)) {
        await queuedBothAgree(day);
        await queuedLeagueStats(day);
        await queuedExtraStrategies(day);
      }
      await queuedMasterSlips(day);
    }
  }

  async function rebookDuplicateEvents() {
    if (!bookEnabled) return;
    for (const row of Object.values(state.codes)) {
      if (!row.readOk || row.frozen || row.seed || row.superseded) continue;
      if (!hasDuplicateEvents(row.legs)) continue;
      if (row.firstKick && row.firstKick <= now()) {
        row.frozen = true;
        continue;
      }
      const size = CODES_PART;
      const groups = packCleanParts(row.legs, size);
      if (groups.length <= 1 && !hasDuplicateEvents(groups[0] || [])) continue;
      const placedAll = [];
      for (const group of groups) {
        const placed = isPackedDaily(row.strategy) ? await placeAgree(group) : await place(row.strategy, group, row.cap);
        const rows = Array.isArray(placed) ? placed : placed ? [placed] : [];
        placedAll.push(...rows);
      }
      if (!placedAll.length) {
        row.needsReview = true;
        continue;
      }
      const key = slotKey(row.strategy, row.slot, row.slot === 'week' ? row.week : row.day);
      const order = state.order[key] || [];
      const at = order.indexOf(row.code);
      row.superseded = true;
      row.readOk = false;
      const codes = placedAll.map((item) => item.code);
      state.order[key] = at >= 0 ? [...order.slice(0, at), ...codes, ...order.slice(at + 1)] : [...order, ...codes];
      for (const [index, placed] of placedAll.entries()) {
        const legs = placed.legs || [];
        state.codes[placed.code] = {
          ...row,
          code: placed.code,
          part: (row.part || 1) + index,
          superseded: false,
          needsReview: false,
          readOk: true,
          frozen: false,
          seed: false,
          replaced: row.code,
          legs,
          football: placed.football,
          footballCode: placed.footballCode,
        ...footballMeta(placed),
          totalOdds: productOdds(legs),
          readAt: new Date(now()).toISOString(),
          firstKick: Math.min(...legs.map((leg) => leg.kickMs).filter(Boolean)),
          lastKick: Math.max(...legs.map((leg) => leg.kickMs).filter(Boolean)),
        };
        rememberNotice(state.codes[placed.code], 'rebooked');
      }
    }
  }

  function readDue(clock) {
    const parts = gmtParts(clock);
    if (parts.hour < READBACK_FROM_HOUR || parts.hour > READBACK_TO_HOUR) {
      const soon = Object.values(state.codes).some((row) => row.readOk && row.firstKick && row.firstKick - clock <= READBACK_BEFORE_KO_MS && row.firstKick > clock);
      if (!soon) return false;
    }
    const last = Date.parse(state.readAt || '');
    if (!Number.isFinite(last)) return true;
    if (clock - last >= READBACK_EVERY_MS) return true;
    return Object.values(state.codes).some((row) => row.readOk && row.firstKick && row.firstKick - clock <= READBACK_BEFORE_KO_MS && row.firstKick > clock && clock - last >= 20 * 60 * 1000);
  }

  function busyStuck() {
    return busy && busyAt && now() - busyAt > busyStuckMs;
  }

  function recoverBusy() {
    const hungFor = now() - busyAt;
    log.error?.(`[codes] Codes strategies hung for ${Math.round(hungFor / 1000)}s; resetting busy flag.`);
    busyGen += 1;
    busy = false;
    busyAt = 0;
  }

  async function refresh() {
    if (busy) {
      if (!busyStuck()) return view();
      recoverBusy();
    }
    // Read back is a public button. One read a minute is plenty and spares the bookmakers.
    const last = Date.parse(state.readAt || '');
    if (Number.isFinite(last) && now() - last < REFRESH_COOLDOWN_MS) return view();
    const gen = ++busyGen;
    busy = true;
    busyAt = now();
    try {
      await readAll();
      if (options.results?.settle) await options.results.settle();
      pullGrades();
      pruneDeadCodes(now());
      save();
    } finally {
      if (gen === busyGen) {
        busy = false;
        busyAt = 0;
      }
    }
    return view();
  }

  async function bookOutsideBox(slot, id, fromMs, toMs) {
    if (!bookEnabled || !request) return;
    const key = slotKey('outsidebox', slot, id);
    if (Object.prototype.hasOwnProperty.call(state.order, key)) return;
    const weekId = slot === 'week' ? id : weekMonday(parseDay(id));
    let rows = [];
    try {
      rows = await collectOutsideBox(request, fetchImpl, { fromMs, toMs });
    } catch (error) {
      log.error?.(`[codes] outsidebox ${slot} ${id}: ${error instanceof Error ? error.message : error}`);
      return;
    }
    const legs = rows.map((row) => ({
      eventId: row.eventId,
      home: row.home,
      away: row.away,
      homeId: row.homeId,
      awayId: row.awayId,
      league: row.league,
      tournamentId: row.tournamentId,
      country: row.country,
      kickMs: row.kickMs,
      marketId: '800054',
      specifier: '',
      outcomeId: row.pick.outcomeId,
      odds: row.pick.odds,
      side: '',
      label: row.pick.label,
      tier: row.pick.tier,
    }));
    const rank = { '100': 0, '90': 1, '80': 2 };
    legs.sort((a, b) => (rank[a.tier] - rank[b.tier]) || a.kickMs - b.kickMs || String(a.eventId).localeCompare(String(b.eventId)));
    if (!legs.length) {
      state.order[key] = [];
      state.empty[key] = { closest: null, at: new Date(now()).toISOString() };
      save();
      return;
    }
    const groups = [];
    for (const tier of ['100', '90', '80']) {
      const tierLegs = legs.filter((leg) => leg.tier === tier);
      for (const part of packCleanParts(tierLegs, OUTSIDE_PART)) groups.push({ tier, legs: part });
    }
    const placedAll = [];
    for (const group of groups) {
      const placed = await place('outsidebox', group.legs, null);
      if (placed) placedAll.push({ ...placed, tier: group.tier });
    }
    if (!placedAll.length) {
      state.order[key] = [];
      state.empty[key] = { closest: { match: 'Shots Outside Box', reason: 'the share readback did not match' }, at: new Date(now()).toISOString() };
      save();
      return;
    }
    const weekIdUsed = weekId;
    state.order[key] = placedAll.map((row) => row.code);
    for (const [index, placed] of placedAll.entries()) {
      state.codes[placed.code] = {
        code: placed.code,
        strategy: 'outsidebox',
        slot,
        week: weekIdUsed,
        day: slot === 'daily' ? id : '',
        cap: null,
        tier: placed.tier,
        part: index + 1,
        frozen: false,
        seed: false,
        readOk: true,
        football: placed.football,
        footballCode: placed.footballCode,
        ...footballMeta(placed),
        legs: placed.legs,
        totalOdds: productOdds(placed.legs),
        readAt: new Date(now()).toISOString(),
        firstKick: Math.min(...placed.legs.map((leg) => leg.kickMs).filter(Boolean)),
        lastKick: Math.max(...placed.legs.map((leg) => leg.kickMs).filter(Boolean)),
      };
      rememberNotice(state.codes[placed.code], 'booked');
    }
    save();
  }

  async function ensureUnder45(id, monday, fromMs, toMs) {
    const key = slotKey(id, 'week', monday);
    const currentCodes = state.order[key] || [];
    const current = currentCodes.map((code) => state.codes[code]).filter((row) => row && row.readOk && !row.superseded && !row.seed);
    const stale = current.some((row) => (row.rulesVersion || 1) < U45_RULES);
    if (!stale) {
      await bookSlot(id, 'week', monday, fromMs, toMs);
      return;
    }
    let candidates = [];
    try {
      candidates = await collectUnder45(request, fetchImpl, { fromMs, toMs });
    } catch (error) {
      log.error?.(`[codes] ${id} rebuild: ${error instanceof Error ? error.message : error}`);
      return;
    }
    const built = assemble(id, candidates, { slot: 'week', counts: eventCounts(id, monday, new Set(currentCodes)) });
    if (!built.legs.length) return;
    const groups = packBankerParts(id, built.legs, CODES_PART);
    const placedAll = [];
    for (const group of groups) {
      const placed = await place(id, group, null);
      if (placed) placedAll.push(placed);
    }
    if (!placedAll.length) return;
    const replaced = current[0]?.code || '';
    for (const code of currentCodes) {
      const old = state.codes[code];
      if (!old) continue;
      old.superseded = true;
      old.readOk = false;
    }
    state.order[key] = placedAll.map((item) => item.code);
    for (const [index, placed] of placedAll.entries()) {
      state.codes[placed.code] = {
        code: placed.code,
        strategy: id,
        slot: 'week',
        week: monday,
        day: '',
        cap: null,
        part: index + 1,
        rulesVersion: U45_RULES,
        frozen: false,
        seed: false,
        readOk: true,
        superseded: false,
        replaced,
        football: placed.football,
        footballCode: placed.footballCode,
        ...footballMeta(placed),
        legs: placed.legs,
        totalOdds: productOdds(placed.legs),
        readAt: new Date(now()).toISOString(),
        firstKick: Math.min(...placed.legs.map((leg) => leg.kickMs).filter(Boolean)),
        lastKick: Math.max(...placed.legs.map((leg) => leg.kickMs).filter(Boolean)),
      };
      rememberNotice(state.codes[placed.code], 'rebooked');
    }
    save();
  }


  function toAgreeStoredLeg(leg) {
    const sel = toSelection(leg);
    return {
      eventId: leg.eventId,
      home: leg.home || '',
      away: leg.away || '',
      homeId: leg.homeId || '',
      awayId: leg.awayId || '',
      marketId: sel?.marketId || '',
      specifier: sel?.specifier || '',
      outcomeId: sel?.outcomeId || '',
      label: leg.label || leg.market,
      grade: leg.market || leg.grade,
      market: leg.market || leg.grade,
      odds: leg.odds,
      reason: customerText(leg.reason || ''),
      league: leg.league || '',
      country: leg.country || '',
      tournament: leg.tournament || '',
      confidence: Number.isFinite(Number(leg.confidence)) ? Number(leg.confidence) : null,
      kickMs: leg.kickMs || Date.parse(leg.kickoff || '') || 0,
      open: true,
      hpos: leg.hpos || null,
      apos: leg.apos || null,
      ...(leg.hposS > 0 ? { hposS: leg.hposS, aposS: leg.aposS, gap: leg.gap } : {}),
      tableN: leg.tableN || null,
      tableSource: leg.tableSource || '',
      ...(leg.highRisk === true ? { highRisk: true } : {}),
      ...(leg.score != null ? { score: leg.score } : {}),
      ...(leg.ntMarket ? { ntMarket: leg.ntMarket } : {}),
      ...(Number(leg.oddsCapExclusive) > 1 ? { oddsCapExclusive: Number(leg.oddsCapExclusive) } : {}),
      ...(leg.highRisk ? { highRisk: true, highRiskWhy: customerText(leg.highRiskWhy || '') } : {}),
      ...(Number(leg.rank) > 0 ? { rank: Number(leg.rank) } : {}),
    };
  }

  function packedPlaceGroup(strategy, cap = null) {
    if (isPackedDaily(strategy) || strategy === AGREE_STRATEGY || strategy === STATS_STRATEGY) {
      return (group) => placeAgree(group);
    }
    return (group) => place(strategy, group, strategy === 'capped' ? (cap || CAPPED_CAP) : cap);
  }

  // ---- Football.com codes -------------------------------------------------------------------
  // SportyBet and Football.com share one code space: identical selections give the same code, and a
  // SportyBet code reads back on Football.com when Football.com lists every leg. Before 10 Dec the
  // Football.com code was only ever "the SportyBet code read back on Football.com with exactly the
  // same selections" (or a Football.com part with exactly the same match set). One leg that
  // Football.com does not list (a Saudi second-tier game, a market it lacks) blanked the Football.com
  // code for the whole slip, and every refresh wiped any other Football.com code. Now the slip gets
  // a Football.com code for the legs Football.com offers, with the missing legs named.
  const FOOTBALL_RETRY_MS = 30 * 60 * 1000;
  const FOOTBALL_CHECK_MS = 30 * 60 * 1000;
  let footballBudget = { at: 0, left: 0 };
  function footballSpend() {
    const clock = now();
    if (clock - footballBudget.at > 60 * 1000) footballBudget = { at: clock, left: 6 };
    if (footballBudget.left <= 0) return false;
    footballBudget.left -= 1;
    return true;
  }
  function footballMeta(placed) {
    const out = {};
    if (Number(placed?.footballLegs) > 0) out.footballLegs = Number(placed.footballLegs);
    if (Array.isArray(placed?.footballMissing) && placed.footballMissing.length) out.footballMissing = placed.footballMissing;
    return out;
  }
  function deskLeg(leg) {
    if (leg?.marketId && leg?.outcomeId) return leg;
    const sel = toSelection({ ...leg, market: leg?.market || leg?.grade || '' });
    return sel ? { ...leg, marketId: sel.marketId, outcomeId: sel.outcomeId, specifier: sel.specifier } : leg;
  }
  function deskLegName(leg) {
    return String(leg?.match || `${leg?.home || '?'} vs ${leg?.away || '?'}`).replace(/\s+/g, ' ').trim();
  }
  async function postFootball(legs) {
    const body = await request('POST', FOOTBALL_SHARE, { body: bookBody(legs) });
    return body?.bizCode === 10000 && body?.data?.shareCode ? String(body.data.shareCode) : '';
  }

  /**
   * Football.com code for a booked SportyBet slip. `sent` are the slip's legs (desk ids or market
   * names). Fixed-size slips (minLegs under the normal minimum, e.g. the treble) only take a complete
   * Football.com code. Other slips take a Football.com code for the legs Football.com offers when at
   * least MIN_SLIP_LEGS remain. Never invents a code: every code is read back on Football.com.
   */
  async function footballFor(code, sent, { minLegs = MIN_SLIP_LEGS, tag = 'codes', read = null, short = false } = {}) {
    const none = { football: false, footballCode: '' };
    const legs = (sent || []).map(deskLeg).filter((leg) => leg?.eventId && leg.marketId && leg.outcomeId);
    if (!code || !legs.length || !request) return none;
    const same = read || await readDesk(request, FOOTBALL_SHARE, code);
    if (same?.bizCode === 10000 && sameSelections(legs, same.legs)) return { football: true, footballCode: code };
    let offered;
    if (same?.bizCode === 10000 && (same.legs || []).length) {
      const open = new Set(same.legs.filter((leg) => leg.open).map(selectionKey));
      offered = legs.filter((leg) => open.has(selectionKey(leg)));
    } else {
      const probed = await mapPool(legs, 3, async (leg) => ((await postFootball([leg])) ? leg : null));
      offered = probed.filter(Boolean);
    }
    const missing = legs.filter((leg) => !offered.includes(leg));
    const fixedSize = Number(minLegs) > 0 && Number(minLegs) < MIN_SLIP_LEGS;
    // A SHORT S35/S36 code (lean day) takes a partial Football.com code from as few as SURE_SHORT_MIN_LEGS offered legs.
    const floor = short ? Math.min(SURE_SHORT_MIN_LEGS, MIN_SLIP_LEGS) : MIN_SLIP_LEGS;
    if (missing.length && ((fixedSize && !short) || offered.length < floor)) {
      logOnce(`[codes] ${tag} ${code}: Football.com offers ${offered.length} of ${legs.length} legs (missing ${missing.slice(0, 5).map(deskLegName).join(', ')}); no Football.com code`);
      return none;
    }
    if (!offered.length) return none;
    const other = await postFootball(offered);
    if (!other) {
      logOnce(`[codes] ${tag} ${code}: Football.com refused ${offered.length} legs`);
      return none;
    }
    const check = await readDesk(request, FOOTBALL_SHARE, other);
    if (!(check?.bizCode === 10000 && check.code && sameSelections(offered, check.legs))) {
      logOnce(`[codes] ${tag} ${code}: Football.com code ${other} did not read back with the same ${offered.length} legs`);
      return none;
    }
    if (missing.length) {
      logOnce(`[codes] ${tag} ${code}: Football.com code ${other} has ${offered.length} of ${legs.length} legs (not on Football.com: ${missing.map(deskLegName).join(', ')})`);
      return { football: true, footballCode: other, footballLegs: offered.length, footballMissing: missing.map(deskLegName) };
    }
    return { football: true, footballCode: other };
  }

  /** Keep a separate Football.com code honest and fill a missing one, without touching the SportyBet code. */
  async function footballUpkeep(row, read) {
    const clock = now();
    if (read?.football?.ok) {
      row.football = true;
      row.footballCode = read.football.code;
      delete row.footballLegs;
      delete row.footballMissing;
      return;
    }
    if (row.football && row.footballCode && row.footballCode !== row.code) {
      if (clock - (Number(row.fbCheckedAt) || 0) < FOOTBALL_CHECK_MS) return;
      if (!footballSpend()) return;
      row.fbCheckedAt = clock;
      const check = await readDesk(request, FOOTBALL_SHARE, row.footballCode);
      const keys = new Set((row.legs || []).map((leg) => selectionKey(leg)));
      if (check?.bizCode === 10000 && check.legs.length && check.legs.every((leg) => keys.has(selectionKey(leg)))) return;
      if (check?.bizCode == null) return; // Football.com did not answer; keep the last good code
      row.football = false;
      row.footballCode = '';
      delete row.footballLegs;
      delete row.footballMissing;
    }
    if (row.football) return;
    const kicks = (row.legs || []).map((leg) => Number(leg.kickMs) || 0).filter(Boolean);
    if (!kicks.length || Math.min(...kicks) <= clock + 15 * 60 * 1000) return;
    if (clock - (Number(row.fbTriedAt) || 0) < FOOTBALL_RETRY_MS) return;
    if (!footballSpend()) return;
    row.fbTriedAt = clock;
    const fb = await footballFor(row.code, row.legs, { minLegs: Number(row.minLegs) || MIN_SLIP_LEGS, tag: row.strategy || 'codes', read: read?.footballRead || null, short: row.short === true });
    if (!fb.football) return;
    row.football = true;
    row.footballCode = fb.footballCode;
    row.fbCheckedAt = clock;
    Object.assign(row, footballMeta(fb));
    logOnce(`[codes] ${row.strategy} ${row.code}: Football.com code ${fb.footballCode} added${fb.footballLegs ? ` (${fb.footballLegs} of ${(row.legs || []).length} legs)` : ''}`);
  }

  async function placeAgree(group, { minLegs = MIN_SLIP_LEGS, short = false } = {}) {
    // NerdyTips-family legs are "free" legs (their own odds rules), but booked legs are stored without `free`, so the share
    // guard judged them on the normal bands and standings and stripped them (15 Dec 2026: S28 rebuilt 29 legs, kept 11).
    const bookable = (group || []).map((leg) => ({ ...leg, market: leg.market || leg.grade || '' }));
    if (typeof options.bookAgree === 'function') {
      const placed = await options.bookAgree(bookable);
      return Array.isArray(placed) ? placed : placed ? [placed] : [];
    }
    const { bookAll } = await import('./bookers.mjs');
    const tag = bookable[0]?.strategy || 'codes';
    const catalogue = typeof options.coverage === 'function' ? (options.coverage() || []) : [];
    const histories = formHistories;
    const guarded = guardPublishedLegs(bookable, { kind: 'codes', minLegs, catalogue, histories, now: now() });
    if (guarded.length < bookable.length) {
      const guardKeys = new Set(guarded.map((leg) => `${leg.eventId}|${leg.market || leg.grade || ''}`));
      const check = inspectSlip(bookable, { kind: 'codes', minLegs, catalogue, histories, now: now() });
      const byLeg = new Map();
      for (const row of check.violations || []) {
        const leg = row.leg?.event && typeof row.leg.event === 'object' ? row.leg.event : row.leg;
        if (leg) byLeg.set(`${leg.eventId}|${leg.market || leg.grade || ''}`, `${row.rule}: ${row.reason}`);
      }
      const gone = bookable.filter((leg) => !guardKeys.has(`${leg.eventId}|${leg.market || leg.grade || ''}`));
      logOnce(`[codes] ${tag} share: guard kept ${guarded.length} of ${bookable.length} legs${guarded.length ? '' : ' (nothing to book)'}${!gone.length && (check.violations || []).length ? `: ${(check.violations || []).slice(0, 3).map((row) => `${row.rule} ${row.reason}`).join('; ')}` : ''}`);
      logLegDrops(tag, 'share drop', gone, (leg) => byLeg.get(`${leg.eventId}|${leg.market || leg.grade || ''}`) || 'size or duplicate rule');
    }
    if (!guarded.length) return [];
    // SportyBet only here: the Football.com code is found per slip by footballFor() after the read-back.
    const books = await bookAll(guarded, request, undefined, ['sportybet'], { catalogue, histories, now: now() });
    const sportyParts = (books?.sportybet?.parts || []).filter((part) => part?.code);
    for (const desk of ['sportybet']) {
      const dropped = books?.[desk]?.dropped || [];
      if (dropped.length) {
        logOnce(`[codes] ${tag} ${desk}: ${dropped.length} of ${guarded.length} legs not booked`);
        logLegDrops(tag, `${desk} drop`, dropped, (row) => row.reason || 'dropped');
      }
    }
    if (!sportyParts.length) {
      const why = books?.sportybet?.error || 'no SportyBet share code';
      logOnce(`[codes] ${tag} share booking failed (${guarded.length} legs): ${why}`);
    }
    const readBackWhy = (readLeg, sent) => {
      if (!readLeg) return 'not on the SportyBet read-back (unavailable)';
      if (!readLeg.open) return `closed or suspended on the read-back (${readLeg.status || 'no status'}${readLeg.odds > 1 ? '' : ', no price'})`;
      const flags = {
        ...(Number(sent?.oddsCapExclusive) > 1 ? { oddsCapExclusive: Number(sent.oddsCapExclusive) } : {}),
      };
      // The sent leg names the market (the read-back grade is blank for BTTS, DC and other non-Banker markets).
      const market = sent?.market || readLeg.market || readLeg.grade || '';
      if (!priceStillOk(undefined, { ...readLeg, ...flags, market })) {
        return `read-back price ${readLeg.odds} left the band (${rangeReason(market, readLeg.odds, flags)})`;
      }
      return '';
    };
    // Pick legs from the extra strategies carry a market name only. The desk ids come from toSelection,
    // so the read-back is matched on the real selection (this was the cause of the silent "no code").
    const selKeyOf = (leg) => {
      const sel = toSelection(leg);
      return selectionKey({
        eventId: leg.eventId,
        marketId: sel?.marketId || leg.marketId || '',
        specifier: sel?.specifier ?? leg.specifier ?? '',
        outcomeId: sel?.outcomeId || leg.outcomeId || '',
      });
    };
    const placed = [];
    for (const part of sportyParts) {
      const ids = new Set(part.matches || []);
      let used = ids.size ? guarded.filter((leg) => ids.has(leg.eventId)) : guarded;
      let code = part.code;
      let finalRead = null;
      let good = false;
      // Re-read after every rebook: a price that drifts out of its band between two reads removes only that leg.
      for (let round = 0; round < 5; round += 1) {
        const read = await readCode(request, code);
        finalRead = read;
        if (!(read.sporty?.ok && read.sporty.legs?.length)) {
          logOnce(`[codes] ${tag} read-back unavailable for ${code} (${read.sporty?.reason || 'no reason'}); keeping the code unverified`);
          good = true;
          break;
        }
        const byKey = new Map(read.sporty.legs.map((leg) => [selectionKey(leg), leg]));
        const bad = [];
        const kept = [];
        for (const leg of used) {
          const why = readBackWhy(byKey.get(selKeyOf(leg)), leg);
          if (why) bad.push({ leg, why });
          else kept.push(leg);
        }
        if (!bad.length) {
          good = true;
          break;
        }
        for (const row of bad) logOnce(`[codes] ${tag} read-back drop ${legTag(row.leg)}: ${row.why}`);
        if (kept.length < minLegs) {
          logOnce(`[codes] ${tag} read-back left ${kept.length} of ${used.length} legs (minimum ${minLegs}); slip not published`);
          break;
        }
        const again = await bookAll(kept, request, undefined, ['sportybet'], { catalogue, histories, now: now() });
        const retry = (again?.sportybet?.parts || []).find((row) => row?.code);
        if (!retry?.code) {
          logOnce(`[codes] ${tag} rebook of ${kept.length} legs returned no SportyBet code: ${again?.sportybet?.error || 'refused'}`);
          break;
        }
        const retryIds = new Set(retry.matches || []);
        used = retryIds.size ? kept.filter((leg) => retryIds.has(leg.eventId)) : kept;
        code = retry.code;
      }
      if (!good) continue;
      const fb = finalRead?.football?.ok
        ? { football: true, footballCode: finalRead.football.code }
        : await footballFor(code, used, { minLegs, tag, read: finalRead?.footballRead || null, short });
      placed.push({
        code,
        ...fb,
        fbCheckedAt: now(),
        legs: used.map(toAgreeStoredLeg),
      });
    }
    return placed.filter((row) => row.code && row.legs.length);
  }

  async function withTimeout(promise, ms, label) {
    let timer;
    try {
      return await Promise.race([
        promise,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function ensureBothAgree(day, opts = {}) {
    if (!bookEnabled || !request) return;
    const id = day || isoDay(now());
    let fixtures = [];
    try {
      if (typeof options.agreeBoard === 'function') {
        fixtures = (await withTimeout(options.agreeBoard(), 20000, 'bothagree board'))?.fixtures || [];
      } else {
        const events = typeof options.coverage === 'function' ? options.coverage() || [] : [];
        if (events.length) {
          const { cachedBothAgree } = await import('./bothAgree.mjs');
          const body = await withTimeout(cachedBothAgree({ events, fetchImpl, now: now() }), 20000, 'bothagree board');
          fixtures = body?.fixtures || [];
        } else {
          fixtures = peekAgreeBoard()?.fixtures || [];
        }
      }
    } catch (error) {
      log.error?.(`[codes] bothagree: ${error instanceof Error ? error.message : error}`);
    }
    state.ready = true;
    const open = agreeBookableLegs(fixtures, now());
    await commitPacked({
      strategy: AGREE_STRATEGY,
      slot: 'daily',
      id,
      weekId: weekMonday(parseDay(id)),
      desired: open,
      emptyClosest: open.length ? null : { match: 'Both teams agree', reason: 'no bookable legs on the board' },
      placeGroup: (group) => placeAgree(group),
      force: Boolean(opts.force),
      confirmEmpty: fixtures.length > 0,
    });
  }

  async function loadStatsHistory(clock) {
    const fromMs = clock - HISTORY_DAYS * 86400000;
    const toMs = clock - 1;
    let events = [];
    try {
      if (typeof options.pastMatches === 'function') {
        events = (await options.pastMatches(fromMs, toMs)) || [];
      }
    } catch (error) {
      log.error?.(`[codes] leaguestats archive: ${error instanceof Error ? error.message : error}`);
    }
    // Always merge the past-day feed. A thin archive can already have 80
    // mixed events without giving any one league the 30-match banker sample.
    if (typeof options.loadPast === 'function') {
      try {
        const extra = (await options.loadPast(fromMs, toMs)) || [];
        events = [...events, ...extra];
      } catch (error) {
        log.error?.(`[codes] leaguestats past feed: ${error instanceof Error ? error.message : error}`);
      }
    }
    let histories = null;
    try {
      const upcoming = typeof options.coverage === 'function' ? options.coverage() || [] : [];
      const ids = [...new Set(upcoming.flatMap((event) => [teamUid(event.homeId), teamUid(event.awayId)]).filter((id) => Number.isFinite(id)))];
      if (typeof options.loadHistories === 'function' && ids.length) {
        const loaded = await options.loadHistories(ids, { now: clock, fetchImpl });
        histories = loaded?.histories || loaded || null;
      }
    } catch (error) {
      log.error?.(`[codes] leaguestats history: ${error instanceof Error ? error.message : error}`);
    }
    return collectMatches({ events, histories, now: clock });
  }

  async function ensureLeagueStats(day, opts = {}) {
    if (!bookEnabled || !request) return;
    const id = day || isoDay(now());
    const clock = now();
    let fixtures = [];
    try {
      if (typeof options.statsBoard === 'function') {
        fixtures = (await options.statsBoard()) || [];
      } else if (typeof options.coverage === 'function') {
        fixtures = todayEvents(options.coverage() || [], clock);
      }
    } catch (error) {
      log.error?.(`[codes] leaguestats: ${error instanceof Error ? error.message : error}`);
    }
    let history = [];
    try {
      if (typeof options.statsHistory === 'function') {
        history = (await options.statsHistory(clock)) || [];
      } else {
        history = await loadStatsHistory(clock);
      }
    } catch (error) {
      log.error?.(`[codes] leaguestats history: ${error instanceof Error ? error.message : error}`);
    }
    state.ready = true;
    const picked = pickFixtures(fixtures, history, { now: clock, requireOdds: true });
    const open = picked.picks || [];
    let emptyWhy = null;
    if (!open.length) {
      const counts = {};
      for (const row of picked.skipped || []) {
        const reason = row.reason || 'skipped';
        counts[reason] = (counts[reason] || 0) + 1;
      }
      const skip = Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([reason, n]) => `${n} ${reason}`).slice(0, 3).join('; ');
      const why = skip || picked.notes?.[0] || 'no fixtures fit a league banker with a SportyBet price';
      emptyWhy = { match: 'League Stats', reason: why };
    }
    await commitPacked({
      strategy: STATS_STRATEGY,
      slot: 'daily',
      id,
      weekId: weekMonday(parseDay(id)),
      desired: open,
      emptyClosest: emptyWhy,
      placeGroup: (group) => placeAgree(group),
      force: Boolean(opts.force),
      confirmEmpty: fixtures.length > 0,
    });
  }

  function extraSkipWhy(picked, name) {
    const counts = {};
    for (const row of picked?.skipped || []) {
      const reason = row.reason || 'skipped';
      counts[reason] = (counts[reason] || 0) + 1;
    }
    const skip = Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([reason, n]) => `${n} ${reason}`).slice(0, 3).join('; ');
    return skip || picked?.notes?.[0] || `no fixtures fit ${name} with a SportyBet price`;
  }

  async function bookPackedDaily(strategyId, day, open, emptyWhy, opts = {}) {
    const name = strategyById(strategyId)?.name || strategyId;
    await commitPacked({
      strategy: strategyId,
      slot: 'daily',
      id: day,
      weekId: weekMonday(parseDay(day)),
      desired: open || [],
      emptyClosest: (!open?.length || opts.exactEmpty) && emptyWhy ? { match: name, reason: emptyWhy } : null,
      exactEmpty: Boolean(opts.exactEmpty),
      extraFields: strategyId === 'under25' ? { rulesVersion: UNDER25_RULES } : {},
      placeGroup: (group) => placeAgree(group),
      force: Boolean(opts.force),
      confirmEmpty: Boolean(opts.confirmEmpty),
    });
  }


  async function ensureMasterSlips(day, opts = {}) {
    if (!bookEnabled || !request) return;
    const clock = now();
    const id = day || dueDaily(clock) || isoDay(clock);
    const pool = collectSourceLegs(Object.values(state.codes || {}), { day: id, now: clock, histories: formHistories });
    const groups = buildMasterGroups(pool);
    const confirm = { ...opts, confirmEmpty: Boolean(opts.confirmEmpty) || pool.length > 0 };
    for (const board of groups) {
      await bookPackedDaily(board.id, id, board.parts.length ? board.legs : [], board.empty, confirm);
    }
  }

  /**
   * S35 80% Sure and S36 100-odds Sure (server/sureStrategies.mjs). Booked codes stay fixed all day (NT_STABLE); S35 may
   * add a new code beside them from qualifiers that are on no S35 code yet. A match sits on at most 2 of these codes:
   * S35 codes never share a match, and S36 is one code.
   */
  async function ensureSureStrategies(id, fixtures, indexes, clock, opts = {}) {
    const priceOf = (event, market) => extraPriceOf(event, market);
    let result;
    try {
      result = pickSureDay(fixtures, indexes, { day: id, now: clock, priceOf, dayBoard: fixtures });
    } catch (error) {
      log.error?.(`[codes] sure: ${error instanceof Error ? error.message : error}`);
      return;
    }
    const pool = productOdds(result.legs);
    logOnce(`[codes] sure ${id}: ${result.fixtures} fixtures${result.busy ? ' (busy day: known and capable leagues only)' : ''}, ${opts.boxMatches || 0} box-fed matches, ${result.legs.length} qualifiers at ${pool.toFixed(2)} combined odds; skipped ${sureSkipWhy(result)}`);
    const confirmEmpty = fixtures.length > 0;
    const force = Boolean(opts.force);
    const key80 = slotKey(SURE80, 'daily', id);
    const key100 = slotKey(SURE100, 'daily', id);
    // Two strategies booking the same legs get the same SportyBet share code, and state.codes is keyed by code. Each
    // strategy keeps only codes it owns, so a shared code can never show under the other strategy's name.
    for (const [key, owner] of [[key80, SURE80], [key100, SURE100]]) {
      const order = state.order[key] || [];
      const own = order.filter((code) => state.codes[code]?.strategy === owner);
      if (own.length !== order.length) { state.order[key] = own; save(); logOnce(`[codes] ${owner} ${id}: dropped ${order.length - own.length} code(s) owned by another strategy from its list`); }
    }
    const live80 = liveRowsForKey(key80);
    const healthy80 = live80.filter((row) => row.seed || slipHasStarted(row, clock) || !hasUnavailableLeg(row, clock));
    // Lean day: an open SHORT code does not hold its legs or its rung, so a full code can replace it when the pool grows.
    const openShort = (row) => row.short === true && !row.seed && !slipHasStarted(row, clock);
    const exclude = force ? new Set() : new Set(healthy80.filter((row) => !openShort(row)).flatMap((row) => (row.legs || []).map((leg) => leg.eventId)));
    const firstRung = force ? 1 : Math.max(0, ...live80.filter((row) => !openShort(row)).map((row) => Number(row.rung) || 0)) + 1;
    // A SHORT S35 code is only for a day with no full (or started) code; a leftover after full codes is not published.
    const allowShort80 = !live80.some((row) => !openShort(row));
    const short = `${result.legs.length} legs qualified (${pool.toFixed(2)} combined odds)`;
    try {
      await commitLadder({
        strategy: SURE80,
        groupsOf: (order) => sure80Groups(order, { exclude, firstRung, allowShort: allowShort80 }),
        independent: true,
        addNew: true,
        accept: (placed, group) => (placed.legs || []).length <= SURE_CODE_MAX_LEGS && (group?.short ? (placed.legs || []).length >= SURE_SHORT_MIN_LEGS : productOdds(placed.legs || []) >= SURE_CODE_MIN_TOTAL - 1e-9),
        id,
        ranked: result.legs,
        emptyClosest: { match: strategyById(SURE80)?.name || SURE80, reason: `${short}; no code reaches ${SURE_CODE_MIN_TOTAL} total odds without padding, and a SHORT code needs at least ${SURE_SHORT_MIN_LEGS} qualifying legs. Skipped: ${sureSkipWhy(result)}` },
        force,
        confirmEmpty,
      });
    } catch (error) {
      log.error?.(`[codes] ${SURE80}: ${error instanceof Error ? error.message : error}`);
    }
    // Usage from S35 only: S36 replaces its own code, so a match is on at most one S35 code plus the S36 code.
    const usage = new Map();
    for (const row of liveRowsForKey(key80)) {
      for (const leg of row.legs || []) usage.set(leg.eventId, (usage.get(leg.eventId) || 0) + 1);
    }
    for (const [eventId, n] of usage) if (n >= SURE_MAX_CODES_PER_MATCH) logOnce(`[codes] ${SURE100}: ${eventId} already on ${n} 80% Sure codes`);
    // S36 SHORT with exactly the legs of an S35 code is the same SportyBet code: it says so instead of booking a twin.
    const own100 = (state.order[key100] || []).filter((code) => state.codes[code]?.strategy === SURE100);
    if (own100.length !== (state.order[key100] || []).length) { state.order[key100] = own100; save(); }
    const sameAsText = (row) => `Same legs as 80% Sure ${row.label || `Code ${row.rung || 1}`} (${row.code}): ${(row.legs || []).length} legs at ${Number(row.totalOdds || 0).toFixed(2)} total odds. It is one SHORT code, shown on S35.`;
    const sigOf = (legs) => (legs || []).map((leg) => `${leg.eventId}|${leg.market || leg.grade || ''}`).sort().join(',');
    const planned100 = sure100Group(result.legs, { usage, allowShort: true })[0];
    const twin = planned100?.short ? liveRowsForKey(key80).find((row) => sigOf(row.legs) === sigOf(planned100.legs)) : null;
    if (twin && !own100.length) {
      state.empty[key100] = { sameAs: sameAsText(twin), at: new Date(clock).toISOString() };
      save();
      return;
    }
    if (state.empty[key100]?.sameAs && !twin) { delete state.empty[key100]; save(); }
    try {
      await commitLadder({
        strategy: SURE100,
        groupsOf: (order) => sure100Group(order, { usage, allowShort: true }),
        independent: true,
        accept: (placed, group) => {
          const owner = state.codes[placed.code];
          if (owner && owner.strategy !== SURE100) {
            state.empty[key100] = { sameAs: sameAsText(owner), at: new Date(clock).toISOString() };
            save();
            return false;
          }
          return (placed.legs || []).length <= SURE_CODE_MAX_LEGS && (group?.short ? (placed.legs || []).length >= SURE_SHORT_MIN_LEGS : productOdds(placed.legs || []) >= SURE100_MIN_ACCEPT - 1e-9);
        },
        id,
        ranked: result.legs,
        emptyClosest: { match: strategyById(SURE100)?.name || SURE100, reason: `${short}; today’s pool does not reach about 100 total odds within 25 legs (a SHORT code needs at least ${SURE_SHORT_MIN_LEGS} qualifying legs), and it is not extended into tomorrow` },
        force,
        confirmEmpty,
      });
    } catch (error) {
      log.error?.(`[codes] ${SURE100}: ${error instanceof Error ? error.message : error}`);
    }
  }

  /** The last NerdyTips 50 pass: which day, how many tips matched a fixture, and whether it was forced (see NT_RULES_REBOOK_STAMP). */
  let lastNtPass = null;
  /** True while the NerdyTips rules re-book pass runs: force bypasses the stable day, but a code whose legs already match the target is kept (so a retry after a rate-limited booking only re-books what is still wrong). */
  let ntReplan = false;

  async function ensureExtraStrategies(day, opts = {}) {
    if (!bookEnabled || !request) return;
    const clock = now();
    await rebookExcludedCountryShares(clock);
    // After 21:00 GMT the next calendar day is due, same as the other dailies.
    const id = day || dueDaily(clock) || isoDay(clock);
    let fixtures = [];
    try {
      if (typeof options.extraBoard === 'function') {
        fixtures = (await options.extraBoard()) || [];
      } else if (typeof options.statsBoard === 'function') {
        fixtures = (await options.statsBoard()) || [];
      } else if (typeof options.coverage === 'function') {
        fixtures = options.coverage() || [];
      }
    } catch (error) {
      log.error?.(`[codes] extra strategies: ${error instanceof Error ? error.message : error}`);
    }
    let history = [];
    try {
      if (typeof options.statsHistory === 'function') {
        history = (await options.statsHistory(clock)) || [];
      } else {
        history = await loadStatsHistory(clock);
      }
    } catch (error) {
      log.error?.(`[codes] extra strategies history: ${error instanceof Error ? error.message : error}`);
    }
    fixtures = todayEvents(fixtures, parseDay(id));
    state.ready = true;
    const indexes = buildIndexes(history);
    // S35/S36 only: finished matches the box job pushed (Sportradar refuses Render). No other strategy sees them.
    let sureIndexes = indexes;
    let boxMatches = 0;
    try {
      const extra = extraMatchesFor(history, sureHistory.matches(clock));
      boxMatches = extra.length;
      if (extra.length) sureIndexes = buildIndexes(history.concat(extra));
    } catch (error) {
      log.error?.(`[codes] sure history: ${error instanceof Error ? error.message : error}`);
    }
    if (opts.sureOnly) {
      await ensureSureStrategies(id, fixtures, sureIndexes, clock, { ...opts, boxMatches });
      return;
    }
    const priceOf = (event, market) => extraPriceOf(event, market);
    const combined = [];
    for (const row of SHIPPED_EXTRA) {
      // ntOnly: re-run only the NerdyTips family (NerdyTips 50 books Asc/Desc/Conf, Best, by-market, Combos, Ladder and Treble in its own pass).
      if (opts.ntOnly && row.id !== NT_STRATEGY) continue;
      if (row.id === 'safety' || row.id === TABLE_PEDIGREE_ID || row.id === VENUE_GOALS_ID || row.id === LADDER_STRATEGY || row.id === TREBLE_STRATEGY || row.id === NT_COMBO_STRATEGY || row.id === NT_BEST_STRATEGY || NT_MARKET_IDS.includes(row.id) || NT_CAPPED_STRATEGIES.includes(row.id) || SURE_STRATEGIES.includes(row.id)) continue;
      let picked;
      let board = fixtures;
      if (row.id === NT_STRATEGY) {
        // NerdyTips 50: nothing is fetched or booked until the owner's login is on the server.
        let prepared = { ready: false, tips: new Map() };
        try {
          prepared = nerdyFeed ? await nerdyFeed.prepare(id, fixtures) : prepared;
        } catch (error) {
          log.error?.(`[codes] nerdytips: ${error instanceof Error ? error.message : error}`);
        }
        if (!prepared.ready) continue;
        board = fixtures.filter((event) => prepared.tips.has(event.eventId));
        // Table-position rules of 15 Dec 2026 (server/ntRules.mjs): refresh match-day positions for today's tipped fixtures.
        if (board.some((event) => ntTableRulesActive(Date.parse(event.kickoff || '') || Number(event.kickMs)))) {
          try {
            await refreshTablePositions({ dataDir: options.dir || process.env.ENGINE_DATA_DIR || '', eventIds: board.map((event) => event.eventId), socks: process.env.LEARN_SOCKS ?? undefined, log: (line) => log.info?.(line) });
          } catch (error) {
            log.error?.(`[codes] nerdytips table positions: ${error instanceof Error ? error.message : error}`);
          }
        }
        lastNtPass = { day: id, matched: prepared.tips.size, force: Boolean(opts.force), at: clock };
        try {
          picked = pickStrategy(row.id, board, indexes, { now: clock, requireOdds: true, priceOf, keepSkipped: true, nerdy: prepared });
          logOnce(`[codes] nerdytips ${id}: ${prepared.rows ?? '?'} rows, ${prepared.tipped ?? '?'} with a tip, ${prepared.tips.size} matched to a fixture, ${picked.picks.length} pass the rules`);
          logLegDrops('nerdytips', 'skip', (picked.skipped || []).map((row) => row.event), (event) => (picked.skipped.find((row) => row.event === event)?.reason || 'did not fit'));
        } catch (error) {
          log.error?.(`[codes] ${row.id}: ${error instanceof Error ? error.message : error}`);
          picked = { picks: [], skipped: [], notes: [] };
        }
        // Ascending / Descending / Confidence: 50 tips each, every leg 1.45 or under, one leg per match.
        const cappedSigs = [];
        for (const sid of NT_CAPPED_STRATEGIES) {
          try {
            const capped = pickStrategy(sid, board, indexes, { now: clock, requireOdds: true, priceOf, keepSkipped: true, nerdy: prepared });
            capped.picks = (capped.picks || []).slice(0, NT_MAX_LEGS);
            if (capped.picks.length >= MIN_SLIP_LEGS) cappedSigs.push(capped.picks.map((leg) => `${leg.eventId}|${leg.market}`).sort().join(','));
            logOnce(`[codes] ${sid} ${id}: ${capped.picks.length} tips at 1.45 or less`);
            await bookPackedDaily(sid, id, capped.picks, extraSkipWhy(capped, strategyById(sid)?.name || sid), { ...opts, confirmEmpty: prepared.tips.size > 0 });
          } catch (error) {
            log.error?.(`[codes] ${sid}: ${error instanceof Error ? error.message : error}`);
          }
        }
        // Best tips ≤1.45 (S37): the day's best tips priced 1.45 or less, listed from the lowest to the highest odds.
        try {
          const best = pickStrategy(NT_BEST_STRATEGY, board, indexes, { now: clock, requireOdds: true, priceOf, keepSkipped: true, nerdy: prepared });
          best.picks = (best.picks || []).slice(0, NT_MAX_LEGS).sort((a, b) => a.odds - b.odds || b.confidence - a.confidence || a.kickMs - b.kickMs || String(a.eventId).localeCompare(String(b.eventId)));
          logOnce(`[codes] ${NT_BEST_STRATEGY} ${id}: ${best.picks.length} best tips at 1.45 or less`);
          const bestWhy = !board.length ? NT_BOARD_WAIT : best.picks.length >= MIN_SLIP_LEGS ? `${best.picks.length} tips at 1.45 or less, but fewer than ${MIN_SLIP_LEGS} are left after the league-table rule` : best.picks.length ? `only ${best.picks.length} tip${best.picks.length === 1 ? '' : 's'} at 1.45 or less today (minimum ${MIN_SLIP_LEGS})` : extraSkipWhy(best, strategyById(NT_BEST_STRATEGY)?.name || NT_BEST_STRATEGY);
          await bookPackedDaily(NT_BEST_STRATEGY, id, best.picks, bestWhy, { ...opts, confirmEmpty: prepared.tips.size > 0, exactEmpty: true });
        } catch (error) {
          log.error?.(`[codes] ${NT_BEST_STRATEGY}: ${error instanceof Error ? error.message : error}`);
        }
        // By market (S38-S52): one code per NerdyTips market group, each at least 5 tips, never padded from another market.
        for (const group of NT_MARKET_STRATEGIES) {
          try {
            const byMarket = pickStrategy(group.id, board, indexes, { now: clock, requireOdds: true, priceOf, keepSkipped: false, nerdy: prepared });
            byMarket.picks = (byMarket.picks || []).slice(0, NT_MAX_LEGS);
            logOnce(`[codes] ${group.id} ${id}: ${byMarket.picks.length} ${group.short} tips`);
            const why = !board.length ? NT_BOARD_WAIT : byMarket.picks.length >= MIN_SLIP_LEGS
              ? `${byMarket.picks.length} ${group.short} tips today, but fewer than ${MIN_SLIP_LEGS} are left after the league-table rule`
              : byMarket.picks.length ? `only ${byMarket.picks.length} ${group.short} tip${byMarket.picks.length === 1 ? '' : 's'} today (minimum ${MIN_SLIP_LEGS})` : `no ${group.short} tip is bookable today (none listed, already started, or no SportyBet price)`;
            await bookPackedDaily(group.id, id, byMarket.picks, why, { ...opts, confirmEmpty: prepared.tips.size > 0, exactEmpty: true });
          } catch (error) {
            log.error?.(`[codes] ${group.id}: ${error instanceof Error ? error.message : error}`);
          }
        }
        // Combos: the All Matches filters (market column x sort x order), 1.45 or less, one code per distinct combination.
        try {
          const comboPool = nerdyComboPicks(board, indexes, { now: clock, priceOf, nerdy: prepared }).picks;
          const comboGroupsOf = (order) => {
            const seen = new Set(cappedSigs);
            const groups = [];
            NT_COMBOS.forEach((combo, index) => {
              const rank = {
                trust: (a, b) => b.confidence - a.confidence || a.odds - b.odds,
                asc: (a, b) => a.odds - b.odds || b.confidence - a.confidence,
                desc: (a, b) => b.odds - a.odds || b.confidence - a.confidence,
              }[combo.sort];
              const legs = order.filter((leg) => leg.combo === combo.key).sort((a, b) => rank(a, b) || a.kickMs - b.kickMs || String(a.eventId).localeCompare(String(b.eventId))).slice(0, NT_MAX_LEGS);
              if (legs.length < MIN_SLIP_LEGS) return;
              const signature = legs.map((leg) => `${leg.eventId}|${leg.market}`).sort().join(',');
              if (seen.has(signature)) return;
              seen.add(signature);
              groups.push({ rung: index + 1, label: combo.label, legs });
            });
            return groups;
          };
          logOnce(`[codes] ${NT_COMBO_STRATEGY} ${id}: ${comboPool.length} combination legs at 1.45 or less`);
          await commitLadder({
            strategy: NT_COMBO_STRATEGY,
            groupsOf: comboGroupsOf,
            independent: true,
            id,
            ranked: comboPool,
            emptyClosest: { match: strategyById(NT_COMBO_STRATEGY)?.name || NT_COMBO_STRATEGY, reason: 'no combination has 5 or more tips at 1.45 or less' },
            force: Boolean(opts.force),
            confirmEmpty: prepared.tips.size > 0,
          });
        } catch (error) {
          log.error?.(`[codes] ${NT_COMBO_STRATEGY}: ${error instanceof Error ? error.message : error}`);
        }
        // The ladder ranks the same qualifying NerdyTips legs (NerdyTips 50 caps at 50 just below).
        const ladderPool = rankLadder(picked.picks || []);
        picked.picks = (picked.picks || []).slice(0, NT_MAX_LEGS);
        try {
          await commitLadder({
            id,
            ranked: ladderPool,
            emptyClosest: { match: strategyById(LADDER_STRATEGY)?.name || LADDER_STRATEGY, reason: extraSkipWhy(picked, 'Expert Ladder') },
            force: Boolean(opts.force),
            confirmEmpty: prepared.tips.size > 0,
          });
        } catch (error) {
          log.error?.(`[codes] ${LADDER_STRATEGY}: ${error instanceof Error ? error.message : error}`);
        }
        // Bankers Treble: the top 3 Bankers that passed the same rules; a 3-leg code is the one exception to the 5-pick floor.
        try {
          await commitLadder({
            strategy: TREBLE_STRATEGY,
            groupsOf: trebleGroups,
            minLegs: TREBLE_SIZE,
            exact: true,
            id,
            ranked: ladderPool,
            emptyClosest: { match: strategyById(TREBLE_STRATEGY)?.name || TREBLE_STRATEGY, reason: `fewer than ${TREBLE_SIZE} tips qualify today` },
            force: Boolean(opts.force),
            confirmEmpty: prepared.tips.size > 0,
          });
        } catch (error) {
          log.error?.(`[codes] ${TREBLE_STRATEGY}: ${error instanceof Error ? error.message : error}`);
        }
        await bookPackedDaily(row.id, id, picked.picks || [], extraSkipWhy(picked, row.name), { ...opts, confirmEmpty: prepared.tips.size > 0 });
        continue;
      }
      try {
        picked = pickStrategy(row.id, board, indexes, {
          now: clock, requireOdds: true, priceOf, keepSkipped: true, snapshots: loadDaySnapshots(options.dir, id),
        });
      } catch (error) {
        log.error?.(`[codes] ${row.id}: ${error instanceof Error ? error.message : error}`);
        picked = { picks: [], skipped: [], notes: [] };
      }
      await bookPackedDaily(row.id, id, picked.picks || [], extraSkipWhy(picked, row.name), { ...opts, confirmEmpty: fixtures.length > 0 });
      combined.push(...(picked.picks || []));
    }
    if (opts.ntOnly) return;
    await ensureSureStrategies(id, fixtures, sureIndexes, clock, { ...opts, boxMatches });
    const safety = buildSafetySlip(combined);
    await bookPackedDaily('safety', id, safety, safety.length ? '' : 'no 90%+ legs from Fortress home, Late goals, or Women’s & youth', { ...opts, confirmEmpty: fixtures.length > 0 });
    // After the other dailies, so a Sportradar table read cannot hold them up. Cached rows are not fetched again.
    const dir = options.dir || process.env.ENGINE_DATA_DIR || '';
    try {
      const cached = tablePositionsCached(dir);
      const ids = pedigreeRefreshIds(fixtures, cached, clock, PEDIGREE_REFRESH_BATCH);
      if (ids.length) {
        await refreshTablePositions({
          dataDir: dir,
          eventIds: ids,
          socks: process.env.LEARN_SOCKS ?? undefined,
          concurrency: 4,
          label: 'table pedigree',
          log: (line) => log.info?.(line),
        });
      }
      const board = stampPedigreePositions(fixtures, tablePositionsCached(dir));
      const picked = pickStrategy(TABLE_PEDIGREE_ID, board, indexes, {
        now: clock, requireOdds: true, priceOf, keepSkipped: true,
      });
      logOnce(`[codes] tablepedigree ${id}: ${picked.picks.length} legs`);
      await bookPackedDaily(TABLE_PEDIGREE_ID, id, picked.picks || [], extraSkipWhy(picked, TABLE_PEDIGREE_NAME), { ...opts, confirmEmpty: fixtures.length > 0 });
    } catch (error) {
      log.error?.(`[codes] tablepedigree: ${error instanceof Error ? error.message : error}`);
    }
    try {
      const cached = tablePositionsCached(dir);
      const ids = venueGoalsRefreshIds(fixtures, cached, clock, VENUE_GOALS_REFRESH_BATCH);
      if (ids.length) {
        await refreshTablePositions({
          dataDir: dir,
          eventIds: ids,
          maxAgeMs: 0,
          socks: process.env.LEARN_SOCKS ?? undefined,
          concurrency: 4,
          label: 'venue goals',
          log: (line) => log.info?.(line),
        });
      }
      const board = stampVenueGoals(fixtures, tablePositionsCached(dir));
      const picked = pickStrategy(VENUE_GOALS_ID, board, indexes, {
        now: clock, requireOdds: true, priceOf, keepSkipped: true,
      });
      const stamped = board.filter((event) => event.goalSplit).length;
      logOnce(`[codes] venuegoals ${id}: ${venueGoalsSummary(picked.picks, picked.skipped)}; profiles ${stamped}/${board.length}`);
      await bookPackedDaily(VENUE_GOALS_ID, id, picked.picks || [], extraSkipWhy(picked, VENUE_GOALS_NAME), { ...opts, confirmEmpty: fixtures.length > 0 });
    } catch (error) {
      log.error?.(`[codes] venuegoals: ${error instanceof Error ? error.message : error}`);
    }
  }


  const FORCE_REBOOK_STAMP = 'floor-drift-2026-12-02';
  /** Bump this to re-book the day's unstarted NerdyTips-family codes once (after a rule change). Set 14 Dec 2026 for server/ntRules.mjs. */
  const NT_RULES_REBOOK_STAMP = 'nt-standing-1up-2026-12-15';

  async function rebookAllUnstarted() {
    if (!bookEnabled || !request) return false;
    const events = typeof options.coverage === 'function' ? (options.coverage() || []) : [];
    if (!events.length) return false;
    const clock = now();
    const day = dueDaily(clock) || isoDay(clock);
    const force = { force: true };
    const fromMs = parseDay(day);
    const toMs = parseDay(addDays(day, 1));
    for (const strategy of STRATEGIES) {
      if (isPackedDaily(strategy.id) || isMasterStrategy(strategy.id) || strategy.id === 'outsidebox') continue;
      await bookSlot(strategy.id, 'daily', day, fromMs, toMs, force);
    }
    const monday = weekMonday(clock);
    const weekEnd = parseDay(addDays(monday, 7));
    if (clock < weekEnd) {
      for (const strategy of STRATEGIES) {
        if (!strategy.week || isPackedDaily(strategy.id) || isMasterStrategy(strategy.id) || strategy.id === 'outsidebox') continue;
        const key = slotKey(strategy.id, 'week', monday);
        const rows = (typeof liveRowsForKey === 'function' ? liveRowsForKey(key) : []);
        const hasOpen = rows.some((row) => row.readOk && !row.frozen && !row.seed && !row.superseded && !(row.firstKick && row.firstKick <= clock));
        if (hasOpen) await bookSlot(strategy.id, 'week', monday, parseDay(monday), weekEnd, force);
      }
    }
    await queuedBothAgree(day, force);
    await queuedLeagueStats(day, force);
    await queuedExtraStrategies(day, force);
    await queuedMasterSlips(day, force);
    return true;
  }

  function countDayCodes(day) {
    let n = 0;
    for (const strategy of STRATEGIES) n += liveRowsForKey(slotKey(strategy.id, 'daily', day)).length;
    return n;
  }

  // ---- Ultimate (Ra Strategies pool, rules v1) ---------------------------------------------
  const sureHistory = createSureHistoryStore(options.dir || process.env.ENGINE_DATA_DIR || join(process.cwd(), 'data', 'engine'), { now, log });
  const ultimateStore = createUltimateStore(options.dir || process.env.ENGINE_DATA_DIR || join(process.cwd(), 'data', 'engine'), { now, log });
  let ultimateTryAt = 0;

  /**
   * Re-check a parsed pool and plan the day's codes without booking anything.
   * Ultimate's own rules (server/ultimate.mjs), then the shared league-table clash rule (top-5 v top-5,
   * bottom-3 v bottom-3, only when the table is known), then the slip plan.
   */
  async function ultimatePlan(parsed, { clock = now(), tables: withTables = true } = {}) {
    const catalogue = typeof options.coverage === 'function' ? (options.coverage() || []) : [];
    const cuts = ultimateStore.cuts();
    const selected = selectPool(parsed, { now: clock, catalogue, cuts });
    const tableRows = withTables && selected.kept.length ? await attachMissingTables(selected.kept) : [];
    const tables = [...tableRows, ...catalogue, ...selected.kept];
    const histories = await ensureFormHistories(clock, selected.kept.flatMap((leg) => [leg?.homeId, leg?.awayId]));
    const filtered = filterCodesLegs(selected.kept, { catalogue: tables, histories, now: clock });
    const keptKeys = new Set(filtered.legs.map((leg) => `${leg.eventId}|${leg.market}`));
    const dropped = [...selected.dropped];
    for (const row of filtered.standingDropped || []) {
      const leg = row?.event || row;
      dropped.push({ rank: leg.rank, eventId: leg.eventId, match: leg.match || `${leg.home} vs ${leg.away}`, label: leg.label, reason: `league table: ${row?.reason || 'top-5 v top-5 or bottom-3 v bottom-3'}` });
    }
    for (const leg of selected.kept) {
      if (keptKeys.has(`${leg.eventId}|${leg.market}`)) continue;
      if (dropped.some((row) => row.eventId === leg.eventId)) continue;
      dropped.push({ rank: leg.rank, eventId: leg.eventId, match: leg.match, label: leg.label, reason: 'outside the shared Codes guard (price or table rule)' });
    }
    dropped.sort((a, b) => (a.rank || 0) - (b.rank || 0));
    const usable = selected.kept.filter((leg) => keptKeys.has(`${leg.eventId}|${leg.market}`));
    const groups = ultimateGroups(usable);
    return {
      day: parsed.meta.date,
      meta: parsed.meta,
      offered: (parsed.legs || []).length + (parsed.invalid || []).length,
      usable: usable.length,
      short: usable.length < ULT_SLIP_MIN,
      cuts: { week: cuts.week, markets: cuts.markets, leagues: cuts.leagues },
      dropped,
      usableLegs: usable,
      groups: groups.map((group) => ({
        rung: group.rung,
        label: group.label,
        legs: group.legs.length,
        totalOdds: productOdds(group.legs),
        highRiskLegs: group.legs.filter((leg) => leg.highRisk).length,
        events: group.legs.map((leg) => `${leg.rank}. ${leg.home} vs ${leg.away} · ${leg.label} @${leg.odds}${leg.highRisk ? ' · HIGH RISK' : ''}`),
      })),
    };
  }

  function ultimateCodes(day) {
    return liveRowsForKey(slotKey(ULTIMATE_STRATEGY, 'daily', day))
      .sort((a, b) => (Number(b.rung) > ULT_SLIP_RUNG) - (Number(a.rung) > ULT_SLIP_RUNG) || Number(a.rung) - Number(b.rung))
      .map((row) => {
        const part = partOf(row);
        return {
          label: part.label,
          rung: part.rung,
          code: row.code,
          link: part.link,
          legs: part.legCount,
          totalOdds: part.totalOdds,
          short: Boolean(part.short),
          highRiskLegs: (row.legs || []).filter((leg) => leg.highRisk).length,
          footballCode: part.footballCode || '',
          footballLink: part.footballLink || '',
          footballLegs: part.footballLegs || (part.footballCode ? part.legCount : 0),
          status: part.status,
          firstKick: part.firstKick,
        };
      });
  }

  /** Book (or keep) the day's Ultimate codes from the stored pool. */
  async function ensureUltimate(day, opts = {}) {
    if (!bookEnabled || !request) return { day, booked: false, reason: 'booking is switched off on this server' };
    await rebookExcludedCountryShares(now());
    const pool = ultimateStore.readPool(day);
    if (!pool) return { day, booked: false, reason: 'no pool stored for this day' };
    const clock = now();
    state.ready = true;
    const plan = await ultimatePlan(pool, { clock });
    logOnce(`[codes] ultimate ${day}: ${plan.offered} legs offered, ${plan.usable} usable${plan.short ? ' (SHORT day)' : ''}, ${plan.groups.length} codes planned`);
    for (const row of plan.dropped.slice(0, 120)) logOnce(`[codes] ultimate ${day} drop #${row.rank} ${row.match || row.eventId} [${row.label}]: ${row.reason}`);
    ultimateStore.setDay(day, { state: 'booking', usable: plan.usable, short: plan.short, offered: plan.offered, dropped: plan.dropped.length, planned: plan.groups.map((group) => `${group.label} (${group.legs})`) });
    try {
      await commitLadder({
        strategy: ULTIMATE_STRATEGY,
        groupsOf: ultimateGroups,
        independent: true,
        id: day,
        ranked: plan.usableLegs,
        emptyClosest: { match: strategyById(ULTIMATE_STRATEGY)?.name || ULTIMATE_STRATEGY, reason: plan.usable ? `only ${plan.usable} legs passed the Ultimate rules (minimum 5)` : 'no leg in the pool passed the Ultimate rules' },
        force: Boolean(opts.force),
        confirmEmpty: true,
      });
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      ultimateStore.setDay(day, { state: 'error', error: why });
      ultimateStore.note(`${day}: booking failed (${why})`);
      return { day, booked: false, reason: why, plan };
    }
    syncResults();
    save();
    const codes = ultimateCodes(day);
    const planned = plan.groups.length;
    const status = codes.length >= planned ? 'booked' : codes.length ? 'partial' : 'none';
    ultimateStore.setDay(day, { state: status, error: '', codes: codes.map((row) => `${row.label} ${row.code} (${row.legs})`) });
    ultimateStore.note(`${day}: ${status}: ${codes.map((row) => `${row.label} ${row.code} ${row.legs} legs`).join(', ') || 'no code'} (${plan.usable} usable of ${plan.offered})`);
    return { day, booked: codes.length > 0, state: status, planned, codes, plan };
  }

  /** Remove a day's pool and retire its unstarted Ultimate codes (used to clean up a test pool). */
  function dropUltimate(day) {
    const key = slotKey(ULTIMATE_STRATEGY, 'daily', day);
    const clock = now();
    const kept = [];
    const retired = [];
    for (const row of liveRowsForKey(key)) {
      if (slipHasStarted(row, clock)) { kept.push(row.code); continue; }
      retireRow(key, ULTIMATE_STRATEGY, row);
      retired.push(row.code);
    }
    state.order[key] = kept;
    const removed = ultimateStore.deletePool(day);
    save();
    ultimateStore.note(`${day}: pool removed${retired.length ? `, retired ${retired.join(', ')}` : ''}${kept.length ? `, kept started ${kept.join(', ')}` : ''}`);
    return { day, removed, retired, kept };
  }

  function ultimateStatus(day) {
    const pool = ultimateStore.readPool(day);
    return {
      day,
      pool: pool ? { meta: pool.meta, legs: pool.legs.length, invalid: (pool.invalid || []).length, receivedAt: pool.receivedAt } : null,
      booking: ultimateStore.dayStatus(day),
      codes: ultimateCodes(day),
      cuts: ultimateStore.cuts(),
      log: ultimateStore.readStatus().log.slice(0, 20),
    };
  }

  /** Settled Ultimate legs feed the weekly bucket cut (one per day + match + market). */
  function syncUltimateHits() {
    const rows = [];
    for (const row of Object.values(state.codes || {})) {
      if (row?.strategy !== ULTIMATE_STRATEGY || !row.day) continue;
      for (const leg of row.legs || []) {
        const status = leg.gradeStatus || 'open';
        if (status === 'open') continue;
        rows.push({ key: `${row.day}|${leg.eventId}|${leg.grade || leg.market || leg.marketId}`, day: row.day, market: leg.grade || leg.market || '', league: leg.league || '', status });
      }
    }
    if (rows.length) ultimateStore.addHits(rows);
  }

  /** Each tick: book today's pool once it arrives, and re-book only when an unstarted leg became unavailable. */
  async function ultimateTick(clock) {
    const day = isoDay(clock);
    syncUltimateHits();
    if (!ultimateStore.hasPool(day)) return;
    const live = liveRowsForKey(slotKey(ULTIMATE_STRATEGY, 'daily', day));
    if (live.length && stableDay(ULTIMATE_STRATEGY, live, clock, false)) return;
    // Nothing booked yet (or a code went bad): try at most every 10 minutes, so a refused booking does not hammer SportyBet.
    if (clock - ultimateTryAt < 10 * 60 * 1000) return;
    ultimateTryAt = clock;
    await queuedUltimate(day);
  }
  let ultimateLock = Promise.resolve();
  function queuedUltimate(day, opts = {}) {
    const run = ultimateLock.then(() => ensureUltimate(day, opts), () => ensureUltimate(day, opts));
    ultimateLock = run.then(() => {}, () => {});
    return run;
  }

  async function tick() {
    if (busy) {
      if (!busyStuck()) return view();
      recoverBusy();
    }
    if (!request) return view();
    const gen = ++busyGen;
    busy = true;
    busyAt = now();
    try {
      ensureSeed();
      if (typeof options.coverage === 'function') {
        try {
          coverageSet = coverageFromEvents(options.coverage() || []);
        } catch {
          coverageSet = new Set();
        }
      }
      const clock = now();
      if (!state.ready || readDue(clock)) await readAll();
      else if (driftDue(clock)) await readUnstarted(clock);
      await ensureFormHistories(clock);
      await rebookExcludedCountryShares(clock);
      await repackOpenSlots();
      if (state.forceRebookStamp !== FORCE_REBOOK_STAMP) {
        await readUnstarted(clock);
        const done = await rebookAllUnstarted();
        if (done !== false) {
          state.forceRebookStamp = FORCE_REBOOK_STAMP;
          save();
        }
      }
      // Owner rules of 14 Dec 2026 (server/ntRules.mjs): re-book today's unstarted NerdyTips-family codes through the normal
      // booking path. NerdyTips codes are one-per-day (stable), so this passes force, which bypasses the stable day; ntReplan keeps
      // every code whose legs already match, so each pass only re-books what is still wrong. SportyBet rate-limits the share
      // booking (a code can fail with "did not return a code"), so the pass is repeated every 6 minutes, up to 6 passes, and only
      // before the 20:45 GMT NerdyTips booking window. Passes that matched no NerdyTips tips (empty board after a restart) do not count.
      const ntRebook = state.ntRulesRebook && state.ntRulesRebook.stamp === NT_RULES_REBOOK_STAMP ? state.ntRulesRebook : { stamp: NT_RULES_REBOOK_STAMP, runs: 0, lastAt: 0, day: '' };
      const todayGmt = isoDay(clock);
      if (ntRebook.day !== todayGmt && ntRebook.stamp === NT_RULES_REBOOK_STAMP && ntRebook.day) ntRebook.runs = 6;
      const beforeWindow = !dueDaily(clock) && (clock % 86_400_000) < (20 * 60 + 45) * 60_000;
      if (bookEnabled && request && ntRebook.runs < 6 && beforeWindow && clock - ntRebook.lastAt >= 6 * 60_000) {
        try {
          lastNtPass = null;
          ntReplan = true;
          ntRebook.lastAt = clock;
          await queuedExtraStrategies(todayGmt, { force: true, ntOnly: true });
          if (lastNtPass && lastNtPass.day === todayGmt && lastNtPass.force && lastNtPass.matched > 0) {
            ntRebook.runs += 1;
            ntRebook.day = todayGmt;
            log.info?.(`[codes] nerdytips family re-book pass ${ntRebook.runs}/6 for ${todayGmt} under the NerdyTips owner rules, stamp ${NT_RULES_REBOOK_STAMP} (${lastNtPass.matched} tips matched)`);
          }
        } catch (error) {
          log.error?.(`[codes] nerdytips rules re-book: ${error instanceof Error ? error.message : error}`);
        } finally {
          ntReplan = false;
        }
        state.ntRulesRebook = ntRebook;
        save();
      }
      const week = dueWeek(clock);
      if (week) {
        const fromMs = Math.max(clock, parseDay(week));
        const toMs = parseDay(addDays(week, 7));
        for (const strategy of STRATEGIES) {
          if (!strategy.week || isMasterStrategy(strategy.id)) continue;
          await bookSlot(strategy.id, 'week', week, fromMs, toMs);
        }
      }
      const day = dueDaily(clock);
      if (day) {
        const fromMs = parseDay(day);
        const toMs = parseDay(addDays(day, 1));
        for (const strategy of STRATEGIES) {
          if (isMasterStrategy(strategy.id)) continue;
          await bookSlot(strategy.id, 'daily', day, fromMs, toMs);
        }
      }
      // Catch-up: a deploy (or a thin, rate-limited catalogue) in the 21:00–24:00 booking window used to leave
      // the day's boards empty, because the window closes at midnight. Keep trying for today's slots that have no code.
      if (!day) {
        const today = isoDay(clock);
        if (catchUpDue({ clock, bootAt, lastAt: state.catchUpAt, todayCodes: countDayCodes(today) })) {
          state.catchUpAt = clock;
          const fromToday = parseDay(today);
          for (const strategy of STRATEGIES) {
            if (isMasterStrategy(strategy.id)) continue;
            if (liveRowsForKey(slotKey(strategy.id, 'daily', today)).length) continue;
            await bookSlot(strategy.id, 'daily', today, fromToday, parseDay(addDays(today, 1)));
          }
          logOnce(`[codes] catch-up booked today's empty slots for ${today}`);
        }
      }
      const openMonday = weekMonday(clock);
      const openWeekEnd = parseDay(addDays(openMonday, 7));
      if (clock < openWeekEnd) {
        await ensureUnder45('under45', openMonday, clock, openWeekEnd);
        await ensureUnder45('under45plus', openMonday, clock, openWeekEnd);
        await bookOutsideBox('week', openMonday, clock, openWeekEnd);
      }
      await queuedBothAgree(isoDay(clock));
      await queuedLeagueStats(isoDay(clock));
      await queuedExtraStrategies(isoDay(clock));
      const nextDaily = dueDaily(clock);
      if (nextDaily && nextDaily !== isoDay(clock)) await queuedExtraStrategies(nextDaily);
      await queuedMasterSlips(isoDay(clock));
      if (nextDaily && nextDaily !== isoDay(clock)) await queuedMasterSlips(nextDaily);
      await queuedRecords(isoDay(clock));
      if (nextDaily && nextDaily !== isoDay(clock)) await queuedRecords(nextDaily);
      await rebookDrifted();
      await rebookDuplicateEvents();
      try {
        await ultimateTick(now());
      } catch (error) {
        log.error?.(`[codes] ultimate: ${error instanceof Error ? error.message : error}`);
      }
      if (options.results?.settle) await options.results.settle();
      pullGrades();
      syncResults();
      pruneDeadCodes(now());
      save();
    } catch (error) {
      log.error?.(`[codes] ${error instanceof Error ? error.message : error}`);
    } finally {
      if (gen === busyGen) {
        busy = false;
        busyAt = 0;
      }
    }
    return view();
  }

  function drain() {
    const items = state.pending.splice(0);
    if (items.length) save();
    return items;
  }

  ensureSeed();
  if (bootPruned) log.log?.(`[mem] pruned ${bootPruned} superseded banker code(s) on boot; ${Object.keys(state.codes || {}).length} kept.`);
  save();
  let agreeLock = Promise.resolve();
  function queuedBothAgree(day, opts = {}) {
    const run = agreeLock.then(() => ensureBothAgree(day, opts), () => ensureBothAgree(day, opts));
    agreeLock = run.then(() => {}, () => {});
    return run;
  }
  let statsLock = Promise.resolve();
  function queuedLeagueStats(day, opts = {}) {
    const run = statsLock.then(() => ensureLeagueStats(day, opts), () => ensureLeagueStats(day, opts));
    statsLock = run.then(() => {}, () => {});
    return run;
  }
  /** S35/S36 as the Codes tab shows them now: for the sure-history push answer and the status check. */
  function sureSummary() {
    const board = view();
    return SURE_STRATEGIES.map((sid) => {
      const today = board.strategies?.find((row) => row.id === sid)?.today || {};
      return {
        id: sid,
        codes: (today.parts || []).map((part) => ({ code: part.code, link: part.link, label: part.label || '', short: Boolean(part.short), legs: part.legCount, totalOdds: part.totalOdds, highRisk: Boolean(part.highRisk), footballCode: part.footballCode || '', footballLegs: part.footballLegs ?? null, status: part.status })),
        empty: today.empty || '',
      };
    });
  }
  let extraLock = Promise.resolve();
  function queuedExtraStrategies(day, opts = {}) {
    const run = extraLock.then(() => ensureExtraStrategies(day, opts), () => ensureExtraStrategies(day, opts));
    extraLock = run.then(() => {}, () => {});
    return run;
  }
  let masterLock = Promise.resolve();
  function queuedMasterSlips(day, opts = {}) {
    const run = masterLock.then(() => ensureMasterSlips(day, opts), () => ensureMasterSlips(day, opts));
    masterLock = run.then(() => {}, () => {});
    return run;
  }

  function coreDailyReady(day) {
    if (!bookEnabled) return true;
    return STRATEGIES.some((strategy) => !isMasterStrategy(strategy.id) && liveRowsForKey(slotKey(strategy.id, 'daily', day)).length);
  }

  async function bookRecordsSlip(legs) {
    const placed = await placeAgree(legs);
    const row = Array.isArray(placed) ? placed[0] : null;
    if (!row?.code) return { error: 'no SportyBet share code' };
    const kicks = (row.legs || legs || []).map((leg) => Number(leg.kickMs) || Date.parse(leg.kickoff || '')).filter((ms) => ms > 0);
    return {
      code: row.code,
      legs: row.legs || legs,
      football: Boolean(row.football),
      footballCode: row.footballCode || '',
      footballLink: row.football ? footballLink(row.footballCode || row.code) : '',
      link: sportyLink(row.code),
      firstKick: kicks.length ? new Date(Math.min(...kicks)).toISOString() : '',
      lastKick: kicks.length ? new Date(Math.max(...kicks)).toISOString() : '',
      totalOdds: productOdds(row.legs || legs),
    };
  }

  async function ensureRecordsCompilations(day) {
    const clock = now();
    const id = day || isoDay(clock);
    const catalogue = typeof options.coverage === 'function' ? (options.coverage() || []) : [];
    recordsState = recheckRecordsState(recordsState, { now: clock, catalogue, histories: formHistories });
    const settled = collectSettledLegs(state.codes, options.results);
    const openLegs = collectOpenRecordsLegs(state.codes, { day: id, now: clock });
    let emptyFails = 0;
    recordsState = await runRecordsPass({
      state: recordsState,
      file: recordsPath,
      day: id,
      settled,
      openLegs,
      catalogue,
      histories: formHistories,
      now: clock,
      coreReady: coreDailyReady(id),
      bookSlip: bookEnabled && request
        ? async (legs) => {
          const placed = await bookRecordsSlip(legs);
          if (!placed?.code) {
            emptyFails += 1;
            if (emptyFails >= 2) return { rateLimited: true, error: 'share booking refused twice; backing off' };
          }
          return placed;
        }
        : undefined,
    });
    writeRecordsState(recordsPath, recordsState);
  }

  let recordsLock = Promise.resolve();
  function queuedRecords(day) {
    const run = recordsLock.then(() => ensureRecordsCompilations(day), () => ensureRecordsCompilations(day));
    recordsLock = run.then(() => {}, () => {});
    return run;
  }

  function refreshGrades() {
    pullGrades();
    save();
  }

  return { sureHistory, sureSummary, ultimate: { plan: ultimatePlan, book: queuedUltimate, drop: dropUltimate, status: ultimateStatus, store: ultimateStore }, refreshGrades, lateReads, nerdyStatus: () => (nerdyFeed ? nerdyFeed.status() : null), view, refresh, tick, ensureBothAgree: queuedBothAgree, ensureLeagueStats: queuedLeagueStats, ensureExtraStrategies: queuedExtraStrategies, ensureMasterSlips: queuedMasterSlips, ensureRecordsCompilations: queuedRecords, drain, file, get state() { return state; }, get recordsState() { return recordsState; } };
}
