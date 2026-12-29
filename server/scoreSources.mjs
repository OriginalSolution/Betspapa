/**
 * Full-time results from more than one public source, so settling cannot
 * silently stop when one source refuses the server (Sportradar match_info has
 * answered 403 to Render since 29 Nov 2026).
 *
 * Only the 90-minute score is used. Extra time and penalties are never added.
 * Sources, in order:
 *   1. Sportradar day feed (event_fullfeed): status + periods.ft, keyed by match id.
 *   2. Sportradar match_info, one match at a time, keyed by match id.
 *   3. Livescore day list (Tr1OR/Tr2OR = regular-time score), matched by team names and kick-off.
 *   4. ESPN scoreboard (only STATUS_FULL_TIME, which is a 90-minute result), matched the same way.
 *   5. SportyBet event detail (factsCenter/event), keyed by the same sr:match id, only when 1–4 have
 *      nothing 2.5 h after kick-off. The 90-minute score is the sum of the two half scores in
 *      `gameScore`; extra time is never added. Added 10 Dec 2026: Welsh and other small-league legs
 *      from 5–9 Dec stayed open because no other source lists them.
 * Two sources that disagree leave the match open and flag it. Each source has a
 * circuit breaker with backoff, so one failing source or match never starves the queue.
 */

import { fetchStatsJson } from './statsFetch.mjs';

const SR_DAY = (offset) => `https://stats.fn.sportradar.com/common/en/Etc:UTC/gismo/event_fullfeed/${offset}`;
const SR_INFO = (id) => `https://stats.fn.sportradar.com/common/en/Europe:Berlin/gismo/match_info/${id}`;
const LS_DAY = (ymd) => `https://prod-cdn-public-api.livescore.com/v1/api/app/date/soccer/${ymd}/0?locale=en&MD=1`;
const ESPN_DAY = (ymd) => `https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${ymd}&limit=1000`;

export const SOURCES = ['sportradar-day', 'sportradar-match', 'livescore', 'espn', 'sportybet'];
const SB_EVENT = (id) => `https://www.sportybet.com/api/gh/factsCenter/event?eventId=${encodeURIComponent(`sr:match:${id}`)}&productId=3`;
/** SportyBet lookups are a fallback: kept small per pass so the shared SportyBet rate limit is not touched. */
export const SPORTYBET_LOOKUPS = 40;
const SB_AFTER_MS = 150 * 60 * 1000;
const SB_RETRY_MS = 60 * 60 * 1000;
/** A throttled SportyBet read (bizCode 19411, or no event data) is not an answer: that match is asked again after 10 minutes. */
const SB_REFUSED_RETRY_MS = 10 * 60 * 1000;
const FINAL_IDS = new Set([100, 110, 120]);
const VOID_IDS = new Map([[60, 'Postponed'], [61, 'Postponed'], [70, 'Cancelled'], [90, 'Abandoned'], [91, 'Walkover'], [95, 'Walkover']]);
/** A match still "not started" this long after its kick-off was not played that day: void, as a bookmaker settles it. */
export const NOT_PLAYED_MS = 6 * 60 * 60 * 1000;
const DAY_TTL_MS = 4 * 60 * 1000;
const HEADERS = { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; Betspapa results)' };

/** Per-source breaker: after `threshold` straight failures the source rests, doubling up to `maxMs`. */
export function createBreaker({ threshold = 3, baseMs = 60_000, maxMs = 30 * 60_000, now = () => Date.now() } = {}) {
  const rows = new Map();
  const row = (name) => {
    if (!rows.has(name)) rows.set(name, { ok: 0, errors: 0, streak: 0, openUntil: 0, lastOkAt: '', lastErrorAt: '', lastError: '', recent: [] });
    return rows.get(name);
  };
  const push = (r, good) => {
    r.recent.push(good ? 1 : 0);
    if (r.recent.length > 50) r.recent.shift();
  };
  return {
    allowed(name) {
      return row(name).openUntil <= now();
    },
    success(name) {
      const r = row(name);
      r.ok += 1;
      r.streak = 0;
      r.openUntil = 0;
      r.lastOkAt = new Date(now()).toISOString();
      push(r, true);
    },
    failure(name, error) {
      const r = row(name);
      r.errors += 1;
      r.streak += 1;
      r.lastErrorAt = new Date(now()).toISOString();
      r.lastError = String(error instanceof Error ? error.message : error || 'error').slice(0, 160);
      push(r, false);
      if (r.streak >= threshold) r.openUntil = now() + Math.min(maxMs, baseMs * 2 ** (r.streak - threshold));
    },
    status() {
      const out = {};
      for (const name of SOURCES) {
        const r = row(name);
        const bad = r.recent.filter((v) => v === 0).length;
        out[name] = {
          ok: r.ok,
          errors: r.errors,
          errorRate: r.recent.length ? Math.round((bad / r.recent.length) * 100) / 100 : null,
          open: r.openUntil > now(),
          retryAt: r.openUntil > now() ? new Date(r.openUntil).toISOString() : '',
          lastOkAt: r.lastOkAt,
          lastErrorAt: r.lastErrorAt,
          lastError: r.lastError,
        };
      }
      return out;
    },
  };
}

function pair(node) {
  const home = Number(node?.home);
  const away = Number(node?.away);
  if (!Number.isInteger(home) || !Number.isInteger(away) || home < 0 || away < 0 || home > 40 || away > 40) return null;
  return { home, away };
}

function intPair(a, b) {
  if (a == null || b == null || a === '' || b === '') return null;
  return pair({ home: a, away: b });
}

/** One Sportradar match (from match_info or the day feed) to an outcome. periods.ft is the 90-minute score. */
export function sportradarOutcome(match, source, kickMs, clock) {
  if (!match) return null;
  const id = Number(match?.status?._id);
  const name = String(match?.status?.name || '');
  if (match.walkover === true) return { kind: 'void', reason: 'Walkover', source };
  if (match.canceled === true || match.cancelled === true) return { kind: 'void', reason: 'Cancelled', source };
  if (match.postponed === true) return { kind: 'void', reason: 'Postponed', source };
  if (FINAL_IDS.has(id)) {
    const ft = pair(match?.periods?.ft);
    if (!ft) return { kind: 'pending', source };
    return { kind: 'final', ft, ht: pair(match?.periods?.p1), source, extra: id !== 100 };
  }
  if (VOID_IDS.has(id)) return { kind: 'void', reason: VOID_IDS.get(id), source };
  if (/abandon/i.test(name)) return { kind: 'void', reason: 'Abandoned', source };
  if (/postpon/i.test(name)) return { kind: 'void', reason: 'Postponed', source };
  if (/cancel/i.test(name)) return { kind: 'void', reason: 'Cancelled', source };
  if ((id === 0 || /not started/i.test(name)) && Number.isFinite(kickMs) && clock - kickMs > NOT_PLAYED_MS) return { kind: 'void', reason: 'Not played', source };
  return { kind: 'pending', source };
}

/** Livescore event: Tr1OR/Tr2OR is the regular-time score; Eps FT, AET, AP are finished. */
export function livescoreOutcome(event, kickMs, clock) {
  const eps = String(event?.Eps || '');
  const source = 'livescore';
  if (/^postp/i.test(eps)) return { kind: 'void', reason: 'Postponed', source };
  if (/^aband/i.test(eps)) return { kind: 'void', reason: 'Abandoned', source };
  if (/^canc/i.test(eps)) return { kind: 'void', reason: 'Cancelled', source };
  if (/^(FT|AET|AP)$/i.test(eps)) {
    const ft = intPair(event.Tr1OR ?? event.Tr1, event.Tr2OR ?? event.Tr2);
    if (!ft) return { kind: 'pending', source };
    return { kind: 'final', ft, ht: intPair(event.Trh1, event.Trh2), source, extra: eps.toUpperCase() !== 'FT' };
  }
  if (/^NS$/i.test(eps) && Number.isFinite(kickMs) && clock - kickMs > NOT_PLAYED_MS) return { kind: 'void', reason: 'Not played', source };
  return { kind: 'pending', source };
}

/** ESPN only gives the final total, so only a plain full-time result is used (never AET or penalties). */
export function espnOutcome(row) {
  const source = 'espn';
  const name = String(row?.status || '');
  if (/POSTPONED/.test(name)) return { kind: 'void', reason: 'Postponed', source };
  if (/ABANDONED/.test(name)) return { kind: 'void', reason: 'Abandoned', source };
  if (/CANCELED|CANCELLED/.test(name)) return { kind: 'void', reason: 'Cancelled', source };
  if (name === 'STATUS_FULL_TIME' || name === 'STATUS_FINAL') {
    const ft = intPair(row.hs, row.as);
    return ft ? { kind: 'final', ft, ht: null, source } : { kind: 'pending', source };
  }
  return { kind: 'pending', source };
}

const STOP = new Set(['fc', 'cf', 'sc', 'ac', 'afc', 'cd', 'club', 'de', 'the', 'sk', 'fk', 'if', 'bk', 'ik', 'as', 'ud', 'sd', 'cs', 'ca', 'rc', 'ii', 'ks', 'nk', 'hnk', 'sv', 'tsv', 'vfb', 'vfl', 'fsv', 'sg', 'bsc', 'london', 'w', 'women', 'u19', 'u21', 'u23', 'reserves']);
function textPair(value) {
  const found = String(value ?? '').trim().match(/^(\d+)\s*[:\-]\s*(\d+)$/);
  return found ? pair({ home: Number(found[1]), away: Number(found[2]) }) : null;
}

/** SportyBet event detail -> verdict. Only the two halves count; AET/penalties never change the 90-minute score. */
export function sportybetOutcome(detail, kickMs, clock) {
  const source = 'sportybet';
  if (!detail || typeof detail !== 'object') return null;
  const status = String(detail.matchStatus || '').trim().toUpperCase();
  if (/^(PST|POSTPONED)$/.test(status)) return { kind: 'void', reason: 'Postponed', source };
  if (/^(CANCELLED|CANCELED)$/.test(status)) return { kind: 'void', reason: 'Cancelled', source };
  if (/^(ABD|ABANDONED|INTERRUPTED)$/.test(status)) return { kind: 'void', reason: 'Abandoned', source };
  const finished = ['ENDED', 'FT', 'FINISHED', 'AET', 'AP', 'CLOSED'].includes(status) || Number(detail.status) === 3 || Number(detail.status) === 4;
  if (!finished) return { kind: 'pending', source };
  const halves = Array.isArray(detail.gameScore) ? detail.gameScore.map(textPair).filter(Boolean) : [];
  if (halves.length >= 2) {
    const ft = { home: halves[0].home + halves[1].home, away: halves[0].away + halves[1].away };
    return { kind: 'final', ft, ht: halves[0], source, extra: halves.length > 2 || status === 'AET' || status === 'AP' };
  }
  if (status === 'AET' || status === 'AP') return { kind: 'pending', source };
  const ft = textPair(detail.setScore);
  return ft ? { kind: 'final', ft, ht: halves[0] || null, source, extra: false } : { kind: 'pending', source };
}

/**
 * The VPS live relay (relay/server.mjs, pm2 app betspapa-live-relay) reads SportyBet's event detail through the
 * WARP exit, not the VPS address that SportyBet rate-limits. Same rules as relayConfig in push.mjs: https anywhere,
 * plain http only to this machine. Off (null) when LIVE_RELAY_URL or LIVE_RELAY_KEY is missing.
 */
export function sportybetRelay(env = process.env) {
  const url = String(env?.LIVE_RELAY_URL || '').trim().replace(/\/+$/, '');
  const key = String(env?.LIVE_RELAY_KEY || '').trim();
  if (!url || !key || !/^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$))/.test(url)) return null;
  return { url, key };
}

/** SportyBet's event detail, or null when the body is a refusal (bizCode 19411 rate limit, local back-off, no data). */
export function sportybetEventData(body) {
  if (!body || typeof body !== 'object') return null;
  if (body.bizCode != null && Number(body.bizCode) !== 10000) return null;
  return body.data && typeof body.data === 'object' && !Array.isArray(body.data) ? body.data : null;
}

export function nameTokens(name) {
  const text = String(name || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ');
  const all = text.split(/\s+/).filter(Boolean);
  const kept = all.filter((token) => !STOP.has(token) && !/^\d+$/.test(token));
  return new Set(kept.length ? kept : all);
}

function overlap(a, b) {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const token of a) if (b.has(token)) n += 1;
  return n / Math.min(a.size, b.size);
}

/** Best name match within 3 hours of kick-off. Both teams must match well; a weak or tied match is no match. */
export function matchByNames(rows, { home, away, kickMs }) {
  const h = nameTokens(home);
  const a = nameTokens(away);
  let best = null;
  let bestScore = 0;
  let tie = false;
  for (const row of rows || []) {
    if (Number.isFinite(kickMs) && Number.isFinite(row.kickMs) && Math.abs(row.kickMs - kickMs) > 3 * 3600_000) continue;
    const sh = overlap(h, row.homeTokens || nameTokens(row.home));
    const sa = overlap(a, row.awayTokens || nameTokens(row.away));
    if (sh < 0.5 || sa < 0.5) continue;
    const score = sh + sa;
    if (score > bestScore + 1e-9) {
      best = row;
      bestScore = score;
      tie = false;
    } else if (Math.abs(score - bestScore) < 1e-9) tie = true;
  }
  return best && bestScore >= 1.5 && !tie ? best : null;
}

function ymd(ms) {
  return new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');
}

function lsKick(esd) {
  const s = String(esd || '');
  if (s.length < 12) return NaN;
  return Date.UTC(Number(s.slice(0, 4)), Number(s.slice(4, 6)) - 1, Number(s.slice(6, 8)), Number(s.slice(8, 10)), Number(s.slice(10, 12)));
}

export function parseLivescoreDay(body) {
  const rows = [];
  for (const stage of body?.Stages || []) {
    for (const event of stage?.Events || []) {
      const home = event?.T1?.[0]?.Nm || '';
      const away = event?.T2?.[0]?.Nm || '';
      if (!home || !away) continue;
      rows.push({ id: String(event.Eid || ''), home, away, homeTokens: nameTokens(home), awayTokens: nameTokens(away), kickMs: lsKick(event.Esd), raw: event });
    }
  }
  return rows;
}

export function parseEspnDay(body) {
  const rows = [];
  for (const event of body?.events || []) {
    const comp = event?.competitions?.[0];
    const home = (comp?.competitors || []).find((row) => row.homeAway === 'home');
    const away = (comp?.competitors || []).find((row) => row.homeAway === 'away');
    if (!home || !away) continue;
    const hn = home.team?.displayName || home.team?.name || '';
    const an = away.team?.displayName || away.team?.name || '';
    rows.push({ id: String(event.id || ''), home: hn, away: an, homeTokens: nameTokens(hn), awayTokens: nameTokens(an), kickMs: Date.parse(event.date || ''), status: comp?.status?.type?.name || '', hs: home.score, as: away.score });
  }
  return rows;
}

export function parseSportradarDay(body) {
  const byId = new Map();
  const sports = Array.isArray(body?.doc?.[0]?.data) ? body.doc[0].data : [];
  const soccer = sports.find((sport) => Number(sport?._sid) === 1 || Number(sport?._id) === 1);
  for (const category of soccer?.realcategories || []) {
    for (const tournament of category?.tournaments || []) {
      for (const match of tournament?.matches || []) {
        if (match?._id) byId.set(Number(match._id), match);
      }
    }
  }
  return byId;
}

function sameScore(a, b) {
  return a.ft.home === b.ft.home && a.ft.away === b.ft.away;
}

/**
 * One verdict from every outcome found for a match.
 * final | void | pending | conflict. A conflict is never graded.
 */
export function combineOutcomes(outcomes) {
  const found = (outcomes || []).filter(Boolean);
  const finals = found.filter((row) => row.kind === 'final');
  const voids = found.filter((row) => row.kind === 'void');
  if (finals.length) {
    const first = finals[0];
    const clash = finals.find((row) => !sameScore(row, first));
    if (clash) return { kind: 'conflict', note: finals.map((row) => `${row.source} ${row.ft.home}-${row.ft.away}`).join(', '), sources: finals.map((row) => row.source) };
    if (voids.length) return { kind: 'conflict', note: `${first.source} ${first.ft.home}-${first.ft.away}, ${voids[0].source} ${voids[0].reason}`, sources: [first.source, voids[0].source] };
    const ht = finals.find((row) => row.ht)?.ht || null;
    return { kind: 'final', ft: first.ft, ht, source: first.source, sources: finals.map((row) => row.source) };
  }
  if (voids.length) return { kind: 'void', reason: voids[0].reason, source: voids[0].source, sources: voids.map((row) => row.source) };
  return { kind: 'pending' };
}

export function createScoreResolver({ fetchImpl = fetch, now = () => Date.now(), breaker = createBreaker({ now }), log = console, matchLookups = 40, sportybetLookups = SPORTYBET_LOOKUPS, relay = sportybetRelay(), socks, warpFetch } = {}) {
  const cache = new Map();
  // A match SportyBet could not settle is not asked again for an hour, so the lookups rotate through the backlog.
  const sbTried = new Map();
  let passSignal = null;

  async function getJson(source, url) {
    if (!breaker.allowed(source)) throw new Error(`${source} resting after errors`);
    try {
      let body;
      if (source === 'livescore') {
        const response = await fetchImpl(url, { headers: HEADERS, signal: passSignal && typeof AbortSignal.any === 'function' ? AbortSignal.any([passSignal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000) });
        if (!response.ok) throw new Error(`${source} ${response.status}`);
        body = await response.json();
      } else {
        // Sportradar and ESPN answer 403 to the VPS. The same URL is retried once through WARP.
        body = await fetchStatsJson(url, { fetchImpl, socks, warpFetch, now, timeoutMs: 15_000, signal: passSignal });
      }
      breaker.success(source);
      return body;
    } catch (error) {
      breaker.failure(source, error);
      throw error;
    }
  }

  async function day(source, key, url, parse) {
    const id = `${source}|${key}`;
    const hit = cache.get(id);
    if (hit && now() - hit.at < DAY_TTL_MS) return hit.rows;
    try {
      const rows = parse(await getJson(source, url));
      cache.set(id, { at: now(), rows });
      if (cache.size > 40) cache.delete(cache.keys().next().value);
      return rows;
    } catch (error) {
      log.error?.(`[results] ${source} ${key}: ${error instanceof Error ? error.message : error}`);
      return null;
    }
  }

  /**
   * One SportyBet event detail: the WARP relay first (when configured), then the direct read. A 200 that carries
   * bizCode 19411 or no data is a refusal, not an answer: it throws, so the breaker counts it and the match is
   * asked again soon. Until 15 Dec 2026 a refusal counted as a good read and parked the match for an hour, so
   * small-league legs (Tunisia Ligue 2, Saudi D2, Thai, Ugandan, English U21) stayed open all evening.
   */
  async function sportybetEvent(id) {
    let reason = '';
    if (relay) {
      try {
        const response = await fetchImpl(`${relay.url}/event?eventId=${encodeURIComponent(`sr:match:${id}`)}`, { headers: { 'x-relay-key': relay.key }, signal: passSignal && typeof AbortSignal.any === 'function' ? AbortSignal.any([passSignal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000) });
        if (!response.ok) throw new Error(`relay ${response.status}`);
        const body = await response.json();
        const data = sportybetEventData(body);
        if (data) return data;
        reason = `relay bizCode ${body?.bizCode ?? 'no data'}`;
      } catch (error) {
        reason = error instanceof Error ? error.message : String(error);
      }
    }
    const response = await fetchImpl(SB_EVENT(id), { headers: HEADERS, signal: passSignal && typeof AbortSignal.any === 'function' ? AbortSignal.any([passSignal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`sportybet ${response.status}${reason ? `; ${reason}` : ''}`);
    const body = await response.json();
    const data = sportybetEventData(body);
    if (!data) throw new Error(`sportybet bizCode ${body?.bizCode ?? 'no data'}${reason ? `; ${reason}` : ''}`);
    return data;
  }

  /** Sportradar's day feed is by UTC day offset from today. */
  function srOffset(kickMs) {
    const today = Date.parse(`${new Date(now()).toISOString().slice(0, 10)}T00:00:00Z`);
    const target = Date.parse(`${new Date(kickMs).toISOString().slice(0, 10)}T00:00:00Z`);
    return Math.round((target - today) / 86_400_000);
  }

  /**
   * matches: [{ id (Sportradar number), home, away, kickMs }]. Returns Map id -> verdict.
   * Every lookup is bounded and guarded, so a source that fails returns nothing instead of throwing.
   */
  async function resolveMany(matches, { signal } = {}) {
    passSignal = signal || null;
    const clock = now();
    const verdicts = new Map();
    try {
    return await resolveManyBody(matches, clock, verdicts);
    } finally {
      passSignal = null;
    }
  }

  async function resolveManyBody(matches, clock, verdicts) {
    const days = [...new Set(matches.map((m) => new Date(m.kickMs).toISOString().slice(0, 10)))];
    const srDays = new Map();
    const lsDays = new Map();
    for (const d of days) {
      const kick = Date.parse(`${d}T12:00:00Z`);
      const offset = srOffset(kick);
      if (offset >= -10 && offset <= 0) srDays.set(d, await day('sportradar-day', d, SR_DAY(offset), parseSportradarDay));
      lsDays.set(d, await day('livescore', d, LS_DAY(ymd(kick)), parseLivescoreDay));
    }
    let lookups = 0;
    let sbLookups = 0;
    const espnDays = new Map();
    for (const match of matches) {
      if (passSignal?.aborted) break;
      const d = new Date(match.kickMs).toISOString().slice(0, 10);
      const outcomes = [];
      const srMatch = srDays.get(d)?.get(Number(match.id));
      let sr = srMatch ? sportradarOutcome(srMatch, 'sportradar-day', match.kickMs, clock) : null;
      if ((!sr || sr.kind === 'pending') && lookups < matchLookups && breaker.allowed('sportradar-match')) {
        lookups += 1;
        try {
          const body = await getJson('sportradar-match', SR_INFO(match.id));
          const one = sportradarOutcome(body?.doc?.[0]?.data?.match || null, 'sportradar-match', match.kickMs, clock);
          if (one && (!sr || one.kind !== 'pending')) sr = one;
        } catch {
          /* counted by the breaker */
        }
      }
      if (sr) outcomes.push(sr);
      const ls = matchByNames(lsDays.get(d) || [], match);
      if (ls) outcomes.push(livescoreOutcome(ls.raw, match.kickMs, clock));
      const settledElsewhere = outcomes.some((row) => row.kind === 'final' || row.kind === 'void');
      if (!settledElsewhere && clock - match.kickMs > 2 * 3600_000) {
        if (!espnDays.has(d)) espnDays.set(d, await day('espn', d, ESPN_DAY(ymd(Date.parse(`${d}T12:00:00Z`))), parseEspnDay));
        const es = matchByNames(espnDays.get(d) || [], match);
        if (es) outcomes.push(espnOutcome(es));
      }
      const settledSoFar = outcomes.some((row) => row.kind === 'final' || row.kind === 'void');
      const sbLast = sbTried.get(Number(match.id)) || 0;
      if (!settledSoFar && clock - match.kickMs > SB_AFTER_MS && clock - sbLast >= SB_RETRY_MS && sbLookups < sportybetLookups && breaker.allowed('sportybet')) {
        sbLookups += 1;
        sbTried.set(Number(match.id), clock);
        if (sbTried.size > 5000) sbTried.delete(sbTried.keys().next().value);
        try {
          const data = await sportybetEvent(match.id);
          breaker.success('sportybet');
          const one = sportybetOutcome(data, match.kickMs, clock);
          if (one) outcomes.push(one);
        } catch (error) {
          breaker.failure('sportybet', error);
          // Refused or failed: not an answer, so ask again in 10 minutes rather than an hour.
          sbTried.set(Number(match.id), clock - SB_RETRY_MS + SB_REFUSED_RETRY_MS);
        }
      }
      verdicts.set(Number(match.id), combineOutcomes(outcomes));
    }
    return verdicts;
  }

  return { resolveMany, status: () => breaker.status(), breaker };
}
