/**
 * NerdyTips 50 (S28). NerdyTips' own daily tips, filtered by the standing rules.
 *
 * Source: nerdytips.com, read with the owner's subscriber login. The login is
 * read from NERDYTIPS_USERNAME and NERDYTIPS_PASSWORD (Render env only). With
 * either missing nothing is fetched or booked; a "nerdytips login missing"
 * note is logged at most once an hour. Credentials are never logged.
 *
 * The login POST is an XHR and returns JSON ({ok}, {error}, {device_blocked}).
 * A device-limit response is logged and latched (no retry loop, and the
 * reset-devices endpoint is never called). The session cookie nt_sess is
 * saved under ENGINE_DATA_DIR so a restart reuses it instead of taking a
 * new device slot.
 *
 * Over 2.5 is booked only after a shots-on-target gate built from Sportradar
 * current-season league games (stat 125 on match_detailsextended). Under 2.5
 * tips are never booked.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isExcludedCountryMatch } from '../src/lib/excludedCountry.mjs';
import { rowsFromLastX } from './history.mjs';
import { isCupLeague } from './bankerFilters.mjs';

export const NT_BASE = 'https://nerdytips.com';
export const NT_STRATEGY = 'nerdytips';
export const NT_MAX_LEGS = 50;
/** A tip whose match kicks off within this many minutes is not booked. */
export const NT_KICK_MARGIN_MS = 15 * 60_000;
/** A NerdyTips list is reused for this long before it is read again. */
export const NT_LIST_TTL_MS = 30 * 60_000;
/** Public reachability probe (no credentials), at most this often. */
export const NT_PROBE_TTL_MS = 6 * 3600_000;
/** Over 2.5 gate (backtest of 4 Dec 2026, /workspace/sot-backtest on the build box). */
export const NT_O25_MIN_ODDS = 1.2;
export const NT_O25_MAX_ODDS = 1.5;
export const NT_O25_MIN_SOT = 8.9;
export const NT_O25_MIN_BTTS = 0.56;
export const NT_O25_MIN_LAST6 = 2 / 3;
export const NT_O25_LAST_N = 6;
export const NT_MIN_VENUE_GAMES = 6;
/** Team-name match needed to tie a NerdyTips row to a fixture at the same kick-off. */
export const NT_NAME_MATCH = 0.6;
export const NT_KICK_SLACK_MS = 65 * 60_000;
/** Persist the subscriber session under ENGINE_DATA_DIR so restarts do not consume a new device slot. */
export const NT_SESSION_FILE = 'nerdytips-session.json';
/** After a device-limit response, do not try to log in again for this long. */
export const NT_DEVICE_BLOCK_MS = 6 * 3600_000;
export const NT_SESS_COOKIE = 'nt_sess';

export class NerdyLoginError extends Error {
  constructor(message, code = 'failed') {
    super(message);
    this.name = 'NerdyLoginError';
    this.code = code;
  }
}

export function isDeviceBlocked(error) {
  return Boolean(error && error.name === 'NerdyLoginError' && error.code === 'device_blocked');
}

export function sessionFile(dir) {
  const root = String(dir || '').trim();
  return root ? join(root, NT_SESSION_FILE) : '';
}

/** Load cookies only (never credentials). Missing or unreadable files return an empty record. */
export function loadNerdySession(dir) {
  const file = sessionFile(dir);
  if (!file) return { cookies: null, savedAt: '', blockedAt: '' };
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    const cookies = raw?.cookies && typeof raw.cookies === 'object' && raw.cookies[NT_SESS_COOKIE]
      ? { ...raw.cookies }
      : null;
    return { cookies, savedAt: String(raw?.savedAt || ''), blockedAt: String(raw?.blockedAt || '') };
  } catch {
    return { cookies: null, savedAt: '', blockedAt: '' };
  }
}

/** Write cookies and an optional device-block timestamp. Never writes a username or password. */
export function saveNerdySession(dir, { jar = null, blockedAt = '' } = {}) {
  const file = sessionFile(dir);
  if (!file) return;
  mkdirSync(dirname(file), { recursive: true });
  const prev = loadNerdySession(dir);
  const cookies = jar && typeof jar.cookies === 'function' ? jar.cookies() : prev.cookies;
  const body = {
    savedAt: new Date().toISOString(),
    cookies: cookies && typeof cookies === 'object' ? cookies : {},
    blockedAt: blockedAt || '',
  };
  writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`, { mode: 0o600 });
}

function blockedRecently(blockedAt, clock) {
  const at = Date.parse(blockedAt || '');
  return Number.isFinite(at) && clock - at < NT_DEVICE_BLOCK_MS;
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';
const SR_LAST = (uid) => `https://stats.fn.sportradar.com/common/en/Europe:Berlin/gismo/stats_team_lastx/${uid}/30`;
const SR_STATS = (id) => `https://stats.fn.sportradar.com/common/en/Europe:Berlin/gismo/match_detailsextended/${id}`;

export function nerdyCredentials(env = process.env) {
  const username = String(env?.NERDYTIPS_USERNAME || '').trim();
  const password = String(env?.NERDYTIPS_PASSWORD || '');
  if (!username || !password) return null;
  return { username, password };
}

function decodeHtml(text) {
  return String(text || '')
    .replace(/&amp;/g, '&').replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

function decimal(value) {
  const text = String(value ?? '').trim();
  if (!text) return 0;
  const n = Number(text);
  if (!Number.isFinite(n)) return 0;
  if (/^[+-]/.test(text)) return n > 0 ? Math.round((1 + n / 100) * 100) / 100 : Math.round((1 + 100 / Math.abs(n)) * 100) / 100;
  return n;
}

/**
 * NerdyTips tip text to a Betspapa market id. Unknown, DC12 and handicap tips
 * return '' (not booked). Under 2.5 is returned so the caller can count it, but
 * it is never booked.
 */
export function nerdyMarket(tip) {
  const t = String(tip || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!t) return '';
  const exact = {
    'home team wins': 'home', '1': 'home', 'home win': 'home',
    'away team wins': 'away', '2': 'away', 'away win': 'away',
    'home team wins or draw': 'dc-1x', '1x': 'dc-1x',
    'away team wins or draw': 'dc-x2', 'x2': 'dc-x2', 'draw or away team wins': 'dc-x2',
    'home or away team wins': 'dc-12', '12': 'dc-12', 'no draw': 'dc-12',
    'both teams will score': 'btts', 'btts': 'btts', 'gg': 'btts',
    'both teams will not score': 'btts-no', 'btts no': 'btts-no', 'ng': 'btts-no',
    'home team scores': 'home-score', 'home team will score': 'home-score', 'hs': 'home-score',
    'away team scores': 'away-score', 'away team will score': 'away-score', 'as': 'away-score',
    'home team wins or no bet': 'dnb-home', 'draw no bet home': 'dnb-home',
    'away team wins or no bet': 'dnb-away', 'draw no bet away': 'dnb-away',
  };
  if (exact[t]) return exact[t];
  if (/^home team will score\s*(≥|>=|at least)\s*2/.test(t)) return 'home-over15';
  if (/^away team will score\s*(≥|>=|at least)\s*2/.test(t)) return 'away-over15';
  if (/wins by at least/.test(t)) return '';
  let m = t.match(/^maximum (\d) total goals?$/) || t.match(/^under (\d)\.5$/);
  if (m) return ({ 1: 'under15', 2: 'under25', 3: 'under35' })[m[1]] || '';
  m = t.match(/^at least (\d) goals? scored$/);
  if (m) return ({ 1: 'over05', 2: 'over15', 3: 'over25', 4: 'over35' })[m[1]] || '';
  m = t.match(/^over (\d)\.5$/);
  if (m) return ({ 0: 'over05', 1: 'over15', 2: 'over25', 3: 'over35' })[m[1]] || '';
  return '';
}

/**
 * Parse an /all-matches page (plus its lazy groups). Each match anchor has a
 * screen-reader line: "A vs B, League, kick-off HH:MM. Odds: …. Best tip: X,
 * odds Y, confidence Z/10." The best tip is only present when unlocked.
 */
/** The per-market columns of an All Matches row: 1X2 (pickscore), Total Goals (goals), BTTS (btts) and Best Tip (besttip). */
const COLUMN_MARKETS = {
  pickscore: { 1: 'home', 2: 'away', X: 'draw', '1X': 'dc-1x', X2: 'dc-x2', 12: 'dc-12' },
  goals: { 'O1.5': 'over15', 'O2.5': 'over25', 'O3.5': 'over35', 'U1.5': 'under15', 'U2.5': 'under25', 'U3.5': 'under35' },
  btts: { Yes: 'btts', No: 'btts-no' },
};

export function parseNerdyColumns(block) {
  const cols = {};
  const re = /tbm-(pickscore|goals|btts|besttip)[^"]*"[^>]*data-tt="The (?:trust for (.+?) is|best tip is (.+?) with a trust of) ([\d.]+)\/10 and the odd is ([\d.]+)"/g;
  let hit;
  while ((hit = re.exec(String(block || '')))) {
    const [, col, trustPick, bestPick, trust, odd] = hit;
    const pick = decodeHtml(trustPick || bestPick || '').trim();
    const market = col === 'besttip' ? '' : (COLUMN_MARKETS[col]?.[pick] || '');
    cols[col] = { pick, market, trust: Number(trust), odds: Number(odd) };
  }
  return cols;
}

export function parseNerdyList(html) {
  const out = new Map();
  const re = /<a href="(\/match-details\/[^"]+)" data-match="(\d+)" data-kick="([^"]*)"[^>]*>\s*<span class="sr-only">([^<]*)<\/span>/g;
  let found;
  while ((found = re.exec(String(html || '')))) {
    const [, path, id, kick, srRaw] = found;
    if (out.has(id)) continue;
    const sr = decodeHtml(srRaw);
    const blockEnd = html.indexOf('</a>', re.lastIndex);
    const cols = parseNerdyColumns(blockEnd > 0 ? html.slice(re.lastIndex, blockEnd) : '');
    const m = sr.match(/^(.*) vs (.*), (.*), kick-off (\d\d:\d\d)\.(?: Odds: ([-+\d.]+) home, ([-+\d.]+) draw, ([-+\d.]+) away\.)?(?: Best tip: (.*), odds ([-+\d.]+), confidence ([\d.]+)\/10\.)?/);
    if (!m) continue;
    out.set(id, {
      id,
      url: `${NT_BASE}${path}`,
      kick: kick || m[4],
      home: m[1].trim(),
      away: m[2].trim(),
      league: m[3].trim(),
      tip: m[8] ? m[8].trim() : '',
      tipOdds: m[9] ? decimal(m[9]) : 0,
      confidence: m[10] ? Number(m[10]) : 0,
      cols,
    });
  }
  return [...out.values()];
}

export function lazyGroupKeys(html) {
  return [...String(html || '').matchAll(/data-lg-k="([^"]+)"/g)].map((row) => row[1]);
}

class Jar {
  constructor(cookies) {
    this.map = new Map();
    this.map.set('tz_offset_v2', '0');
    if (cookies && typeof cookies === 'object') {
      for (const [key, value] of Object.entries(cookies)) {
        if (key && value != null) this.map.set(String(key), String(value));
      }
    }
  }
  take(response) {
    const list = typeof response?.headers?.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
    for (const line of list) {
      const pair = String(line).split(';')[0];
      const at = pair.indexOf('=');
      if (at > 0) this.map.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
    }
  }
  cookies() { return Object.fromEntries(this.map); }
  header() { return [...this.map.entries()].map(([k, v]) => `${k}=${v}`).join('; '); }
}

async function ntFetch(fetchImpl, jar, path, init = {}) {
  const response = await fetchImpl(`${NT_BASE}${path}`, {
    redirect: 'manual',
    ...init,
    headers: { 'User-Agent': UA, Cookie: jar.header(), ...(init.headers || {}) },
    signal: AbortSignal.timeout(20_000),
  });
  jar.take(response);
  return response;
}

/** Log in with the owner's subscriber account. Returns a cookie jar, or throws without echoing credentials. */
export async function nerdyLogin(fetchImpl, creds) {
  const jar = new Jar();
  const page = await ntFetch(fetchImpl, jar, '/login');
  const html = await page.text();
  const csrf = [...html.matchAll(/name="_csrf"[^>]*value="([^"]+)"/g)].map((row) => row[1]).find(Boolean) || '';
  if (!csrf) throw new NerdyLoginError('NerdyTips login page had no form token', 'no_csrf');
  const body = new URLSearchParams({ username: creds.username, password: creds.password, _csrf: csrf, remember: '1' });
  const res = await ntFetch(fetchImpl, jar, '/login', {
    method: 'POST',
    body: body.toString(),
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'X-Requested-With': 'XMLHttpRequest',
      Accept: 'application/json',
      Referer: `${NT_BASE}/login`,
      Origin: NT_BASE,
    },
  });
  const text = await res.text();
  let payload = null;
  try { payload = text ? JSON.parse(text) : null; } catch { payload = null; }
  if (payload && payload.device_blocked) {
    throw new NerdyLoginError('NerdyTips device limit reached', 'device_blocked');
  }
  if (res.status >= 400) throw new NerdyLoginError(`NerdyTips login returned ${res.status}`, 'http');
  if (payload && payload.ok === false) {
    throw new NerdyLoginError('NerdyTips login was rejected', 'rejected');
  }
  if (!(payload && payload.ok === true) && !jar.map.has(NT_SESS_COOKIE)) {
    throw new NerdyLoginError('NerdyTips login did not start a session', 'failed');
  }
  return jar;
}

/** Read one day's list (d=0 today, d=1 tomorrow) with all lazy groups. */
export async function nerdyDayList(fetchImpl, jar, offset = 0) {
  const page = await ntFetch(fetchImpl, jar, `/all-matches?d=${offset}`);
  if (page.status !== 200) throw new Error(`NerdyTips list returned ${page.status}`);
  let html = await page.text();
  const keys = lazyGroupKeys(html);
  for (let i = 0; i < keys.length; i += 40) {
    const res = await ntFetch(fetchImpl, jar, `/all-matches/rows?d=${offset}&g=${encodeURIComponent(keys.slice(i, i + 40).join(','))}`, {
      headers: { 'X-Requested-With': 'XMLHttpRequest', Referer: `${NT_BASE}/all-matches?d=${offset}`, Accept: 'application/json' },
    });
    if (res.status !== 200) continue;
    const body = await res.json().catch(() => null);
    for (const value of Object.values(body?.groups || {})) html += `\n${typeof value === 'string' ? value : JSON.stringify(value)}`;
  }
  return parseNerdyList(html);
}

/** Public GET of the login page, with no credentials. Used to prove the server can reach the site. */
export async function nerdyProbe(fetchImpl) {
  try {
    const res = await fetchImpl(`${NT_BASE}/login`, { headers: { 'User-Agent': UA }, redirect: 'manual', signal: AbortSignal.timeout(15_000) });
    return { reachable: res.status === 200, status: res.status };
  } catch (error) {
    return { reachable: false, status: 0, error: error instanceof Error ? error.message : String(error) };
  }
}

function norm(text) {
  return String(text || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(fc|cf|sc|afc|ac|cd|fk|sk|nk|sv|club|the|de|ad|ud|ca)\b/g, ' ')
    .replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

function bigrams(text) {
  const s = ` ${text} `;
  const out = new Map();
  for (let i = 0; i < s.length - 1; i += 1) out.set(s.slice(i, i + 2), (out.get(s.slice(i, i + 2)) || 0) + 1);
  return out;
}

export function nameSimilarity(left, right) {
  const a = norm(left);
  const b = norm(right);
  if (!a || !b) return 0;
  if (a === b || (a.length >= 4 && b.includes(a)) || (b.length >= 4 && a.includes(b))) return 1;
  const x = bigrams(a);
  const y = bigrams(b);
  let both = 0;
  let total = 0;
  for (const [k, v] of x) { both += Math.min(v, y.get(k) || 0); total += v; }
  for (const v of y.values()) total += v;
  return total ? (2 * both) / total : 0;
}

/** NerdyTips kick-off "HH:MM" (UTC with tz_offset_v2=0) on the given GMT day. */
export function nerdyKickMs(row, dayIso) {
  const [h, m] = String(row?.kick || '').split(':').map(Number);
  const base = Date.parse(`${dayIso}T00:00:00Z`);
  if (!Number.isFinite(h) || !Number.isFinite(m) || !Number.isFinite(base)) return 0;
  return base + (h * 60 + m) * 60_000;
}

/** Tie each NerdyTips row to one fixture: kick-off within 65 minutes and both team names close. */
export function matchNerdyRows(rows, fixtures, dayIso) {
  const used = new Set();
  const out = [];
  const ranked = [...(rows || [])].sort((a, b) => b.confidence - a.confidence);
  for (const row of ranked) {
    if (isExcludedCountryMatch(row)) continue;
    const kick = nerdyKickMs(row, dayIso);
    let best = null;
    for (const event of fixtures || []) {
      if (isExcludedCountryMatch(event)) continue;
      const ek = Number(event?.kickMs) || Date.parse(event?.kickoff || '') || 0;
      if (!ek || Math.abs(ek - kick) > NT_KICK_SLACK_MS) continue;
      const score = (nameSimilarity(row.home, event.home) + nameSimilarity(row.away, event.away)) / 2;
      if (!best || score > best.score) best = { event, score };
    }
    if (!best || best.score < NT_NAME_MATCH) continue;
    if (used.has(best.event.eventId)) continue;
    used.add(best.event.eventId);
    out.push({ row, event: best.event, score: Math.round(best.score * 100) / 100 });
  }
  return out;
}

function sotPair(payload) {
  const v = payload?.doc?.[0]?.data?.values?.['125']?.value;
  const h = Number(v?.home);
  const a = Number(v?.away);
  return Number.isFinite(h) && Number.isFinite(a) ? { home: h, away: a } : null;
}

async function srJson(fetchImpl, url) {
  const res = await fetchImpl(url, { headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`Stats returned ${res.status}`);
  return res.json();
}

/** The league season both teams are playing: most frequent non-cup season over each side's last 30. */
export function leagueSeason(rows, cutMs) {
  const counts = new Map();
  for (const row of rows || []) {
    if (!row.seasonId || row.neutral || isCupLeague(row.tournament)) continue;
    if (row.uts * 1000 >= cutMs) continue;
    counts.set(row.seasonId, (counts.get(row.seasonId) || 0) + 1);
  }
  let best = 0;
  let n = 0;
  for (const [id, c] of counts) if (c > n) { best = id; n = c; }
  return best;
}

/**
 * Expected match shots on target from current-season league games:
 * (home SOT for at home + away SOT against away) / 2 + (away SOT for away + home SOT against at home) / 2.
 * BTTS: average of both sides' season BTTS share. Last 6: average of both sides' Over 2.5 share in their last 6 season games.
 */
export function overGate({ homeRows, awayRows, sot, cutMs, minGames = NT_MIN_VENUE_GAMES }) {
  const hs = leagueSeason(homeRows, cutMs);
  const as = leagueSeason(awayRows, cutMs);
  if (!hs || hs !== as) return { ok: false, reason: 'no shared league season on Sportradar' };
  const season = (rows) => rows.filter((r) => r.seasonId === hs && !r.neutral && r.uts * 1000 < cutMs).sort((a, b) => b.uts - a.uts);
  const H = season(homeRows);
  const A = season(awayRows);
  const hHome = H.filter((r) => r.teamIsHome);
  const aAway = A.filter((r) => !r.teamIsHome);
  if (hHome.length < minGames || aAway.length < minGames) return { ok: false, reason: `under ${minGames} league games at the venue` };
  const withSot = (list) => list.map((r) => ({ r, s: sot.get(r.matchId) })).filter((x) => x.s);
  const hh = withSot(hHome);
  const aa = withSot(aAway);
  if (hh.length < minGames || aa.length < minGames) return { ok: false, reason: 'shots on target missing on Sportradar' };
  const mean = (xs) => xs.reduce((s, v) => s + v, 0) / xs.length;
  const hFor = mean(hh.map((x) => x.s.home));
  const hAgainst = mean(hh.map((x) => x.s.away));
  const aFor = mean(aa.map((x) => x.s.away));
  const aAgainst = mean(aa.map((x) => x.s.home));
  const expected = (hFor + aAgainst) / 2 + (aFor + hAgainst) / 2;
  const btts = (list) => mean(list.map((r) => (r.ftHome > 0 && r.ftAway > 0 ? 1 : 0)));
  const over = (list) => mean(list.slice(0, NT_O25_LAST_N).map((r) => (r.ftHome + r.ftAway > 2 ? 1 : 0)));
  const bttsAvg = (btts(H) + btts(A)) / 2;
  const last6 = (over(H) + over(A)) / 2;
  const stats = { sot: Math.round(expected * 100) / 100, btts: Math.round(bttsAvg * 1000) / 1000, last6: Math.round(last6 * 1000) / 1000, homeGames: hh.length, awayGames: aa.length };
  if (expected < NT_O25_MIN_SOT - 1e-9) return { ok: false, reason: `expected shots on target ${stats.sot} under ${NT_O25_MIN_SOT}`, stats };
  if (bttsAvg < NT_O25_MIN_BTTS - 1e-9) return { ok: false, reason: `BTTS average ${Math.round(bttsAvg * 100)}% under ${Math.round(NT_O25_MIN_BTTS * 100)}%`, stats };
  if (last6 < NT_O25_MIN_LAST6 - 1e-9) return { ok: false, reason: 'last-6 Over 2.5 under 2 in 3', stats };
  return { ok: true, reason: '', stats };
}

/** Load Sportradar rows and shots on target for the Over 2.5 gate. Cached per team and per match. */
export async function loadOverGate(event, { fetchImpl = fetch, cache, now = Date.now() } = {}) {
  const uid = (id) => Number(String(id || '').split(':').pop());
  const h = uid(event.homeId);
  const a = uid(event.awayId);
  if (!Number.isFinite(h) || !Number.isFinite(a)) return { ok: false, reason: 'no Sportradar team id' };
  const teams = cache.teams;
  const stats = cache.sot;
  const rowsFor = async (id) => {
    const hit = teams.get(id);
    if (hit && now - hit.at < 6 * 3600_000) return hit.rows;
    const rows = rowsFromLastX(await srJson(fetchImpl, SR_LAST(id)), id);
    teams.set(id, { at: now, rows });
    return rows;
  };
  let homeRows;
  let awayRows;
  try {
    [homeRows, awayRows] = await Promise.all([rowsFor(h), rowsFor(a)]);
  } catch {
    return { ok: false, reason: 'Sportradar history unavailable' };
  }
  const cutMs = Number(event.kickMs) || now;
  const pre = overGate({ homeRows, awayRows, sot: new Map([...homeRows, ...awayRows].map((r) => [r.matchId, { home: 0, away: 0 }])), cutMs });
  if (!pre.ok && !/expected shots|BTTS|last-6/.test(pre.reason)) return pre;
  const season = leagueSeason(homeRows, cutMs);
  const venue = [
    ...homeRows.filter((r) => r.seasonId === season && r.teamIsHome && !r.neutral && r.uts * 1000 < cutMs),
    ...awayRows.filter((r) => r.seasonId === season && !r.teamIsHome && !r.neutral && r.uts * 1000 < cutMs),
  ];
  const need = [...new Set(venue.map((r) => r.matchId))].filter((id) => !stats.has(id));
  for (let i = 0; i < need.length; i += 6) {
    await Promise.all(need.slice(i, i + 6).map(async (id) => {
      try { stats.set(id, sotPair(await srJson(fetchImpl, SR_STATS(id)))); } catch { /* left missing */ }
    }));
  }
  const sot = new Map([...stats.entries()].filter(([, v]) => v));
  return overGate({ homeRows, awayRows, sot, cutMs });
}

export function createNerdyFeed({ env = process.env, fetchImpl = fetch, log = console, now = () => Date.now(), dataDir = '' } = {}) {
  const dir = String(dataDir || env?.ENGINE_DATA_DIR || '').trim();
  const cache = { teams: new Map(), sot: new Map() };
  const lists = new Map();
  const gates = new Map();
  let jar = null;
  let jarAt = 0;
  let missingLoggedAt = 0;
  let blockedAt = loadNerdySession(dir).blockedAt || '';
  let blockedLoggedAt = 0;
  const status = { configured: false, reachable: null, probeStatus: null, probedAt: '', lastPull: '', tips: 0, unlocked: 0, note: '' };

  async function probe() {
    const clock = now();
    if (status.probedAt && clock - Date.parse(status.probedAt) < NT_PROBE_TTL_MS) return;
    const result = await nerdyProbe(fetchImpl);
    status.reachable = result.reachable;
    status.probeStatus = result.status;
    status.probedAt = new Date(clock).toISOString();
    if (!result.reachable) log.error?.(`[codes] nerdytips not reachable (status ${result.status})`);
  }

  /** Today's (offset 0) or tomorrow's (offset 1) rows with a tip, or null when the login is missing. */
  async function dayRows(offset) {
    const creds = nerdyCredentials(env);
    status.configured = Boolean(creds);
    if (!creds) {
      status.note = 'nerdytips login missing';
      const clock = now();
      if (clock - missingLoggedAt > 3600_000) {
        missingLoggedAt = clock;
        log.info?.('[codes] nerdytips login missing (set NERDYTIPS_USERNAME and NERDYTIPS_PASSWORD on Render)');
      }
      return null;
    }
    const clock = now();
    const hit = lists.get(offset);
    if (hit && clock - hit.at < NT_LIST_TTL_MS) return hit.rows;
    const remember = (rows, note = '') => {
      const unlocked = rows.filter((row) => row.tip).length;
      status.lastPull = new Date(clock).toISOString();
      status.tips = rows.length;
      status.unlocked = unlocked;
      status.note = note || (rows.length && unlocked < rows.length / 3 ? 'nerdytips login did not unlock the tips' : '');
      if (status.note) log.error?.(`[codes] ${status.note}${rows.length ? ` (${unlocked} of ${rows.length})` : ''}`);
      else log.info?.(`[codes] nerdytips pulled ${unlocked} unlocked tips of ${rows.length}`);
      lists.set(offset, { at: clock, rows });
      return rows;
    };
    const noteDevice = () => {
      status.note = 'nerdytips device limit reached';
      if (clock - blockedLoggedAt > NT_DEVICE_BLOCK_MS) {
        blockedLoggedAt = clock;
        log.error?.('[codes] nerdytips device limit reached; not retrying and not resetting devices');
      }
    };
    try {
      const stored = loadNerdySession(dir);
      if (!blockedAt) blockedAt = stored.blockedAt || '';
      if (!jar && stored.cookies?.[NT_SESS_COOKIE]) {
        jar = new Jar(stored.cookies);
        jarAt = Date.parse(stored.savedAt) || clock;
      }
      let rows = [];
      let listed = false;
      if (jar) {
        try {
          rows = await nerdyDayList(fetchImpl, jar, offset);
          listed = true;
          const unlocked = rows.filter((row) => row.tip).length;
          if (!rows.length || unlocked >= rows.length / 3) {
            saveNerdySession(dir, { jar, blockedAt: '' });
            blockedAt = '';
            return remember(rows);
          }
        } catch {
          listed = false;
        }
      }
      if (blockedRecently(blockedAt, clock)) {
        noteDevice();
        if (listed) return remember(rows, 'nerdytips login did not unlock the tips');
        return hit ? hit.rows : [];
      }
      // At most one fresh login per pull. Never call a reset-devices URL.
      jar = await nerdyLogin(fetchImpl, creds);
      jarAt = clock;
      blockedAt = '';
      saveNerdySession(dir, { jar, blockedAt: '' });
      rows = await nerdyDayList(fetchImpl, jar, offset);
      return remember(rows);
    } catch (error) {
      if (isDeviceBlocked(error)) {
        blockedAt = new Date(clock).toISOString();
        saveNerdySession(dir, { blockedAt });
        noteDevice();
        return hit ? hit.rows : [];
      }
      jar = null;
      status.note = `nerdytips pull failed: ${error instanceof Error ? error.message : error}`;
      log.error?.(`[codes] ${status.note}`);
      return hit ? hit.rows : [];
    }
  }

  async function gateFor(event) {
    const key = event.eventId;
    const hit = gates.get(key);
    if (hit && now() - hit.at < 6 * 3600_000) return hit.gate;
    const gate = await loadOverGate(event, { fetchImpl, cache, now: now() });
    gates.set(key, { at: now(), gate });
    return gate;
  }

  /**
   * Prepare the tips for one GMT day. Returns { ready, tips: Map(eventId → tip) }.
   * Each tip carries the mapped market, confidence, and (Over 2.5) the gate result.
   */
  async function prepare(dayIso, fixtures) {
    const clock = now();
    try { await probe(); } catch { /* status stays */ }
    const today = new Date(clock).toISOString().slice(0, 10);
    const offset = Math.round((Date.parse(`${dayIso}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
    if (offset < 0 || offset > 1) return { ready: false, tips: new Map(), note: 'day out of range' };
    const rows = await dayRows(offset);
    if (rows == null) return { ready: false, tips: new Map(), note: 'nerdytips login missing' };
    if (status.note === 'nerdytips device limit reached') {
      return { ready: false, tips: new Map(), note: status.note };
    }
    const matched = matchNerdyRows(rows.filter((row) => row.tip), fixtures, dayIso);
    const tips = new Map();
    for (const { row, event, score } of matched) {
      const market = nerdyMarket(row.tip);
      const tip = { ...row, market, nameScore: score, gate: null };
      // The Over 2.5 shots-on-target gate is no longer applied to the NerdyTips codes (5 Dec 2026), so no Sportradar calls are made here.
      tips.set(event.eventId, tip);
    }
    return { ready: true, tips, note: '', rows: rows.length, tipped: rows.filter((row) => row.tip).length };
  }

  return { prepare, status: () => ({ ...status }) };
}
