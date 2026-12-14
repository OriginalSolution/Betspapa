import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localAdminCookie, acquireLock, appendIncident, checkMaster, inBlackout, isDisabled, jobsText, jobsView, nerdyOneLegMisses, pushVerdict, recordRun } from './jobs.mjs';
import { verifySession } from './adminAuth.mjs';
import { TIP_MARKETS, refreshIndexGuarded } from './ntIndex.mjs';

const TIP = Object.keys(TIP_MARKETS)[0];

const tmp = () => mkdtempSync(join(tmpdir(), 'bpjobs-'));

test('deploy windows: 09:00-09:30 and 20:45-21:20 GMT', () => {
  assert.equal(inBlackout(new Date('2026-12-14T09:00:00Z')), true);
  assert.equal(inBlackout(new Date('2026-12-14T09:29:59Z')), true);
  assert.equal(inBlackout(new Date('2026-12-14T09:30:00Z')), false);
  assert.equal(inBlackout(new Date('2026-12-14T20:44:00Z')), false);
  assert.equal(inBlackout(new Date('2026-12-14T20:50:00Z')), true);
  assert.equal(inBlackout(new Date('2026-12-14T21:10:00Z')), true);
  assert.equal(inBlackout(new Date('2026-12-14T05:00:00Z')), false);
});

test('lock: one holder at a time, released, and a dead holder is taken over', () => {
  const dir = tmp();
  const release = acquireLock(dir, 'settle');
  assert.ok(release);
  assert.equal(acquireLock(dir, 'settle'), null);
  release();
  const again = acquireLock(dir, 'settle');
  assert.ok(again);
  again();
  mkdirSync(join(dir, 'jobs'), { recursive: true });
  writeFileSync(join(dir, 'jobs', 'qc.lock'), '999999');
  const stale = acquireLock(dir, 'qc');
  assert.ok(stale);
  stale();
});

test('recordRun keeps a fail streak and alerts on the second fail; view lists every job', () => {
  const dir = tmp();
  assert.equal(recordRun(dir, 'watchdog', { status: 'fail', summary: 'x' }).alert, false);
  assert.equal(recordRun(dir, 'watchdog', { status: 'skipped', summary: 'x' }).failStreak, 1);
  assert.equal(recordRun(dir, 'watchdog', { status: 'fail', summary: 'x' }).alert, true);
  assert.equal(recordRun(dir, 'watchdog', { status: 'ok', summary: 'fine' }).failStreak, 0);
  const view = jobsView(dir);
  assert.equal(view.jobs.length, 7);
  assert.equal(view.jobs.find((j) => j.job === 'watchdog').status, 'ok');
  assert.equal(view.jobs.find((j) => j.job === 'settle').status, 'never');
  assert.equal(view.recent.length, 4);
  assert.match(jobsText(view), /watchdog\s+ok/);
  appendIncident(dir, { code: 'job:qc', level: 'attention', message: 'm' });
  assert.match(readFileSync(join(dir, 'incidents.jsonl'), 'utf8'), /"source":"jobs".*"code":"job:qc"/);
  mkdirSync(join(dir, 'jobs', 'disabled'), { recursive: true });
  writeFileSync(join(dir, 'jobs', 'disabled', 'qc'), '');
  assert.equal(isDisabled(dir, 'qc'), true);
  assert.equal(isDisabled(dir, 'settle'), false);
});

test('checkMaster: fresh codes on all desks pass; missing desk, stale, started and low odds legs are issues', () => {
  const now = Date.parse('2026-12-14T05:00:00Z');
  const books = Object.fromEntries(['sportybet', 'footballcom', 'msport', 'betika', 'betpawa'].map((d) => [d, { parts: [{ code: 'C' + d }] }]));
  const good = { master: { bookedAt: '2026-12-14T04:46:00Z', books, legs: [{ match: 'A v B', kickoff: '2026-12-14T12:00:00Z', odds: 1.3 }] } };
  assert.equal(checkMaster(good, now).ok, true);
  const bad = structuredClone(good);
  bad.master.books.betika = { parts: [], error: 'timeout' };
  bad.master.legs.push({ match: 'C v D', kickoff: '2026-12-14T04:00:00Z', odds: 1.15 });
  const v = checkMaster(bad, now);
  assert.deepEqual(v.missing, ['betika']);
  assert.equal(v.issues.length, 3);
  const stale = structuredClone(good);
  stale.master.bookedAt = '2026-12-13T04:46:00Z';
  assert.equal(checkMaster(stale, now).fresh, false);
  assert.equal(checkMaster({}, now).ok, false);
});

test('pushVerdict and NerdyTips one-leg misses', () => {
  assert.equal(pushVerdict({ push: true, checks: [{ id: 'push', ok: true, message: 'Live feed is current.' }] }).ok, true);
  assert.equal(pushVerdict({ push: true, checks: [{ id: 'push', ok: false, message: 'blind' }] }).ok, false);
  const rows = [
    { type: 'code', strategy: 'nerdytreble', result: 'lost', missedBy: 1, code: 'A' },
    { type: 'code', strategy: 'master-asc', result: 'lost', missedBy: 1, code: 'B' },
    { type: 'code', strategy: 'nerdyladder', result: 'lost', missedBy: 2, code: 'C' },
    { type: 'leg', strategy: 'nerdytips', result: 'bust' },
  ];
  assert.deepEqual(nerdyOneLegMisses(rows).map((r) => r.code), ['A']);
});

test('refreshIndexGuarded keeps the previous model when a run folds in fewer tips', () => {
  const dir = tmp();
  const tip = (i, date) => ({ date, country: 'France', league: 'Ligue 2', tip: TIP, odds: 1.3, confidence: 80, won: i % 3 !== 0, home: 'H' + i, away: 'A' + i });
  const many = Array.from({ length: 60 }, (_, i) => tip(i, '2026-12-05'));
  const first = refreshIndexGuarded({ dataDir: dir, rows: many });
  assert.equal(first.kept, false);
  const model = readFileSync(join(dir, 'learn', 'ntScoreModel.json'), 'utf8');
  const fewer = refreshIndexGuarded({ dataDir: dir, rows: many.slice(0, 10) });
  assert.equal(first.added, 60);
  {
    assert.equal(fewer.kept, true);
    assert.equal(readFileSync(join(dir, 'learn', 'ntScoreModel.json'), 'utf8'), model);
    const meta = JSON.parse(readFileSync(join(dir, 'learn', 'ntScoreModel.meta.json'), 'utf8'));
    assert.equal(meta.tipsAdded, first.added);
    assert.equal(meta.rejected.tipsAdded, fewer.added);
  }
  const more = refreshIndexGuarded({ dataDir: dir, rows: many });
  assert.equal(more.kept, false);
  assert.ok(existsSync(join(dir, 'learn', 'ntScoreModel.meta.json')));
});

test('localAdminCookie signs a session the API accepts, and expires', () => {
  const env = { ADMIN_PASSWORD_HASH: 'scrypt$abc$def' };
  const now = Date.parse('2026-12-14T05:00:00Z');
  const cookie = localAdminCookie('/nonexistent', env, now, 900);
  assert.match(cookie, /^betspapa_admin=/);
  const token = decodeURIComponent(cookie.split('=').slice(1).join('='));
  assert.equal(verifySession(token, env.ADMIN_PASSWORD_HASH, now + 60_000), true);
  assert.equal(verifySession(token, env.ADMIN_PASSWORD_HASH, now + 901_000), false);
  assert.equal(localAdminCookie('/nonexistent', {}, now), null);
});
