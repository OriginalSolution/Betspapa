/**
 * Past matchdays for the Today date strip. The upcoming catalogue drops a
 * fixture once it kicks off, so /api/fixtures used to return nothing for
 * earlier days. This module keeps a per-day archive of fixtures we have
 * already seen, fills scores from stored results, and falls back to the
 * Sportradar day list when a past day was never archived.
 */
import { mkdirSync, readdirSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { safeWriteFile } from './safeWrite.mjs';

const GISMO = 'https://stats.fn.sportradar.com/common/en/Etc:UTC/gismo';
const SOCCER = 1;
const FINAL = new Set([100, 110, 120]);
const POSTPONED = new Set([60, 61, 70, 90, 91, 95]);
const HALFTIME = new Set([31, 33]);
const ABOUT_TO_START = new Set([0, 22]);
export const ARCHIVE_DAYS = 30;
const FEED_TTL_MS = 10 * 60_000;

export function accraDay(now = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Accra', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
}

export function dayKey(iso) {
  const time = Date.parse(iso || '');
  return Number.isFinite(time) ? accraDay(time) : '';
}

export function dayOffsetFor(date, now = Date.now()) {
  const today = Date.parse(`${accraDay(now)}T00:00:00.000Z`);
  const target = Date.parse(`${date}T00:00:00.000Z`);
  if (!Number.isFinite(today) || !Number.isFinite(target)) return null;
  return Math.round((target - today) / 86_400_000);
}

export function todayStartMs(now = Date.now()) {
  return Date.parse(`${accraDay(now)}T00:00:00.000Z`);
}

/** True when the requested window ends before the Accra start of today. */
export function isPastRange(fromMs, toMs, now = Date.now()) {
  return Number.isFinite(toMs) && toMs < todayStartMs(now);
}

export function datesInRange(fromMs, toMs) {
  const days = [];
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs < fromMs) return days;
  const start = accraDay(fromMs);
  const end = accraDay(toMs);
  for (let time = Date.parse(`${start}T12:00:00.000Z`); accraDay(time) <= end; time += 86_400_000) {
    days.push(accraDay(time));
    if (days.length > 16) break;
  }
  return days;
}

export function gismoUrl(offset) {
  return `${GISMO}/event_fullfeed/${offset}`;
}

function pair(node) {
  const home = Number(node?.home);
  const away = Number(node?.away);
  if (!Number.isInteger(home) || !Number.isInteger(away) || home < 0 || away < 0 || home > 40) return null;
  return { home, away };
}

export function statusFromGismo(match) {
  const id = Number(match?.status?._id);
  const name = String(match?.status?.name || match?.status?.shortName || '');
  if (match?.postponed === true || match?.cancelled === true || match?.canceled === true || match?.walkover === true) return 'postponed';
  if (FINAL.has(id) || /^(ended|aet|ap|finished)$/i.test(name)) return 'finished';
  if (POSTPONED.has(id) || /postpon|cancel|abandon|walkover/i.test(name)) return 'postponed';
  if (HALFTIME.has(id) || /half[\s-]?time|^ht$/i.test(name)) return 'halftime';
  if (ABOUT_TO_START.has(id) || /not started|^ns$/i.test(name)) return 'scheduled';
  if (Number.isFinite(id) && id > 0) return 'live';
  if (/half|live|penalty|extra|started/i.test(name)) return 'live';
  return 'scheduled';
}

function teamName(team) {
  return String(team?.mediumname || team?.name || '').trim();
}

function teamId(team) {
  const uid = team?.uid ?? team?._id;
  return Number.isFinite(Number(uid)) ? `sr:competitor:${Number(uid)}` : null;
}

function kickoffIso(match) {
  const uts = Number(match?._dt?.uts);
  if (Number.isFinite(uts) && uts > 0) return new Date(uts * 1000).toISOString();
  return '';
}

export function mapGismoMatch(match, tournament, country) {
  if (!match || match.removed === true) return null;
  const id = match._id;
  const home = teamName(match.teams?.home);
  const away = teamName(match.teams?.away);
  const kickoff = kickoffIso(match);
  if (!id || !home || !away || !kickoff) return null;
  const status = statusFromGismo(match);
  const ft = status === 'finished' ? pair(match.periods?.ft) || pair(match.result) : pair(match.result);
  const ht = pair(match.periods?.p1);
  const live = status === 'live' || status === 'halftime';
  const scores = ft || (live ? pair(match.result) : null);
  return {
    eventId: `sr:match:${id}`,
    home,
    away,
    homeId: teamId(match.teams?.home),
    awayId: teamId(match.teams?.away),
    kickoff,
    tournament: tournament || 'Fixture',
    country: country || '',
    odds: null,
    status,
    homeScore: scores ? scores.home : null,
    awayScore: scores ? scores.away : null,
    htHome: ht ? ht.home : null,
    htAway: ht ? ht.away : null,
    source: 'gismo',
  };
}

/** Soccer rows from a gismo event_fullfeed payload, optionally clipped to a kick-off window. */
export function parseFullfeed(payload, { fromMs = -Infinity, toMs = Infinity } = {}) {
  const sports = Array.isArray(payload?.doc?.[0]?.data) ? payload.doc[0].data : [];
  const soccer = sports.find((sport) => Number(sport?._sid) === SOCCER || Number(sport?._id) === SOCCER);
  const events = [];
  for (const category of soccer?.realcategories || []) {
    const country = String(category?.name || '');
    for (const tournament of category?.tournaments || []) {
      const name = String(tournament?.name || 'Fixture');
      for (const match of tournament?.matches || []) {
        const event = mapGismoMatch(match, name, country);
        if (!event) continue;
        const kick = Date.parse(event.kickoff);
        if (!Number.isFinite(kick) || kick < fromMs || kick > toMs) continue;
        events.push(event);
      }
    }
  }
  return events.sort((a, b) => a.kickoff.localeCompare(b.kickoff) || a.eventId.localeCompare(b.eventId));
}

function parseScoreText(value) {
  const text = String(value || '').trim();
  const found = text.match(/^(\d+)\s*[-:]\s*(\d+)$/);
  if (!found) return null;
  return { home: Number(found[1]), away: Number(found[2]) };
}

function pickStatus(pick) {
  if (pick?.status === 'void' && /postpon|cancel|abandon|walkover/i.test(String(pick.note || ''))) return 'postponed';
  if (pick?.ft || pick?.status === 'won' || pick?.status === 'lost' || pick?.status === 'void') return 'finished';
  return 'scheduled';
}

/** One fixture row from a results-record pick, used when no day list is stored. */
export function eventFromPick(pick) {
  if (!pick?.eventId || !pick.home || !pick.away || !pick.kickoff) return null;
  const ft = parseScoreText(pick.ft);
  const ht = parseScoreText(pick.ht);
  const status = pickStatus(pick);
  return {
    eventId: String(pick.eventId),
    home: String(pick.home),
    away: String(pick.away),
    homeId: pick.homeId || null,
    awayId: pick.awayId || null,
    homeCrest: pick.homeCrest || undefined,
    awayCrest: pick.awayCrest || undefined,
    kickoff: new Date(Date.parse(pick.kickoff)).toISOString(),
    tournament: pick.tournament && pick.tournament !== 'Banker' ? String(pick.tournament) : String(pick.tournament || 'Fixture'),
    country: pick.country || '',
    odds: null,
    status,
    homeScore: ft ? ft.home : null,
    awayScore: ft ? ft.away : null,
    htHome: ht ? ht.home : null,
    htAway: ht ? ht.away : null,
    source: 'results',
    picks: [pickRow(pick)].filter(Boolean),
  };
}

function pickRow(pick) {
  if (!pick?.market) return null;
  return {
    market: String(pick.market),
    status: pick.status || 'open',
    odds: Number(pick.odds) || 0,
    rate: Number.isFinite(Number(pick.rate)) ? Number(pick.rate) : null,
    sample: pick.sample || null,
  };
}

export function eventsFromPicks(picks) {
  const byId = new Map();
  for (const pick of picks || []) {
    const event = eventFromPick(pick);
    if (!event) continue;
    const prior = byId.get(event.eventId);
    if (!prior) {
      byId.set(event.eventId, event);
      continue;
    }
    byId.set(event.eventId, mergeFixtureEvents(prior, event));
  }
  return [...byId.values()].sort((a, b) => a.kickoff.localeCompare(b.kickoff) || a.eventId.localeCompare(b.eventId));
}

function betterStatus(a, b) {
  const rank = { postponed: 1, scheduled: 2, live: 3, halftime: 3, finished: 4 };
  return (rank[b] || 0) >= (rank[a] || 0) ? b : a;
}

function fill(value, fallback) {
  return value == null || value === '' ? fallback : value;
}

/** Combine two rows for the same event. Scores and status win over a blank scheduled row. Odds and names from the catalogue are kept. */
export function mergeFixtureEvents(base, extra) {
  if (!base) return extra || null;
  if (!extra) return base;
  const picks = [...(base.picks || []), ...(extra.picks || [])];
  const seen = new Set();
  const unique = [];
  for (const pick of picks) {
    const key = `${pick.market}|${pick.status}|${pick.odds}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(pick);
  }
  const status = betterStatus(base.status || 'scheduled', extra.status || 'scheduled');
  const preferExtraScores = (extra.homeScore != null && extra.awayScore != null) && (base.homeScore == null || extra.status === 'finished' || extra.status === 'live' || extra.status === 'halftime');
  return {
    eventId: base.eventId || extra.eventId,
    home: fill(base.home, extra.home),
    away: fill(base.away, extra.away),
    homeId: fill(base.homeId, extra.homeId),
    awayId: fill(base.awayId, extra.awayId),
    homeCrest: fill(base.homeCrest, extra.homeCrest),
    awayCrest: fill(base.awayCrest, extra.awayCrest),
    kickoff: base.kickoff || extra.kickoff,
    tournament: base.tournament && base.tournament !== 'Banker' ? base.tournament : fill(extra.tournament, base.tournament),
    country: fill(base.country, extra.country),
    odds: base.odds && Object.keys(base.odds).length ? base.odds : extra.odds || base.odds || null,
    status,
    homeScore: preferExtraScores ? extra.homeScore : fill(base.homeScore, extra.homeScore),
    awayScore: preferExtraScores ? extra.awayScore : fill(base.awayScore, extra.awayScore),
    htHome: fill(base.htHome, extra.htHome),
    htAway: fill(base.htAway, extra.htAway),
    source: base.source === 'sporty' || extra.source === 'sporty' ? 'sporty' : extra.source || base.source || 'gismo',
    picks: unique.length ? unique : undefined,
  };
}

export function mergeLists(lists) {
  const byId = new Map();
  for (const list of lists) {
    for (const event of list || []) {
      if (!event?.eventId) continue;
      const prior = byId.get(event.eventId);
      byId.set(event.eventId, prior ? mergeFixtureEvents(prior, event) : { ...event, status: event.status || 'scheduled' });
    }
  }
  return [...byId.values()].sort((a, b) => a.kickoff.localeCompare(b.kickoff) || a.eventId.localeCompare(b.eventId));
}

export function inKickRange(event, fromMs, toMs) {
  const kick = Date.parse(event?.kickoff || '');
  return Number.isFinite(kick) && kick >= fromMs && kick <= toMs;
}

export function isSettledEvent(event) {
  return event?.status === 'finished' || event?.status === 'postponed';
}

export function dayIsSettled(events, date, now = Date.now()) {
  if (date >= accraDay(now)) return false;
  return (events || []).length > 0 && (events || []).every(isSettledEvent);
}

function catalogueEvent(event) {
  if (!event?.eventId || !event.home || !event.away || !event.kickoff) return null;
  return {
    eventId: String(event.eventId),
    home: String(event.home),
    away: String(event.away),
    homeId: event.homeId || null,
    awayId: event.awayId || null,
    homeCrest: event.homeCrest || undefined,
    awayCrest: event.awayCrest || undefined,
    kickoff: new Date(Date.parse(event.kickoff)).toISOString(),
    tournament: event.tournament || 'Fixture',
    country: event.country || '',
    odds: event.odds && typeof event.odds === 'object' ? event.odds : null,
    status: event.status || 'scheduled',
    homeScore: Number.isInteger(event.homeScore) ? event.homeScore : null,
    awayScore: Number.isInteger(event.awayScore) ? event.awayScore : null,
    htHome: Number.isInteger(event.htHome) ? event.htHome : null,
    htAway: Number.isInteger(event.htAway) ? event.htAway : null,
    source: event.source || 'sporty',
    picks: Array.isArray(event.picks) ? event.picks : undefined,
  };
}

export function createPastFixtures({ dir, fetchImpl = fetch, now = () => Date.now(), log = console } = {}) {
  const folder = dir ? join(dir, 'fixtures-days') : '';
  const memory = new Map();
  const feedCache = new Map();

  function pathFor(date) {
    return folder ? join(folder, `${date}.json`) : '';
  }

  function loadDay(date) {
    if (memory.has(date)) return memory.get(date);
    const file = pathFor(date);
    if (!file) return null;
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8'));
      if (saved?.date === date && Array.isArray(saved.events)) {
        memory.set(date, saved);
        return saved;
      }
    } catch {
      /* no archive yet */
    }
    return null;
  }

  function saveDay(date, events, clock = now()) {
    const row = {
      date,
      savedAt: new Date(clock).toISOString(),
      settled: dayIsSettled(events, date, clock),
      events,
    };
    memory.set(date, row);
    if (!folder) return row;
    try {
      mkdirSync(folder, { recursive: true });
      const file = pathFor(date);
      safeWriteFile(file, JSON.stringify(row));
    } catch (error) {
      log.error?.(`[fixtures] Could not keep the ${date} archive: ${error instanceof Error ? error.message : error}`);
    }
    return row;
  }

  function prune(clock = now()) {
    const keepFrom = accraDay(clock - ARCHIVE_DAYS * 86_400_000);
    for (const date of [...memory.keys()]) {
      if (date < keepFrom) memory.delete(date);
    }
    if (!folder) return;
    try {
      for (const name of readdirSync(folder)) {
        if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(name)) continue;
        if (name.slice(0, 10) < keepFrom) {
          try {
            unlinkSync(join(folder, name));
          } catch {
            /* leftover file */
          }
        }
      }
    } catch {
      /* folder may not exist yet */
    }
  }

  function rememberEvents(events, clock = now()) {
    const groups = new Map();
    for (const raw of events || []) {
      const event = catalogueEvent(raw);
      if (!event) continue;
      const date = dayKey(event.kickoff);
      if (!date) continue;
      const list = groups.get(date) || [];
      list.push(event);
      groups.set(date, list);
    }
    const dates = [];
    for (const [date, list] of groups) {
      const prior = loadDay(date)?.events || [];
      const merged = mergeLists([prior, list]);
      saveDay(date, merged, clock);
      dates.push(date);
    }
    prune(clock);
    return dates;
  }

  function archivedInRange(fromMs, toMs) {
    const events = [];
    for (const date of datesInRange(fromMs, toMs)) {
      for (const event of loadDay(date)?.events || []) {
        if (inKickRange(event, fromMs, toMs)) events.push(event);
      }
    }
    return mergeLists([events]);
  }

  async function loadOffset(offset, clock = now()) {
    if (!Number.isInteger(offset)) return [];
    for (const [old, row] of feedCache) {
      if (!row || clock - row.at >= FEED_TTL_MS * 6) feedCache.delete(old);
    }
    const hit = feedCache.get(offset);
    if (hit && clock - hit.at < FEED_TTL_MS) return hit.events;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await fetchImpl(gismoUrl(offset), {
        headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' },
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`event_fullfeed ${offset} returned ${response.status}`);
      const events = parseFullfeed(await response.json());
      feedCache.set(offset, { at: clock, events });
      return events;
    } finally {
      clearTimeout(timer);
    }
  }

  async function loadProvider(fromMs, toMs, clock = now()) {
    const days = datesInRange(fromMs, toMs);
    const offsets = new Set();
    for (const date of days) {
      const offset = dayOffsetFor(date, clock);
      if (offset == null) continue;
      offsets.add(offset);
      offsets.add(offset - 1);
      offsets.add(offset + 1);
    }
    // The day lists are independent, so fetch them together: a cold past day
    // used to wait for three provider calls in a row (6-8 s on the first tap).
    const settled = await Promise.all(
      [...offsets].sort((a, b) => a - b).map((offset) =>
        loadOffset(offset, clock).catch((error) => {
          log.error?.(`[fixtures] Past-day feed ${offset} failed: ${error instanceof Error ? error.message : error}`);
          return null;
        }),
      ),
    );
    const lists = settled.filter(Boolean);
    return mergeLists(lists).filter((event) => inKickRange(event, fromMs, toMs));
  }

  function attachResults(events, resultsView, days) {
    if (typeof resultsView !== 'function') return events;
    const picks = [];
    for (const date of days) {
      try {
        const view = resultsView(date);
        if (Array.isArray(view?.picks)) picks.push(...view.picks);
      } catch (error) {
        log.error?.(`[fixtures] Results for ${date} were not attached: ${error instanceof Error ? error.message : error}`);
      }
    }
    if (!picks.length) return events;
    return mergeLists([events, eventsFromPicks(picks)]);
  }

  async function fixturesForRange({ fromMs, toMs, known = [], resultsView, clock = now() } = {}) {
    const days = datesInRange(fromMs, toMs);
    const archived = archivedInRange(fromMs, toMs);
    const knownInRange = (known || []).map(catalogueEvent).filter((event) => event && inKickRange(event, fromMs, toMs));
    let provider = [];
    const haveSettledArchive = days.length > 0 && days.every((date) => {
      const row = loadDay(date);
      return row?.settled && (row.events || []).length > 0;
    });
    if (!haveSettledArchive) {
      try {
        provider = await loadProvider(fromMs, toMs, clock);
      } catch (error) {
        log.error?.(`[fixtures] Past-day provider failed: ${error instanceof Error ? error.message : error}`);
      }
    }
    let events = mergeLists([archived, knownInRange, provider]);
    events = attachResults(events, resultsView, days);
    if (days.length === 1) saveDay(days[0], events, clock);
    return events;
  }

  /** Keep finished rows the catalogue has already dropped from today's board. */
  function mergeToday(current, fromMs, toMs) {
    const live = (current || []).map(catalogueEvent).filter((event) => event && inKickRange(event, fromMs, toMs));
    const archived = archivedInRange(fromMs, toMs).filter(isSettledEvent);
    return mergeLists([archived, live]);
  }

  return { rememberEvents, fixturesForRange, archivedInRange, mergeToday, loadDay, saveDay, prune };
}

export function fixturesCacheControl(fromMs, toMs, now = Date.now()) {
  return isPastRange(fromMs, toMs, now) ? 'public, max-age=3600' : 'public, max-age=60';
}
