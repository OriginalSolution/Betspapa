#!/usr/bin/env node
/**
 * Build team last-10 history on the box and push it to Betspapa for 80% Sure / 100-odds Sure.
 * Sportradar refuses Render (403) but answers the box, so the box reads each team's last games
 * (stats_team_lastx, the same loader the server uses) and POSTs them to /api/sure/history.
 *
 *   node scripts/sure-history-push.mjs                 fixtures kicking off in the next 40 h, push, wait for the booking pass
 *   node scripts/sure-history-push.mjs --hours 30      change the window
 *   node scripts/sure-history-push.mjs --dry-run       build and print counts, push nothing
 *   node scripts/sure-history-push.mjs --no-book       store only (no booking pass on the server)
 *   node scripts/sure-history-push.mjs --out FILE      also write the payload to FILE
 *   node scripts/sure-history-push.mjs --from-disk     VPS mode (scripts/jobs/run.mjs sure-history): fixtures from the API's kept
 *                                                      catalogue ($ENGINE_DATA_DIR/fixtures-catalogue.json, no extra SportyBet call)
 *   SURE_SOCKS=socks5h://127.0.0.1:41080               retry Sportradar 403/429 through that SOCKS proxy (VPS: WARP, read-only use)
 *   ADMIN_COOKIE                                       ready operator session cookie (the VPS job signs a 15-min one, server/jobs.mjs)
 *   ADMIN_EMAIL / ADMIN_PASSWORD                       operator login from the environment
 *
 * Fixtures come from SportyBet's public catalogue (loadUpcomingEvents, the same read the app uses). Youth,
 * reserve, women's, SRL and amateur fixtures are skipped first (sureFilterReason), so their teams are not fetched.
 * Auth: Bearer $SURE_HISTORY_TOKEN / $ULTIMATE_POOL_TOKEN / $ENGINE_RUN_TOKEN when set, else the operator login in
 * /home/box/secrets/betspapa-admin/{email,password}.txt (read here, never printed).
 * Env: BETSPAPA_API (default https://api.betspapa.com).
 * Exit: 0 pushed, 2 no fixtures or no history, 3 auth failed, 4 API error.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { loadHistories } from '../server/history.mjs';
import { teamUid } from '../server/occurrence.mjs';
import { loadUpcomingEvents, warmStartEvents } from '../server/upcoming.mjs';
import { socksFetch } from '../server/jobs.mjs';
import { sureFilterReason } from '../server/sureStrategies.mjs';
import { compactRow } from '../server/sureHistory.mjs';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const API = process.env.BETSPAPA_API || 'https://api.betspapa.com';
const SECRETS = process.env.BETSPAPA_ADMIN_SECRETS || '/home/box/secrets/betspapa-admin';
const hours = Number(value('--hours', 40)) || 40;
const out = (obj) => console.log(JSON.stringify(obj));

const step = (text) => console.error(`[sure-history ${new Date().toISOString().slice(11, 19)}] ${text}`);
step('reading fixtures');
const events = flag('--from-disk') ? warmStartEvents() : await loadUpcomingEvents();
if (flag('--from-disk') && !events.length) {
  out({ ok: false, error: 'no kept fixtures catalogue younger than 6 h in ENGINE_DATA_DIR' });
  process.exit(2);
}
step(`${events.length} fixtures read`);
const from = Date.now();
const to = from + hours * 3600_000;
const wanted = events.filter((event) => {
  const kick = Date.parse(event.kickoff || '') || event.kickMs || 0;
  return kick > from && kick < to;
});
const usable = wanted.filter((event) => !sureFilterReason(event));
const ids = [...new Set(usable.flatMap((event) => [teamUid(event.homeId), teamUid(event.awayId)]).filter(Number.isFinite))];
if (!ids.length) {
  out({ ok: false, error: 'no fixtures in the window', fixtures: wanted.length });
  process.exit(2);
}
const started = Date.now();
step(`reading history for ${ids.length} teams`);
const fetchImpl = process.env.SURE_SOCKS ? socksFetch(process.env.SURE_SOCKS) : fetch;
const loaded = await loadHistories(ids, { scoresOnly: true, log: () => {}, fetchImpl });
const teams = {};
let rows = 0;
for (const [uid, list] of loaded.histories) {
  const take = (list || []).filter((row) => row.ftHome != null).slice(0, 12).map(compactRow);
  if (take.length) {
    teams[uid] = take;
    rows += take.length;
  }
}
const summary = { fixtures: wanted.length, usableFixtures: usable.length, teamsAsked: ids.length, teamsWithHistory: Object.keys(teams).length, teamErrors: loaded.teamErrors, rows, buildSeconds: Math.round((Date.now() - started) / 1000) };
if (!summary.teamsWithHistory || loaded.teamErrors === loaded.teams) {
  out({ ok: false, error: 'no team history could be read from Sportradar', ...summary });
  process.exit(2);
}
const payload = { generatedAt: new Date().toISOString(), teams };
if (value('--out', '')) writeFileSync(value('--out', ''), JSON.stringify(payload));
if (flag('--dry-run')) {
  out({ ok: true, dryRun: true, ...summary, bytes: Buffer.byteLength(JSON.stringify(payload)) });
  process.exit(0);
}

async function authHeaders() {
  for (const name of ['SURE_HISTORY_TOKEN', 'ULTIMATE_POOL_TOKEN', 'ENGINE_RUN_TOKEN']) {
    if ((process.env[name] || '').length >= 16) return { Authorization: `Bearer ${process.env[name]}` };
  }
  if (process.env.ADMIN_COOKIE) return { Cookie: process.env.ADMIN_COOKIE };
  let email = process.env.ADMIN_EMAIL || '';
  let password = process.env.ADMIN_PASSWORD || '';
  if (!email || !password) try {
    email = readFileSync(`${SECRETS}/email.txt`, 'utf8').trim();
    password = readFileSync(`${SECRETS}/password.txt`, 'utf8').trim();
  } catch {
    return null;
  }
  const response = await fetch(`${API}/admin/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ email, password }),
    signal: AbortSignal.timeout(30_000),
  });
  const cookies = (response.headers.getSetCookie?.() || []).map((line) => line.split(';')[0]).filter((line) => line.startsWith('betspapa_admin'));
  return cookies.length ? { Cookie: cookies.join('; ') } : null;
}

step(`history built (${summary.teamsWithHistory} teams, ${rows} rows); pushing`);
const headers = await authHeaders();
if (!headers) {
  out({ ok: false, error: 'admin login failed or no credentials', ...summary });
  process.exit(3);
}
const query = flag('--no-book') ? '?book=0' : '?wait=1';
const response = await fetch(`${API}/api/sure/history${query}`, {
  method: 'POST',
  headers: { ...headers, 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' },
  body: gzipSync(JSON.stringify(payload)),
  signal: AbortSignal.timeout(6 * 60_000),
});
const body = await response.json().catch(() => ({}));
out({ ok: response.ok, status: response.status, ...summary, server: body });
process.exit(response.ok ? 0 : 4);
