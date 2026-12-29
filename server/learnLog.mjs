/**
 * Results learning loop. Four parts, all under $ENGINE_DATA_DIR/learn (outside /opt/betspapa/app, so a deploy never touches them):
 *   booked-legs.jsonl  append-only: every code Betspapa books, with its full legs (captureBooked, called every few minutes).
 *   results.jsonl      append-only: each leg won/bust/void and each code's result and legs missed (settleBooked, nightly).
 *   scorecard          computed from results.jsonl (scorecard), served at /api/learn/scorecard.
 *   weekly review      computed from results.jsonl (weeklyReview). It only SUGGESTS rule changes; nothing here edits a rule.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { gradePick, matchNumber, finalScore, halfScore, voidReason } from './results.mjs';
import { bankerNeedsTimeline, gradeBanker, timelineEvents } from './bankerGrade.mjs';
import { tableSplitMarkdown } from './tableSplit.mjs';
import { isExcludedCountryMatch } from '../src/lib/excludedCountry.mjs';
import { fetchStatsJson } from './statsFetch.mjs';
import { createScoreResolver, nameTokens } from './scoreSources.mjs';

export const LEARN_DIR = 'learn';
const BOOKED = 'booked-legs.jsonl';
const BOOKED_INDEX = 'booked-index.txt';
const RESULTS = 'results.jsonl';
const RESULTS_INDEX = 'results-index.txt';
const INFO_URL = (id) => `https://stats.fn.sportradar.com/common/en/Europe:Berlin/gismo/match_info/${id}`;
const TIMELINE_URL = (id) => `https://stats.fn.sportradar.com/common/en/Europe:Berlin/gismo/match_timeline/${id}`;
const SETTLE_AFTER_MS = 3 * 60 * 60 * 1000;
const GIVE_UP_MS = 72 * 60 * 60 * 1000;
/** Nightly settle must finish. Remaining codes stay waiting for the next run. */
export const LEARN_SETTLE_BUDGET_MS = 20 * 60 * 1000;
const LEARN_SETTLE_MAX_MATCHES = 800;

export const learnPath = (dataDir, name) => join(dataDir, LEARN_DIR, name);

function ensureDir(dataDir) {
  mkdirSync(join(dataDir, LEARN_DIR), { recursive: true });
}

function readKeys(file) {
  if (!existsSync(file)) return new Set();
  return new Set(readFileSync(file, 'utf8').split('\n').filter(Boolean));
}

export function readJsonl(file) {
  if (!existsSync(file)) return [];
  const rows = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line) continue;
    try { rows.push(JSON.parse(line)); } catch { /* a torn last line is skipped */ }
  }
  return rows;
}

/** "confidence 8/10 ... 85% expected hit rate" in a NerdyTips leg's reason text. */
export function parseReason(reason) {
  const text = String(reason || '');
  const conf = text.match(/confidence\s+(\d+(?:\.\d+)?)\s*\/\s*10/i);
  const exp = text.match(/(\d+(?:\.\d+)?)%\s+expected hit rate/i);
  const sample = text.match(/\((\d+)\s+past tips\)/i);
  return {
    confidence: conf ? Number(conf[1]) : null,
    expected: exp ? Math.round(Number(exp[1])) / 100 : null,
    sample: sample ? Number(sample[1]) : null,
  };
}

export function legRecord(leg) {
  const parsed = parseReason(leg.reason);
  const league = leg.league || leg.tournament || '';
  return {
    eventId: leg.eventId,
    home: leg.home,
    away: leg.away,
    league,
    country: leg.country || null,
    kickMs: leg.kickMs || null,
    market: leg.market || '',
    label: leg.label || '',
    marketId: leg.marketId == null ? '' : String(leg.marketId),
    specifier: leg.specifier || '',
    outcomeId: leg.outcomeId == null ? '' : String(leg.outcomeId),
    price: Number(leg.bookedOdds || leg.odds) || null,
    confidence: parsed.confidence,
    expected: parsed.expected,
    sample: parsed.sample,
  };
}

export const codeKey = (row) => `${row.strategy}|${row.day || row.week || ''}|${row.code}`;

/** Append every booked code row (with legs) not yet logged. `state` is the banker state ({codes: {...}}). Returns how many were added. */
export function captureBooked({ dataDir, state, now = () => Date.now() }) {
  ensureDir(dataDir);
  const indexFile = learnPath(dataDir, BOOKED_INDEX);
  const seen = readKeys(indexFile);
  const lines = [];
  const keys = [];
  for (const row of Object.values(state?.codes || {})) {
    if (!row?.code || !Array.isArray(row.legs) || !row.legs.length) continue;
    const key = codeKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    keys.push(key);
    lines.push(JSON.stringify({
      t: new Date(now()).toISOString(),
      day: row.day || row.week || '',
      strategy: row.strategy,
      slot: row.slot || '',
      part: row.part ?? null,
      rung: row.rung ?? null,
      code: row.code,
      bookmakers: { sportybet: row.code, footballcom: row.footballCode || null },
      totalOdds: row.totalOdds ?? null,
      superseded: Boolean(row.superseded),
      legs: row.legs.map(legRecord),
    }));
  }
  if (lines.length) {
    appendFileSync(learnPath(dataDir, BOOKED), `${lines.join('\n')}\n`);
    appendFileSync(indexFile, `${keys.join('\n')}\n`);
  }
  return lines.length;
}

/** Possible bad luck, read from a Sportradar timeline: missed or saved penalty, red card, goal ruled out. Evidence, not proof. */
export function badLuckFlags(events) {
  const flags = [];
  const at = (event) => {
    const minute = Number(event?.time);
    const extra = Number(event?.injurytime);
    if (!Number.isFinite(minute)) return '';
    return extra > 0 ? `${minute}+${extra}'` : `${minute}'`;
  };
  for (const event of events || []) {
    const type = String(event?.type || '').toLowerCase();
    const name = String(event?.name || '').toLowerCase();
    const text = `${type} ${name}`;
    if ((/penalt/.test(text) && /(miss|save|wide|post|bar)/.test(text)) || (type === 'goalkeeper_saved' && (event.penalty === true || /penalt/.test(name)))) {
      flags.push({ kind: 'penalty-missed', minute: at(event), team: event.team || '' });
    } else if (type === 'card' && (event.card === 'red' || event.card === 'yellowred' || /red card|second yellow/.test(name))) {
      flags.push({ kind: 'red-card', minute: at(event), team: event.team || '' });
    } else if (type === 'goal' && event.disabled && Number(event.time) >= 60) {
      flags.push({ kind: 'goal-disallowed', minute: at(event), team: event.team || '' });
    }
  }
  return flags;
}

/** Sportradar answers 403 to the VPS address; the same read goes through the box's WARP SOCKS proxy (read-only use of Sheba's warp-proxy). */
export const DEFAULT_SOCKS = 'socks5h://127.0.0.1:41080';

function curlJson(url, socks) {
  return new Promise((resolve) => {
    const child = spawn('curl', ['-sS', '-m', '25', '-x', socks, '-H', 'Accept: application/json', '-A', 'Mozilla/5.0', url], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (buf) => { out += buf; });
    child.on('error', () => resolve(null));
    child.on('close', () => {
      try { resolve(JSON.parse(out)); } catch { resolve(null); }
    });
  });
}

async function getJson(fetchImpl, url, socks = '', warpFetch) {
  try {
    return await fetchStatsJson(url, {
      fetchImpl,
      socks: socks || '',
      warpFetch,
      timeoutMs: 15_000,
    });
  } catch {
    if (socks) return curlJson(url, socks);
    return null;
  }
}

function parseScoreText(value) {
  const found = String(value || '').trim().match(/^(\d+)\s*[-:]\s*(\d+)$/);
  if (!found) return null;
  return { home: Number(found[1]), away: Number(found[2]) };
}

function namesClose(a, b) {
  const left = nameTokens(a);
  const right = nameTokens(b);
  if (!left.size || !right.size) return true;
  let n = 0;
  for (const token of left) if (right.has(token)) n += 1;
  return n / Math.min(left.size, right.size) >= 0.5;
}

function readJsonFile(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** Scores already stored on the results record, keyed by Sportradar match number. Conflicting scores are dropped. */
export function scoresFromResultsRecord(dataDir) {
  const byId = new Map();
  const take = (picks) => {
    for (const pick of Object.values(picks || {})) {
      const id = matchNumber(pick?.eventId);
      const ft = parseScoreText(pick?.ft);
      if (!id || !ft) continue;
      const row = { ft, ht: parseScoreText(pick.ht), home: pick.home || '', away: pick.away || '', source: pick.source || 'record' };
      const prior = byId.get(id);
      if (!prior) byId.set(id, row);
      else if (prior.ft.home !== ft.home || prior.ft.away !== ft.away) byId.set(id, { conflict: true });
    }
  };
  const live = readJsonFile(join(dataDir, 'results', 'record.json'));
  if (live) take(live.picks);
  const archiveDir = join(dataDir, 'results', 'archive');
  if (existsSync(archiveDir)) {
    for (const name of readdirSync(archiveDir)) {
      if (!name.endsWith('.json')) continue;
      const parsed = readJsonFile(join(archiveDir, name));
      if (parsed) take(parsed.picks);
    }
  }
  return byId;
}

function matchFromScore(base, ft, ht) {
  return {
    ...(base && typeof base === 'object' ? base : {}),
    status: { _id: 100, name: 'Ended' },
    periods: { ...(base?.periods || {}), ft, p1: ht || base?.periods?.p1 || null },
  };
}

function recordScoreFor(leg, scores) {
  const id = matchNumber(leg.eventId);
  const row = id == null ? null : scores.get(id);
  if (!row || row.conflict || !row.ft) return null;
  if (leg.home && row.home && !namesClose(leg.home, row.home)) return null;
  if (leg.away && row.away && !namesClose(leg.away, row.away)) return null;
  return row;
}

/** Grade one logged leg against a Sportradar match. Returns 'won' | 'lost' | 'void' | 'open'. */
export function gradeLeg(leg, match, timeline) {
  const ft = finalScore(match);
  if (!ft) return voidReason(match) ? 'void' : 'open';
  const ht = halfScore(match);
  const base = gradePick(leg.market, ft, ht);
  if (base !== 'open') return base;
  return gradeBanker(leg.market, ft, timeline);
}

/**
 * Settle every logged code whose games are over and that is not in results.jsonl yet. Appends one 'leg' row per leg and one
 * 'code' row per code. A code with a leg still open is retried next run (given up after 72 h and recorded as unsettled).
 */
export async function settleBooked({ dataDir, fetchImpl = fetch, now = () => Date.now(), day = '', socks = '', warpFetch, budgetMs = LEARN_SETTLE_BUDGET_MS, resolveScores = true } = {}) {
  ensureDir(dataDir);
  const doneFile = learnPath(dataDir, RESULTS_INDEX);
  const done = readKeys(doneFile);
  const clock = now();
  const started = Date.now();
  const pending = readJsonl(learnPath(dataDir, BOOKED)).filter((rec) => !done.has(codeKey(rec)) && (!day || rec.day === day));
  const matches = new Map();
  const timelines = new Map();
  const recordScores = scoresFromResultsRecord(dataDir);
  const resolver = resolveScores ? createScoreResolver({ fetchImpl, now, socks, warpFetch, log: { error() {} }, relay: null }) : null;
  const resolved = new Map();
  let lookups = 0;
  const overBudget = () => Date.now() - started >= budgetMs || lookups >= LEARN_SETTLE_MAX_MATCHES;
  const matchOf = async (leg) => {
    const id = matchNumber(leg.eventId);
    if (id == null) return null;
    if (!matches.has(id)) {
      if (overBudget()) {
        matches.set(id, null);
      } else {
        lookups += 1;
        const body = await getJson(fetchImpl, INFO_URL(id), socks, warpFetch);
        matches.set(id, body?.doc?.[0]?.data?.match || null);
      }
    }
    let match = matches.get(id);
    if (match && finalScore(match)) return match;
    const recorded = recordScoreFor(leg, recordScores);
    if (recorded) {
      match = matchFromScore(match, recorded.ft, recorded.ht);
      matches.set(id, match);
      return match;
    }
    if (resolver && leg.home && leg.away && Number.isFinite(leg.kickMs) && !resolved.has(id) && !overBudget()) {
      try {
        const verdicts = await resolver.resolveMany([{ id, home: leg.home, away: leg.away, kickMs: leg.kickMs }]);
        resolved.set(id, verdicts.get(id) || { kind: 'pending' });
      } catch {
        resolved.set(id, { kind: 'pending' });
      }
    }
    const verdict = resolved.get(id);
    if (verdict?.kind === 'final' && verdict.ft) {
      match = matchFromScore(match, verdict.ft, verdict.ht);
      matches.set(id, match);
      return match;
    }
    if (verdict?.kind === 'void') {
      match = { ...(match || {}), postponed: verdict.reason === 'Postponed', canceled: verdict.reason === 'Cancelled', status: { _id: verdict.reason === 'Abandoned' ? 90 : 60, name: verdict.reason } };
      matches.set(id, match);
    }
    return match;
  };
  const timelineOf = async (leg) => {
    const id = matchNumber(leg.eventId);
    if (id == null) return null;
    if (!timelines.has(id)) timelines.set(id, timelineEvents(await getJson(fetchImpl, TIMELINE_URL(id), socks, warpFetch)));
    return timelines.get(id);
  };
  const out = [];
  const keys = [];
  const summary = { settled: 0, waiting: 0, gaveUp: 0 };
  for (const rec of pending) {
    if (overBudget()) { summary.waiting += 1; continue; }
    const lastKick = Math.max(0, ...rec.legs.map((leg) => leg.kickMs || 0));
    if (lastKick && clock < lastKick + SETTLE_AFTER_MS) { summary.waiting += 1; continue; }
    const graded = [];
    for (const leg of rec.legs) {
      const match = await matchOf(leg);
      let timeline = null;
      if (bankerNeedsTimeline(leg.market) && match) timeline = await timelineOf(leg);
      graded.push({ leg, status: match ? gradeLeg(leg, match, timeline) : 'open', match });
    }
    const open = graded.filter((g) => g.status === 'open').length;
    const lostSoFar = graded.some((g) => g.status === 'lost');
    if (open && !(lastKick && clock > lastKick + GIVE_UP_MS)) { summary.waiting += 1; continue; }
    if (open) summary.gaveUp += 1;
    const lostLegs = [];
    for (const g of graded) {
      let outcome = g.status === 'lost' ? 'bust' : g.status === 'open' ? 'unsettled' : g.status;
      let flags = [];
      if (outcome === 'bust') flags = badLuckFlags(await timelineOf(g.leg));
      const ft = g.match ? finalScore(g.match) : null;
      out.push(JSON.stringify({
        type: 'leg', day: rec.day, strategy: rec.strategy, code: rec.code, rung: rec.rung, eventId: g.leg.eventId,
        match: `${g.leg.home} v ${g.leg.away}`, league: g.leg.league, country: g.leg.country, market: g.leg.market,
        price: g.leg.price, confidence: g.leg.confidence, expected: g.leg.expected, outcome,
        ft: ft ? `${ft.home}-${ft.away}` : null, badLuck: flags.length ? flags : null,
      }));
      if (outcome === 'bust') lostLegs.push({ ...g, flags });
    }
    const missed = graded.filter((g) => g.status === 'lost').length;
    const unsettled = graded.filter((g) => g.status === 'open').length;
    out.push(JSON.stringify({
      type: 'code', day: rec.day, strategy: rec.strategy, code: rec.code, rung: rec.rung, part: rec.part, legs: rec.legs.length,
      won: graded.filter((g) => g.status === 'won').length, bust: missed, void: graded.filter((g) => g.status === 'void').length,
      unsettled, result: unsettled && !lostSoFar ? 'unsettled' : missed ? 'lost' : 'won', missedBy: missed,
      onlyBadLuck: missed > 0 && lostLegs.every((l) => l.flags.length > 0), settledAt: new Date(clock).toISOString(),
    }));
    keys.push(codeKey(rec));
    summary.settled += 1;
  }
  if (out.length) {
    appendFileSync(learnPath(dataDir, RESULTS), `${out.join('\n')}\n`);
    appendFileSync(doneFile, `${keys.join('\n')}\n`);
  }
  return summary;
}

const pct = (x) => (x == null ? null : Math.round(x * 1000) / 10);

/** Per-strategy scorecard from results.jsonl rows. windowDays 0 = all time. */
export function scorecard(rows, { windowDays = 0, today = new Date().toISOString().slice(0, 10) } = {}) {
  const from = windowDays ? new Date(Date.parse(`${today}T00:00:00Z`) - (windowDays - 1) * 86400000).toISOString().slice(0, 10) : '';
  const by = new Map();
  const get = (id) => {
    if (!by.has(id)) by.set(id, { strategy: id, legs: 0, won: 0, bust: 0, void: 0, badLuckBusts: 0, expectedSum: 0, expectedN: 0, expectedWon: 0, codes: 0, codesWon: 0, nearMiss1: 0, nearMiss2: 0, onlyBadLuckLost: 0 });
    return by.get(id);
  };
  for (const row of rows) {
    if (from && row.day < from) continue;
    const s = get(row.strategy);
    if (row.type === 'leg') {
      if (row.outcome === 'won') s.won += 1;
      else if (row.outcome === 'bust') { s.bust += 1; if (row.badLuck) s.badLuckBusts += 1; }
      else if (row.outcome === 'void') s.void += 1;
      else continue;
      if (row.outcome !== 'void') s.legs += 1;
      if (row.expected != null && row.outcome !== 'void') { s.expectedSum += row.expected; s.expectedN += 1; if (row.outcome === 'won') s.expectedWon += 1; }
    } else if (row.type === 'code' && row.result !== 'unsettled') {
      s.codes += 1;
      if (row.result === 'won') s.codesWon += 1;
      if (row.missedBy === 1) s.nearMiss1 += 1;
      if (row.missedBy === 2) s.nearMiss2 += 1;
      if (row.result === 'lost' && row.onlyBadLuck) s.onlyBadLuckLost += 1;
    }
  }
  return [...by.values()].map((s) => ({
    strategy: s.strategy, legs: s.legs, won: s.won, bust: s.bust, void: s.void, badLuckBusts: s.badLuckBusts,
    legHitRate: pct(s.legs ? s.won / s.legs : null),
    expectedRate: pct(s.expectedN ? s.expectedSum / s.expectedN : null),
    legsWithExpected: s.expectedN,
    hitRateOnThoseLegs: pct(s.expectedN ? s.expectedWon / s.expectedN : null),
    codes: s.codes, codesWon: s.codesWon, nearMiss1: s.nearMiss1, nearMiss2: s.nearMiss2, lostOnlyToBadLuck: s.onlyBadLuckLost,
  })).sort((a, b) => a.strategy.localeCompare(b.strategy));
}

export function readScorecard(dataDir, today) {
  const rows = readJsonl(learnPath(dataDir, RESULTS));
  return {
    generatedAt: new Date().toISOString(),
    rows: rows.length,
    note: 'Leg hit rate against the index expected rate (NerdyTips-family legs only), codes won, and near misses (1 or 2 legs lost). Bad-luck busts are flagged from the match timeline (missed penalty, red card, goal ruled out) and are still counted as busts.',
    all: scorecard(rows, { today }),
    last7: scorecard(rows, { windowDays: 7, today }),
    last30: scorecard(rows, { windowDays: 30, today }),
  };
}

export function priceBand(price) {
  const p = Number(price) || 0;
  if (p < 1.2) return '<1.20';
  if (p < 1.3) return '1.20-1.29';
  if (p < 1.4) return '1.30-1.39';
  if (p < 1.5) return '1.40-1.49';
  if (p < 1.8) return '1.50-1.79';
  return '1.80+';
}

function tally(legs, keyOf) {
  const map = new Map();
  for (const leg of legs) {
    const key = keyOf(leg);
    const t = map.get(key) || { key, n: 0, won: 0, bust: 0, badLuck: 0, expectedSum: 0, expectedN: 0 };
    t.n += 1;
    if (leg.outcome === 'won') t.won += 1; else { t.bust += 1; if (leg.badLuck) t.badLuck += 1; }
    if (leg.expected != null) { t.expectedSum += leg.expected; t.expectedN += 1; }
    map.set(key, t);
  }
  return [...map.values()].map((t) => ({ ...t, hit: t.won / t.n, dataBusts: t.bust - t.badLuck, expected: t.expectedN ? t.expectedSum / t.expectedN : null }));
}

/**
 * Weekly review: what is busting and winning by league, market and price band over the last `days` (default 7), with the last 30
 * days as the sample for suggestions. Suggestions are text only; the owner approves any rule change. A bust with a missed
 * penalty, red card or ruled-out goal in the match is counted as bad luck and does not count toward a "stop booking this" suggestion.
 */
export function weeklyReview(rows, { today = new Date().toISOString().slice(0, 10), days = 7, minN = 8 } = {}) {
  const dayFrom = (n) => new Date(Date.parse(`${today}T00:00:00Z`) - (n - 1) * 86400000).toISOString().slice(0, 10);
  const legs = rows.filter((row) => row.type === 'leg' && (row.outcome === 'won' || row.outcome === 'bust') && !isExcludedCountryMatch(row));
  const week = legs.filter((leg) => leg.day >= dayFrom(days));
  const month = legs.filter((leg) => leg.day >= dayFrom(30));
  const nerdy = (leg) => /^nerdy/.test(leg.strategy);
  const dims = {
    league: (leg) => `${leg.country ? `${leg.country} | ` : ''}${leg.league}`,
    market: (leg) => leg.market,
    priceBand: (leg) => priceBand(leg.price),
  };
  const tables = {};
  for (const [name, keyOf] of Object.entries(dims)) {
    const t = tally(week, keyOf);
    tables[name] = {
      busting: t.filter((x) => x.bust > 0).sort((a, b) => b.dataBusts - a.dataBusts || b.bust - a.bust).slice(0, 12),
      winning: t.filter((x) => x.n >= 5).sort((a, b) => b.hit - a.hit || b.n - a.n).slice(0, 12),
    };
  }
  const suggestions = [];
  const m = tally(month.filter(nerdy), (leg) => `${leg.league}|${leg.market}`);
  for (const t of m) {
    if (t.n >= minN && t.dataBusts / t.n >= 0.4) suggestions.push(`Consider dropping NerdyTips ${t.key.split('|')[1]} legs in ${t.key.split('|')[0]}: ${t.dataBusts} of ${t.n} busted in 30 days without bad luck (hit ${Math.round(t.hit * 100)}%).`);
    if (t.n >= minN && t.hit >= 0.95) suggestions.push(`Candidate to prefer: NerdyTips ${t.key.split('|')[1]} in ${t.key.split('|')[0]} won ${t.won} of ${t.n} in 30 days.`);
  }
  for (const t of tally(month.filter(nerdy), (leg) => `${leg.market}|${priceBand(leg.price)}`)) {
    if (t.n >= 30 && t.expected != null && t.expected - t.hit >= 0.1) suggestions.push(`The index overrates ${t.key.replace('|', ' at ')}: expected ${Math.round(t.expected * 100)}%, actual ${Math.round(t.hit * 100)}% over ${t.n} legs in 30 days. Consider raising the cut-off for it.`);
  }
  const luck = week.filter((leg) => leg.outcome === 'bust' && leg.badLuck);
  return {
    today, days,
    legsInWindow: week.length,
    wonInWindow: week.filter((leg) => leg.outcome === 'won').length,
    bustsInWindow: week.filter((leg) => leg.outcome === 'bust').length,
    badLuckBusts: luck.map((leg) => ({ day: leg.day, strategy: leg.strategy, match: leg.match, market: leg.market, flags: leg.badLuck })),
    tables,
    strategies: scorecard(rows, { windowDays: days, today }),
    suggestions: suggestions.length ? suggestions : ['No rule change suggested: no league and market has enough settled legs yet to show a pattern.'],
    note: 'Suggestions only. Nothing here changes a standing rule; the owner approves rule changes.',
  };
}

export function reviewMarkdown(review) {
  const lines = [`# Betspapa weekly review, ${review.today} (last ${review.days} days)`, '',
    `${review.legsInWindow} settled legs: ${review.wonInWindow} won, ${review.bustsInWindow} busted (${review.badLuckBusts.length} with bad-luck evidence).`, ''];
  for (const [name, table] of Object.entries(review.tables)) {
    lines.push(`## By ${name}: busting`, '', '| key | legs | busts | bad luck | hit | expected |', '| --- | --- | --- | --- | --- | --- |');
    for (const t of table.busting) lines.push(`| ${t.key} | ${t.n} | ${t.bust} | ${t.badLuck} | ${Math.round(t.hit * 100)}% | ${t.expected == null ? '' : `${Math.round(t.expected * 100)}%`} |`);
    lines.push('', `## By ${name}: winning (5+ legs)`, '', '| key | legs | won | hit |', '| --- | --- | --- | --- |');
    for (const t of table.winning) lines.push(`| ${t.key} | ${t.n} | ${t.won} | ${Math.round(t.hit * 100)}% |`);
    lines.push('');
  }
  lines.push('## Bad-luck busts', '', ...(review.badLuckBusts.length ? review.badLuckBusts.map((b) => `- ${b.day} ${b.strategy}: ${b.match} ${b.market}: ${b.flags.map((f) => `${f.kind} ${f.minute}`).join(', ')}`) : ['None flagged.']), '');
  if (review.tableSplit) lines.push(...tableSplitMarkdown(review.tableSplit));
  else if (review.tableSplitError) lines.push('## Table positions and split tables', '', 'This section failed to build this run: ' + review.tableSplitError.split('\n')[0], '');
  lines.push('## Suggested rule changes (owner approves; nothing is applied)', '', ...review.suggestions.map((s) => `- ${s}`), '');
  return lines.join('\n');
}
