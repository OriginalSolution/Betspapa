/**
 * Autonomous daily jobs (no AI agent, no build box): shared helpers for scripts/jobs/run.mjs and the
 * admin view GET /api/admin/jobs. Everything lives in $ENGINE_DATA_DIR/jobs (VPS: /opt/betspapa/data/jobs):
 *   status.json        last run of every job (time, status, summary, fail streak)
 *   runs.jsonl         one row per run (append-only, trimmed to the last 2000 rows)
 *   logs/<job>.log     stdout/stderr of the cron wrapper
 *   disabled/<job>     touch to skip a job (disabled/all skips every job)
 * Problems also go to $ENGINE_DATA_DIR/incidents.jsonl (the guardian's file) with code "job:<name>".
 * See HANDOFF §5.13.
 */
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

/** Job catalogue: schedule text is informational (the VPS crontab is the source of truth, scripts/jobs/install-cron.sh). */
export const JOBS = {
  settle: { schedule: '03:00 daily', what: 'learn.mjs settle (capture + grade booked codes)' },
  'refresh-index': { schedule: '06:30 daily', what: 'learn.mjs refresh-index (NerdyTips league index), keeps the previous model if fewer tips' },
  'sure-history': { schedule: '07:30 and 20:30 daily', what: 'S35/S36 team history from Sportradar (WARP) pushed to /api/sure/history' },
  ultimate: { schedule: '09:40 and 10:40 daily', what: 'checks the Ultimate pool and codes (the banker books a pushed pool by itself)' },
  qc: { schedule: '05:00 and 05:30 daily', what: 'master codes on 5 desks, started legs, odds >= 1.20, /api/health, betspapa.com' },
  watchdog: { schedule: 'every 30 min 11:00-23:30', what: 'alerts heartbeat (/api/health push check)' },
  weekly: { schedule: 'Mondays 08:45', what: 'learn.mjs weekly (writes the review file only; never changes rules)' },
};

export const DESKS = ['sportybet', 'footballcom', 'msport', 'betika', 'betpawa'];

export const jobsDir = (dataDir) => join(dataDir, 'jobs');

function readJson(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export function readStatus(dataDir) {
  return readJson(join(jobsDir(dataDir), 'status.json'), {});
}

export function readRuns(dataDir, limit = 50) {
  try {
    const lines = readFileSync(join(jobsDir(dataDir), 'runs.jsonl'), 'utf8').split('\n').filter(Boolean);
    return lines.slice(-limit).map((line) => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean).reverse();
  } catch {
    return [];
  }
}

export function isDisabled(dataDir, job) {
  const dir = join(jobsDir(dataDir), 'disabled');
  return existsSync(join(dir, 'all')) || existsSync(join(dir, job));
}

/** GMT windows where nothing may be redeployed or reloaded: 09:00-09:30 and 20:45-21:20. */
export function inBlackout(at = new Date()) {
  const m = at.getUTCHours() * 60 + at.getUTCMinutes();
  return (m >= 540 && m < 570) || (m >= 1245 && m < 1280);
}

const ALIVE = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
};

/** Exclusive per-job lock file (pid inside). A lock left by a dead process is taken over. Returns a release fn or null. */
export function acquireLock(dataDir, job, pid = process.pid) {
  const dir = jobsDir(dataDir);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, job + '.lock');
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = openSync(file, 'wx');
      writeSync(fd, String(pid));
      closeSync(fd);
      return () => { try { unlinkSync(file); } catch { /* gone */ } };
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      const owner = Number(readFileSync(file, 'utf8').trim());
      if (Number.isFinite(owner) && owner > 0 && ALIVE(owner)) return null;
      try { unlinkSync(file); } catch { /* raced */ }
    }
  }
  return null;
}

export function appendIncident(dataDir, row, now = new Date()) {
  appendFileSync(join(dataDir, 'incidents.jsonl'), JSON.stringify({ at: now.toISOString(), source: 'jobs', ...row }) + '\n');
}

/**
 * Store a finished run. status: ok | attention | fail | skipped | waiting.
 * failStreak counts consecutive fail runs; alert is true on the 2nd fail in a row (and every fail after).
 */
export function recordRun(dataDir, job, run, now = new Date()) {
  const dir = jobsDir(dataDir);
  mkdirSync(dir, { recursive: true });
  const all = readStatus(dataDir);
  const prev = all[job] || {};
  const failStreak = run.status === 'fail' ? (prev.failStreak || 0) + 1 : run.status === 'skipped' ? prev.failStreak || 0 : 0;
  const row = {
    job,
    lastRunAt: now.toISOString(),
    status: run.status,
    summary: String(run.summary || '').slice(0, 600),
    durationMs: run.durationMs ?? null,
    failStreak,
    lastOkAt: run.status === 'ok' ? now.toISOString() : prev.lastOkAt || null,
    details: run.details ?? null,
  };
  all[job] = row;
  const tmp = join(dir, 'status.json.tmp');
  writeFileSync(tmp, JSON.stringify(all, null, 1));
  renameSync(tmp, join(dir, 'status.json'));
  const runs = join(dir, 'runs.jsonl');
  appendFileSync(runs, JSON.stringify({ job, at: row.lastRunAt, status: row.status, summary: row.summary, durationMs: row.durationMs }) + '\n');
  try {
    const lines = readFileSync(runs, 'utf8').split('\n').filter(Boolean);
    if (lines.length > 2400) writeFileSync(runs, lines.slice(-2000).join('\n') + '\n');
  } catch { /* keep going */ }
  return { ...row, alert: failStreak >= 2 };
}

/** Admin view: every catalogued job with its last run (or "never"), plus the last runs. */
export function jobsView(dataDir, now = Date.now()) {
  const status = readStatus(dataDir);
  const jobs = Object.entries(JOBS).map(([name, info]) => {
    const s = status[name];
    return {
      job: name,
      schedule: info.schedule + ' GMT',
      what: info.what,
      disabled: isDisabled(dataDir, name),
      lastRunAt: s?.lastRunAt || null,
      agoMinutes: s?.lastRunAt ? Math.round((now - Date.parse(s.lastRunAt)) / 60_000) : null,
      status: s?.status || 'never',
      summary: s?.summary || '',
      failStreak: s?.failStreak || 0,
      lastOkAt: s?.lastOkAt || null,
    };
  });
  return { generatedAt: new Date(now).toISOString(), jobs, recent: readRuns(dataDir, 40) };
}

export function jobsText(view) {
  const lines = ['Betspapa jobs (GMT) ' + view.generatedAt, ''];
  for (const j of view.jobs) {
    lines.push((j.job + '               ').slice(0, 15) + (j.status + '          ').slice(0, 10) + (j.lastRunAt ? j.lastRunAt.slice(0, 16).replace('T', ' ') : 'never           ') + '  ' + j.schedule + (j.disabled ? '  [DISABLED]' : ''));
    if (j.summary) lines.push('    ' + j.summary);
  }
  return lines.join('\n') + '\n';
}

/** Master slip check on /api/engine. Fresh = bookedAt within maxAgeH and on the same GMT day as now. */
export function checkMaster(engine, now = Date.now(), { maxAgeH = 26, minOdds = 1.2 } = {}) {
  const issues = [];
  const master = engine?.master;
  const desks = {};
  if (!master) return { ok: false, issues: ['no master slip on /api/engine'], desks, missing: DESKS.slice() };
  const booked = Date.parse(master.bookedAt || '');
  const today = new Date(now).toISOString().slice(0, 10);
  const fresh = Number.isFinite(booked) && now - booked < maxAgeH * 3600_000 && new Date(booked).toISOString().slice(0, 10) === today;
  if (!fresh) issues.push('master slip not booked today (bookedAt ' + (master.bookedAt || 'none') + ')');
  const missing = [];
  for (const desk of DESKS) {
    const book = master.books?.[desk];
    const codes = (book?.parts || []).map((part) => part?.code).filter(Boolean);
    desks[desk] = codes;
    if (!codes.length) {
      missing.push(desk);
      issues.push(desk + ': no master code' + (book?.error ? ' (' + String(book.error).slice(0, 80) + ')' : ''));
    }
  }
  const legs = Array.isArray(master.legs) ? master.legs : [];
  const started = Number.isFinite(booked) ? legs.filter((leg) => Date.parse(leg.kickoff || '') < booked) : [];
  if (started.length) issues.push(started.length + ' leg(s) booked after kick-off: ' + started.slice(0, 3).map((leg) => leg.match).join('; '));
  const low = legs.filter((leg) => Number(leg.odds) > 0 && Number(leg.odds) < minOdds);
  if (low.length) issues.push(low.length + ' leg(s) below ' + minOdds + ': ' + low.slice(0, 3).map((leg) => leg.match + ' @' + leg.odds).join('; '));
  return { ok: issues.length === 0, fresh, issues, desks, missing, legs: legs.length, bookedAt: master.bookedAt || null };
}

/** Same verdict as scripts/push-watchdog.sh: the public /api/health push check must be ok and push true. */
export function pushVerdict(health) {
  const check = (health?.checks || []).find((c) => c?.id === 'push');
  return { ok: Boolean(check?.ok) && health?.push === true, message: check?.message || 'no push check' };
}

/**
 * fetch with a SOCKS fallback: a 403/429 or a network error is retried with curl through socks (e.g. Sheba's WARP
 * proxy socks5h://127.0.0.1:41080, read-only use). Returns a standard Response.
 */
export function socksFetch(socks, fetchImpl = fetch) {
  const viaCurl = (url, headers = {}) => new Promise((resolve) => {
    const args = ['-sS', '-m', '25', '-x', socks, '-w', '\n%{http_code}'];
    for (const [k, v] of Object.entries(headers)) args.push('-H', k + ': ' + v);
    args.push(url);
    const child = spawn('curl', args, { stdio: ['ignore', 'pipe', 'ignore'] });
    const chunks = [];
    child.stdout.on('data', (c) => chunks.push(c));
    child.on('close', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      const cut = text.lastIndexOf('\n');
      const status = Number(text.slice(cut + 1)) || 502;
      resolve(new Response(status === 204 ? null : text.slice(0, Math.max(0, cut)), { status: status >= 200 && status <= 599 ? status : 502 }));
    });
    child.on('error', () => resolve(new Response('', { status: 502 })));
  });
  return async (url, options = {}) => {
    const headers = options.headers || {};
    if (!socks) return fetchImpl(url, options);
    try {
      const response = await fetchImpl(url, options);
      if (response.status !== 403 && response.status !== 429) return response;
    } catch {
      /* network error: try the proxy */
    }
    return viaCurl(String(url), headers);
  };
}

/** Only the two operator login keys are taken from env.json; nothing else is read or printed. */
export function adminCredentials(file = '/opt/betspapa/env.json', env = process.env) {
  if (env.ADMIN_EMAIL && env.ADMIN_PASSWORD) return { email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD };
  const all = readJson(file, null);
  if (!all?.ADMIN_EMAIL || !all?.ADMIN_PASSWORD) return null;
  return { email: all.ADMIN_EMAIL, password: all.ADMIN_PASSWORD };
}

/** POST /admin/login and return the session Cookie header, or null. */
export async function adminCookie(api, creds, fetchImpl = fetch) {
  if (!creds) return null;
  const response = await fetchImpl(api + '/admin/login', {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ email: creds.email, password: creds.password }),
    signal: AbortSignal.timeout(30_000),
  });
  const cookies = (response.headers.getSetCookie?.() || []).map((line) => line.split(';')[0]).filter((line) => line.startsWith('betspapa_admin'));
  return cookies.length ? cookies.join('; ') : null;
}

/** New code rows in results.jsonl that a NerdyTips-family code lost by exactly one leg (not only bad luck). */
export function nerdyOneLegMisses(rows) {
  return rows.filter((row) => row?.type === 'code' && /^nerdy/.test(String(row.strategy || '')) && row.result === 'lost' && row.missedBy === 1);
}
