import test from 'node:test';
import assert from 'node:assert/strict';
import {
  nerdyMarket, parseNerdyList, lazyGroupKeys, matchNerdyRows, overGate, nerdyCredentials, createNerdyFeed,
  nerdyLogin, NerdyLoginError, isDeviceBlocked, NT_O25_MIN_SOT, leagueSeason, NT_SESSION_FILE,
} from './nerdyTips.mjs';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nerdySkipReason, pickNerdyTips, rulesForExtra, pickStrategy, buildIndexes, extraPriceOf } from './extraStrategies.mjs';

const DAY = '2026-12-04';
const KICK = Date.parse('2026-12-04T19:30:00Z');

function anchor(id, sr) {
  return `<a href="/match-details/x-vs-y-prediction-${id}" data-match="${id}" data-kick="19:30" class="row"> <span class="sr-only">${sr}</span><b>..</b></a>`;
}

test('NerdyTips tip text maps to Betspapa markets; DC12, handicap and unknown tips are not bookable', () => {
  assert.equal(nerdyMarket('home team wins'), 'home');
  assert.equal(nerdyMarket('away team wins or draw'), 'dc-x2');
  assert.equal(nerdyMarket('home team wins or draw'), 'dc-1x');
  assert.equal(nerdyMarket('maximum 2 total goals'), 'under25');
  assert.equal(nerdyMarket('maximum 3 total goals'), 'under35');
  assert.equal(nerdyMarket('at least 3 goals scored'), 'over25');
  assert.equal(nerdyMarket('at least 2 goals scored'), 'over15');
  assert.equal(nerdyMarket('both teams will score'), 'btts');
  assert.equal(nerdyMarket('home team will score ≥2 goals'), 'home-over15');
  assert.equal(nerdyMarket('away team scores'), 'away-score');
  assert.equal(nerdyMarket('home or away team wins'), 'dc-12');
  assert.equal(nerdyMarket('home wins by at least 2 goals'), '');
  assert.equal(nerdyMarket('something new'), '');
});

test('parseNerdyList reads the screen-reader line, with and without an unlocked tip', () => {
  const html = [
    anchor(1, 'Toulouse vs Paris Saint Germain, Ligue 1, kick-off 19:45. Odds: 6.80 home, 5.10 draw, 1.47 away. Best tip: away team wins, odds 1.47, confidence 10/10.'),
    anchor(2, 'Bologna vs AS Roma, Serie A, kick-off 19:45. Odds: 4.75 home, 3.80 draw, 1.85 away.'),
    anchor(1, 'duplicate'),
    '<div data-lg-k="g1"></div><div data-lg-k="g2"></div>',
  ].join('\n');
  const rows = parseNerdyList(html);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].tip, 'away team wins');
  assert.equal(rows[0].tipOdds, 1.47);
  assert.equal(rows[0].confidence, 10);
  assert.equal(rows[1].tip, '');
  assert.deepEqual(lazyGroupKeys(html), ['g1', 'g2']);
});

test('matchNerdyRows ties a tip to the fixture at the same kick-off with close team names', () => {
  const rows = [{ id: '1', kick: '19:30', home: 'Wimborne Town', away: 'Bradford', tip: 'away team wins', confidence: 8 }];
  const fixtures = [
    { eventId: 'sr:match:1', home: 'Wimborne Town', away: 'Bradford City FC', kickMs: KICK },
    { eventId: 'sr:match:2', home: 'Leeds', away: 'Hull', kickMs: KICK },
    { eventId: 'sr:match:3', home: 'Wimborne Town', away: 'Bradford City FC', kickMs: KICK + 5 * 3600_000 },
  ];
  const out = matchNerdyRows(rows, fixtures, DAY);
  assert.equal(out.length, 1);
  assert.equal(out[0].event.eventId, 'sr:match:1');
  assert.equal(matchNerdyRows([{ ...rows[0], home: 'Arsenal', away: 'Chelsea' }], fixtures, DAY).length, 0);
});

function rows(teamId, { home, n, gf, ga, season = 9, startUts = 1_790_000_000 }) {
  return Array.from({ length: n }, (_, i) => ({
    matchId: Number(`${teamId}${home ? 1 : 2}${i}`), uts: startUts + i * 86400, teamIsHome: home, neutral: false,
    ftHome: home ? gf : ga, ftAway: home ? ga : gf, tournament: 'League', seasonId: season,
  }));
}

test('Over 2.5 gate: SOT, BTTS and last-6 thresholds, and at least 6 venue games each', () => {
  const homeRows = [...rows(1, { home: true, n: 6, gf: 2, ga: 1 }), ...rows(1, { home: false, n: 6, gf: 2, ga: 2 })];
  const awayRows = [...rows(2, { home: false, n: 6, gf: 2, ga: 2 }), ...rows(2, { home: true, n: 6, gf: 1, ga: 2 })];
  const cutMs = Date.parse('2027-01-01T00:00:00Z');
  const sot = new Map();
  for (const r of [...homeRows, ...awayRows]) sot.set(r.matchId, { home: 5, away: 4 });
  const pass = overGate({ homeRows, awayRows, sot, cutMs });
  assert.equal(pass.ok, true, pass.reason);
  assert.ok(pass.stats.sot >= NT_O25_MIN_SOT);
  const low = new Map([...sot.keys()].map((k) => [k, { home: 3, away: 3 }]));
  assert.match(overGate({ homeRows, awayRows, sot: low, cutMs }).reason, /shots on target/);
  const few = overGate({ homeRows: homeRows.slice(1), awayRows, sot, cutMs });
  assert.match(few.reason, /under 6 league games/);
  assert.match(overGate({ homeRows, awayRows, sot: new Map(), cutMs }).reason, /missing/);
  const otherSeason = awayRows.map((r) => ({ ...r, seasonId: 10 }));
  assert.match(overGate({ homeRows, awayRows: otherSeason, sot, cutMs }).reason, /no shared league season/);
  assert.equal(leagueSeason(homeRows, cutMs), 9);
});

function event(over = {}) {
  return {
    eventId: 'sr:match:77', matchId: 77, home: 'Alpha', away: 'Beta', homeId: 'sr:competitor:1', awayId: 'sr:competitor:2',
    country: 'England', tournament: 'Championship', kickMs: KICK, hpos: 3, apos: 12, tableN: 24, tableSource: 'live',
    odds: { home: 1.4, away: 6, 'dc-1x': 1.25, 'dc-x2': 1.6, 'dc-12': 1.2, 'over-25': 1.45, 'under-25': 1.4, 'over-15': 1.25, 'home-over-05': 1.2 },
    ...over,
  };
}

test('NerdyTips picker books the tip only when every standing rule holds', () => {
  const now = KICK - 3 * 3600_000;
  const tip = (market, more = {}) => ({ market, tip: market, confidence: 8.5, ...more });
  assert.equal(nerdySkipReason(event(), tip('home'), null, now), '');
  assert.equal(nerdySkipReason(event(), tip('dc-12'), null, now), 'DC12 is never booked');
  assert.equal(nerdySkipReason(event(), tip('under25'), null, now), 'Under 2.5 is not booked');
  assert.equal(nerdySkipReason(event(), tip(''), null, now), 'NerdyTips tip is not a bookable market');
  assert.equal(nerdySkipReason(event(), tip('home'), null, KICK - 10 * 60_000), 'kicks off within 15 minutes');
  assert.equal(nerdySkipReason(event({ odds: { home: 1.6 } }), tip('home'), null, now), 'price outside the odds band');
  assert.equal(nerdySkipReason(event(), tip('dc-1x'), null, now), '');
  assert.match(nerdySkipReason(event({ hpos: 15, apos: 2 }), tip('dc-1x'), null, now), /stronger-team rule/);
  assert.match(nerdySkipReason(event({ hpos: null, apos: null }), tip('home-score'), null, now), /stronger-team rule/);
  assert.equal(nerdySkipReason(event(), tip('over25'), null, now), 'Over 2.5: no shots-on-target data');
  assert.match(nerdySkipReason(event(), tip('over25', { gate: { ok: false, reason: 'expected shots on target 7 under 8.9' } }), null, now), /Over 2\.5: expected/);
  assert.equal(nerdySkipReason(event(), tip('over25', { gate: { ok: true, stats: { sot: 9.4, btts: 0.6, last6: 0.7 } } }), null, now), '');
  const pick = pickNerdyTips(event(), null, KICK, null, { nerdy: { tips: new Map([['sr:match:77', tip('home')]]), now } });
  assert.equal(pick.strategy, 'nerdytips');
  assert.equal(pick.market, 'home');
  assert.equal(pick.confidence, 0.85);
});

test('pickStrategy ranks NerdyTips legs by confidence and never pads with untipped fixtures', () => {
  const now = KICK - 3 * 3600_000;
  const a = event({ eventId: 'sr:match:1', matchId: 1 });
  const b = event({ eventId: 'sr:match:2', matchId: 2, homeId: 'sr:competitor:3', awayId: 'sr:competitor:4' });
  const c = event({ eventId: 'sr:match:3', matchId: 3, homeId: 'sr:competitor:5', awayId: 'sr:competitor:6' });
  const tips = new Map([
    ['sr:match:1', { market: 'home', tip: 'home team wins', confidence: 6 }],
    ['sr:match:2', { market: 'dc-1x', tip: 'home team wins or draw', confidence: 9 }],
  ]);
  const out = pickStrategy('nerdytips', [a, b, c], buildIndexes([]), { now, requireOdds: true, priceOf: extraPriceOf, nerdy: { tips } });
  assert.deepEqual(out.picks.map((p) => p.eventId), ['sr:match:2', 'sr:match:1']);
});

test('NerdyTips 50 rules name the Over 2.5 gate and the no-padding rule', () => {
  const text = rulesForExtra('nerdytips').join(' ');
  assert.match(text, /Under 2\.5 tips are never booked/);
  assert.match(text, /8\.9/);
  assert.match(text, /56%/);
  assert.match(text, /no other source fills a gap/);
  assert.match(text, /DC12 is never booked/);
});

test('credentials come only from env; missing login does nothing but a public probe and one log line', async () => {
  assert.equal(nerdyCredentials({}), null);
  assert.equal(nerdyCredentials({ NERDYTIPS_USERNAME: 'u' }), null);
  assert.deepEqual(nerdyCredentials({ NERDYTIPS_USERNAME: ' u ', NERDYTIPS_PASSWORD: 'p' }), { username: 'u', password: 'p' });
  const calls = [];
  const lines = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET' });
    return new Response('<html></html>', { status: 200 });
  };
  const feed = createNerdyFeed({ env: {}, fetchImpl, now: () => KICK - 3 * 3600_000, log: { info: (l) => lines.push(l), error: (l) => lines.push(l) } });
  const out = await feed.prepare(DAY, [event()]);
  await feed.prepare(DAY, [event()]);
  assert.equal(out.ready, false);
  assert.equal(out.note, 'nerdytips login missing');
  assert.deepEqual(calls, [{ url: 'https://nerdytips.com/login', method: 'GET' }]);
  assert.equal(lines.filter((l) => /nerdytips login missing/.test(l)).length, 1);
  const status = feed.status();
  assert.equal(status.configured, false);
  assert.equal(status.reachable, true);
});

function loginPage() {
  return new Response('<input type="hidden" name="_csrf" data-csrf value=""><input type="hidden" name="_csrf" value="tok123">', {
    status: 200,
    headers: { 'set-cookie': 'sid=abc; Path=/' },
  });
}

function listPage(unlocked = true) {
  const tip = unlocked
    ? 'Best tip: Home team wins, odds 1.30, confidence 8/10.'
    : '';
  const html = `<a href="/match-details/x-vs-y-prediction-1" data-match="1" data-kick="19:30"><span class="sr-only">Alpha vs Beta, League, kick-off 19:30. Odds: 1.30 home, 3.20 draw, 5.00 away. ${tip}</span></a>`;
  return new Response(html, { status: 200 });
}

test('login posts as XHR, stores nt_sess, and never puts the password in errors or logs', async () => {
  const seen = [];
  const fetchImpl = async (url, init = {}) => {
    seen.push({ url, init });
    if (String(url).endsWith('/login') && (init.method || 'GET') === 'GET') return loginPage();
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'set-cookie': 'nt_sess=sess-ok; Path=/; HttpOnly', 'content-type': 'application/json' },
    });
  };
  const jar = await nerdyLogin(fetchImpl, { username: 'owner', password: 's3cret!' });
  const post = seen.find((row) => row.init.method === 'POST');
  const body = new URLSearchParams(post.init.body);
  assert.equal(body.get('_csrf'), 'tok123');
  assert.equal(body.get('username'), 'owner');
  assert.equal(body.get('remember'), '1');
  assert.equal(post.init.headers['X-Requested-With'], 'XMLHttpRequest');
  assert.equal(post.init.headers.Accept, 'application/json');
  assert.match(post.init.headers.Cookie, /sid=abc/);
  assert.equal(jar.cookies().nt_sess, 'sess-ok');
  const failing = async () => new Response('', { status: 500 });
  await assert.rejects(() => nerdyLogin(failing, { username: 'owner', password: 's3cret!' }), (error) => {
    assert.ok(!String(error.message).includes('s3cret!'));
    return true;
  });
});

test('device_blocked throws a clear error, is not retried, and never hits reset-devices', async () => {
  let posts = 0;
  const urls = [];
  const fetchImpl = async (url, init = {}) => {
    urls.push(url);
    if (String(url).endsWith('/login') && (init.method || 'GET') === 'GET') return loginPage();
    posts += 1;
    return new Response(JSON.stringify({ ok: false, device_blocked: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  await assert.rejects(
    () => nerdyLogin(fetchImpl, { username: 'owner', password: 's3cret!' }),
    (error) => {
      assert.equal(error instanceof NerdyLoginError, true);
      assert.equal(isDeviceBlocked(error), true);
      assert.match(error.message, /device limit reached/);
      assert.ok(!String(error.message).includes('s3cret!'));
      return true;
    },
  );
  assert.equal(posts, 1);
  assert.equal(urls.some((url) => /reset/i.test(url)), false);

  const dir = mkdtempSync(join(tmpdir(), 'nt-sess-'));
  const lines = [];
  const feed = createNerdyFeed({
    env: { NERDYTIPS_USERNAME: 'owner', NERDYTIPS_PASSWORD: 's3cret!', ENGINE_DATA_DIR: dir },
    dataDir: dir,
    fetchImpl,
    now: () => KICK - 3 * 3600_000,
    log: { info: (l) => lines.push(l), error: (l) => lines.push(l) },
  });
  const first = await feed.prepare(DAY, [event()]);
  const second = await feed.prepare(DAY, [event()]);
  assert.equal(first.ready, false);
  assert.equal(feed.status().note, 'nerdytips device limit reached');
  assert.equal(second.ready, false);
  assert.equal(posts, 2); // one from nerdyLogin above, one from the first prepare; second prepare must not log in again
  assert.equal(urls.some((url) => /reset/i.test(url)), false);
  assert.equal(lines.filter((l) => /device limit reached/.test(l)).length, 1);
  const saved = JSON.parse(readFileSync(join(dir, NT_SESSION_FILE), 'utf8'));
  assert.ok(saved.blockedAt);
  assert.ok(!JSON.stringify(saved).includes('s3cret!'));
  rmSync(dir, { recursive: true, force: true });
});

test('a saved nt_sess is reused on a new feed so a restart does not log in again', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nt-sess-'));
  const methods = [];
  const loginThenList = async (url, init = {}) => {
    methods.push({ url, method: init.method || 'GET' });
    if (String(url).endsWith('/login') && (init.method || 'GET') === 'GET') return loginPage();
    if (String(url).endsWith('/login') && init.method === 'POST') {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'set-cookie': 'nt_sess=sess-live; Path=/; HttpOnly', 'content-type': 'application/json' },
      });
    }
    return listPage(true);
  };
  const first = createNerdyFeed({
    env: { NERDYTIPS_USERNAME: 'owner', NERDYTIPS_PASSWORD: 's3cret!', ENGINE_DATA_DIR: dir },
    dataDir: dir,
    fetchImpl: loginThenList,
    now: () => KICK - 3 * 3600_000,
    log: { info() {}, error() {} },
  });
  await first.prepare(DAY, [event()]);
  assert.equal(methods.some((row) => row.method === 'POST'), true);
  const saved = JSON.parse(readFileSync(join(dir, NT_SESSION_FILE), 'utf8'));
  assert.equal(saved.cookies.nt_sess, 'sess-live');
  assert.ok(!JSON.stringify(saved).includes('s3cret!'));

  const methods2 = [];
  const reuse = async (url, init = {}) => {
    methods2.push({ url, method: init.method || 'GET', cookie: init.headers?.Cookie || '' });
    if (String(url).includes('/login')) throw new Error('must not log in when a session is saved');
    return listPage(true);
  };
  const second = createNerdyFeed({
    env: { NERDYTIPS_USERNAME: 'owner', NERDYTIPS_PASSWORD: 's3cret!', ENGINE_DATA_DIR: dir },
    dataDir: dir,
    fetchImpl: reuse,
    now: () => KICK - 3 * 3600_000 + 31 * 60_000,
    log: { info() {}, error() {} },
  });
  const out = await second.prepare(DAY, [event()]);
  assert.equal(out.ready, true);
  assert.equal(second.status().unlocked, 1);
  assert.equal(methods2.some((row) => row.method === 'POST'), false);
  assert.ok(methods2.some((row) => /nt_sess=sess-live/.test(row.cookie)));
  rmSync(dir, { recursive: true, force: true });
});
