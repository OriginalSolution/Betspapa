/**
 * League-table split positions for the weekly review.
 *
 * For every settled leg we want to know where the two teams sat when the match was played: overall, and in the HOME-only table (the home team)
 * and the AWAY-only table (the away team). Two sources feed the same analysis:
 *   - the NerdyTips archive (allMatches.xlsx has every match NerdyTips tipped, with the final score): tables are rebuilt from those scores, per
 *     league and season, using only matches dated BEFORE the match day (so the positions are as of match day, no look-ahead);
 *   - Betspapa's own settled legs: tables rebuilt from Sportradar's season fixtures (legPositions.mjs), using only matches finished before kick-off.
 * Nothing here changes a rule. The suggestions it prints are text for the owner.
 */

export const BANDS = ['top5', 'upper-mid', 'lower-mid', 'bot4-5', 'bot3'];
export const MIN_TABLE = 8;

/** Position band for a table of n teams. */
export function bandOf(pos, n) {
  const p = Number(pos);
  const size = Number(n);
  if (!(p >= 1 && size >= MIN_TABLE && p <= size)) return null;
  if (p <= 5) return 'top5';
  if (p > size - 3) return 'bot3';
  if (p > size - 5) return 'bot4-5';
  const first = 6;
  const last = size - 5;
  const half = first + Math.ceil((last - first + 1) / 2) - 1;
  return p <= half ? 'upper-mid' : 'lower-mid';
}

const bandRank = (band) => BANDS.indexOf(band);

/** NerdyTips tip label -> Betspapa market id. Tips not listed (handicaps, 2+ goals) are left out of the market tables. */
export const NT_MARKET = {
  '1': 'home', '2': 'away', '1X': 'dc-1x', 'X2': 'dc-x2', '12': 'dc-12',
  'Over 1.5': 'over15', 'Over 2.5': 'over25', 'Over 3.5': 'over35', 'Under 1.5': 'under15', 'Under 2.5': 'under25', 'Under 3.5': 'under35',
  GG: 'btts', NG: 'btts-no', HS: 'home-score', AS: 'away-score',
};

const SIDE = {
  home: 'home', 'dc-1x': 'home', 'dc1up-1x': 'home', 'home-score': 'home', 'dnb-home': 'home', 'home-over15': 'home', 'home-over25': 'home', '1up-home': 'home', '2up-home': 'home', 'home2plus': 'home',
  away: 'away', 'dc-x2': 'away', 'dc1up-x2': 'away', 'away-score': 'away', 'dnb-away': 'away', 'away-over15': 'away', 'away-over25': 'away', '1up-away': 'away', '2up-away': 'away',
};
/** Which side a market backs, or null for totals and BTTS. */
export const tippedSide = (market) => SIDE[String(market || '')] || null;

/* ---------------- standings ---------------- */

export function newState() { return new Map(); }

const blank = () => ({ gp: 0, pts: 0, gf: 0, ga: 0, hp: 0, hpts: 0, hgf: 0, hga: 0, ap: 0, apts: 0, agf: 0, aga: 0 });

/** Apply one finished match to a standings state (Map team -> counters). */
export function applyResult(state, home, away, hg, ag) {
  const h = state.get(home) || blank();
  const a = state.get(away) || blank();
  const hp = hg > ag ? 3 : hg === ag ? 1 : 0;
  const ap = ag > hg ? 3 : hg === ag ? 1 : 0;
  h.gp += 1; h.pts += hp; h.gf += hg; h.ga += ag; h.hp += 1; h.hpts += hp; h.hgf += hg; h.hga += ag;
  a.gp += 1; a.pts += ap; a.gf += ag; a.ga += hg; a.ap += 1; a.apts += ap; a.agf += ag; a.aga += hg;
  state.set(home, h);
  state.set(away, a);
}

const KEYS = {
  all: (t) => [t.pts, t.gf - t.ga, t.gf],
  home: (t) => [t.hpts, t.hgf - t.hga, t.hgf],
  away: (t) => [t.apts, t.agf - t.aga, t.agf],
};

/** Ranks every team of the state in the overall, home-only or away-only table: points, goal difference, goals for, then name. */
export function rankTable(state, which = 'all') {
  const key = KEYS[which];
  const list = [...state.entries()].map(([team, t]) => ({ team, k: key(t) }));
  list.sort((x, y) => y.k[0] - x.k[0] || y.k[1] - x.k[1] || y.k[2] - x.k[2] || String(x.team).localeCompare(String(y.team)));
  return new Map(list.map((row, index) => [row.team, index + 1]));
}

/** Positions of both teams from a standings state: overall, plus the home team in the home table and the away team in the away table. */
export function positionsFrom(state, home, away) {
  const h = state.get(home);
  const a = state.get(away);
  if (!h || !a) return null;
  const all = rankTable(state, 'all');
  const hm = rankTable(state, 'home');
  const aw = rankTable(state, 'away');
  return { hpos: all.get(home), apos: all.get(away), hposS: hm.get(home), aposS: aw.get(away), n: state.size, gpH: h.gp, gpA: a.gp, homeGp: h.hp, awayGp: a.ap };
}

const leagueId = (row) => String(row.c || '') + ' | ' + String(row.l || '');
const dayMs = (day) => Date.parse(day + 'T00:00:00Z');

/* ---------------- analysis ---------------- */

const pct = (x) => (x == null ? null : Math.round(x * 1000) / 10);
const round = (x, d = 3) => (x == null ? null : Math.round(x * 10 ** d) / 10 ** d);

function add(map, key, entry) {
  const t = map.get(key) || { key, n: 0, won: 0, profit: 0 };
  t.n += 1;
  if (entry.hit) { t.won += 1; t.profit += (Number(entry.odds) || 0) - 1; } else t.profit -= 1;
  map.set(key, t);
}

function finish(map, minN) {
  return [...map.values()].map((t) => ({ key: t.key, n: t.n, won: t.won, hit: round(t.won / t.n, 4), profit: round(t.profit, 2), roi: round(t.profit / t.n, 3), small: t.n < minN }));
}

/** Two-proportion z score of group a against group b (positive: a hits more). */
export function zScore(won1, n1, won2, n2) {
  if (!n1 || !n2) return null;
  const p = (won1 + won2) / (n1 + n2);
  const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
  return se ? round((won1 / n1 - won2 / n2) / se, 2) : null;
}

const GAP_BINS = [
  ['tipped 8+ places higher', (g) => g >= 8],
  ['tipped 4-7 higher', (g) => g >= 4 && g < 8],
  ['tipped 1-3 higher', (g) => g >= 1 && g < 4],
  ['level or 1-3 lower', (g) => g <= 0 && g > -4],
  ['tipped 4+ lower', (g) => g <= -4],
];
const gapBin = (g) => (GAP_BINS.find(([, test]) => test(g)) || [null])[0];

/** Position facts for one leg entry: tipped side, bands and gaps on the overall and split tables. */
export function legShape(e) {
  const side = tippedSide(e.market);
  const n = e.n;
  const homeBand = bandOf(e.hpos, n);
  const awayBand = bandOf(e.apos, n);
  const homeBandS = bandOf(e.hposS, n);
  const awayBandS = bandOf(e.aposS, n);
  const shape = { side, homeBand, awayBand, homeBandS, awayBandS };
  if (side) {
    const tp = side === 'home' ? e.hpos : e.apos;
    const op = side === 'home' ? e.apos : e.hpos;
    const tps = side === 'home' ? e.hposS : e.aposS;
    const ops = side === 'home' ? e.aposS : e.hposS;
    shape.gap = op - tp; // positive: the tipped side is higher on the table
    shape.gapS = ops - tps;
    shape.tBand = side === 'home' ? homeBand : awayBand;
    shape.oBand = side === 'home' ? awayBand : homeBand;
    shape.tBandS = side === 'home' ? homeBandS : awayBandS;
    shape.oBandS = side === 'home' ? awayBandS : homeBandS;
    shape.key = shape.tBand && shape.oBand ? 'tipped ' + shape.tBand + ' v ' + shape.oBand : null;
    shape.keyS = shape.tBandS && shape.oBandS ? 'tipped ' + shape.tBandS + ' v ' + shape.oBandS : null;
  } else {
    const pair = (x, y) => (x && y ? [x, y].sort((p, q) => bandRank(p) - bandRank(q)).join(' v ') : null);
    shape.key = pair(homeBand, awayBand);
    shape.keyS = pair(homeBandS, awayBandS);
  }
  return shape;
}

/**
 * Hit rate, count and flat-stake profit per market, by matchup band (overall and split tables), by place gap, and by whether the tipped side
 * is higher on the split table. entries: [{market, hit, odds, league, hpos, apos, hposS, aposS, n}].
 */
export function analyse(entries, { minN = 30, leagueMinN = 20, top = 12 } = {}) {
  const usable = entries.filter((e) => e.n >= MIN_TABLE && e.hpos && e.apos && e.hposS && e.aposS);
  const markets = new Map();
  for (const e of usable) {
    if (!markets.has(e.market)) markets.set(e.market, []);
    markets.get(e.market).push(e);
  }
  const out = {};
  for (const [market, list] of markets) {
    const side = tippedSide(market);
    const base = new Map(); for (const e of list) add(base, 'all', e);
    const overall = new Map(); const split = new Map(); const gapO = new Map(); const gapS = new Map();
    const tBandO = new Map(); const tBandS = new Map(); const grid = new Map(); const league = new Map(); const leagueSplit = new Map();
    for (const e of list) {
      const s = legShape(e);
      if (s.key) add(overall, s.key, e);
      if (s.keyS) add(split, s.keyS, e);
      if (side) {
        if (s.gap != null) add(gapO, gapBin(s.gap), e);
        if (s.gapS != null) add(gapS, gapBin(s.gapS), e);
        if (s.tBand) add(tBandO, 'tipped ' + s.tBand, e);
        if (s.tBandS) add(tBandS, 'tipped ' + s.tBandS, e);
        const g = (s.gap > 0 ? 'higher overall' : 'not higher overall') + ' / ' + (s.gapS > 0 ? 'higher on split' : 'not higher on split');
        add(grid, g, e);
        add(league, e.league || '?', e);
        add(leagueSplit, (e.league || '?') + ' | ' + (s.gapS > 0 ? 'higher on split' : 'not higher on split'), e);
      } else {
        add(league, e.league || '?', e);
      }
    }
    const b = finish(base, minN)[0];
    const sortCells = (map) => finish(map, minN).sort((x, y) => y.n - x.n);
    const result = { side, n: b.n, won: b.won, hit: b.hit, profit: b.profit, roi: b.roi, overall: sortCells(overall), split: sortCells(split) };
    if (side) {
      result.tippedBandOverall = sortCells(tBandO);
      result.tippedBandSplit = sortCells(tBandS);
      result.gapOverall = GAP_BINS.map(([name]) => finish(gapO, minN).find((x) => x.key === name)).filter(Boolean);
      result.gapSplit = GAP_BINS.map(([name]) => finish(gapS, minN).find((x) => x.key === name)).filter(Boolean);
      const cells = finish(grid, minN);
      const order = ['higher overall / higher on split', 'higher overall / not higher on split', 'not higher overall / higher on split', 'not higher overall / not higher on split'];
      result.splitVsOverall = order.map((k) => cells.find((c) => c.key === k)).filter(Boolean);
      const get = (k) => cells.find((c) => c.key === k);
      const a = get('higher overall / higher on split');
      const c = get('higher overall / not higher on split');
      const d = get('not higher overall / higher on split');
      const f = get('not higher overall / not higher on split');
      result.splitTest = {
        // the split table's own information: among teams already higher overall, does being higher on the split table hit more?
        insideOverallHigher: a && c ? { higherOnSplit: { n: a.n, hit: a.hit, roi: a.roi }, notHigherOnSplit: { n: c.n, hit: c.hit, roi: c.roi }, diffPts: round((a.hit - c.hit) * 100, 1), z: zScore(a.won, a.n, c.won, c.n) } : null,
        insideOverallNotHigher: d && f ? { higherOnSplit: { n: d.n, hit: d.hit, roi: d.roi }, notHigherOnSplit: { n: f.n, hit: f.hit, roi: f.roi }, diffPts: round((d.hit - f.hit) * 100, 1), z: zScore(d.won, d.n, f.won, f.n) } : null,
      };
      const ls = finish(leagueSplit, leagueMinN);
      result.leagues = finish(league, leagueMinN).filter((x) => x.n >= leagueMinN).sort((x, y) => y.n - x.n).slice(0, top).map((x) => {
        const yes = ls.find((l) => l.key === x.key + ' | higher on split');
        const no = ls.find((l) => l.key === x.key + ' | not higher on split');
        return { league: x.key, n: x.n, hit: x.hit, roi: x.roi, higherOnSplit: yes ? { n: yes.n, hit: yes.hit } : null, notHigherOnSplit: no ? { n: no.n, hit: no.hit } : null };
      });
    } else {
      result.leagues = finish(league, leagueMinN).filter((x) => x.n >= leagueMinN).sort((x, y) => y.n - x.n).slice(0, top);
    }
    out[market] = result;
  }
  return { entries: usable.length, markets: out };
}

/** Plain-language suggestions from an analysis. Text only; the owner decides. */
export function suggestFrom(analysis, { label, minCell = 60, minLift = 0.08, minZ = 2.5 } = {}) {
  const found = [];
  for (const [market, m] of Object.entries(analysis.markets)) {
    if (m.n < 300) continue;
    const rest = (cell) => { const w = m.won - cell.won; const n = m.n - cell.n; return n > 0 ? { hit: w / n, n, won: w } : null; };
    for (const [table, cells] of [['overall table', m.overall], ['split table', m.split]]) {
      for (const cell of cells) {
        if (cell.n < minCell) continue;
        const other = rest(cell);
        if (!other) continue;
        const z = zScore(cell.won, cell.n, other.won, other.n);
        if (z == null || Math.abs(z) < minZ) continue;
        const diff = cell.hit - other.hit;
        if (Math.abs(diff) < minLift) continue;
        found.push({ score: Math.abs(z), text: (diff < 0 ? 'Consider a stricter cut-off for ' : 'Candidate to prefer: ') + market + ' when ' + cell.key + ' (' + table + '): ' + pct(cell.hit) + '% over ' + cell.n + ' legs against ' + pct(other.hit) + '% for the rest of ' + market + ', ROI ' + pct(cell.roi) + '% (' + label + ', z ' + z + ').' });
      }
    }
    const t = m.splitTest?.insideOverallHigher;
    if (t && t.higherOnSplit.n >= minCell && t.notHigherOnSplit.n >= minCell && t.z != null && Math.abs(t.z) >= 2) {
      found.push({ score: Math.abs(t.z) + 0.5, text: market + ': among tips where the tipped side is already higher overall, being higher on its split table too hits ' + pct(t.higherOnSplit.hit) + '% (' + t.higherOnSplit.n + ' legs) against ' + pct(t.notHigherOnSplit.hit) + '% when it is not (' + t.notHigherOnSplit.n + ' legs), a ' + t.diffPts + ' point gap (' + label + ', z ' + t.z + ').' });
    }
  }
  return found.sort((x, y) => y.score - x.score).map((x) => x.text);
}

/* ---------------- Betspapa ledger ---------------- */

/**
 * Settled ledger legs joined to their as-of positions. legs: results.jsonl leg rows; positions: Map eventId -> cache row.
 * One entry per (event, market): the same pick booked in many codes counts once. strategies lists who booked it.
 */
export function ledgerEntries(legs, positions) {
  const byPick = new Map();
  for (const leg of legs) {
    if (leg.outcome !== 'won' && leg.outcome !== 'bust') continue;
    const key = leg.eventId + '|' + leg.market;
    const row = byPick.get(key) || { eventId: leg.eventId, market: leg.market, day: leg.day, match: leg.match, league: (leg.country ? leg.country + ' | ' : '') + leg.league, hit: leg.outcome === 'won', odds: leg.price, ft: leg.ft, strategies: new Set(), badLuck: null, codes: 0 };
    row.strategies.add(leg.strategy);
    row.codes += 1;
    if (leg.badLuck) row.badLuck = leg.badLuck;
    byPick.set(key, row);
  }
  const out = [];
  for (const row of byPick.values()) {
    const p = positions.get(row.eventId);
    const has = p && (p.status === 'ok' || p.status === 'early');
    out.push({ ...row, strategies: [...row.strategies].sort(), pos: has ? p : null, usable: p?.status === 'ok', n: has ? p.tableN : 0, hpos: p?.hpos, apos: p?.apos, hposS: p?.hposS, aposS: p?.aposS, posStatus: p ? p.status : 'missing' });
  }
  return out;
}

const posText = (e) => e.pos ? (e.posStatus === 'early' ? '(early season, a team under 5 games) ' : '') + ('H ' + e.hpos + ' (home table ' + e.hposS + ') v A ' + e.apos + ' (away table ' + e.aposS + ') of ' + e.n) : '(no table: ' + e.posStatus + ')';

/** The week's busts with both teams' positions, one row per (event, market). */
export function bustRows(entries, { from = '' } = {}) {
  return entries.filter((e) => !e.hit && (!from || e.day >= from)).map((e) => {
    const s = e.pos ? legShape(e) : {};
    return {
      day: e.day, match: e.match, league: e.league, market: e.market, price: e.odds, ft: e.ft, strategies: e.strategies, codes: e.codes,
      tippedSide: s.side || null, hpos: e.pos ? e.hpos : null, apos: e.pos ? e.apos : null, hposS: e.pos ? e.hposS : null, aposS: e.pos ? e.aposS : null, tableN: e.pos ? e.n : null,
      gap: s.gap ?? (e.pos ? Math.abs(e.hpos - e.apos) : null), gapS: s.gapS ?? null, band: s.key || null, bandS: s.keyS || null,
      badLuck: e.badLuck ? e.badLuck.map((f) => f.kind + ' ' + f.minute).join(', ') : null, positions: posText(e),
    };
  }).sort((x, y) => (x.day < y.day ? 1 : x.day > y.day ? -1 : 0) || String(x.match).localeCompare(String(y.match)));
}

/* ---------------- section builder ---------------- */

/**
 * Whole section for the weekly review. Inputs:
 *   ledgerLegs: results.jsonl leg rows in the window; positions: Map eventId -> leg-positions row; archive: NerdyTips rows already positioned ({d, tip, odds, won, c, l, hpos, apos, hposS, aposS, n})
 *   today (YYYY-MM-DD), days (the review window), windows (days of archive history, default 14, 30 and 90).
 */
export function buildTableSplit({ ledgerLegs, positions, archive, today, days = 7, windows = [14, 30, 90], archiveStats = null, positionStats = null }) {
  const dayFrom = (n) => new Date(dayMs(today) - n * 86400000).toISOString().slice(0, 10);
  const led = ledgerEntries(ledgerLegs, positions);
  const ledAnalysis = analyse(led.filter((e) => e.usable), { minN: 15, leagueMinN: 10 });
  const archiveWindows = {};
  const suggestions = [];
  for (const w of windows) {
    const from = dayFrom(w);
    const entries = archive.filter((r) => r.d >= from && r.d < today && r.won != null && NT_MARKET[r.tip] && (Number(r.odds) || 0) >= 1.2)
      .map((r) => ({ market: NT_MARKET[r.tip], hit: r.won, odds: r.odds, league: leagueId(r), d: r.d, hpos: r.hpos, apos: r.apos, hposS: r.hposS, aposS: r.aposS, n: r.n }));
    const a = analyse(entries, { minN: w <= 30 ? 30 : 60, leagueMinN: w <= 30 ? 12 : 25 });
    archiveWindows['d' + w] = { days: w, from, to: dayFrom(1), ...a };
    if (w >= 90) suggestions.push(...suggestFrom(a, { label: 'NerdyTips archive, last ' + w + ' days' }).slice(0, 10));
  }
  const weekFrom = new Date(dayMs(today) - (days - 1) * 86400000).toISOString().slice(0, 10);
  const busts = bustRows(led, { from: weekFrom });
  const posStatus = {};
  for (const e of led) posStatus[e.posStatus] = (posStatus[e.posStatus] || 0) + 1;
  return {
    asOf: 'match day',
    note: 'Positions are as of match day, rebuilt from results only (no look-ahead). "Split" means the home team in the HOME-only table and the away team in the AWAY-only table. Bands: top5 = places 1-5, bot3 = the last 3, bot4-5 = the two above them, the rest split into upper-mid and lower-mid. Profit is flat 1-unit stakes at the booked/tipped price.',
    ledger: { picks: led.length, picksWithTable: led.filter((e) => e.usable).length, posStatus, window: { from: led.reduce((m, e) => (m && m < e.day ? m : e.day), ''), to: led.reduce((m, e) => (e.day > m ? e.day : m), '') }, ...ledAnalysis },
    archiveWindows,
    bustWeek: { from: weekFrom, count: busts.length, rows: busts },
    dataQuality: { archive: archiveStats, positions: positionStats },
    suggestions: suggestions.length ? suggestions : ['No band or split-table pattern is strong enough to suggest a change yet.'],
  };
}

/* ---------------- markdown ---------------- */

const P = (x) => (x == null ? '' : Math.round(x * 1000) / 10 + '%');
const R = (x) => (x == null ? '' : (x > 0 ? '+' : '') + Math.round(x * 1000) / 10 + '%');
const flag = (c) => (c.small ? ' (small)' : '');
const cellLine = (c) => '| ' + c.key + ' | ' + c.n + flag(c) + ' | ' + P(c.hit) + ' | ' + R(c.roi) + ' |';

function marketBlock(market, m, { minShow = 30, show = 4 } = {}) {
  const lines = ['#### ' + market + ': ' + m.n + ' legs, hit ' + P(m.hit) + ', ROI ' + R(m.roi), ''];
  for (const [title, cells] of [['matchup band, overall table', m.overall], ['matchup band, split tables', m.split]]) {
    const good = cells.filter((c) => c.n >= minShow);
    if (!good.length) continue;
    const sorted = [...good].sort((x, y) => y.hit - x.hit);
    const pick = [...sorted.slice(0, show), ...sorted.slice(-show).filter((c) => !sorted.slice(0, show).includes(c))];
    lines.push('Best and worst ' + title + ' (' + minShow + '+ legs):', '', '| band | legs | hit | ROI |', '| --- | --- | --- | --- |', ...pick.map(cellLine), '');
  }
  if (m.side && m.gapSplit?.length) {
    lines.push('By how far the tipped side sits above its opponent (split tables):', '', '| gap | legs | hit | ROI |', '| --- | --- | --- | --- |', ...m.gapSplit.map(cellLine), '');
  }
  return lines;
}

export function tableSplitMarkdown(ts) {
  if (!ts) return [];
  const lines = ['## Table positions and split tables', '', ts.note, ''];
  const dq = ts.dataQuality || {};
  lines.push('### Data quality', '');
  if (dq.archive) lines.push('- NerdyTips tips (last ' + dq.archive.days + ' days, odds 1.20+, supported markets): ' + dq.archive.tips + ' settled tips; ' + dq.archive.matched + ' (' + P(dq.archive.matchRate) + ') were matched to their Sportradar match by day, final score and team names; ' + dq.archive.positioned + ' got usable as-of-match-day positions. Left out: ' + dq.archive.unmatched + ' not matched (women, youth, reserve or unlisted matches), ' + dq.archive.early + ' with a team under 5 games played, ' + dq.archive.unverified + ' in seasons whose rebuilt table did not match the official one, ' + dq.archive.noTable + ' with no league table (cups, friendlies).');
  if (dq.positions?.seasons) lines.push('- Accuracy of the rebuild: ' + dq.positions.seasonsVerified + ' of ' + dq.positions.seasons + ' seasons re-added to the official table exactly (games and points), and the rebuilt overall / home-only / away-only places equal the official ones for ' + P(dq.positions.placeExactOverall) + ' / ' + P(dq.positions.placeExactHome) + ' / ' + P(dq.positions.placeExactAway) + ' of clubs (checked on all finished matches today; ties on points use goal difference then goals for, not head to head). Unverified seasons are left out.');
  lines.push('- Ledger picks: ' + ts.ledger.picks + ' unique picks, ' + ts.ledger.picksWithTable + ' with a table (' + Object.entries(ts.ledger.posStatus).map(([k, v]) => k + ' ' + v).join(', ') + '). The ledger only exists from ' + ts.ledger.window.from + ', so it is a small sample; the NerdyTips archive carries the volume.', '');
  lines.push('### Does the split table predict wins better?', '');
  for (const [name, w] of Object.entries(ts.archiveWindows).filter(([k]) => k !== 'd14')) {
    lines.push('NerdyTips archive, last ' + w.days + ' days (' + w.from + ' to ' + w.to + ', ' + w.entries + ' tips with tables). Rows compare tipped sides that are higher on the table with those that are not:', '', '| market | group | legs | hit | ROI |', '| --- | --- | --- | --- | --- |');
    for (const [market, m] of Object.entries(w.markets).filter(([, x]) => x.side && x.n >= 100).sort((x, y) => y[1].n - x[1].n)) {
      for (const c of m.splitVsOverall) lines.push('| ' + market + ' | ' + c.key + ' | ' + c.n + flag(c) + ' | ' + P(c.hit) + ' | ' + R(c.roi) + ' |');
      const t = m.splitTest?.insideOverallHigher;
      if (t) lines.push('| ' + market + ' | **split effect among tips already higher overall** | | ' + (t.diffPts > 0 ? '+' : '') + t.diffPts + ' pts | z ' + t.z + ' |');
    }
    lines.push('');
  }
  lines.push('### Hit rate by matchup band, per market', '');
  const main = ts.archiveWindows.d30;
  if (main) {
    lines.push('Window: NerdyTips archive, last ' + main.days + ' days. Cells under 30 legs are left out here (they are in the JSON, flagged small).', '');
    for (const [market, m] of Object.entries(main.markets).filter(([, x]) => x.n >= 150).sort((x, y) => y[1].n - x[1].n)) lines.push(...marketBlock(market, m));
  }
  const long = ts.archiveWindows.d90;
  if (long) {
    lines.push('Same view over the last ' + long.days + ' days (cells under 60 legs left out):', '');
    for (const [market, m] of Object.entries(long.markets).filter(([, x]) => x.n >= 300).sort((x, y) => y[1].n - x[1].n)) lines.push(...marketBlock(market, m, { minShow: 60, show: 3 }));
    lines.push('### Split table by league (side markets, ' + long.days + ' days)', '', '| market | league | legs | hit | higher on split (legs, hit) | not higher on split (legs, hit) |', '| --- | --- | --- | --- | --- | --- |');
    for (const [market, m] of Object.entries(long.markets).filter(([, x]) => x.side && x.n >= 300)) {
      for (const l of (m.leagues || []).slice(0, 6)) lines.push('| ' + market + ' | ' + l.league + ' | ' + l.n + ' | ' + P(l.hit) + ' | ' + (l.higherOnSplit ? l.higherOnSplit.n + ', ' + P(l.higherOnSplit.hit) : '') + ' | ' + (l.notHigherOnSplit ? l.notHigherOnSplit.n + ', ' + P(l.notHigherOnSplit.hit) : '') + ' |');
    }
    lines.push('');
  }
  lines.push("### Betspapa's own settled legs (" + ts.ledger.window.from + ' to ' + ts.ledger.window.to + ', small sample)', '');
  const led = Object.entries(ts.ledger.markets || {}).filter(([, x]) => x.n >= 10).sort((x, y) => y[1].n - x[1].n);
  lines.push('| market | picks | hit | ROI | tipped higher on split: legs, hit | not higher on split: legs, hit |', '| --- | --- | --- | --- | --- | --- |');
  for (const [market, m] of led) {
    const yes = m.splitVsOverall?.filter((c) => /higher on split$/.test(c.key) && !/not higher on split/.test(c.key)).reduce((a, c) => ({ n: a.n + c.n, won: a.won + c.won }), { n: 0, won: 0 });
    const no = m.splitVsOverall?.filter((c) => /not higher on split/.test(c.key)).reduce((a, c) => ({ n: a.n + c.n, won: a.won + c.won }), { n: 0, won: 0 });
    lines.push('| ' + market + ' | ' + m.n + ' | ' + P(m.hit) + ' | ' + R(m.roi) + ' | ' + (yes ? yes.n + ', ' + P(yes.n ? yes.won / yes.n : null) : '') + ' | ' + (no ? no.n + ', ' + P(no.n ? no.won / no.n : null) : '') + ' |');
  }
  lines.push('');
  const busts = ts.bustWeek;
  lines.push('### This week\'s busts with both teams\' positions (' + busts.from + ' on, one row per match and market, ' + busts.count + ' in all)', '', 'Home = home team, A = away team. "Home table" is the home team\'s place in the home-only table, "away table" the away team\'s place in the away-only table. Gap = places the tipped side sits above its opponent (negative: below), overall and on the split tables. Full list with every field is in the JSON.', '');
  const nerdy = busts.rows.filter((b) => b.strategies.some((s) => /^nerdy/.test(s)));
  const rest = busts.rows.length - nerdy.length;
  const head = '| day | match | league | market @ price | score | home pos (home table) | away pos (away table) | table | gap (split) | note |';
  const sep = '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |';
  const row = (b) => '| ' + b.day.slice(5) + ' | ' + b.match + ' | ' + b.league + ' | ' + b.market + ' @ ' + b.price + ' | ' + (b.ft || '') + ' | ' + (b.hpos == null ? 'no table' : b.hpos + ' (' + b.hposS + ')') + ' | ' + (b.apos == null ? '' : b.apos + ' (' + b.aposS + ')') + ' | ' + (b.tableN ?? '') + ' | ' + (b.gap == null ? '' : (b.tippedSide ? (b.gap > 0 ? '+' : '') + b.gap + ' (' + (b.gapS > 0 ? '+' : '') + b.gapS + ')' : 'n/a')) + ' | ' + [b.badLuck && 'bad luck: ' + b.badLuck].filter(Boolean).join('; ') + ' |';
  lines.push('NerdyTips-family busts (' + nerdy.length + '):', '', head, sep, ...nerdy.map(row), '', rest + ' further busts from other strategies are in the JSON (bustWeek.rows).', '');
  lines.push('### Suggestions from the positions (suggestions only; nothing is applied)', '', ...ts.suggestions.map((s) => '- ' + s), '');
  return lines;
}
