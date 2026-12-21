/**
 * Standing pedigree rules of 21 Dec 2026.
 *
 * Pure games only: an official league table of at least 8 teams, and at least
 * one side in the top tier of that table. Mid-table clashes, cups, and
 * missing-table matches are left out.
 *
 * Lose markets (win, 1UP, 2UP, DNB, DC 1X/X2, handicap, win-combos) also
 * require the backed side to be a top team and the opponent to be a bottom
 * team. Goals markets keep the pedigree game gate only.
 */
const MIN_TABLE_SIZE = 8;

export const PEDIGREE_RULE =
  'Standing rule: pure games only. An official league table of at least 8 teams is required, and at least one side must sit in the top tier of that table (top 6 in an 18–20 team league, otherwise the top third, scaled by table size). Mid-table clashes, cups, and matches with no official table are left out. Top-5 v top-5 and bottom-3 v bottom-3 stay excluded. A market that backs one side to win or avoid defeat also needs that backed side in the top tier and the opponent in the bottom third of the table.';

/** Goals and match-total markets. These obey the pedigree game gate, not the bottom-team loser rule. */
const GOALS_MARKETS = new Set([
  'over15', 'over25', 'over35', 'under15', 'under25', 'under35',
  'btts', 'btts-no',
  'fh-over05', 'fh-over15', 'sh-over05', 'sh-over15', '2h-over05',
  'home-score', 'away-score', 'team2plus',
  'draw-or-under25', 'draw-either-half',
]);

const HOME_LOSE = new Set([
  'home', '1up-home', '2up-home', 'home-1up', 'home-2up',
  'dnb-home', 'home-dnb',
  'dc-1x', 'dc1up-1x',
  'handicap-home', 'ah-home',
  'home-over15', 'home-over25', 'home-or-2plus', 'home2plus',
]);

const AWAY_LOSE = new Set([
  'away', '1up-away', '2up-away', 'away-1up', 'away-2up',
  'dnb-away', 'away-dnb',
  'dc-x2', 'dc1up-x2',
  'handicap-away', 'ah-away',
  'away-over15', 'away-over25', 'away-or-2plus', 'away2plus',
]);

const SIDELESS_LOSE = new Set(['1up', '2up', 'dnb', 'handicap', 'ah']);

function place(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 ? n : 0;
}

function namedSide(value) {
  const text = String(value || '').trim().toLowerCase();
  if (text === 'home' || text === 'h' || text === '1') return 'home';
  if (text === 'away' || text === 'a' || text === '2') return 'away';
  return '';
}

/**
 * Top-tier cut. 18–20 team leagues use top 6. Other sizes use the top third,
 * scaled by tableN, and never fewer than 3 when the table has 8+ teams.
 */
export function topCut(tableN) {
  const n = Number(tableN);
  if (!(n >= MIN_TABLE_SIZE)) return 0;
  if (n >= 18 && n <= 20) return 6;
  return Math.max(3, Math.ceil(n / 3));
}

/** Opponent is a bottom team when its place is strictly worse than this cut. */
export function bottomCut(tableN) {
  const n = Number(tableN);
  if (!(n >= MIN_TABLE_SIZE)) return 0;
  return Math.ceil(n * 2 / 3);
}

export function isTopTeam(pos, tableN) {
  const cut = topCut(tableN);
  const placeN = place(pos);
  return Boolean(cut && placeN && placeN <= cut);
}

export function isBottomTeam(pos, tableN) {
  const cut = bottomCut(tableN);
  const placeN = place(pos);
  const n = Number(tableN);
  return Boolean(cut && placeN && placeN > cut && placeN <= n);
}

export function isGoalsMarket(market) {
  return GOALS_MARKETS.has(String(market || ''));
}

/** Home or away when this market backs one side to win or avoid defeat. */
export function loseBackedSide(market, leg = null) {
  const id = String(market || '').trim().toLowerCase();
  if (!id || isGoalsMarket(id)) return '';
  if (HOME_LOSE.has(id)) return 'home';
  if (AWAY_LOSE.has(id)) return 'away';
  if (SIDELESS_LOSE.has(id) || /handicap/.test(id)) {
    return namedSide(leg?.side) || namedSide(leg?.backedSide) || namedSide(leg?.ah?.side) || '';
  }
  if (id.startsWith('home-') && /(1up|2up|dnb|over15|over25|or-2plus|2plus)/.test(id)) return 'home';
  if (id.startsWith('away-') && /(1up|2up|dnb|over15|over25|or-2plus|2plus)/.test(id)) return 'away';
  return '';
}

export function isLoseMarket(market, leg = null) {
  const id = String(market || '').trim().toLowerCase();
  if (!id || isGoalsMarket(id)) return false;
  if (loseBackedSide(id, leg)) return true;
  return SIDELESS_LOSE.has(id) || /handicap/.test(id);
}

/**
 * Match-level pedigree gate. Cups and missing tables do not pass.
 * @returns {{ drop: boolean, missing: boolean, reason: string }}
 */
export function pedigreeGameVerdict(event) {
  const hpos = place(event?.hpos);
  const apos = place(event?.apos);
  const tableN = Number(event?.tableN);
  const source = String(event?.tableSource || '');
  if (source === 'reconstructed' || source === 'history' || (source && source !== 'live')) {
    return { drop: true, missing: true, reason: 'no official league table' };
  }
  if (!(hpos && apos && tableN >= MIN_TABLE_SIZE)) {
    return { drop: true, missing: true, reason: 'no official league table' };
  }
  if (!isTopTeam(hpos, tableN) && !isTopTeam(apos, tableN)) {
    return { drop: true, missing: false, reason: 'mid-table clash, no pedigree team' };
  }
  return { drop: false, missing: false, reason: '' };
}

/**
 * Lose-market gate. The backed side must be a top team and higher on the
 * table; the opponent must be a bottom team, with a clear table gap.
 */
export function loseMarketVerdict(leg) {
  const market = String(leg?.market || leg?.grade || '');
  if (!isLoseMarket(market, leg)) return { drop: false, reason: '', applies: false };
  const side = loseBackedSide(market, leg);
  if (!side) return { drop: true, reason: 'lose market has no backed side', applies: true };
  const game = pedigreeGameVerdict(leg);
  if (game.drop) return { drop: true, reason: game.reason, applies: true };
  const hpos = place(leg?.hpos);
  const apos = place(leg?.apos);
  const tableN = Number(leg?.tableN);
  const backed = side === 'home' ? hpos : apos;
  const opponent = side === 'home' ? apos : hpos;
  if (!isTopTeam(backed, tableN)) {
    return { drop: true, reason: 'backed team is not a pedigree top team', applies: true };
  }
  if (!(backed < opponent)) {
    return { drop: true, reason: `${side === 'home' ? 'away' : 'home'} is higher on the table`, applies: true };
  }
  if (!isBottomTeam(opponent, tableN)) {
    return { drop: true, reason: 'opponent is not a bottom team', applies: true };
  }
  if (opponent - backed < 3) {
    return { drop: true, reason: 'table gap is too small to back the opponent to lose', applies: true };
  }
  return { drop: false, reason: '', applies: true };
}

/** Combined standing check for a candidate or stored leg. */
export function pedigreeLegVerdict(leg) {
  const game = pedigreeGameVerdict(leg);
  if (game.drop) return game;
  const lose = loseMarketVerdict(leg);
  if (lose.applies && lose.drop) return { drop: true, missing: false, reason: lose.reason };
  return { drop: false, missing: false, reason: '' };
}
