#!/usr/bin/env node
/**
 * Betspapa autonomous jobs runner (VPS cron, no AI agent). See HANDOFF §5.13 and server/jobs.mjs.
 *   node scripts/jobs/run.mjs <job>     job: settle | refresh-index | sure-history | ultimate | qc | watchdog | weekly
 *   node scripts/jobs/run.mjs status    print the last run of every job
 * Env: ENGINE_DATA_DIR (default /opt/betspapa/data), BETSPAPA_LOCAL_API (default http://127.0.0.1:5700),
 *      BETSPAPA_SITE (default https://betspapa.com), JOBS_SOCKS (default socks5h://127.0.0.1:41080, read-only WARP use).
 * Exit 0 unless the job failed (1). A second copy of a running job exits 0 ("already running").
 * Never books by itself: the only actions are the engine's own normal path (POST /api/admin/cycle) and,
 * when /api/health is down twice outside the deploy windows, "pm2 reload betspapa-api". Never changes rules.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { JOBS, acquireLock, adminCookie, adminCredentials, appendIncident, checkMaster, inBlackout, isDisabled, jobsText, jobsView, nerdyOneLegMisses, pushVerdict, recordRun } from '../../server/jobs.mjs';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DATA = process.env.ENGINE_DATA_DIR || '/opt/betspapa/data';
const API = process.env.BETSPAPA_LOCAL_API || 'http://127.0.0.1:5700';
const SITE = process.env.BETSPAPA_SITE || 'https://betspapa.com';
const PUBLIC_API = process.env.BETSPAPA_PUBLIC_API || 'https://api.betspapa.com';
const SOCKS = process.env.JOBS_SOCKS ?? 'socks5h://127.0.0.1:41080';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (text) => console.log('[jobs ' + new Date().toISOString().slice(11, 19) + '] ' + text);
const minuteOfDay = () => new Date().getUTCHours() * 60 + new Date().getUTCMinutes();

function child(args, { timeoutMs = 30 * 60_000, env = {} } = {}) {
  return new Promise((resolve) => {
    const proc = spawn(process.execPath, args, { cwd: APP, env: { ...process.env, ENGINE_DATA_DIR: DATA, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (c) => { stdout += c; });
    proc.stderr.on('data', (c) => { stderr += c; });
    const timer = setTimeout(() => proc.kill('SIGTERM'), timeoutMs);
    proc.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code: code ?? (signal ? 124 : 1), stdout, stderr });
    });
  });
}

function shellCmd(cmd, args) {
  return new Promise((resolve) => {
    const proc = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    proc.stdout.on('data', (c) => { out += c; });
    proc.stderr.on('data', (c) => { out += c; });
    proc.on('close', (code) => resolve({ code, out }));
    proc.on('error', (error) => resolve({ code: 1, out: String(error) }));
  });
}

async function getJson(url, timeoutMs = 30_000, headers = {}) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(url.replace(/^https?:\/\/[^/]+/, '') + ' HTTP ' + response.status);
  return response.json();
}

async function httpStatus(url, timeoutMs = 30_000) {
  try {
    const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(timeoutMs), headers: { 'User-Agent': 'betspapa-jobs/1' } });
    return response.status;
  } catch {
    return 0;
  }
}

function countLines(file) {
  try { return readFileSync(file, 'utf8').split('\n').filter(Boolean).length; } catch { return 0; }
}

function linesFrom(file, start) {
  try {
    return readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(start).map((line) => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}

function lastJsonLine(text) {
  for (const line of String(text).trim().split('\n').reverse()) {
    try { const v = JSON.parse(line); if (v && typeof v === 'object') return v; } catch { /* not json */ }
  }
  return null;
}

/* ---------------- jobs ---------------- */

async function settle() {
  const file = join(DATA, 'learn', 'results.jsonl');
  const before = countLines(file);
  const out = await child(['scripts/learn.mjs', 'settle'], { timeoutMs: 50 * 60_000 });
  const line = (out.stdout.match(/\[learn\] settle: (.*)/) || [])[1] || '';
  if (out.code !== 0 || !line) return { status: 'fail', summary: 'learn.mjs settle exited ' + out.code + ': ' + (out.stderr || out.stdout).trim().slice(-300) };
  const misses = nerdyOneLegMisses(linesFrom(file, before));
  const summary = 'settle ' + line.slice(0, 300);
  if (misses.length) {
    const list = misses.map((m) => m.strategy + ' ' + m.code + ' (' + m.day + (m.onlyBadLuck ? ', bad luck' : '') + ')').join('; ');
    return { status: 'attention', summary: summary + ' | NerdyTips lost by one leg: ' + list, details: { nerdyOneLeg: misses } };
  }
  return { status: 'ok', summary };
}

async function refreshIndex() {
  const out = await child(['scripts/learn.mjs', 'refresh-index'], { timeoutMs: 30 * 60_000 });
  const text = (out.stdout.match(/\[learn\] refresh-index: (.*)/) || [])[1] || '';
  if (out.code !== 0 || !text) return { status: 'fail', summary: 'learn.mjs refresh-index exited ' + out.code + ': ' + (out.stderr || out.stdout).trim().slice(-300) };
  if (/folded in/.test(text)) return { status: 'ok', summary: text.slice(0, 400) };
  if (/failed/.test(text)) return { status: 'fail', summary: text.slice(0, 400) };
  return { status: 'attention', summary: text.slice(0, 400) }; // kept the previous model, or too few tips
}

async function sureHistory() {
  const creds = adminCredentials();
  if (!creds) return { status: 'fail', summary: 'no operator login in env.json' };
  const out = await child(['scripts/sure-history-push.mjs', '--from-disk'], {
    timeoutMs: 15 * 60_000,
    env: { BETSPAPA_API: API, SURE_SOCKS: SOCKS, ADMIN_EMAIL: creds.email, ADMIN_PASSWORD: creds.password },
  });
  const res = lastJsonLine(out.stdout);
  if (!res) return { status: 'fail', summary: 'sure-history-push exited ' + out.code + ': ' + out.stderr.trim().slice(-300) };
  const base = (res.teamsWithHistory ?? 0) + '/' + (res.teamsAsked ?? 0) + ' teams, ' + (res.rows ?? 0) + ' rows, ' + (res.teamErrors ?? 0) + ' team errors, ' + (res.usableFixtures ?? 0) + ' fixtures';
  if (!res.ok) return { status: 'fail', summary: 'push failed (' + (res.error || 'HTTP ' + res.status) + '); ' + base };
  const server = res.server || {};
  const codes = (server.sure || []).map((row) => row.id + ' ' + ((row.codes || []).map((c) => c.code).filter(Boolean).join('/') || 'none' + (row.empty ? ' (' + String(row.empty).slice(0, 60) + ')' : ''))).join(', ');
  const share = res.teamsAsked ? res.teamsWithHistory / res.teamsAsked : 0;
  return { status: share < 0.5 ? 'attention' : 'ok', summary: 'pushed ' + base + (codes ? '; codes: ' + codes.slice(0, 200) : '') };
}

async function ultimate() {
  const day = new Date().toISOString().slice(0, 10);
  let st = null;
  try { st = JSON.parse(readFileSync(join(DATA, 'ultimate', 'status.json'), 'utf8')).days?.[day] || null; } catch { st = null; }
  if (!st) {
    return minuteOfDay() >= 630
      ? { status: 'fail', summary: 'no Ultimate pool for ' + day + ' by 10:30 GMT (Ra Strategies pushes it from the build box)' }
      : { status: 'waiting', summary: 'no Ultimate pool for ' + day + ' yet' };
  }
  const codes = st.codes || [];
  if (codes.length) return { status: 'ok', summary: day + ' booked: ' + codes.join(', ') };
  if (st.state === 'booking') return { status: 'waiting', summary: day + ' still booking' };
  if ((st.usable || 0) < 5) return { status: 'attention', summary: day + ': only ' + (st.usable || 0) + ' usable of ' + (st.offered || 0) + ' pool legs (' + (st.dropped || 0) + ' dropped), fewer than 5, no code' };
  return { status: 'attention', summary: day + ': pool stored, ' + st.usable + ' usable legs, no code yet (state ' + st.state + (st.error ? ', ' + st.error : '') + '); the banker retries every 10 min' };
}

async function healthOk() {
  try {
    const h = await getJson(API + '/api/health', 30_000);
    return { ok: h?.ok === true, health: h };
  } catch (error) {
    return { ok: false, error: String(error?.message || error) };
  }
}

async function qc() {
  const fixes = [];
  const problems = [];
  const notes = [];
  // 1. API health; self-heal only by reloading betspapa-api, never inside a deploy window.
  let h = await healthOk();
  if (!h.ok) { await sleep(30_000); h = await healthOk(); }
  if (!h.ok) {
    if (inBlackout()) problems.push('API health down (' + (h.error || 'ok=false') + '); inside a deploy window, no reload');
    else {
      const r = await shellCmd('pm2', ['reload', 'betspapa-api']);
      fixes.push('pm2 reload betspapa-api (exit ' + r.code + ')');
      await sleep(45_000);
      h = await healthOk();
      if (!h.ok) problems.push('API health still down after reload (' + (h.error || 'ok=false') + ')');
    }
  }
  if (h.ok && h.health?.guardian && h.health.guardian !== 'ok') notes.push('guardian ' + h.health.guardian + ': ' + String(h.health.reason || '').slice(0, 120));
  // 2. Public site and public API through nginx.
  for (const [name, url] of [['betspapa.com', SITE], ['api.betspapa.com/api/health', PUBLIC_API + '/api/health']]) {
    let code = await httpStatus(url);
    if (code !== 200) { await sleep(20_000); code = await httpStatus(url); }
    if (code !== 200) problems.push(name + ' answered ' + (code || 'no response'));
  }
  // 3. Master codes on the 5 desks; legs booked after kick-off or below 1.20.
  let master = null;
  try { master = checkMaster(await getJson(API + '/api/engine', 60_000)); } catch (error) { problems.push('/api/engine: ' + (error?.message || error)); }
  if (master && (!master.fresh || master.missing.length)) {
    const creds = adminCredentials();
    const cookie = creds ? await adminCookie(API, creds).catch(() => null) : null;
    if (cookie) {
      const resp = await fetch(API + '/api/admin/cycle', { method: 'POST', headers: { Cookie: cookie }, signal: AbortSignal.timeout(10 * 60_000) }).catch((error) => ({ status: String(error?.message || error) }));
      fixes.push('ran the engine booking cycle (POST /api/admin/cycle: ' + resp.status + ')');
      await sleep(60_000);
      try { master = checkMaster(await getJson(API + '/api/engine', 60_000)); } catch { /* keep the first verdict */ }
    } else problems.push('could not log in to run a booking cycle');
  }
  if (master) {
    const final = minuteOfDay() >= 325; // from 05:25 GMT missing codes are a failure
    for (const issue of master.issues) {
      const isCodes = /no master code|not booked today/.test(issue);
      if (isCodes && !final) notes.push(issue + ' (re-checked at 05:30)');
      else problems.push(issue);
    }
  }
  const deskLine = master ? Object.entries(master.desks).map(([d, c]) => d + ' ' + (c.join('/') || '-')).join(', ') : '';
  const summary = [problems.length ? 'PROBLEMS: ' + problems.join('; ') : 'all checks ok', deskLine && 'master ' + deskLine, notes.join('; '), fixes.length ? 'fixes: ' + fixes.join('; ') : ''].filter(Boolean).join(' | ');
  return { status: problems.length ? 'fail' : fixes.length ? 'attention' : 'ok', summary, fixes, details: { problems, notes, bookedAt: master?.bookedAt || null } };
}

async function watchdog() {
  let health;
  try { health = await getJson(API + '/api/health', 30_000); } catch (error) { return { status: 'fail', summary: 'health unreachable: ' + (error?.message || error) }; }
  const v = pushVerdict(health);
  return { status: v.ok ? 'ok' : 'fail', summary: (v.ok ? 'alerts ok: ' : 'ALERTS BLIND/UNRELIABLE: ') + v.message.slice(0, 200) };
}

async function weekly() {
  const out = await child(['scripts/learn.mjs', 'weekly'], { timeoutMs: 10 * 60_000 });
  if (out.code !== 0) return { status: 'fail', summary: 'learn.mjs weekly exited ' + out.code + ': ' + out.stderr.trim().slice(-300) };
  const lines = out.stdout.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  return { status: 'ok', summary: 'review written to learn/reviews (suggestions only, no rule changed): ' + lines.slice(0, 2).join(' ').slice(0, 300) };
}

const RUN = { settle, 'refresh-index': refreshIndex, 'sure-history': sureHistory, ultimate, qc, watchdog, weekly };

/* ---------------- main ---------------- */

const [job] = process.argv.slice(2);
if (job === 'status') {
  process.stdout.write(jobsText(jobsView(DATA)));
  process.exit(0);
}
if (!RUN[job] || !JOBS[job]) {
  console.error('usage: run.mjs <' + Object.keys(RUN).join('|') + '|status>');
  process.exit(64);
}
if (isDisabled(DATA, job)) {
  log(job + ' is disabled (' + join(DATA, 'jobs', 'disabled') + '), skipped');
  process.exit(0);
}
const release = acquireLock(DATA, job);
if (!release) {
  log(job + ' is already running, skipped');
  process.exit(0);
}
const started = Date.now();
let result;
try {
  result = await RUN[job]();
} catch (error) {
  result = { status: 'fail', summary: 'crashed: ' + String(error?.stack || error).slice(0, 400) };
} finally {
  release();
}
result.durationMs = Date.now() - started;
const saved = recordRun(DATA, job, result);
log(job + ' ' + result.status + ' in ' + Math.round(result.durationMs / 1000) + 's: ' + result.summary);
if (result.status === 'fail' || result.status === 'attention') {
  appendIncident(DATA, {
    code: 'job:' + job,
    level: result.status === 'fail' && (saved.alert || job === 'qc') ? 'failure' : 'attention',
    fixed: Boolean(result.fixes?.length) && result.status !== 'fail',
    message: result.summary.slice(0, 500),
    fix: (result.fixes || []).join(' '),
    failStreak: saved.failStreak,
  });
}
process.exit(result.status === 'fail' ? 1 : 0);
