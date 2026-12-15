/**
 * League Stats (S10). For each league, find the markets that actually land,
 * then book today’s fixtures that fit those bankers. Rates use only matches
 * that kicked off before the cut-off, so a backtest has no lookahead.
 */
import { OCCURRENCE_MARKETS, labelFor, teamUid } from './occurrence.mjs';
import { isSenior } from './bankerFilters.mjs';
import { canonLeague, leagueKeys } from './leagueRisk.mjs';
import { excludeTableClashes, standingsNotes } from './standingsFilter.mjs';
import { packCleanParts } from './packSlips.mjs';
import { strongerSide } from './strongerSide.mjs';

export const STATS_STRATEGY = 'leaguestats';
export const STATS_CODE = 'S10';
export const STATS_NAME = 'League Stats';
export const STATS_PART = 50;
export const BANKER_MIN_SAMPLE = 30;
export const BANKER_MIN_RATE = 0.8;
export const FORM_N = 6;
export const TEAM_SAMPLE_MIN = 6;
export const TEAM_FIT_MIN = 0.6;
export const STRONG_LEAGUE_RATE = 0.85;
export const STRONG_LEAGUE_SAMPLE = 40;
export const WIN_CAP_FOR_DC_PATTERN = 0.7;
export const HISTORY_DAYS = 45;
export const STATS_MIN_ODDS = 1.18;

/** Markets this strategy can book and grade from a full-time (and half) score. */
export const STATS_MARKET_IDS = [
  'home', 'draw', 'away',
  'dc-1x', 'dc-x2',
  'dnb-home', 'dnb-away',
  'over05', 'over15', 'over25', 'over35',
  'under15', 'under25', 'under35',
  'btts', 'btts-no',
  'home-score', 'away-score',
  'home-over15', 'away-over15',
  'fh-over05', 'fh-over15',
  'sh-over05',
];

const MARKET_BY_ID = new Map(OCCURRENCE_MARKETS.map((row) => [row.id, row]));

const ODDS_KEYS = {
  home: 'home',
  draw: 'draw',
  away: 'away',
  'dc-1x': 'dc-1x',
  'dc-x2': 'dc-x2',
  'dnb-home': 'home-dnb',
  'dnb-away': 'away-dnb',
  over05: 'over-05',
  over15: 'over-15',
  over25: 'over-25',
  over35: 'over-35',
  under15: 'under-15',
  under25: 'under-25',
  under35: 'under-35',
  btts: 'btts-yes',
  'btts-no': 'btts-no',
  'home-score': 'home-over-05',
  'away-score': 'away-over-05',
  'home-over15': 'home-over-15',
  'away-over15': 'away-over-15',
  'fh-over05': 'fh-over-05',
  'fh-over15': 'fh-over-15',
  'sh-over05': 'sh-over-05',
  'draw-or-under25': 'draw-or-under-25',
  'draw-either-half': 'draw-either-half',
  'home-under25': 'home-under-25',
  'away-under25': 'away-under-25',
  'home-over25': 'home-over-25',
  'away-over25': 'away-over-25',
  '2up-home': '2up-home',
  '2up-away': '2up-away',
  '1up-home': '1up-home',
  '1up-away': '1up-away',
  'dc1up-1x': 'dc1up-1x',
  'dc1up-x2': 'dc1up-x2',
};

export function oddsKeyFor(market) {
  return ODDS_KEYS[market] || MARKET_BY_ID.get(market)?.oddsKey || '';
}

export function marketLabel(market) {
  if (market === 'dc-stronger') return 'DC to the stronger side';
  if (market === 'dc-1x') return 'DC 1X';
  if (market === 'dc-x2') return 'DC X2';
  return labelFor(market) || market;
}

export function sameTeam(left, right) {
  const a = teamUid(left);
  const b = teamUid(right);
  return Number.isFinite(a) && a === b;
}

export function leagueKeyOf(row) {
  const tournament = canonLeague(row?.tournament || row?.league);
  const country = canonLeague(row?.country);
  if (country && tournament) return `${country} | ${tournament}`;
  return tournament;
}

export function displayLeague(row) {
  return String(row?.tournament || row?.league || '').trim() || 'This league';
}

function kickMsOf(row) {
  if (Number.isFinite(row?.kickMs)) return row.kickMs;
  const parsed = Date.parse(row?.kickoff || '');
  if (Number.isFinite(parsed)) return parsed;
  if (Number.isFinite(row?.uts) && row.uts > 0) return row.uts * 1000;
  return 0;
}

function matchIdOf(row) {
  if (Number.isFinite(Number(row?.matchId))) return Number(row.matchId);
  const raw = String(row?.eventId || '');
  const num = Number(raw.split(':').pop());
  return Number.isFinite(num) ? num : raw || '';
}

/** A finished match with scores, used for league rates and form. */
export function matchFromEvent(event) {
  const ftHome = Number(event?.homeScore ?? event?.ftHome);
  const ftAway = Number(event?.awayScore ?? event?.ftAway);
  const kickMs = kickMsOf(event);
  if (!Number.isFinite(ftHome) || !Number.isFinite(ftAway) || !kickMs) return null;
  if (event?.status && event.status !== 'finished') return null;
  const htHome = Number(event?.htHome);
  const htAway = Number(event?.htAway);
  return {
    matchId: matchIdOf(event),
    kickMs,
    uts: Math.floor(kickMs / 1000),
    ftHome,
    ftAway,
    htHome: Number.isFinite(htHome) ? htHome : null,
    htAway: Number.isFinite(htAway) ? htAway : null,
    tournament: String(event?.tournament || event?.league || '').trim(),
    country: String(event?.country || '').trim(),
    homeId: event?.homeId || '',
    awayId: event?.awayId || '',
    home: String(event?.home || ''),
    away: String(event?.away || ''),
    seasonId: Number(event?.seasonId || event?._seasonid) || 0,
  };
}

export function matchFromHistoryRow(row, teamId) {
  if (!row || !Number.isFinite(row.ftHome) || !Number.isFinite(row.ftAway)) return null;
  const kickMs = kickMsOf(row);
  if (!kickMs) return null;
  const team = teamId || row.teamId || '';
  return {
    matchId: matchIdOf(row),
    kickMs,
    uts: Math.floor(kickMs / 1000),
    ftHome: row.ftHome,
    ftAway: row.ftAway,
    htHome: Number.isFinite(row.htHome) ? row.htHome : null,
    htAway: Number.isFinite(row.htAway) ? row.htAway : null,
    tournament: String(row.tournament || '').trim(),
    country: String(row.country || '').trim(),
    homeId: row.homeId || (row.teamIsHome ? team : (row.oppId || '')),
    awayId: row.awayId || (row.teamIsHome ? (row.oppId || '') : team),
    home: row.home || '',
    away: row.away || '',
    seasonId: Number(row.seasonId || row._seasonid) || 0,
  };
}

export function collectMatches({ events, histories, now } = {}) {
  const byId = new Map();
  const take = (match) => {
    if (!match || match.kickMs >= (now || Infinity)) return;
    const key = String(match.matchId);
    if (!key) return;
    const prev = byId.get(key);
    if (!prev) {
      byId.set(key, match);
      return;
    }
    byId.set(key, {
      ...prev,
      ...match,
      homeId: match.homeId || prev.homeId,
      awayId: match.awayId || prev.awayId,
      home: match.home || prev.home,
      away: match.away || prev.away,
      htHome: match.htHome ?? prev.htHome,
      htAway: match.htAway ?? prev.htAway,
      country: match.country || prev.country,
      tournament: match.tournament || prev.tournament,
      seasonId: match.seasonId || prev.seasonId || 0,
    });
  };
  for (const event of events || []) take(matchFromEvent(event));
  const lists = histories instanceof Map ? histories : null;
  if (lists) {
    for (const [uid, rows] of lists) {
      for (const row of rows || []) take(matchFromHistoryRow(row, uid));
    }
  } else if (histories && typeof histories === 'object') {
    for (const [uid, rows] of Object.entries(histories)) {
      for (const row of rows || []) take(matchFromHistoryRow(row, uid));
    }
  }
  return [...byId.values()].sort((a, b) => a.kickMs - b.kickMs || String(a.matchId).localeCompare(String(b.matchId)));
}

export function matchesBefore(matches, cutMs) {
  const cut = Number(cutMs);
  return (matches || []).filter((row) => row.kickMs < cut);
}

export function indexByLeague(matches) {
  const index = new Map();
  for (const row of matches || []) {
    const key = leagueKeyOf(row);
    if (!key) continue;
    const list = index.get(key) || [];
    list.push(row);
    index.set(key, list);
  }
  return index;
}

export function leagueMatchesFor(index, event) {
  for (const key of leagueKeys(event)) {
    const rows = index.get(key);
    if (rows?.length) return { key, matches: rows, name: displayLeague(event) };
  }
  const key = leagueKeyOf(event);
  return { key, matches: index.get(key) || [], name: displayLeague(event) };
}

/**
 * Grade a bookable market from a finished match. `null` means the match
 * cannot answer (missing half-time, or a void such as DNB on a draw).
 */
export function marketHit(market, match) {
  const h = Number(match?.ftHome);
  const a = Number(match?.ftAway);
  if (!Number.isFinite(h) || !Number.isFinite(a)) return null;
  const total = h + a;
  const htH = Number(match?.htHome);
  const htA = Number(match?.htAway);
  const hasHt = Number.isFinite(htH) && Number.isFinite(htA);
  const fh = hasHt ? htH + htA : null;
  switch (market) {
    case 'home': return h > a;
    case 'draw': return h === a;
    case 'away': return a > h;
    case 'dc-1x': return h >= a;
    case 'dc-x2': return a >= h;
    case 'dc-12': return h !== a;
    case 'dnb-home': return h === a ? null : h > a;
    case 'dnb-away': return h === a ? null : a > h;
    case 'over05': return total > 0.5;
    case 'over15': return total > 1.5;
    case 'over25': return total > 2.5;
    case 'over35': return total > 3.5;
    case 'under15': return total < 1.5;
    case 'under25': return total < 2.5;
    case 'under35': return total < 3.5;
    case 'btts': return h > 0 && a > 0;
    case 'btts-no': return !(h > 0 && a > 0);
    case 'home-score': return h > 0;
    case 'away-score': return a > 0;
    case 'home-over15': return h > 1.5;
    case 'away-over15': return a > 1.5;
    case '2up-home': return h > a;
    case '2up-away': return a > h;
    case 'home-clean': return a === 0;
    case 'away-clean': return h === 0;
    case 'fh-over05': return hasHt ? fh > 0.5 : null;
    case 'fh-over15': return hasHt ? fh > 1.5 : null;
    case 'fh-home': return hasHt ? htH > htA : null;
    case 'fh-away': return hasHt ? htA > htH : null;
    case 'fh-draw': return hasHt ? htH === htA : null;
    case 'sh-over05': return hasHt ? total - fh > 0.5 : null;
    case 'draw-or-under25': return h === a || total <= 2;
    case 'draw-either-half': {
      if (!hasHt) return null;
      const shH = h - htH;
      const shA = a - htA;
      if (shH < 0 || shA < 0) return null;
      return htH === htA || shH === shA;
    }
    default: return null;
  }
}

export function rateOfMatches(matches, market) {
  let hits = 0;
  let sample = 0;
  for (const row of matches || []) {
    const value = marketHit(market, row);
    if (value == null) continue;
    sample += 1;
    if (value) hits += 1;
  }
  if (!sample) return null;
  return { hits, sample, rate: hits / sample };
}

export function teamPlayed(match, teamId) {
  if (!teamId) return null;
  if (sameTeam(match.homeId, teamId)) return 'home';
  if (sameTeam(match.awayId, teamId)) return 'away';
  return null;
}

/** Points, goal difference and scored from the last FORM_N league games. */
export function teamForm(matches, teamId, { n = FORM_N, beforeMs = Infinity } = {}) {
  if (!teamId) return null;
  const games = [];
  for (const row of matches || []) {
    if (row.kickMs >= beforeMs) continue;
    const side = teamPlayed(row, teamId);
    if (!side) continue;
    games.push({ row, side });
  }
  games.sort((a, b) => b.row.kickMs - a.row.kickMs);
  const used = games.slice(0, n);
  if (!used.length) return null;
  let points = 0;
  let gd = 0;
  let scored = 0;
  let conceded = 0;
  for (const item of used) {
    const forGoals = item.side === 'home' ? item.row.ftHome : item.row.ftAway;
    const against = item.side === 'home' ? item.row.ftAway : item.row.ftHome;
    scored += forGoals;
    conceded += against;
    gd += forGoals - against;
    if (forGoals > against) points += 3;
    else if (forGoals === against) points += 1;
  }
  return { played: used.length, points, gd, scored, conceded };
}

export function strongerByForm(matches, homeId, awayId, beforeMs) {
  // Season-to-date in the history window stands in for the table when
  // historical positions are not stored. Last-6 form is too jumpy for this.
  const home = teamForm(matches, homeId, { n: 40, beforeMs });
  const away = teamForm(matches, awayId, { n: 40, beforeMs });
  if (!home || !away || home.played < 3 || away.played < 3) return null;
  if (home.points !== away.points) return home.points > away.points ? 'home' : 'away';
  if (home.gd !== away.gd) return home.gd > away.gd ? 'home' : 'away';
  if (home.scored !== away.scored) return home.scored > away.scored ? 'home' : 'away';
  return null;
}

export function strongerForEvent(event, matches, beforeMs) {
  const table = strongerSide(event?.hpos, event?.apos);
  if (table) return { side: table, how: 'table' };
  const form = strongerByForm(matches, event?.homeId, event?.awayId, beforeMs);
  if (form) return { side: form, how: 'form' };
  return null;
}

export function dcMarketFor(side) {
  return side === 'home' ? 'dc-1x' : side === 'away' ? 'dc-x2' : '';
}

function strongerStats(matches, beforeEach) {
  let wins = 0;
  let dc = 0;
  let sample = 0;
  let homeStrong = 0;
  let homeDc = 0;
  let homeN = 0;
  for (const row of matches || []) {
    const cut = beforeEach ? row.kickMs : undefined;
    const side = strongerByForm(matches, row.homeId, row.awayId, cut ?? row.kickMs);
    if (!side) continue;
    const market = dcMarketFor(side);
    const dcHit = marketHit(market, row);
    const winHit = marketHit(side, row);
    if (dcHit == null) continue;
    sample += 1;
    if (dcHit) dc += 1;
    if (winHit) wins += 1;
    if (side === 'home') {
      homeN += 1;
      homeStrong += 1;
      if (dcHit) homeDc += 1;
    }
  }
  if (!sample) return null;
  return {
    sample,
    dcHits: dc,
    dcRate: dc / sample,
    winHits: wins,
    winRate: wins / sample,
    homeSample: homeN,
    homeDcRate: homeN ? homeDc / homeN : null,
    homeDcHits: homeDc,
  };
}

export function isBankerRecord(record, { minSample = BANKER_MIN_SAMPLE, minRate = BANKER_MIN_RATE } = {}) {
  return Boolean(record && record.sample >= minSample && record.rate + 1e-12 >= minRate);
}

/**
 * Banker markets for one league, from matches strictly before `cutMs`.
 * Includes the “favourite often fails to win but rarely loses” DC pattern.
 */
export function bankersForLeague(matches, cutMs, options = {}) {
  const prior = matchesBefore(matches, cutMs);
  const bankers = [];
  for (const id of STATS_MARKET_IDS) {
    const record = rateOfMatches(prior, id);
    if (!isBankerRecord(record, options)) continue;
    bankers.push({
      id,
      market: id,
      ...record,
      kind: 'rate',
      pattern: '',
    });
  }
  const pattern = strongerStats(prior, true);
  if (pattern && pattern.sample >= (options.minSample || BANKER_MIN_SAMPLE) && pattern.dcRate + 1e-12 >= (options.minRate || BANKER_MIN_RATE)) {
    const failsToWin = pattern.winRate <= WIN_CAP_FOR_DC_PATTERN + 1e-12;
    bankers.push({
      id: 'dc-stronger',
      market: 'dc-stronger',
      hits: pattern.dcHits,
      sample: pattern.sample,
      rate: pattern.dcRate,
      winRate: pattern.winRate,
      homeSample: pattern.homeSample,
      homeDcRate: pattern.homeDcRate,
      kind: 'pattern',
      pattern: failsToWin ? 'stronger-fails-to-win' : 'stronger-unbeaten',
    });
  }
  bankers.sort((a, b) => b.rate - a.rate || b.sample - a.sample || a.id.localeCompare(b.id));
  return { matches: prior.length, bankers, pattern };
}

export function allLeagueBankers(matches, cutMs, options = {}) {
  const index = indexByLeague(matches);
  const out = new Map();
  for (const [key, rows] of index) {
    out.set(key, bankersForLeague(rows, cutMs, options));
  }
  return out;
}

function venueMatches(matches, teamId, venue) {
  return (matches || []).filter((row) => {
    const side = teamPlayed(row, teamId);
    if (!side) return false;
    if (!venue || venue === 'any') return true;
    return side === venue;
  });
}

function teamMarketId(market, side) {
  if (market === 'dc-stronger') return dcMarketFor(side) || market;
  return market;
}

/**
 * A side’s own hit rate for this market, using home games for the home side
 * and away games for the away side on totals, BTTS, and side lines.
 */
export function teamRate(matches, teamId, market, side, beforeMs) {
  const prior = matchesBefore(venueMatches(matches, teamId, side), beforeMs);
  const flipped = [];
  for (const row of prior) {
    const played = teamPlayed(row, teamId);
    if (market === 'home' || market === 'away' || market === 'dc-1x' || market === 'dc-x2' || market === 'dnb-home' || market === 'dnb-away' || market === 'home-score' || market === 'away-score' || market === 'home-over15' || market === 'away-over15') {
      const wantHome = market.startsWith('home') || market === 'dc-1x' || market === 'dnb-home';
      // Side markets are about this fixture’s home/away, not the team’s past venue role.
      flipped.push(row);
      void wantHome;
      void played;
    } else {
      flipped.push(row);
    }
  }
  return rateOfMatches(flipped, market);
}

function teamRateForFixture(matches, teamId, market, venue, beforeMs) {
  const prior = matchesBefore(venueMatches(matches, teamId, venue), beforeMs);
  return rateOfMatches(prior, market);
}

function priceOf(event, market, floor = STATS_MIN_ODDS) {
  const key = oddsKeyFor(market);
  const odds = event?.odds || {};
  const value = Number(key && odds[key]);
  return Number.isFinite(value) && value >= floor - 1e-12 ? value : 0;
}

function pct(rate) {
  return `${Math.round(Number(rate) * 100)}%`;
}

function sampleText(record) {
  if (!record) return '';
  return `${record.hits}/${record.sample}`;
}

export function reasonFor({ league, banker, market, stronger, homeRate, awayRate }) {
  const name = league || 'This league';
  const label = marketLabel(market);
  const hit = `${pct(banker.rate)}`;
  if (banker.id === 'dc-stronger' || banker.kind === 'pattern') {
    const where = stronger?.side === 'home' ? 'when stronger at home' : stronger?.side === 'away' ? 'when stronger away' : 'for the stronger side';
    const pattern = banker.pattern === 'stronger-fails-to-win'
      ? `, and the stronger side wins only ${pct(banker.winRate)}`
      : '';
    return `${name}: ${label} hits ${hit} ${where}${pattern}.`;
  }
  const bits = [`${name}: ${label} hits ${hit} (${sampleText(banker)})`];
  if (homeRate && awayRate) bits.push(`both sides ${sampleText(homeRate)} and ${sampleText(awayRate)} on this line`);
  else if (homeRate) bits.push(`home ${sampleText(homeRate)} on this line`);
  else if (awayRate) bits.push(`away ${sampleText(awayRate)} on this line`);
  return `${bits.join('; ')}.`;
}

function confidenceOf({ banker, homeRate, awayRate, gap }) {
  const league = banker.rate;
  const teamRates = [homeRate, awayRate].filter(Boolean).map((row) => row.rate);
  const team = teamRates.length ? teamRates.reduce((sum, rate) => sum + rate, 0) / teamRates.length : league;
  const floor = teamRates.length ? Math.min(...teamRates) : league;
  const gapBonus = Math.min(0.04, Math.max(0, Number(gap) || 0) * 0.005);
  const patternBonus = banker.id === 'dc-stronger' ? 0.03 : 0;
  return Math.min(0.99, 0.62 * league + 0.23 * floor + 0.15 * team + gapBonus + patternBonus);
}

function strengthGap(event, formHome, formAway) {
  const homePos = Number(event?.hpos);
  const awayPos = Number(event?.apos);
  if (homePos && awayPos) return Math.abs(awayPos - homePos);
  if (formHome && formAway) return Math.abs(formHome.points - formAway.points);
  return 0;
}

function teamFitOk(homeRate, awayRate, banker) {
  const have = [homeRate, awayRate].filter((row) => row && row.sample >= TEAM_SAMPLE_MIN);
  if (have.length) return have.every((row) => row.rate + 1e-12 >= TEAM_FIT_MIN);
  // No useful team sample yet: the league banker itself is the benchmark.
  void banker;
  return true;
}

function resolveMarket(banker, stronger) {
  if (banker.id === 'dc-stronger') {
    const market = dcMarketFor(stronger?.side);
    return market || '';
  }
  return banker.market || banker.id;
}

function sideAllowed(market, stronger) {
  if (market === 'home' || market === 'dc-1x' || market === 'dnb-home' || market === 'home-score' || market === 'home-over15') {
    return !stronger || stronger.side === 'home';
  }
  if (market === 'away' || market === 'dc-x2' || market === 'dnb-away' || market === 'away-score' || market === 'away-over15') {
    return !stronger || stronger.side === 'away';
  }
  return true;
}

/**
 * Pick the best-fitting banker market for one fixture. `cutMs` is the
 * kick-off (or “now” for a live board), and only earlier results count.
 */
export function assessMatch(event, leagueRows, bankers, cutMs) {
  if (!bankers?.length) return null;
  const stronger = strongerForEvent(event, leagueRows, cutMs);
  const homeForm = teamForm(leagueRows, event.homeId, { beforeMs: cutMs });
  const awayForm = teamForm(leagueRows, event.awayId, { beforeMs: cutMs });
  const gap = strengthGap(event, homeForm, awayForm);
  const scored = [];
  for (const banker of bankers) {
    const market = resolveMarket(banker, stronger);
    if (!market) continue;
    if (banker.id === 'dc-stronger' && !stronger) continue;
    if (!sideAllowed(market, banker.id === 'dc-stronger' ? stronger : null) && banker.id === 'dc-stronger') continue;
    const homeRate = event.homeId ? teamRateForFixture(leagueRows, event.homeId, market, 'home', cutMs) : null;
    const awayRate = event.awayId ? teamRateForFixture(leagueRows, event.awayId, market, 'away', cutMs) : null;
    if (!teamFitOk(homeRate, awayRate, banker)) continue;
    const odds = priceOf(event, market);
    const score = confidenceOf({ banker, homeRate, awayRate, gap: banker.id === 'dc-stronger' || market.startsWith('dc-') || market === 'home' || market === 'away' ? gap : 0 });
    scored.push({
      market,
      label: marketLabel(market),
      odds,
      confidence: score,
      banker,
      stronger,
      homeRate,
      awayRate,
      reason: reasonFor({ league: displayLeague(event), banker: banker.id === 'dc-stronger' ? banker : { ...banker }, market, stronger, homeRate, awayRate }),
    });
  }
  scored.sort((a, b) => b.confidence - a.confidence || b.banker.rate - a.banker.rate || b.banker.sample - a.banker.sample);
  const priced = scored.filter((row) => row.odds > 1);
  const best = priced[0];
  if (!best) return null;
  const pattern = priced.find((row) => row.banker.id === 'dc-stronger' && row.market === best.market);
  return pattern ? { ...best, reason: pattern.reason, banker: pattern.banker, stronger: pattern.stronger } : best;
}

export function pickFixtures(events, matches, { now = Date.now(), requireOdds = true } = {}) {
  const clock = now instanceof Date ? now.getTime() : Number(now);
  const clash = excludeTableClashes(events || []);
  const index = indexByLeague(matches);
  const bankerCache = new Map();
  const picks = [];
  const skipped = [];
  for (const event of clash.events) {
    if (!isSenior(event.country, event.tournament || event.league, event.home, event.away)) {
      skipped.push({ event, reason: 'youth / reserve / women / SRL' });
      continue;
    }
    const kick = kickMsOf(event);
    if (!kick || kick < clock) {
      skipped.push({ event, reason: 'already kicked off' });
      continue;
    }
    if (!/^sr:match:\d+$/.test(String(event.eventId || ''))) {
      skipped.push({ event, reason: 'no sportradar id' });
      continue;
    }
    const found = leagueMatchesFor(index, event);
    const cacheKey = `${found.key}|${clock}`;
    let pack = bankerCache.get(cacheKey);
    if (!pack) {
      pack = bankersForLeague(found.matches, clock);
      bankerCache.set(cacheKey, pack);
    }
    const assessed = assessMatch(event, found.matches, pack.bankers, kick);
    if (!assessed) {
      skipped.push({ event, reason: pack.bankers.length ? 'no team fit for a league banker' : 'no league banker yet' });
      continue;
    }
    if (requireOdds && !(assessed.odds > 1)) {
      skipped.push({ event, reason: 'no SportyBet Ghana price' });
      continue;
    }
    picks.push({
      eventId: event.eventId,
      home: event.home || '',
      away: event.away || '',
      homeId: event.homeId || '',
      awayId: event.awayId || '',
      hpos: event.hpos ?? null,
      apos: event.apos ?? null,
      tableN: event.tableN ?? null,
      league: displayLeague(event),
      country: event.country || '',
      kickoff: new Date(kick).toISOString(),
      kickMs: kick,
      market: assessed.market,
      label: assessed.label,
      odds: assessed.odds,
      confidence: assessed.confidence,
      reason: assessed.reason,
      stronger: assessed.stronger?.side || '',
      bankerRate: assessed.banker.rate,
      bankerSample: assessed.banker.sample,
      match: `${event.home || ''} vs ${event.away || ''}`.replace(/\s+/g, ' ').trim(),
    });
  }
  picks.sort((a, b) => b.confidence - a.confidence || a.kickMs - b.kickMs || a.eventId.localeCompare(b.eventId));
  return {
    picks,
    skipped,
    dropped: clash.dropped,
    missing: clash.missing,
    notes: standingsNotes(clash, 'League Stats fixtures'),
  };
}

export function statsLegKey(leg) {
  return `${leg?.eventId || ''}|${leg?.market || leg?.grade || ''}`;
}

export function freshStatsLegs(legs, bookedKeys) {
  const seen = bookedKeys instanceof Set ? bookedKeys : new Set(bookedKeys || []);
  return (Array.isArray(legs) ? legs : []).filter((leg) => {
    const id = leg?.eventId || '';
    return !seen.has(statsLegKey(leg)) && !seen.has(id);
  });
}

export function packStatsParts(legs, size = STATS_PART) {
  return packCleanParts(legs, Math.max(1, Number(size) || STATS_PART));
}

export function todayEvents(events, now = Date.now()) {
  const clock = now instanceof Date ? now.getTime() : Number(now);
  const day = new Date(clock).toISOString().slice(0, 10);
  return (events || []).filter((event) => {
    const kick = kickMsOf(event);
    if (!kick) return false;
    return new Date(kick).toISOString().slice(0, 10) === day;
  });
}

/** Top bankers across leagues, for reports and admin copy. */
export function summarizeBankers(bankerMap, { limit = 12 } = {}) {
  const rows = [];
  for (const [league, pack] of bankerMap || []) {
    for (const banker of pack.bankers || []) {
      rows.push({
        league,
        market: banker.id,
        label: marketLabel(banker.id === 'dc-stronger' ? 'dc-stronger' : banker.market),
        rate: banker.rate,
        sample: banker.sample,
        hits: banker.hits,
        pattern: banker.pattern || '',
        winRate: banker.winRate,
      });
    }
  }
  rows.sort((a, b) => b.rate - a.rate || b.sample - a.sample);
  return rows.slice(0, limit);
}
