/**
 * Rolling league blacklist. State lives in ENGINE_DATA_DIR/league-blacklist.json
 * (outside the app directory, so a deploy does not wipe it).
 *
 * Automatic bans are server-side only. Nothing in this module is safe to put
 * on a public payload: callers drop the pick and do not copy a reason out.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { excludedShareVerdict, isExcludedCountryMatch, reviseStoredBookings } from '../src/lib/excludedCountry.mjs';
import { safeWriteFile } from './safeWrite.mjs';
import { gradeRecorded } from './results.mjs';
import { createScoreResolver } from './scoreSources.mjs';
import { withoutSourceBrand } from './sourceBrand.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;
export const LEAGUE_WINDOW_MS = 30 * DAY_MS;
export const LEAGUE_COOLDOWN_MS = 30 * DAY_MS;
export const BAN_MIN_LEGS = 15;
export const BAN_MIN_MATCHES = 8;
export const BAN_MAX_HIT = 0.65;
export const LIFT_MIN_LEGS = 10;
export const LIFT_MIN_HIT = 0.72;
/** Internal only. Never copy this onto a customer payload. */
export const LEAGUE_HOLD = 'league-hold';

const BLANK_TOURNAMENT = new Set(['', 'banker', 'fixture']);

let filePath = '';
let catalogue = new Map();
let state = emptyState();

function emptyState() {
  return { version: 1, manual: [], auto: [], floor: {} };
}

export function canonLeaguePart(value) {
  return String(value ?? '')
    .replace(/[đĐ]/g, 'd')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function textOf(value) {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  if (typeof value === 'object') return String(value.name || value.label || '').trim();
  return '';
}

function firstText(row, keys) {
  if (!row || typeof row !== 'object') return '';
  for (const key of keys) {
    const text = textOf(row[key]);
    if (text) return text;
  }
  return '';
}

function partsOf(row) {
  const country = firstText(row, [
    'sourceCountry', 'realCountry', 'country', 'category', 'categoryName', 'area', '_country',
  ]);
  const tournament = firstText(row, [
    'sourceTournament', 'sourceLeague', 'realTournament', 'realLeague',
    'tournament', 'league', 'competition', 'competitionName', 'tournamentName', '_league',
  ]);
  const competition = row?.competition;
  return {
    country: country || textOf(competition?.country) || textOf(competition?.area) || textOf(row?.sport?.category?.name),
    tournament: tournament || textOf(competition?.name) || textOf(row?.sport?.category?.tournament?.name),
  };
}

function usableTournament(value) {
  const key = canonLeaguePart(value);
  return Boolean(key) && !BLANK_TOURNAMENT.has(key);
}

function catalogueRow(eventId, extra) {
  const id = String(eventId || '');
  if (!id) return null;
  if (extra && typeof extra.get === 'function' && extra.get(id)) return extra.get(id);
  if (extra && typeof extra === 'object' && extra[id]) return extra[id];
  return catalogue.get(id) || null;
}

/** Normalised "country | tournament". Banker rows and blank countries resolve through the catalogue or stored metadata. */
export function leagueKey(row, extraCatalogue) {
  if (!row || typeof row !== 'object') return '';
  let { country, tournament } = partsOf(row);
  if (!canonLeaguePart(country) || !usableTournament(tournament)) {
    const found = catalogueRow(row.eventId, extraCatalogue);
    if (found) {
      const resolved = partsOf(found);
      if (!canonLeaguePart(country)) country = resolved.country;
      if (!usableTournament(tournament)) tournament = resolved.tournament;
    }
  }
  const countryKey = canonLeaguePart(country);
  const tournamentKey = canonLeaguePart(tournament);
  if (!countryKey || !tournamentKey || BLANK_TOURNAMENT.has(tournamentKey)) return '';
  return `${countryKey} | ${tournamentKey}`;
}

export function displayLeague(row, extraCatalogue) {
  const key = leagueKey(row, extraCatalogue);
  if (!key) return { key: '', country: '', tournament: '' };
  let { country, tournament } = partsOf(row);
  if (!canonLeaguePart(country) || !usableTournament(tournament)) {
    const found = catalogueRow(row.eventId, extraCatalogue);
    if (found) {
      const resolved = partsOf(found);
      if (!canonLeaguePart(country)) country = resolved.country;
      if (!usableTournament(tournament)) tournament = resolved.tournament;
    }
  }
  return { key, country: String(country || '').trim(), tournament: String(tournament || '').trim() };
}

function stamp() {
  return Date.now();
}

function gradedAtOf(leg) {
  const direct = Number(leg?.gradedAt);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const settled = Date.parse(leg?.settledAt || '');
  if (Number.isFinite(settled) && settled > 0) return settled;
  const kick = Number(leg?.kickMs) || Date.parse(leg?.kickoff || '');
  if (Number.isFinite(kick) && kick > 0) return kick;
  if (leg?.day) {
    const day = Date.parse(`${leg.day}T12:00:00Z`);
    if (Number.isFinite(day)) return day;
  }
  return 0;
}

function kickOf(leg) {
  const kick = Number(leg?.kickMs) || Date.parse(leg?.kickoff || '');
  return Number.isFinite(kick) && kick > 0 ? kick : 0;
}

/** won or lost only. Void, open, push and half results are not a graded leg. */
export function gradedResult(leg) {
  const raw = String(leg?.result || leg?.gradeStatus || leg?.status || leg?.outcome || '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ');
  if (raw === 'won' || raw === 'win') return 'won';
  if (raw === 'lost' || raw === 'loss' || raw === 'bust') return 'lost';
  return '';
}

function legMarket(leg) {
  return String(leg?.market || leg?.grade || '').trim();
}

function dedupeGraded(legs, { now = Date.now(), windowMs = LEAGUE_WINDOW_MS, floor = {}, extraCatalogue } = {}) {
  const best = new Map();
  for (const leg of legs || []) {
    const result = gradedResult(leg);
    if (!result) continue;
    const eventId = String(leg?.eventId || '');
    const market = legMarket(leg);
    if (!eventId || !market) continue;
    const at = gradedAtOf(leg);
    if (!at || at > now || at <= now - windowMs) continue;
    const key = leagueKey(leg, extraCatalogue);
    if (!key) continue;
    if (at <= (Number(floor[key]) || 0)) continue;
    const id = `${eventId}|${market}`;
    const prior = best.get(id);
    if (!prior || at >= prior.at) best.set(id, { ...leg, eventId, market, result, at, key });
  }
  return [...best.values()];
}

export function summariseLeagues(legs, options = {}) {
  const rows = dedupeGraded(legs, options);
  const by = new Map();
  for (const row of rows) {
    const bucket = by.get(row.key) || { key: row.key, legs: 0, matches: new Set(), wins: 0, losses: 0 };
    bucket.legs += 1;
    bucket.matches.add(row.eventId);
    if (row.result === 'won') bucket.wins += 1;
    else bucket.losses += 1;
    by.set(row.key, bucket);
  }
  const out = new Map();
  for (const bucket of by.values()) {
    const matches = bucket.matches.size;
    const hitRate = bucket.legs ? bucket.wins / bucket.legs : 1;
    out.set(bucket.key, { key: bucket.key, legs: bucket.legs, matches, wins: bucket.wins, losses: bucket.losses, hitRate });
  }
  return out;
}

export function shouldAutoBan(summary) {
  if (!summary) return false;
  return summary.legs >= BAN_MIN_LEGS && summary.matches >= BAN_MIN_MATCHES && summary.hitRate < BAN_MAX_HIT;
}

function shadowGraded(entry) {
  const best = new Map();
  const since = Number(entry?.shadowSince) || 0;
  for (const row of entry?.shadow || []) {
    const result = gradedResult(row);
    if (!result) continue;
    const at = Number(row.gradedAt) || 0;
    if (since && at && at < since) continue;
    const eventId = String(row.eventId || '');
    const market = String(row.market || '');
    if (!eventId || !market) continue;
    const id = `${eventId}|${market}`;
    const prior = best.get(id);
    if (!prior || at >= (Number(prior.gradedAt) || 0)) best.set(id, { ...row, result, eventId, market });
  }
  return [...best.values()];
}

function hitOf(rows) {
  if (!rows.length) return 0;
  return rows.filter((row) => row.result === 'won').length / rows.length;
}

function reviewEntry(entry, now) {
  const graded = shadowGraded(entry);
  const cooldownOver = now >= (Number(entry.cooldownUntil) || 0);
  const ready = graded.length >= LIFT_MIN_LEGS;
  if (!cooldownOver && !entry.awaitingSample) return 'hold';
  if (!cooldownOver && entry.awaitingSample && !ready) return 'hold';
  if (!ready) {
    entry.cooldownUntil = now + LEAGUE_COOLDOWN_MS;
    entry.awaitingSample = true;
    entry.extensions = (entry.extensions || 0) + 1;
    return 'extend';
  }
  if (hitOf(graded) + 1e-12 >= LIFT_MIN_HIT) return 'lift';
  entry.cooldownUntil = now + LEAGUE_COOLDOWN_MS;
  entry.shadowSince = now;
  entry.awaitingSample = false;
  entry.extensions = (entry.extensions || 0) + 1;
  entry.shadow = (entry.shadow || []).filter((row) => !gradedResult(row));
  return 'extend';
}

function manualKeys() {
  return new Set((state.manual || []).map((row) => row.key).filter(Boolean));
}

function autoByKey() {
  return new Map((state.auto || []).map((row) => [row.key, row]));
}

function keyFromManual(item) {
  if (typeof item === 'string') {
    const parts = String(item).split('|').map((part) => canonLeaguePart(part));
    if (parts.length < 2 || !parts[0] || !parts[1]) return '';
    return `${parts[0]} | ${parts[1]}`;
  }
  return leagueKey(item);
}

function normaliseManual(raw) {
  const out = [];
  const seen = new Set();
  for (const item of Array.isArray(raw) ? raw : []) {
    const key = keyFromManual(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      country: typeof item === 'object' && item ? String(item.country || '') : '',
      tournament: typeof item === 'object' && item ? String(item.tournament || item.league || '') : '',
      permanent: true,
    });
  }
  return out;
}

function readDisk() {
  if (!filePath || !existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function applyDisk(disk) {
  const next = emptyState();
  if (disk && typeof disk === 'object') {
    next.manual = normaliseManual(disk.manual);
    next.floor = disk.floor && typeof disk.floor === 'object' ? { ...disk.floor } : {};
    if (Array.isArray(disk.auto)) {
      next.auto = disk.auto.filter((row) => row && row.key && !next.manual.some((item) => item.key === row.key)).map((row) => ({
        key: String(row.key),
        country: String(row.country || ''),
        tournament: String(row.tournament || ''),
        bannedAt: Number(row.bannedAt) || 0,
        cooldownUntil: Number(row.cooldownUntil) || 0,
        shadowSince: Number(row.shadowSince) || Number(row.bannedAt) || 0,
        extensions: Number(row.extensions) || 0,
        awaitingSample: row.awaitingSample === true,
        trigger: row.trigger || null,
        shadow: Array.isArray(row.shadow) ? row.shadow : [],
      }));
    }
  }
  state = next;
}

function save() {
  if (!filePath) return;
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    safeWriteFile(filePath, `${JSON.stringify(state, null, 2)}\n`);
  } catch (error) {
    console.error(`[league] save failed: ${error instanceof Error ? error.message : error}`);
  }
}

export function leagueBlacklistPath(env = process.env) {
  const configured = String(env?.LEAGUE_BLACKLIST_PATH || '').trim();
  if (configured) return configured;
  const dataDir = String(env?.ENGINE_DATA_DIR || '').trim();
  return join(dataDir || join(process.cwd(), 'data', 'engine'), 'league-blacklist.json');
}

export function openLeagueBlacklist(dirOrPath = '') {
  const target = String(dirOrPath || '').trim();
  filePath = !target
    ? leagueBlacklistPath()
    : target.endsWith('.json')
      ? target
      : join(target, 'league-blacklist.json');
  applyDisk(readDisk());
  return filePath;
}

export function rememberCatalogue(events) {
  const next = new Map();
  for (const event of events || []) {
    const id = String(event?.eventId || '');
    if (id) next.set(id, event);
  }
  catalogue = next;
}

export function isBlockedLeague(row, extraCatalogue) {
  const key = leagueKey(row, extraCatalogue);
  if (!key) return false;
  if (manualKeys().has(key)) return true;
  return autoByKey().has(key);
}

export function withoutBlockedLeague(rows) {
  return (Array.isArray(rows) ? rows : []).filter((row) => !isBlockedLeague(row));
}

/** Drop a customer-facing string that would name the blacklist. Other text is rewritten off the tip-source brand. */
export function customerText(value) {
  const text = String(value ?? '');
  if (!text) return '';
  if (text === LEAGUE_HOLD) return '';
  if (/blacklist|banned league|shadow-?grad|cooldownUntil|league-blacklist|league-hold/i.test(text)) return '';
  return withoutSourceBrand(text);
}

/**
 * A pick passed every other rule. When its league is banned, remember it for
 * shadow grading and tell the caller to leave it off the slip.
 */
export function holdQualified(row, market) {
  const named = String(market || row?.market || row?.grade || '').trim();
  const subject = named ? { ...row, market: named } : row;
  if (!isBlockedLeague(subject)) return false;
  const key = leagueKey(subject);
  const entry = autoByKey().get(key);
  const eventId = String(row?.eventId || '');
  if (entry && eventId && named) {
    const id = `${eventId}|${named}`;
    const have = (entry.shadow || []).some((item) => `${item.eventId}|${item.market}` === id);
    if (!have) {
      entry.shadow = entry.shadow || [];
      entry.shadow.push({
        eventId,
        market: named,
        result: '',
        gradedAt: 0,
        notedAt: stamp(),
        kickMs: kickOf(row),
      });
      save();
    }
  }
  return true;
}

function banEntry(summary, sample, now) {
  const shown = displayLeague(sample);
  return {
    key: summary.key,
    country: shown.country,
    tournament: shown.tournament,
    bannedAt: now,
    cooldownUntil: now + LEAGUE_COOLDOWN_MS,
    shadowSince: now,
    extensions: 0,
    awaitingSample: false,
    trigger: {
      legs: summary.legs,
      matches: summary.matches,
      wins: summary.wins,
      losses: summary.losses,
      hitRate: Math.round(summary.hitRate * 1000) / 1000,
    },
    shadow: [],
  };
}

/** Apply the rolling window and cooldown review. Manual entries are never lifted. */
export function applyGradedLegs(legs, now = Date.now(), extraCatalogue) {
  const disk = readDisk();
  if (disk) state.manual = normaliseManual(disk.manual);
  const manual = manualKeys();
  const created = new Set();
  const summaries = summariseLeagues(legs, { now, floor: state.floor, extraCatalogue });
  const samples = dedupeGraded(legs, { now, floor: state.floor, extraCatalogue });
  for (const [key, summary] of summaries) {
    if (manual.has(key) || autoByKey().has(key) || !shouldAutoBan(summary)) continue;
    const sample = samples.find((row) => row.key === key) || { country: '', tournament: '' };
    state.auto.push(banEntry(summary, sample, now));
    state.floor[key] = now;
    created.add(key);
  }
  const kept = [];
  for (const entry of state.auto) {
    if (manual.has(entry.key)) continue;
    if (created.has(entry.key)) {
      kept.push(entry);
      continue;
    }
    const action = reviewEntry(entry, now);
    if (action === 'lift') {
      state.floor[entry.key] = Number(entry.bannedAt) || now;
      continue;
    }
    kept.push(entry);
  }
  state.auto = kept;
  save();
  return blacklistSnapshot();
}

export function noteShadowGrades(grades, now = Date.now()) {
  let changed = false;
  for (const grade of grades || []) {
    const result = gradedResult(grade);
    if (!result) continue;
    const eventId = String(grade.eventId || '');
    const market = legMarket(grade);
    if (!eventId || !market) continue;
    for (const entry of state.auto) {
      const row = (entry.shadow || []).find((item) => item.eventId === eventId && item.market === market && !gradedResult(item));
      if (!row) continue;
      row.result = result;
      row.gradedAt = gradedAtOf(grade) || now;
      changed = true;
    }
  }
  if (changed) {
    for (const entry of [...state.auto]) {
      if (manualKeys().has(entry.key)) continue;
      if (reviewEntry(entry, now) === 'lift') {
        state.floor[entry.key] = Number(entry.bannedAt) || now;
        state.auto = state.auto.filter((item) => item !== entry);
      }
    }
    save();
  }
  return changed;
}

export function legsFromResults(record) {
  const picks = record?.picks && typeof record.picks === 'object' ? Object.values(record.picks) : [];
  return picks.map((pick) => ({
    eventId: pick.eventId,
    market: pick.market,
    result: pick.status,
    gradedAt: Date.parse(pick.settledAt || '') || undefined,
    settledAt: pick.settledAt,
    kickoff: pick.kickoff,
    country: pick.sourceCountry || pick.country,
    tournament: canonLeaguePart(pick.tournament) === 'banker' ? (pick.sourceTournament || '') : (pick.tournament || ''),
    league: pick.sourceTournament || pick.league || '',
    sourceCountry: pick.sourceCountry || '',
    sourceTournament: pick.sourceTournament || '',
  }));
}

export function syncLeagueBlacklist(record, now = Date.now()) {
  const legs = legsFromResults(record);
  noteShadowGrades(legs, now);
  return applyGradedLegs(legs, now);
}

export function shadowDue(now = Date.now()) {
  const wait = 3 * 60 * 60 * 1000;
  const out = [];
  for (const entry of state.auto) {
    for (const row of entry.shadow || []) {
      if (gradedResult(row)) continue;
      const kick = Number(row.kickMs) || 0;
      if (!kick || kick + wait > now) continue;
      out.push({ ...row, key: entry.key });
    }
  }
  return out;
}

export async function gradeOpenShadows({ fetchImpl = fetch, now = Date.now(), resolve } = {}) {
  const due = shadowDue(now);
  if (!due.length) return 0;
  const byId = new Map();
  for (const row of due) {
    const id = String(row.eventId || '').match(/(\d+)$/)?.[1];
    if (!id) continue;
    if (!byId.has(id)) byId.set(id, []);
    byId.get(id).push(row);
  }
  const resolver = resolve || createScoreResolver({ fetchImpl, now: () => now });
  let verdicts = new Map();
  try {
    verdicts = await resolver.resolveMany([...byId.keys()].slice(0, 40).map((id) => {
      const sample = byId.get(id)[0];
      return { id: Number(id), home: sample.home || '', away: sample.away || '', kickMs: sample.kickMs };
    }));
  } catch {
    return 0;
  }
  const grades = [];
  for (const [id, rows] of byId) {
    const verdict = verdicts.get(Number(id)) || verdicts.get(id);
    if (!verdict || verdict.kind === 'pending' || verdict.kind === 'conflict') continue;
    for (const row of rows) {
      if (verdict.kind === 'void') continue;
      if (verdict.kind !== 'final') continue;
      const result = gradeRecorded({ market: row.market }, verdict.ft, verdict.ht, null);
      if (result !== 'won' && result !== 'lost') continue;
      grades.push({ eventId: row.eventId, market: row.market, result, gradedAt: now });
    }
  }
  noteShadowGrades(grades, now);
  return grades.length;
}

export function blacklistSnapshot() {
  return JSON.parse(JSON.stringify(state));
}

export function standingBlock(row) {
  return isExcludedCountryMatch(row) || isBlockedLeague(row);
}

export function standingShareVerdict(row, options = {}) {
  return excludedShareVerdict(row, { ...options, block: standingBlock });
}

export function reviseStandingBookings(rows, options = {}) {
  return reviseStoredBookings(rows, { ...options, block: standingBlock });
}
