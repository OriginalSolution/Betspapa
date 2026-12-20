/**
 * Walk-forward backtest for League Stats. Rates for each day use only
 * matches that kicked off earlier that day, then the picks are graded
 * from the same day’s full-time scores.
 */
import { accraDay, gismoUrl, parseFullfeed } from './pastFixtures.mjs';
import {
  allLeagueBankers,
  collectMatches,
  marketHit,
  pickFixtures,
  summarizeBankers,
} from './leagueStats.mjs';

const DAY = 86_400_000;

function dayStart(iso) {
  return Date.parse(`${iso}T00:00:00.000Z`);
}

export function eventsForDay(matches, iso) {
  return (matches || []).filter((row) => accraDay(row.kickMs) === iso).map((row) => ({
    ...row,
    eventId: row.eventId || (Number.isFinite(row.matchId) ? `sr:match:${row.matchId}` : ''),
    kickoff: new Date(row.kickMs).toISOString(),
    status: 'scheduled',
    hpos: row.hpos || 8,
    apos: row.apos || 12,
    tableN: row.tableN || 18,
    tableSource: row.tableSource || 'live',
    // A dummy price lets the picker treat every bookable market as offered.
    odds: {
      home: 1.8, draw: 3.2, away: 2.4,
      'dc-1x': 1.25, 'dc-x2': 1.3,
      'home-dnb': 1.4, 'away-dnb': 1.5,
      'over-05': 1.05, 'over-15': 1.22, 'over-25': 1.55, 'over-35': 2.1,
      'under-15': 3.5, 'under-25': 2.2, 'under-35': 1.4,
      'btts-yes': 1.7, 'btts-no': 2.0,
      'home-over-05': 1.15, 'away-over-05': 1.2,
      'home-over-15': 1.8, 'away-over-15': 2.0,
      'fh-over-05': 1.3, 'fh-over-15': 2.2, 'sh-over-05': 1.25,
    },
  }));
}

export function gradePick(pick, match) {
  const value = marketHit(pick.market, match);
  if (value == null) return 'void';
  return value ? 'won' : 'lost';
}

function tally(results) {
  const won = results.filter((row) => row.status === 'won').length;
  const lost = results.filter((row) => row.status === 'lost').length;
  const voided = results.filter((row) => row.status === 'void').length;
  const decided = won + lost;
  return {
    won,
    lost,
    void: voided,
    open: 0,
    decided,
    rate: decided ? won / decided : null,
    picks: results.length,
  };
}

function baselinePicks(events, market) {
  return (events || []).map((event) => ({
    eventId: event.eventId,
    market,
    label: market,
    league: event.tournament || event.league || '',
    kickMs: event.kickMs || Date.parse(event.kickoff || ''),
    match: event,
  }));
}

/**
 * Replay each Accra day in [fromIso, toIso). Bankers and team fit use only
 * earlier matches. `compare` also grades naive always-over-1.5 and always-DC-1X.
 */
export function runBacktest(matches, { fromIso, toIso, compare = true } = {}) {
  const all = [...(matches || [])].sort((a, b) => a.kickMs - b.kickMs);
  const days = [...new Set(all.map((row) => accraDay(row.kickMs)))].sort();
  const window = days.filter((iso) => (!fromIso || iso >= fromIso) && (!toIso || iso < toIso));
  const leagueRows = [];
  const overRows = [];
  const dcRows = [];
  const daily = [];
  for (const iso of window) {
    const cut = dayStart(iso);
    const board = eventsForDay(all, iso).filter((event) => /^sr:match:\d+$/.test(String(event.eventId || '')));
    const picked = pickFixtures(board, all, { now: cut, requireOdds: true });
    const byId = new Map(all.filter((row) => accraDay(row.kickMs) === iso).map((row) => [String(row.eventId || `sr:match:${row.matchId}`), row]));
    const graded = [];
    for (const pick of picked.picks) {
      const match = byId.get(pick.eventId);
      if (!match) continue;
      const status = gradePick(pick, match);
      const row = { ...pick, status, day: iso };
      graded.push(row);
      leagueRows.push(row);
    }
    if (compare) {
      for (const pick of baselinePicks(board, 'over15')) {
        const match = byId.get(pick.eventId);
        if (!match) continue;
        overRows.push({ ...pick, status: gradePick(pick, match), day: iso });
      }
      for (const pick of baselinePicks(board, 'dc-1x')) {
        const match = byId.get(pick.eventId);
        if (!match) continue;
        dcRows.push({ ...pick, status: gradePick(pick, match), day: iso });
      }
    }
    daily.push({ day: iso, ...tally(graded), bankers: allLeagueBankers(all, cut) });
  }
  const lastCut = window.length ? dayStart(window[window.length - 1]) + DAY : Date.now();
  const bankers = summarizeBankers(allLeagueBankers(all, lastCut), { limit: 20 });
  return {
    from: window[0] || '',
    to: window[window.length - 1] || '',
    days: window.length,
    matches: all.length,
    leagueStats: tally(leagueRows),
    alwaysOver15: compare ? tally(overRows) : null,
    alwaysDc1x: compare ? tally(dcRows) : null,
    bankers,
    daily: daily.map(({ bankers: _ignored, ...row }) => row),
    legs: leagueRows,
  };
}

function textRate(row) {
  if (!row || row.rate == null) return 'n/a';
  return `${row.won} of ${row.decided} (${Math.round(row.rate * 100)}%)`;
}

export function formatReport(result) {
  const lines = [
    `League Stats backtest ${result.from} to ${result.to}: ${result.days} days, ${result.matches} finished matches.`,
    `League Stats: ${textRate(result.leagueStats)} from ${result.leagueStats.picks} picks.`,
  ];
  if (result.alwaysOver15) lines.push(`Always Over 1.5 on the same days: ${textRate(result.alwaysOver15)} from ${result.alwaysOver15.picks} picks.`);
  if (result.alwaysDc1x) lines.push(`Always DC 1X on the same days: ${textRate(result.alwaysDc1x)} from ${result.alwaysDc1x.picks} picks.`);
  if (result.bankers?.length) {
    lines.push('Top banker markets at the end of the window:');
    for (const row of result.bankers.slice(0, 12)) {
      const pattern = row.pattern === 'stronger-fails-to-win' ? ' (favourite often fails to win)' : row.pattern ? ` (${row.pattern})` : '';
      lines.push(`- ${row.league}: ${row.label} ${row.hits}/${row.sample} (${Math.round(row.rate * 100)}%)${pattern}`);
    }
  }
  return lines.join('\n');
}

async function fetchWindow(days, fetchImpl = fetch) {
  const now = Date.now();
  const events = [];
  for (let offset = -1; offset >= -days; offset -= 1) {
    try {
      const response = await fetchImpl(gismoUrl(offset), {
        headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) continue;
      events.push(...parseFullfeed(await response.json()));
    } catch {
      /* skip a failed day */
    }
  }
  void now;
  return events;
}

export async function backtestFromFeed({ days = 45, fetchImpl = fetch } = {}) {
  const events = await fetchWindow(days, fetchImpl);
  const matches = collectMatches({ events, now: Date.now() });
  const fromIso = accraDay(Date.now() - (days - 10) * DAY);
  const toIso = accraDay(Date.now());
  return runBacktest(matches, { fromIso, toIso });
}

const isMain = process.argv[1] && String(process.argv[1]).endsWith('leagueStatsBacktest.mjs');
if (isMain) {
  const result = await backtestFromFeed({ days: Number(process.argv[2]) || 45 });
  console.log(formatReport(result));
}
