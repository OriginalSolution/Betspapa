/**
 * Ultimate pool API (admin only).
 *   POST   /api/ultimate/pool            store the day's pool (meta.date = today or tomorrow, GMT) and book it
 *          ?dryRun=1                     re-check and plan only: nothing is stored or booked (also when meta.test is true)
 *          ?rebook=1                     replace the day's unstarted Ultimate codes (otherwise a booked day stays as booked)
 *          ?wait=1                       answer after the booking finishes (up to 5 minutes) instead of at once
 *   GET    /api/ultimate/status?day=     stored pool meta, booking state, the day's codes, this week's bucket cut, log
 *   DELETE /api/ultimate/pool?day=       remove a stored pool and retire its unstarted codes (test clean-up)
 * Auth: the operator session cookie (POST /admin/login), or `Authorization: Bearer <ENGINE_RUN_TOKEN>` /
 * `Bearer <ULTIMATE_POOL_TOKEN>` when either is set on the server.
 */
import { hasSession } from './adminAuth.mjs';
import { parsePool } from './ultimate.mjs';

const BODY_LIMIT = 2_000_000;
const WAIT_MS = 5 * 60 * 1000;

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(data),
  });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        reject(Object.assign(new Error('The pool is too large (2 MB limit).'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(Object.assign(new Error('The pool is not valid JSON.'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

export function ultimateAuthorized(req, env = process.env) {
  const header = String(req.headers?.authorization || '');
  for (const name of ['ULTIMATE_POOL_TOKEN', 'ENGINE_RUN_TOKEN']) {
    const token = String(env[name] || '');
    if (token.length >= 16 && header === `Bearer ${token}`) return true;
  }
  return hasSession(req, env);
}

const isDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
const flag = (url, name) => ['1', 'true', 'yes'].includes(String(url.searchParams.get(name) || '').toLowerCase());

/** Compact plan for the API (no full leg objects). */
export function planSummary(plan) {
  return {
    day: plan.day,
    meta: plan.meta,
    offered: plan.offered,
    usable: plan.usable,
    short: plan.short,
    cuts: plan.cuts,
    dropped: plan.dropped,
    codes: plan.groups,
  };
}

export async function handleUltimateApi(req, res, url, { banker, now = () => Date.now(), log = console }) {
  if (url.pathname !== '/api/ultimate/pool' && url.pathname !== '/api/ultimate/status') return false;
  if (!banker?.ultimate) {
    sendJson(res, 503, { error: 'Ultimate is not available on this server.' });
    return true;
  }
  if (!ultimateAuthorized(req)) {
    sendJson(res, 401, { error: 'Admin session or token required.' });
    return true;
  }
  const today = new Date(now()).toISOString().slice(0, 10);
  const tomorrow = new Date(now() + 86400000).toISOString().slice(0, 10);
  try {
    if (url.pathname === '/api/ultimate/status' && req.method === 'GET') {
      const day = isDay(url.searchParams.get('day')) ? url.searchParams.get('day') : today;
      sendJson(res, 200, banker.ultimate.status(day));
      return true;
    }
    if (url.pathname === '/api/ultimate/pool' && req.method === 'DELETE') {
      const day = url.searchParams.get('day');
      if (!isDay(day)) {
        sendJson(res, 400, { error: 'day=YYYY-MM-DD is required.' });
        return true;
      }
      sendJson(res, 200, banker.ultimate.drop(day));
      return true;
    }
    if (url.pathname !== '/api/ultimate/pool' || req.method !== 'POST') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return true;
    }
    const parsed = parsePool(await readBody(req));
    const dryRun = flag(url, 'dryRun') || flag(url, 'dry') || parsed.meta.test;
    if (dryRun) {
      const plan = await banker.ultimate.plan(parsed, { clock: now() });
      sendJson(res, 200, { ok: true, dryRun: true, test: parsed.meta.test, stored: false, booked: false, plan: planSummary(plan) });
      return true;
    }
    const day = parsed.meta.date;
    if (day !== today && day !== tomorrow) {
      sendJson(res, 400, { error: `meta.date ${day} is not today (${today}) or tomorrow (GMT). Use ?dryRun=1 to check an older pool.` });
      return true;
    }
    const stored = banker.ultimate.store.savePool(parsed);
    if (!stored) {
      sendJson(res, 500, { error: 'The pool could not be saved on the server disk.' });
      return true;
    }
    banker.ultimate.store.note(`${day}: pool received (${parsed.legs.length} legs, ${parsed.invalid.length} invalid, busy ${parsed.meta.busy}, short ${parsed.meta.short})`);
    const run = banker.ultimate.book(day, { force: flag(url, 'rebook') });
    if (flag(url, 'wait')) {
      let timer;
      const result = await Promise.race([
        run,
        new Promise((resolve) => { timer = setTimeout(() => resolve(null), WAIT_MS); }),
      ]);
      clearTimeout(timer);
      if (result) {
        sendJson(res, 200, { ok: true, stored: true, day, booked: result.booked, state: result.state || '', reason: result.reason || '', codes: result.codes || [], plan: result.plan ? planSummary(result.plan) : null });
        return true;
      }
      sendJson(res, 202, { ok: true, stored: true, day, booked: false, state: 'booking', note: 'Still booking; read GET /api/ultimate/status.' });
      return true;
    }
    run.catch((error) => log.error?.(`[codes] ultimate: ${error instanceof Error ? error.message : error}`));
    sendJson(res, 202, { ok: true, stored: true, day, booked: false, state: 'booking', note: 'Booking started; read GET /api/ultimate/status.' });
    return true;
  } catch (error) {
    sendJson(res, Number(error?.status) || 500, { error: error instanceof Error ? error.message : 'Ultimate request failed' });
    return true;
  }
}
