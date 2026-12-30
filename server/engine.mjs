/** Unattended fixture, occurrence, book, and repair cycle. It does not call Predict2u. */
import { mkdirSync, readFileSync } from 'node:fs';
import { copyFileAtomic, sizeLine, writeJsonFile } from './jsonFile.mjs';
import { join } from 'node:path';
import { bookAll } from './bookers.mjs';
import { loadHistories } from './history.mjs';
import { assertBookingRanges, boardDirty, projectBoard, serveBoard } from './oddsRange.mjs';
import { customerText, standingShareVerdict } from './leagueBlacklist.mjs';
import { buildOccurrenceBoard, isOpenToday, isRealFixture, masterPick, teamUid } from './occurrence.mjs';
import { attachTableSides } from './tableSides.mjs';
import { loadSettled, rememberSettled, saveSettled } from './research.mjs';
import { inspectBooks, repairSettlement } from './quality.mjs';
import { SLIP_CONCURRENCY, bookSlips, bookableLegs, bookingGroups, pruneSlipCache, slipView, tierSlips, trendGroups } from './slips.mjs';
import { standingPublishLegs } from './slipValidator.mjs';
import { hasLeagueTable } from './standingsFilter.mjs';
import { abandonUpcomingLoads, loadExtraPrices, loadUpcomingEvents, mergePrices } from './upcoming.mjs';
import { loadEngineSnapshot, publishEngineSnapshot } from './engineSnapshot.mjs';
import { collapsedLegs, shapeSample } from './guardianOps.mjs';

const FEED = 'https://api.betspapa.com/api/sportybet/upcoming';
const INTERVAL_MS = 15 * 60 * 1000;
const FEED_TIMEOUT_MS = 120_000;

function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function emptyState() {
  return {
    updatedAt: null,
    feedAt: null,
    feedError: null,
    events: [],
    slipKey: '',
    legs: [],
    books: {},
    master: null,
    trends: [],
    tiers: [],
    slipCache: {},
    occurrenceByEvent: {},
    issues: [],
    settlement: 'open',
  };
}

function withoutExcludedShare(slip, now) {
  if (!slip) return slip;
  const verdict = standingShareVerdict(slip, { minLegs: 5, now });
  if (verdict.action === 'keep') return slip;
  if (verdict.action === 'drop') return null;
  return { ...slip, legs: verdict.clean, legCount: verdict.clean.length, books: {}, bookedAt: null };
}

function booksForOpenIds(books, openIds) {
  const next = {};
  for (const [desk, book] of Object.entries(books || {})) {
    if (!book || typeof book !== 'object') continue;
    const parts = [];
    for (const part of book.parts || []) {
      const listed = Array.isArray(part?.matches) ? part.matches : [];
      if (listed.length) {
        const matches = listed.filter((id) => openIds.has(id));
        if (!matches.length) continue;
        parts.push({ ...part, matches, legs: matches.length });
        continue;
      }
      if (!openIds.size) continue;
      parts.push(part);
    }
    next[desk] = { ...book, parts };
  }
  return next;
}

function canJudgeStanding(legs, catalogue) {
  if ((catalogue || []).some((event) => hasLeagueTable(event))) return true;
  return (legs || []).some((leg) => hasLeagueTable(leg));
}

/** Drop standing-rule legs from a slip. Empty trend/tier slips are left empty so callers can omit them. */
export function filterStandingSlip(slip, { catalogue = [], histories, now } = {}) {
  if (!slip) return slip;
  if (!canJudgeStanding(slip.legs, catalogue)) return slip;
  const gated = standingPublishLegs(slip.legs || [], {
    catalogue,
    histories,
    now,
    uniqueEvents: true,
  });
  const legs = gated.legs;
  const openIds = new Set(legs.map((leg) => leg.eventId));
  if (!legs.length) return { ...slip, legs: [], legCount: 0, books: {}, bookedAt: null };
  const stripped = legs.length !== (slip.legs || []).length;
  return {
    ...slip,
    legs,
    legCount: legs.length,
    books: booksForOpenIds(slip.books, openIds),
    bookedAt: stripped ? null : (slip.bookedAt || null),
  };
}

export function filterStandingBoard(state, { catalogue, histories, now } = {}) {
  if (!state) return state;
  const table = catalogue || state.events || [];
  const clock = now || new Date();
  const opts = { catalogue: table, histories, now: clock };
  if (!canJudgeStanding([...(state.master?.legs || []), ...(state.legs || [])], table)) return state;
  const master = filterStandingSlip(state.master, opts);
  const trends = (state.trends || []).map((slip) => filterStandingSlip(slip, opts)).filter((slip) => (slip?.legs || []).length);
  const tiers = (state.tiers || []).map((slip) => filterStandingSlip(slip, opts)).filter((slip) => (slip?.legs || []).length);
  const legs = standingPublishLegs(state.legs || [], { catalogue: table, histories, now: clock }).legs;
  return {
    ...state,
    master: master && (master.legs || []).length ? master : (master ? { ...master, legs: [], legCount: 0, books: {} } : master),
    trends,
    tiers,
    legs,
    books: master && (master.legs || []).length ? (master.books || state.books) : {},
  };
}

function publicState(state, now = new Date(), gate = {}) {
  const served = serveBoard(state, now);
  const view = filterStandingBoard(served, {
    catalogue: gate.catalogue || state.events || served.events || [],
    histories: gate.histories,
    now,
  });
  const master = withoutExcludedShare(view.master, now);
  const trends = (view.trends || []).map((slip) => withoutExcludedShare(slip, now)).filter(Boolean);
  const tiers = (view.tiers || []).map((slip) => withoutExcludedShare(slip, now)).filter(Boolean);
  const masterVerdict = standingShareVerdict(view.master, { minLegs: 5, now });
  return {
    updatedAt: view.updatedAt,
    feedAt: view.feedAt,
    feedError: view.feedError,
    eventCount: (view.events || state.events || []).length,
    legCount: master?.legCount ?? (view.legs || []).length,
    settlement: view.settlement,
    books: masterVerdict.action === 'keep' ? view.books : {},
    master,
    trends,
    tiers,
    issues: view.issues,
    cycleNotes: Array.isArray(view.cycleNotes) ? view.cycleNotes : null,
    researchDrops: Array.isArray(view.researchDrops) ? view.researchDrops.slice(0, 40) : [],
  };
}

function slimLeg(leg) {
  return {
    eventId: leg.eventId,
    market: leg.market,
    match: leg.match,
    kickoff: leg.kickoff,
    odds: leg.odds,
    occurrence: leg.occurrence ?? null,
    sample: leg.sample ?? null,
    form: Array.isArray(leg.form) ? leg.form : null,
    opponentHeld: leg.opponentHeld === true ? true : null,
    opponentSample: leg.opponentSample || null,
    exception: leg.exception === true ? true : null,
    rate: Number.isFinite(Number(leg.rate)) ? Number(leg.rate) : null,
    teamsAgree: leg.teamsAgree === true ? true : null,
    homeSample: leg.homeSample || null,
    awaySample: leg.awaySample || null,
    leagueRisk: leg.leagueRisk === 'penalise' ? 'penalise' : null,
    agreement: leg.agreement || null,
    formFav: leg.formFav || null,
    reasons: Array.isArray(leg.reasons) ? leg.reasons.map((line) => customerText(line)).filter(Boolean).slice(0, 8) : [],
  };
}

function slimBooks(books) {
  const next = {};
  for (const [desk, book] of Object.entries(books || {})) {
    if (!book || typeof book !== 'object') continue;
    next[desk] = {
      parts: (book.parts || []).filter((part) => part?.code).map((part) => ({
        code: part.code,
        link: part.link || '',
        totalOdds: part.totalOdds ?? null,
        legs: part.legs || 0,
        matches: Array.isArray(part.matches) ? part.matches : [],
      })),
      error: book.error || null,
      dropped: [],
    };
  }
  return next;
}

function slimSlip(slip, { cap = 0, includeLegs = true, now = Date.now() } = {}) {
  if (!slip) return null;
  const rawLegs = Array.isArray(slip.legs) ? slip.legs : [];
  const verdict = standingShareVerdict(slip, { minLegs: 5, now });
  if (verdict.action === 'drop') return null;
  const legs = verdict.action === 'rebook' ? verdict.clean : rawLegs;
  const shown = !includeLegs ? [] : cap > 0 ? legs.slice(0, cap) : legs;
  return {
    id: slip.id,
    name: slip.name || slip.label || slip.id,
    label: slip.label || slip.name || slip.id,
    market: slip.market || null,
    legCount: verdict.action === 'rebook' ? legs.length : (slip.legCount ?? legs.length),
    bookedAt: verdict.action === 'rebook' ? null : (slip.bookedAt || null),
    books: verdict.action === 'rebook' ? {} : slimBooks(slip.books),
    legs: shown.map(slimLeg),
  };
}

/** A small copy of a booked board. Enough codes and future kickoffs to restore, small enough to store. */
export function restartSnapshot(full, now = new Date()) {
  const clock = now instanceof Date ? now.getTime() : Number(now);
  const keep = (slip) => {
    if (!slip) return null;
    const future = (slip.legs || []).filter((leg) => Date.parse(leg.kickoff) > clock);
    const futureIds = new Set(future.map((leg) => leg.eventId));
    const slim = slimSlip(slip, { includeLegs: false });
    if (!slim) return null;
    const needed = new Set();
    const books = {};
    for (const [desk, book] of Object.entries(slim.books || {})) {
      const parts = [];
      for (const part of book.parts || []) {
        const listed = Array.isArray(part.matches) ? part.matches : [];
        const matches = listed.filter((id) => futureIds.has(id));
        if (listed.length && !matches.length) continue;
        for (const id of matches) needed.add(id);
        parts.push({ ...part, matches, legs: matches.length || future.length });
      }
      books[desk] = { ...book, parts };
    }
    const legs = (needed.size ? future.filter((leg) => needed.has(leg.eventId)) : future.slice(0, 18)).map(slimLeg);
    return { ...slim, books, legs };
  };
  const state = full || {};
  return {
    updatedAt: state.updatedAt || null,
    feedAt: state.feedAt || null,
    legCount: state.legCount ?? state.master?.legCount ?? 0,
    books: slimBooks(state.books),
    master: keep(state.master),
    trends: (state.trends || []).map(keep).filter(Boolean),
    tiers: (state.tiers || []).map(keep).filter(Boolean),
    issues: Array.isArray(state.issues) ? state.issues.slice(0, 4) : [],
  };
}

/** The phone board. Tier slips keep their codes and drop the duplicated leg lists. */
/** Attach the crest the board would paint, looked up from the fixture the leg belongs to. */
export function paintEngineCrests(view, events, crestFor = () => '') {
  const byId = new Map((events || []).map((event) => [String(event.eventId), event]));
  const paintLeg = (leg) => {
    const event = byId.get(String(leg?.eventId || ''));
    if (!event) return leg;
    return {
      ...leg,
      homeId: event.homeId || null,
      awayId: event.awayId || null,
      homeCrest: crestFor(event.homeId, event.home) || null,
      awayCrest: crestFor(event.awayId, event.away) || null,
    };
  };
  const paintSlip = (slip) => (slip ? { ...slip, legs: (slip.legs || []).map(paintLeg) } : slip);
  if (!view) return view;
  return {
    ...view,
    master: paintSlip(view.master),
    trends: (view.trends || []).map(paintSlip),
    tiers: (view.tiers || []).map(paintSlip),
  };
}

export function appEngineState(full) {
  const state = full || {};
  return {
    updatedAt: state.updatedAt || null,
    legCount: state.legCount ?? state.master?.legCount ?? 0,
    master: slimSlip(state.master, { cap: 18 }),
    trends: (state.trends || []).map((slip) => slimSlip(slip)).filter(Boolean),
    tiers: (state.tiers || []).map((slip) => slimSlip(slip, { includeLegs: false })).filter(Boolean),
    issues: Array.isArray(state.issues) ? state.issues.slice(0, 6) : [],
  };
}

function slipHasCode(slip) {
  const books = slip?.books || {};
  return Object.values(books).some((book) => (book?.parts || []).some((part) => part?.code));
}

export function boardHasCodes(state) {
  if (!state) return false;
  return slipHasCode({ books: state.books }) || slipHasCode(state.master) || (state.trends || []).some(slipHasCode) || (state.tiers || []).some(slipHasCode);
}

function stillOpen(slip, now) {
  if (!slip) return slip;
  if (standingShareVerdict(slip, { now }).action !== 'keep') return { ...slip, legs: [], legCount: 0, books: {} };
  const clock = now instanceof Date ? now.getTime() : Number(now);
  const legs = (slip.legs || []).filter((leg) => {
    const kick = Date.parse(leg.kickoff || '');
    return Number.isFinite(kick) && kick > clock;
  });
  const openIds = new Set(legs.map((leg) => leg.eventId));
  const books = {};
  for (const [desk, book] of Object.entries(slip.books || {})) {
    if (!book || typeof book !== 'object') continue;
    const parts = [];
    for (const part of book.parts || []) {
      const listed = Array.isArray(part?.matches) ? part.matches : [];
      if (listed.length) {
        const matches = listed.filter((id) => openIds.has(id));
        if (!matches.length) continue;
        parts.push({ ...part, matches, legs: matches.length });
        continue;
      }
      if (!legs.length) continue;
      parts.push(part);
    }
    books[desk] = { ...book, parts };
  }
  return { ...slip, legs, legCount: legs.length, books };
}

function keptBoard(previous, next, now, note) {
  const master = stillOpen(previous.master, now);
  const trends = (previous.trends || []).map((trend) => stillOpen(trend, now)).filter((trend) => (trend?.legs || []).length || slipHasCode(trend));
  const tierRows = (previous.tiers || []).map((tier) => stillOpen(tier, now)).filter((tier) => (tier?.legs || []).length || slipHasCode(tier));
    const legs = (previous.legs || []).filter((leg) => {
    const kick = Date.parse(leg.kickoff || '');
    return Number.isFinite(kick) && kick > now.getTime();
  });
  const openLegs = (master?.legs || []).length || trends.some((trend) => (trend.legs || []).length) || tierRows.some((tier) => (tier.legs || []).length);
  if (!openLegs) return next;
  return {
    ...next,
    books: previous.books,
    master,
    trends,
    tiers: tierRows.length ? tierRows : previous.tiers || [],
    legs,
    slipKey: previous.slipKey,
    slipCache: previous.slipCache,
    issues: [note, ...(next.issues || [])].slice(0, 40),
  };
}

/**
 * A progress save must not replace a coded master with an empty one.
 * The master slip is booked last, so mid-cycle reads keep the previous codes.
 */
export function holdMasterCodes(previous, next, now = new Date()) {
  if (!next || slipHasCode(next.master) || !slipHasCode(previous?.master)) return next;
  if (standingShareVerdict(previous.master, { now }).action !== 'keep') return next;
  const master = stillOpen(previous.master, now);
  if (!slipHasCode(master)) return next;
  const note = 'Keeping the last master codes until this cycle books the master slip.';
  return {
    ...next,
    master,
    books: slipHasCode({ books: previous.books }) ? previous.books : next.books,
    issues: [note, ...(next.issues || []).filter((line) => line !== note)].slice(0, 40),
  };
}

/** A cycle with no codes, or one that keeps less than 30% of the open legs, must not wipe the last booked board. */
export function preserveBoard(previous, next, now = new Date()) {
  if (collapsedLegs(previous, next, now)) {
    const kept = keptBoard(previous, next, now, 'Keeping the last booked board. This cycle kept less than 30% of the open legs.');
    if (kept !== next) return kept;
  }
  if (boardHasCodes(next)) return next;
  if (!boardHasCodes(previous)) return next;
  return keptBoard(previous, next, now, 'Keeping the last booked board. This cycle did not return codes.');
}

async function pause(ms) {
  if (!ms) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export function createEngine(options = {}) {
  const dir = options.dir || process.env.ENGINE_DATA_DIR || join(process.cwd(), 'data', 'engine');
  const file = join(dir, 'engine-state.json');
  const log = options.log || ((level, message) => {
    const line = `[engine] ${message}`;
    if (level === 'error') console.error(line);
    else console.log(line);
  });
  let state = load();
  let running = null;
  let published = null;
  let servedView = null;
  let servedAt = 0;
  let activeGen = 0;
  let cycleStartedAt = null;
  const hangMs = options.hangMs ?? INTERVAL_MS * 2;
  const feedTimeoutMs = options.feedTimeoutMs ?? FEED_TIMEOUT_MS;
  let publishChain = Promise.resolve();
  let pendingSnapshot = null;
  let snapshotBusy = false;
  let timer = null;
  let kick = null;
  let nextRunAt = null;
  let diskOk = true;
  let diskError = '';
  let diskLogged = false;
  let lastDiskWrite = 0;
  let sizeLoggedAt = 0;
  let snapshotMode = 'disk';
  let snapshotError = '';
  let snapshotLogged = '';
  const historyCache = { teams: new Map(), stats: new Map() };
  let lastHistories = historyCache.teams;
  const diskGapMs = options.diskGapMs ?? 20_000;

  function snapshotKey() {
    if (Object.prototype.hasOwnProperty.call(options, 'snapshotToken')) return String(options.snapshotToken || '');
    return process.env.ENGINE_SNAPSHOT_TOKEN || process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
  }

  function teamIds(events, now) {
    const ids = [];
    for (const event of events) {
      if (!isRealFixture(event) || !isOpenToday(event, now)) continue;
      const home = teamUid(event.homeId);
      const away = teamUid(event.awayId);
      if (home != null) ids.push(home);
      if (away != null) ids.push(away);
    }
    return ids;
  }

  function readBoardFile(path) {
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function load() {
    // One parse of a 100 MB file at a time: read the board once, and the backup only when it is missing.
    const main = readBoardFile(file);
    const parsed = main || readBoardFile(`${file}.bak`);
    if (!parsed) return emptyState();
    if (!main && boardHasCodes(parsed)) log('log', 'Restored the booked board from the last good copy.');
    // A saved board from before the booking cache was trimmed can carry days of old selections.
    const trimmed = pruneSlipCache(parsed.slipCache, (options.now ? options.now() : new Date()).getTime(), 36 * 60 * 60 * 1000);
    if (trimmed) log('log', `[mem] Dropped ${trimmed} old booking-cache entries from the saved board.`);
    return { ...emptyState(), ...parsed, events: Array.isArray(parsed.events) ? parsed.events : [], legs: Array.isArray(parsed.legs) ? parsed.legs : [] };
  }

  function save(next, gen = activeGen, force = true) {
    if (gen !== activeGen) return;
    state = next;
    if (!force && Date.now() - lastDiskWrite < diskGapMs) return;
    if (!boardHasCodes(next)) return;
    try {
      mkdirSync(dir, { recursive: true });
      // Written piece by piece (no 100 MB string plus a 100 MB buffer), and the backup is a file copy.
      const info = writeJsonFile(file, next);
      copyFileAtomic(file, `${file}.bak`);
      lastDiskWrite = Date.now();
      if (lastDiskWrite - sizeLoggedAt >= 3_600_000) {
        sizeLoggedAt = lastDiskWrite;
        log('log', `[mem] engine-state.json ${sizeLine(info, 5)}.`);
      }
      diskOk = true;
      diskError = '';
      diskLogged = false;
    } catch (error) {
      diskOk = false;
      diskError = error instanceof Error ? error.message : 'disk write failed';
      if (!diskLogged) {
        diskLogged = true;
        log('error', `Could not store the booked board on the data disk: ${diskError}`);
      }
    }
  }

  function noteSnapshot(mode, error, message, level = 'log') {
    snapshotMode = mode;
    snapshotError = error || '';
    if (snapshotLogged === `${mode}:${error || ''}`) return;
    snapshotLogged = `${mode}:${error || ''}`;
    if (message) log(level, message);
  }

  function queueSnapshot(next, now) {
    const publish = options.publishSnapshot || publishEngineSnapshot;
    const custom = Boolean(options.publishSnapshot);
    if (!custom && !snapshotKey()) {
      noteSnapshot('no-token', 'no snapshot token', 'Booked board is on the data disk. No snapshot token, so the GitHub copy is skipped.');
      return;
    }
    pendingSnapshot = restartSnapshot(publicState(next, now, { catalogue: next.events, histories: lastHistories }), now);
    if (snapshotBusy) return;
    snapshotBusy = true;
    publishChain = publishChain.then(async () => {
      while (pendingSnapshot) {
        const body = pendingSnapshot;
        pendingSnapshot = null;
        try {
          const result = await publish(body);
          if (!result || result.ok === false) {
            const error = result?.error || 'refused';
            noteSnapshot('failed', error, `Could not store the booked board: ${error}`, 'error');
          } else {
            snapshotLogged = '';
            snapshotMode = 'published';
            snapshotError = '';
            log('log', 'Stored the booked board for the next restart.');
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : 'snapshot failed';
          noteSnapshot('failed', message, `Could not store the booked board: ${message}`, 'error');
        }
      }
      snapshotBusy = false;
    });
  }

  function remember(next, now = new Date(), gen = activeGen, { publish = false, force = false } = {}) {
    save(next, gen, force);
    if (gen !== activeGen || !publish || !boardHasCodes(next)) return;
    queueSnapshot(next, now);
  }

  async function fetchFeed() {
    if (options.loadEvents) return options.loadEvents();
    const fetchImpl = options.fetchImpl || fetch;
    const retryMs = options.retryMs ?? 2000;
    let last = new Error('Fixture feed failed');
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const response = await fetchImpl(FEED, { signal: AbortSignal.timeout(25_000) });
        if (!response.ok) throw new Error(`Betspapa fixtures returned ${response.status}`);
        const body = await response.json();
        if (!Array.isArray(body?.events)) {
          log('error', `Fixture schema changed: ${shapeSample(body)}`);
          throw new Error('Fixture feed schema changed');
        }
        return body.events;
      } catch (error) {
        last = error instanceof Error ? error : new Error(String(error));
        log('error', `Fixture attempt ${attempt} failed: ${last.message}`);
        if (attempt < 3) await pause(retryMs * attempt);
      }
    }
    throw last;
  }

  function snapshotBoard(board) {
    if (!options.beforeBoard) return;
    try {
      options.beforeBoard(board);
    } catch (error) {
      log('error', `Board watch failed: ${error instanceof Error ? error.message : error}`);
    }
  }

  async function cycle() {
    const gen = activeGen;
    const issues = [];
    const now = options.now ? options.now() : new Date();
    snapshotBoard(state);
    let events = state.events;
    try {
      const feed = Promise.resolve().then(() => fetchFeed());
      feed.catch(() => {});
      events = await withTimeout(feed, feedTimeoutMs, 'Fixture feed timed out');
      state = { ...state, events, feedAt: new Date().toISOString(), feedError: null };
      log('log', `Fixture feed ok (${events.length} events).`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Fixture feed failed';
      issues.push(`Fixture feed failed: ${message}`);
      state = { ...state, feedError: message };
      log('error', `Fixture feed failed: ${message}. Keeping ${events.length} cached events.`);
    }

    if (options.loadExtraPrices) {
      try {
        events = mergePrices(events, await options.loadExtraPrices());
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Corner prices failed';
        issues.push(`Corner and card prices failed: ${message}`);
        log('error', message);
      }
    }

    const ids = teamIds(events, now);
    let loaded;
    try {
      loaded = options.loadHistories
        ? { histories: await options.loadHistories(events), teamErrors: 0, statsMissing: 0, statsDeferred: 0, teams: 0 }
        : await loadHistories(ids, { cache: historyCache, log, now: now.getTime() });
      if (loaded?.histories) lastHistories = loaded.histories;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Team history failed';
      issues.push(`Team history failed: ${message}. Keeping the previous slips.`);
      log('error', message);
      const kept = projectBoard({ ...state, events, updatedAt: new Date().toISOString(), issues: [...issues, ...(state.issues || [])].slice(0, 40) }, now);
      save(kept, gen);
      return publicState(kept, now, { catalogue: events, histories: lastHistories });
    }
    if (!options.loadHistories && loaded.teams > 0 && loaded.teamErrors === loaded.teams) {
      issues.push('Team history failed for every side. Keeping the previous slips.');
      log('error', issues[issues.length - 1]);
      const kept = projectBoard({ ...state, events, updatedAt: new Date().toISOString(), issues: [...issues, ...(state.issues || [])].slice(0, 40) }, now);
      save(kept, gen);
      return publicState(kept, now, { catalogue: events, histories: lastHistories });
    }

    const settledFile = join(dir, 'research-settled.json');
    const settledRows = loadSettled(settledFile);
    let positioned = events;
    if (!options.loadHistories) {
      try {
        positioned = await attachTableSides(events, options.fetchImpl || fetch);
      } catch (error) {
        issues.push(`League table failed: ${error instanceof Error ? error.message : 'table failed'}. Side lines were left off.`);
        log('error', issues[issues.length - 1]);
      }
    }
    const board = buildOccurrenceBoard(positioned, loaded.histories, now, { settled: settledRows });
    if (loaded.statsMissing) board.notes.push(`No corner or card count for ${loaded.statsMissing} recent matches, so those lines were skipped where the sample fell under 8.`);
    if (loaded.statsDeferred) board.notes.push(`Corner and card counts for ${loaded.statsDeferred} recent matches wait for the next cycle.`);
    const fresh = board.legs.map((leg) => {
      const previous = (state.legs || []).find((item) => item.eventId === leg.eventId && item.market === leg.market);
      return previous ? { ...leg, status: previous.status || 'open', homeScore: previous.homeScore ?? null, awayScore: previous.awayScore ?? null, finished: Boolean(previous.finished) } : leg;
    });
    const settled = repairSettlement(fresh);
    if (settled.changed) {
      issues.push(...settled.issues);
      for (const issue of settled.issues) log('error', `Settlement repair: ${issue}`);
    }
    try {
      saveSettled(settledFile, rememberSettled(settledRows, settled.legs));
    } catch (error) {
      log('error', `Could not store league results: ${error instanceof Error ? error.message : error}`);
    }

    const booked = bookableLegs(settled.legs, now);
    const gated = standingPublishLegs(booked, {
      catalogue: positioned,
      histories: loaded.histories,
      now: now.getTime(),
      requireForm: true,
    });
    const legs = gated.legs;
    if (gated.standingDropped.length || gated.formDropped.length) {
      issues.push(`${gated.standingDropped.length + gated.formDropped.length} published lines were left off because they fail the same standing rule the desks use.`);
    }
    const chosen = masterPick(legs);
    const master = { id: 'master', name: '80%+ Master Slip', label: '80%+ Master Slip', legs: chosen };
    const trends = trendGroups(legs).map((trend) => ({ ...trend, name: trend.label })).filter((trend) => (trend.legs || []).length);
    const tiers = tierSlips(legs).filter((slip) => (slip.legs || []).length);
    issues.push(`80%+ occurrence: ${legs.length} picks across ${trends.length} markets, ${chosen.length} on the master slip.`);
    issues.push(...board.notes);
    if (!legs.length) {
      issues.push('No open picks. Finished matches are not shown.');
      log('log', 'No open 80%+ legs to book.');
    } else log('log', issues.find((line) => line.startsWith('80%+ occurrence')) || '');
    const before = state;
    const beforeOpen = [before.master, ...(before.trends || []), ...(before.tiers || [])].some((slip) =>
      (slip?.legs || []).some((leg) => Date.parse(leg.kickoff || '') > now.getTime()),
    );
    const preview = projectBoard({
      ...state,
      updatedAt: new Date().toISOString(),
      feedAt: state.feedAt,
      events,
      legs: settled.legs,
      master,
      trends,
      tiers,
      occurrenceByEvent: board.byEvent,
      researchDrops: (board.researchDrops || []).slice(0, 40),
      settlement: settled.status,
      cycleNotes: issues,
      issues: issues.slice(0, 40),
    }, now);
    if ((legs.length || !beforeOpen) && !boardHasCodes(before)) save(preview, gen);
    const request = legs.length ? options.request || (await import('./curl-request.mjs')).requestJson : null;
    const bookNow = () => (options.now ? options.now() : new Date()).getTime();
    const priorCache = state.slipCache && Object.keys(state.slipCache).length ? state.slipCache : {};
    const headlines = tiers.filter((slip) => !slip.market);
    const markets = tiers.filter((slip) => slip.market);
    const queue = [...headlines, ...markets, ...trends, master];
    const payload = queue.flatMap((slip) => bookingGroups(slip, bookableLegs(slip.legs, now)).flat());
    let booking = { results: queue.map((slip) => ({ ...slip, books: {}, bookedAt: null })), cache: priorCache, issues: [] };
    try {
      assertBookingRanges(payload);
      if (request) {
        booking = await bookSlips({
          slips: queue,
          cache: priorCache,
          book: (slipLegs, desks) => bookAll(slipLegs, request, undefined, desks, { catalogue: positioned, histories: loaded?.histories || loaded, now: bookNow() }),
          now: bookNow,
          gapMs: 0,
          concurrency: options.slipConcurrency ?? SLIP_CONCURRENCY,
          pause,
          log,
      onProgress: (progress) => {
        const booked = new Map(progress.results.map((slip) => [slip.id, slip]));
        const key = booked.get('master')?.key || progress.results[0]?.key;
        const clock = options.now ? options.now() : new Date();
        const viewOf = (slip) => {
          const done = booked.get(slip.id);
          return done ? slipView(done, key, clock) : slip;
        };
        const partial = {
          ...state,
          updatedAt: new Date().toISOString(),
          feedAt: state.feedAt,
          events,
          slipKey: key,
          legs: settled.legs,
          books: inspectBooks(booked.get('master')?.books).books,
          master: master ? viewOf(master) : null,
          trends: trends.map(viewOf),
          tiers: tiers.map(viewOf),
          slipCache: progress.cache,
          occurrenceByEvent: board.byEvent,
      researchDrops: (board.researchDrops || []).slice(0, 40),
          settlement: settled.status,
          cycleNotes: [...issues, ...progress.issues],
          issues: [...issues, ...progress.issues].slice(0, 40),
        };
        const nextBoard = projectBoard(holdMasterCodes(before, partial, clock), clock);
        if (boardHasCodes(nextBoard)) remember(nextBoard, clock, gen);
      },
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Range check blocked booking.';
      issues.push(message);
      log('error', message);
    }
    issues.push(...booking.issues);
    const bookedById = new Map(booking.results.filter(Boolean).map((slip) => [slip.id, slip]));
    const masterResult = bookedById.get('master');
    const key = masterResult?.key;
    const clock = options.now ? options.now() : new Date();
    const books = inspectBooks(masterResult?.books).books;
    const masterView = masterResult ? slipView(masterResult, key, clock) : null;
    const trendViews = trends.map((trend) => slipView(bookedById.get(trend.id) || trend, key, clock));
    const tierViews = tiers.map((trend) => slipView(bookedById.get(trend.id) || trend, key, clock));

    const next = {
      ...state,
      updatedAt: new Date().toISOString(),
      feedAt: state.feedAt,
      events,
      slipKey: key,
      legs: settled.legs,
      books,
      master: masterView,
      trends: trendViews,
      tiers: tierViews,
      slipCache: booking.cache,
      occurrenceByEvent: board.byEvent,
      researchDrops: (board.researchDrops || []).slice(0, 40),
      settlement: settled.status,
      cycleNotes: issues,
      issues: issues.slice(0, 40),
    };
    const publishedAt = options.now ? options.now() : new Date();
    const publishing = holdMasterCodes(before, next, publishedAt);
    const keptSource = preserveBoard(before, publishing, publishedAt);
    const cleaned = filterStandingBoard(keptSource, {
      catalogue: positioned,
      histories: lastHistories,
      now: publishedAt,
    });
    snapshotBoard(cleaned);
    const kept = projectBoard(cleaned, publishedAt);
    if (gen !== activeGen) return publicState(state, now, { catalogue: state.events, histories: lastHistories });
    remember(kept, now, gen, { publish: true, force: true });
    return publicState(kept, now, { catalogue: kept.events || positioned, histories: lastHistories });
  }

  function hung() {
    return Boolean(running) && cycleStartedAt && Date.now() - cycleStartedAt > hangMs;
  }

  function run() {
    if (hung()) {
      activeGen += 1;
      running = null;
      cycleStartedAt = null;
      try {
        (options.abandonFeed || abandonUpcomingLoads)();
      } catch (error) {
        log('error', `Could not abandon the shared fixture load: ${error instanceof Error ? error.message : error}`);
      }
      log('error', 'The booking cycle hung past two intervals. Starting another.');
    }
    if (!running) {
      const gen = activeGen;
      cycleStartedAt = Date.now();
      running = cycle()
        .finally(() => {
          if (gen === activeGen) {
            running = null;
            cycleStartedAt = null;
          }
        })
        .then(async (result) => {
          if (options.onCycle) {
            try {
              await options.onCycle(result);
            } catch (error) {
              log('error', `Cycle watch failed: ${error instanceof Error ? error.message : error}`);
            }
          }
          return result;
        });
    }
    return running;
  }

  function viewed(now = options.now ? options.now() : new Date()) {
    if (running && servedView && Date.now() - servedAt < 15_000) return servedView;
    const view = publicState(state, now, { catalogue: state.events, histories: lastHistories });
    const shown = running && published && boardHasCodes(published) && !boardHasCodes(view) ? published : view;
    if (boardHasCodes(view)) published = view;
    servedView = shown;
    servedAt = Date.now();
    return shown;
  }

  return {
    getState: () => viewed(),
    getRaw: () => state,
    getPersistence: () => ({ disk: diskOk, snapshot: snapshotMode, error: snapshotError || diskError }),
    needsRepair: () => boardDirty(state, options.now ? options.now() : new Date()),
    getEvents: () => state.events,
    getOccurrence: () => state.occurrenceByEvent || {},
    getSchedule: () => ({ intervalMs: INTERVAL_MS, nextRunAt, running: Boolean(running), startedAt: cycleStartedAt, hangMs }),
    restartIfHung() {
      if (!hung()) return false;
      void run();
      return true;
    },
    run,
    stop() {
      clearTimeout(kick);
      clearInterval(timer);
      kick = null;
      timer = null;
    },
    async restore() {
      if (boardHasCodes(state)) return false;
      const loadSnapshot = options.loadSnapshot || loadEngineSnapshot;
      const remote = await loadSnapshot();
      if (!remote || !boardHasCodes(remote)) return false;
      const open = [remote.master, ...(remote.trends || []), ...(remote.tiers || [])]
        .filter(Boolean)
        .some((slip) => (slip.legs || []).some((leg) => Date.parse(leg.kickoff || '') > (options.now ? options.now() : new Date()).getTime()));
      if (!open) {
        log('log', 'Skipped a finished board. Finished matches are not shown.');
        return false;
      }
      state = {
        ...emptyState(),
        ...remote,
        events: Array.isArray(remote.events) ? remote.events : [],
        legs: Array.isArray(remote.legs) ? remote.legs : remote.master?.legs || [],
        books: remote.books || remote.master?.books || {},
        master: remote.master || null,
        trends: Array.isArray(remote.trends) ? remote.trends : [],
        tiers: Array.isArray(remote.tiers) ? remote.tiers : [],
      };
      save(state);
      log('log', 'Restored the last booked board.');
      return true;
    },
    start() {
      if (timer) return;
      nextRunAt = Date.now() + 20_000;
      void this.restore().finally(() => {
        void run();
      });
      timer = setInterval(() => {
        nextRunAt = Date.now() + INTERVAL_MS;
        void run();
      }, INTERVAL_MS);
      timer.unref?.();
    },
  };
}

// In production the engine reads the catalogue directly instead of calling its own public URL.
const boardListeners = [];

export function onEngineBoard(fn) {
  boardListeners.push(fn);
  return () => {
    const index = boardListeners.indexOf(fn);
    if (index >= 0) boardListeners.splice(index, 1);
  };
}

function notifyEngineBoard(state) {
  for (const fn of boardListeners) {
    try {
      fn(state);
    } catch (error) {
      console.error(`[engine] Board watch failed: ${error instanceof Error ? error.message : error}`);
    }
  }
}

const engine = createEngine({
  loadEvents: () => loadUpcomingEvents({ force: true }),
  loadExtraPrices: () => loadExtraPrices(),
  onCycle: (result) => notifyEngineCycle(result),
  beforeBoard: (state) => notifyEngineBoard(state),
});

async function notifyEngineCycle(result) {
  for (const fn of cycleListeners) {
    try {
      await fn(result);
    } catch (error) {
      console.error(`[engine] Cycle watch failed: ${error instanceof Error ? error.message : error}`);
    }
  }
  return result;
}

export function startEngine() {
  engine.start();
}

const cycleListeners = [];

export function onEngineCycle(fn) {
  cycleListeners.push(fn);
  return () => {
    const index = cycleListeners.indexOf(fn);
    if (index >= 0) cycleListeners.splice(index, 1);
  };
}

export function getEngineState() {
  return engine.getState();
}

export function enginePersistence() {
  return engine.getPersistence();
}

export function getEngineRaw() {
  return engine.getRaw();
}

export function engineNeedsRepair() {
  return engine.needsRepair();
}

export function getEngineSchedule() {
  return engine.getSchedule();
}

export function getCachedEvents() {
  return engine.getEvents();
}

export function getEventOccurrence() {
  return engine.getOccurrence();
}

export function runEngineCycle() {
  return engine.run();
}

export function restartEngineIfHung() {
  return engine.restartIfHung();
}

export function restoreEngine() {
  return engine.restore();
}

export { INTERVAL_MS };
