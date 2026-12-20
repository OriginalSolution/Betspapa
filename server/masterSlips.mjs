/**
 * Master slips pool today's unstarted legs from every strategy, then publish
 * grouped boards: one set per market (when that market has at least 5 picks),
 * ascending odds, descending odds, special markets (families under 5 picks,
 * combined), and serious leagues only. A match appears once on each slip.
 */
import { isExcludedCountryMatch } from '../src/lib/excludedCountry.mjs';
import { isBlockedLeague } from './leagueBlacklist.mjs';
import { packCleanParts, MIN_SLIP_LEGS, MIN_SLIP_RULE, CODES_PART } from './packSlips.mjs';
import { isSenior, isCupLeague, canon } from './bankerFilters.mjs';
import { isTopLeague } from './standingsFilter.mjs';
import { dcMarketId } from './standingsFilter.mjs';
import { STANDING_RULE } from './standingsFilter.mjs';
import { LAST_FIVE_RULE } from './lastFiveFilter.mjs';
import { priceAllowed } from './oddsRange.mjs';
import { knownStandingBreach } from './standingsFilter.mjs';
import { lastFiveVerdict } from './lastFiveFilter.mjs';
import { ntBlockedReason } from './ntRules.mjs';

export const MASTER_PREFIX = 'master-';

export const MASTER_MARKET_FAMILIES = [
  { id: 'home', code: 'HW', name: 'Home win', markets: ['home'] },
  { id: 'away', code: 'AW', name: 'Away win', markets: ['away'] },
  { id: 'dc', code: 'DC', name: 'Double chance', markets: ['dc-1x', 'dc-x2'] },
  { id: 'dnb', code: 'DNB', name: 'Draw no bet', markets: ['dnb-home', 'dnb-away'] },
  { id: 'over25', code: 'O25', name: 'Over 2.5', markets: ['over25'] },
  { id: 'under25', code: 'U25', name: 'Under 2.5', markets: ['under25'] },
  { id: 'over15', code: 'O15', name: 'Over 1.5', markets: ['over15'] },
  { id: 'under15', code: 'U15', name: 'Under 1.5', markets: ['under15'] },
  { id: 'over35', code: 'O35', name: 'Over 3.5', markets: ['over35'] },
  { id: 'under35', code: 'U35', name: 'Under 3.5', markets: ['under35'] },
  { id: 'btts', code: 'GG', name: 'GG', markets: ['btts'] },
  { id: 'btts-no', code: 'NG', name: 'NG', markets: ['btts-no'] },
  { id: 'team2plus', code: 'T2+', name: 'Team 2+', markets: ['home-over15', 'away-over15'] },
  { id: 'score', code: 'TTS', name: 'Team to score', markets: ['home-score', 'away-score'] },
  { id: '2up', code: '2UP', name: '2UP', markets: ['2up-home', '2up-away'] },
  { id: '1up', code: '1UP', name: '1UP', markets: ['1up-home', '1up-away', 'dc1up-1x', 'dc1up-x2'] },
  { id: 'draw-or-under25', code: 'DU25', name: 'Draw or Under 2.5', markets: ['draw-or-under25'] },
  { id: 'draw-either-half', code: 'DEH', name: 'Draw in either half', markets: ['draw-either-half'] },
  { id: 'fh-over05', code: 'FH05', name: 'First-half over 0.5', markets: ['fh-over05'] },
  { id: 'sh-over05', code: 'SH05', name: 'Second-half over 0.5', markets: ['sh-over05'] },
  { id: 'fh-over15', code: 'FH15', name: 'First-half over 1.5', markets: ['fh-over15'] },
  { id: 'sh-over15', code: 'SH15', name: 'Second-half over 1.5', markets: ['sh-over15'] },
];

export const MASTER_CORE = [
  { id: 'asc', code: 'ASC', name: 'Ascending odds' },
  { id: 'desc', code: 'DSC', name: 'Descending odds' },
  { id: 'special', code: 'SPC', name: 'Special markets' },
  { id: 'serious', code: 'SER', name: 'Serious leagues only' },
];

export const SERIOUS_LEAGUES_RULE =
  'Serious leagues only uses senior top flights: England’s Premier League and Championship; Spain’s LaLiga; Italy’s Serie A; Germany’s Bundesliga; France’s Ligue 1; the Netherlands’ Eredivisie; Portugal’s Primeira Liga; the UEFA Champions League, Europa League and Conference League; and the other senior top flights already used in the standing rule (Scottish Premiership, Super Lig, Belgian Pro League, Liga MX, Liga Profesional, Primera División, Brasileirão, and MLS). Women’s, youth, reserve, friendly and lower-tier games are left off.';

const UEFA_CLUB_RE =
  /\b(uefa )?champions league\b|\b(uefa )?europa league\b|\b(uefa )?(europa )?conference( league)?\b/;
const FRIENDLY_RE = /\bfriendly\b|\bfriendlies\b|\bclub friendly\b/;
const EFL_CHAMPIONSHIP_RE = /\b((the )?(efl|sky bet|english) championship)\b/;
const BARE_CHAMPIONSHIP_RE = /^(the )?championship$/;

const LABEL_MARKET = {
  'home win': 'home',
  'away win': 'away',
  'dc 1x': 'dc-1x',
  'dc x2': 'dc-x2',
  'dc 12': 'dc-12',
  'double chance 1x': 'dc-1x',
  'double chance x2': 'dc-x2',
  'draw no bet · home': 'dnb-home',
  'draw no bet · away': 'dnb-away',
  'home dnb': 'dnb-home',
  'away dnb': 'dnb-away',
  'home to score': 'home-score',
  'away to score': 'away-score',
  'home 2+': 'home-over15',
  'away 2+': 'away-over15',
  'home over 1.5': 'home-over15',
  'away over 1.5': 'away-over15',
  'over 2.5 goals': 'over25',
  'under 2.5 goals': 'under25',
  'over 1.5 goals': 'over15',
  'under 1.5 goals': 'under15',
  'over 3.5 goals': 'over35',
  'under 3.5 goals': 'under35',
  'gg': 'btts',
  'both teams to score': 'btts',
  'ng': 'btts-no',
  '1st half over 0.5': 'fh-over05',
  '2nd half over 0.5': 'sh-over05',
  '1st half over 1.5': 'fh-over15',
  '2nd half over 1.5': 'sh-over15',
  'home 2up': '2up-home',
  'away 2up': '2up-away',
  'draw or under 2.5': 'draw-or-under25',
  'draw in either half': 'draw-either-half',
};

function isoDayOf(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  return new Date(ms).toISOString().slice(0, 10);
}

export function isMasterStrategy(id) {
  return String(id || '').startsWith(MASTER_PREFIX);
}

export function masterStrategyId(suffix) {
  return `${MASTER_PREFIX}${suffix}`;
}

export function marketFromLeg(leg) {
  const raw = String(leg?.market || leg?.grade || '').trim();
  if (raw && raw !== 'dc' && LABEL_MARKET[raw] !== undefined) return raw;
  if (raw && MASTER_MARKET_FAMILIES.some((family) => family.markets.includes(raw))) return raw;
  const dc = dcMarketId(leg);
  if (dc === 'dc-1x' || dc === 'dc-x2') return dc;
  const label = String(leg?.label || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (LABEL_MARKET[label]) return LABEL_MARKET[label];
  for (const [key, id] of Object.entries(LABEL_MARKET)) {
    if (label.includes(key)) return id;
  }
  return raw;
}

export function familyOfMarket(market) {
  const id = String(market || '');
  return MASTER_MARKET_FAMILIES.find((family) => family.markets.includes(id)) || null;
}

/** Official senior top flights and UEFA club competitions, never women’s/youth/reserves/friendlies/lower tiers. */
export function isSeriousLeague(league, country = '', home = '', away = '') {
  if (!isSenior(country, league, home, away)) return false;
  const name = String(league || '');
  const key = canon(name);
  if (FRIENDLY_RE.test(name) || FRIENDLY_RE.test(key)) return false;
  if (UEFA_CLUB_RE.test(key) || UEFA_CLUB_RE.test(name)) return true;
  // Tighter than a bare "championship" match, so a cup or split "Championship Round" is left off
  // unless it is the English second tier.
  const place = canon(country);
  const england = !place || /\b(england|english|united kingdom|\buk\b|great britain)\b/.test(place);
  if (EFL_CHAMPIONSHIP_RE.test(key) || EFL_CHAMPIONSHIP_RE.test(name)) return true;
  if (BARE_CHAMPIONSHIP_RE.test(key) && england && place) return true;
  // A split "Championship Round" or similar is not the English Championship,
  // and must not ride in through the broader top-league pattern.
  if (/\bchampionship\b/.test(key) && !EFL_CHAMPIONSHIP_RE.test(key)) return false;
  return isTopLeague(league, country);
}

function hiddenLeg(leg) {
  return isExcludedCountryMatch(leg) || isBlockedLeague(leg);
}

function withoutExcluded(legs) {
  return (legs || []).filter((leg) => !hiddenLeg(leg));
}

function eventKey(leg) {
  return String(leg?.eventId || '').trim();
}

function kickMsOf(leg) {
  if (Number.isFinite(Number(leg?.kickMs))) return Number(leg.kickMs);
  const parsed = Date.parse(leg?.kickoff || '');
  return Number.isFinite(parsed) ? parsed : 0;
}

function oddsOf(leg) {
  const value = Number(leg?.odds);
  return Number.isFinite(value) ? value : Number.POSITIVE_INFINITY;
}

/** When the same match+market appears on several strategies, keep the shortest priced copy. */
export function dedupeSameSelection(legs) {
  const best = new Map();
  for (const leg of legs || []) {
    const eventId = eventKey(leg);
    const market = marketFromLeg(leg);
    if (!eventId || !market) continue;
    const key = `${eventId}|${market}`;
    const current = best.get(key);
    if (!current || oddsOf(leg) < oddsOf(current) || (oddsOf(leg) === oddsOf(current) && kickMsOf(leg) < kickMsOf(current))) {
      best.set(key, { ...leg, market, eventId });
    }
  }
  return [...best.values()];
}

/**
 * One market per match. `prefer` is `low` (shortest odds, for ascending and
 * serious / special / market boards) or `high` (longest odds, for descending).
 */
export function onePerMatch(legs, prefer = 'low') {
  const best = new Map();
  for (const leg of legs || []) {
    const eventId = eventKey(leg);
    if (!eventId) continue;
    const current = best.get(eventId);
    if (!current) {
      best.set(eventId, leg);
      continue;
    }
    const a = oddsOf(leg);
    const b = oddsOf(current);
    const better = prefer === 'high' ? a > b : a < b;
    const tie = a === b && kickMsOf(leg) < kickMsOf(current);
    if (better || tie) best.set(eventId, leg);
  }
  return [...best.values()];
}

export function collectSourceLegs(rows, { day, now, histories } = {}) {
  const clock = Number(now) || 0;
  const out = [];
  for (const row of rows || []) {
    if (!row?.readOk || row.superseded || row.seed) continue;
    if (isMasterStrategy(row.strategy)) continue;
    // 80% Sure / 100-odds Sure keep their own match-usage rule (a match on at most 2 of those codes), so they are not pooled here.
    if (row.strategy === 'sure80' || row.strategy === 'sure100') continue;
    // Ultimate is Ra Strategies' own vetted pool; its legs stay on its own codes.
    if (row.strategy === 'ultimate') continue;
    // Records compilations are built from the day's strategies; they must not feed back into Master slips.
    if (String(row.strategy || '').startsWith('records-')) continue;
    for (const leg of row.legs || []) {
      const kick = kickMsOf(leg);
      if (!(kick > clock)) continue;
      if (leg.open === false) continue;
      const status = leg.gradeStatus || 'open';
      if (status && status !== 'open') continue;
      if (day && isoDayOf(kick) !== day) continue;
      if (hiddenLeg(leg)) continue;
      const market = marketFromLeg(leg);
      if (!priceAllowed(market, leg.odds, { leg })) continue;
      if (knownStandingBreach({ ...leg, market })) continue;
      if (lastFiveVerdict({ ...leg, market }, histories, clock).drop) continue;
      if (ntBlockedReason({ market, league: leg.league || leg.tournament || '', leagues: [leg.ntLeague, leg.league, leg.tournament].filter(Boolean), country: leg.country || '' })) continue;
      out.push({
        ...leg,
        eventId: eventKey(leg),
        market: marketFromLeg(leg),
        kickMs: kick,
        source: row.strategy,
        sourceCode: row.code,
      });
    }
  }
  return dedupeSameSelection(out);
}

function sortByOdds(legs, descending = false) {
  return legs.slice().sort((a, b) => {
    const diff = oddsOf(a) - oddsOf(b);
    if (diff !== 0) return descending ? -diff : diff;
    return kickMsOf(a) - kickMsOf(b) || String(a.eventId).localeCompare(String(b.eventId));
  });
}

export function buildMasterGroups(legs, { min = MIN_SLIP_LEGS } = {}) {
  const pool = dedupeSameSelection(withoutExcluded(legs));
  const byFamily = new Map();
  for (const family of MASTER_MARKET_FAMILIES) byFamily.set(family.id, []);
  const unknown = [];
  for (const leg of pool) {
    const family = familyOfMarket(leg.market);
    if (!family) {
      unknown.push(leg);
      continue;
    }
    byFamily.get(family.id).push(leg);
  }
  const marketBoards = [];
  const specialLegs = [...unknown];
  for (const family of MASTER_MARKET_FAMILIES) {
    const unique = onePerMatch(byFamily.get(family.id) || [], 'low');
    if (unique.length >= min) {
      marketBoards.push({
        id: masterStrategyId(family.id),
        suffix: family.id,
        code: family.code,
        name: family.name,
        kind: 'market',
        legs: sortByOdds(unique, false),
      });
    } else {
      specialLegs.push(...unique);
      marketBoards.push({
        id: masterStrategyId(family.id),
        suffix: family.id,
        code: family.code,
        name: family.name,
        kind: 'market',
        legs: sortByOdds(unique, false),
      });
    }
  }
  const special = onePerMatch(specialLegs, 'low');
  const asc = sortByOdds(onePerMatch(pool, 'low'), false);
  const desc = sortByOdds(onePerMatch(pool, 'high'), true);
  const serious = sortByOdds(
    onePerMatch(
      pool.filter((leg) => isSeriousLeague(leg.league || leg.tournament || '', leg.country || '', leg.home || '', leg.away || '')),
      'low',
    ),
    false,
  );

  const boards = [
    ...marketBoards,
    { id: masterStrategyId('asc'), suffix: 'asc', code: 'ASC', name: 'Ascending odds', kind: 'asc', legs: asc },
    { id: masterStrategyId('desc'), suffix: 'desc', code: 'DSC', name: 'Descending odds', kind: 'desc', legs: desc },
    { id: masterStrategyId('special'), suffix: 'special', code: 'SPC', name: 'Special markets', kind: 'special', legs: sortByOdds(special, false) },
    { id: masterStrategyId('serious'), suffix: 'serious', code: 'SER', name: 'Serious leagues only', kind: 'serious', legs: serious },
  ];

  return boards.map((board) => {
    const parts = packCleanParts(board.legs, CODES_PART, min);
    const publish = board.legs.length >= min ? parts : [];
    return {
      ...board,
      parts: publish,
      empty: publish.length ? '' : `not enough qualifying games (minimum ${min} picks)`,
    };
  });
}

export function allMasterBoards() {
  const markets = MASTER_MARKET_FAMILIES.map((family) => ({
    id: masterStrategyId(family.id),
    code: family.code,
    name: family.name,
    week: false,
    section: 'master',
    kind: 'market',
    suffix: family.id,
  }));
  const core = MASTER_CORE.map((row) => ({
    id: masterStrategyId(row.id),
    code: row.code,
    name: row.name,
    week: false,
    section: 'master',
    kind: row.id,
    suffix: row.id,
  }));
  return [...markets, ...core];
}

export function rulesForMaster(id) {
  const board = allMasterBoards().find((row) => row.id === id);
  const name = board?.name || 'Master slip';
  const shared = [
    'Master slips pool today’s unstarted legs from every strategy. A match appears once on each slip; if the same match was booked on several markets, that slip keeps one of them.',
    STANDING_RULE,
    MIN_SLIP_RULE,
    LAST_FIVE_RULE,
    SERIOUS_LEAGUES_RULE,
    'Dailies only. Unstarted legs are packed again as earlier games kick off. SportyBet and Football.com only. A blacklisted team, competition, or market is left off this phone.',
  ];
  if (board?.kind === 'market') {
    return [
      `${name} gathers every qualifying ${name} pick from today’s strategies. The board is published only when at least ${MIN_SLIP_LEGS} unique matches qualify.`,
      ...shared,
    ];
  }
  if (board?.kind === 'asc') {
    return [
      'Ascending odds lines up every unique match from today’s strategies, shortest price first, and packs them into slips of at most 50 tips.',
      ...shared,
    ];
  }
  if (board?.kind === 'desc') {
    return [
      'Descending odds lines up every unique match from today’s strategies, longest price first, and packs them into slips of at most 50 tips.',
      ...shared,
    ];
  }
  if (board?.kind === 'special') {
    return [
      `Special markets combines every market that does not have ${MIN_SLIP_LEGS} unique matches on its own. The combined slip is published only when at least ${MIN_SLIP_LEGS} unique matches remain.`,
      ...shared,
    ];
  }
  if (board?.kind === 'serious') {
    return [
      'Serious leagues only keeps picks from the senior top flights and UEFA club competitions listed below, then packs unique matches into slips of at most 50 tips.',
      ...shared,
    ];
  }
  return shared;
}
