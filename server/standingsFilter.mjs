/**
 * Standing rule for every board: no top-5 v top-5, and no bottom-3 v
 * bottom-3. A match with no usable league table is kept, except in a top
 * league (LaLiga, Premier League, and the other senior top flights listed
 * below), where a missing table is left off rather than allowed to pass.
 * Tables smaller than 8 (typical cup groups) are treated as missing.
 * Double chance 1X or X2 is only booked when the backed team sits higher
 * on an official league table. If the table is missing or the sides are
 * level, DC is not booked. Cup ties have no league table, so DC is not
 * booked there. A table reconstructed from match history is not used for DC.
 */
import { canon, isCupLeague, tableClash } from './bankerFilters.mjs';
import { isDc12 } from './dc12.mjs';
import { backedSide, sideAllowed, strongerSide } from './strongerSide.mjs';
import { excludedCountryReason } from '../src/lib/excludedCountry.mjs';

export const MIN_TABLE_SIZE = 8;
export const STANDING_RULE =
  'Standing rule: no bottom-3 versus bottom-3, and no top-5 versus top-5. A match with no league table is kept, except in a top league such as LaLiga, where a missing table is left off. Double chance 1X or X2 is only booked when the backed team sits higher on an official league table; if there is no table, DC is not booked. Cup ties have no league table, so DC is not booked. A reconstructed history table is not used for DC. Double chance 12 is never booked. Team to score, draw no bet, and double chance 1X or X2 back the higher-placed side when the table is known. Indonesian leagues are never booked.';

/** Senior top flights where a missing table must not silently pass the clash check. */
const TOP_LEAGUE_RE =
  /\b(laliga|bundesliga|serie a|ligue 1|eredivisie|primeira liga|liga portugal|efl championship|\bchampionship\b|super lig|superlig|scottish premiership|jupiler|pro league|liga mx|liga profesional|primera division|brasileirao|major league soccer|\bmls\b)\b/;

const ENGLISH_PREMIER_RE = /^(the )?(barclays )?(english )?premier league$/;
const ENGLAND_RE = /\b(england|english|united kingdom|\buk\b|great britain)\b/;

/**
 * Second tier and below, by the competition name. A country's top flight is
 * not a lower league, even when it is outside the serious-league list.
 * An official table does not remove the mark. Cups are not lower leagues.
 * A blank name is not marked. This does not add or remove a pick.
 */
const LOWER_TIER_RE =
  /\bleague one\b|\bleague two\b|^(?:the |english |vanarama )?national league(?: north| south)?$|\bserie [bcde]\b|\b[23] bundesliga\b|\bbundesliga ii\b|\b3 liga\b|\bligue [2-9]\b|\bliga [2-9]\b|\bliga ii+\b|\bsegunda\b|\blaliga ?2\b|\blaliga2\b|\bportugal 2\b|\beerste divisie\b|\btweede divisie\b|\bchallenge league\b|\bchallenger pro league\b|\b1 lig\b|\bsuper league 2\b|\bprimera nacional\b|\bregionalliga\b|\b[1-4] divisjon\b|\bfirst division\b|\bsecond division\b|\bthird division\b|\bfourth division\b|\bdivision [1-9]\b|\bnationale 1\b|\bazadegan league\b|^(?:the )?(?:efl |sky bet |english |scottish |south africa |south african )?championship$/;

export function isLowerLeagueException(event) {
  const raw = String(event?.tournament || event?.league || event?.competition || '').trim();
  if (!raw || isCupLeague(raw)) return false;
  const name = canon(raw);
  if (!name || /\bfirst division a\b/.test(name)) return false;
  if (/\bchampionship round\b/.test(name)) return false;
  return LOWER_TIER_RE.test(name);
}

export function isTopLeague(league, country = '') {
  const name = canon(league);
  const place = canon(country);
  if (!name || isCupLeague(league)) return false;
  if (ENGLISH_PREMIER_RE.test(name)) {
    if (place && !ENGLAND_RE.test(place)) return false;
    return true;
  }
  return TOP_LEAGUE_RE.test(name);
}

function leagueName(event) {
  return event?.tournament || event?.league || event?.competition || '';
}

function matchLabel(event) {
  if (event?.match) return String(event.match).replace(/\s+/g, ' ').trim();
  const home = String(event?.home || '').trim();
  const away = String(event?.away || '').trim();
  return home && away ? `${home} vs ${away}` : home || away;
}

export function eventIdKeys(value) {
  const raw = String(value || '').trim();
  if (!raw) return [];
  const keys = new Set([raw]);
  const num = raw.match(/(\d+)\s*$/);
  if (num) {
    keys.add(num[1]);
    keys.add(`sr:match:${num[1]}`);
  }
  return [...keys];
}

/** Whether both sides have a place on a league-sized table. */
export function hasLeagueTable(event) {
  const home = Number(event?.hpos);
  const away = Number(event?.apos);
  const size = Number(event?.tableN);
  if (!(home && away && size >= MIN_TABLE_SIZE)) return false;
  // A table rebuilt from past results is not official, so the clash rule
  // cannot use it. In a top league that is a drop.
  if (event?.tableSource && event.tableSource !== 'live') return false;
  return true;
}

/**
 * Double chance 1X backs the home side, X2 the away side. The backed team
 * must sit higher on the table (the lower position number). A missing or
 * level table does not book DC.
 */
/** Resolve a DC market id from a stored market, grade, or SportyBet label. */
export function dcMarketId(legOrMarket) {
  if (legOrMarket && typeof legOrMarket === 'object') {
    const id = String(legOrMarket.market || legOrMarket.grade || '');
    if (id === 'dc-1x' || id === 'dc-x2' || id === 'dc1up-1x' || id === 'dc1up-x2') return id;
    const label = String(legOrMarket.label || '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (/\bdc 1x\b/.test(label) || /double chance 1x/.test(label) || label === '1x') return 'dc-1x';
    if (/\bdc x2\b/.test(label) || /double chance x2/.test(label) || label === 'x2') return 'dc-x2';
    return id;
  }
  return String(legOrMarket || '');
}

/**
 * Double chance 1X backs the home side, X2 the away side. The backed team
 * must sit higher on an official league table (the lower position number).
 * A missing or level table does not book DC. Cup competitions and tables
 * reconstructed from history do not count as a league table for DC.
 * `meta.league` is the competition name; `meta.tableSource` is `live` when
 * the places came from an official season table.
 */
export function dcStandingsVerdict(market, hpos, apos, meta = {}) {
  const id = dcMarketId(market);
  const kind = id === 'dc1up-1x' ? 'dc-1x' : id === 'dc1up-x2' ? 'dc-x2' : id;
  if (kind !== 'dc-1x' && kind !== 'dc-x2') {
    return { drop: false, reason: '', applies: false };
  }
  const league = meta.league || meta.tournament || '';
  if (isCupLeague(league)) {
    return { drop: true, reason: 'cup ties have no league table, so double chance is not booked', applies: true };
  }
  if (meta.tableSource && meta.tableSource !== 'live') {
    return { drop: true, reason: 'no official league table, so double chance is not booked', applies: true };
  }
  const side = strongerSide(hpos, apos);
  if (!side) {
    return { drop: true, reason: 'no league table, so double chance is not booked', applies: true };
  }
  if (kind === 'dc-1x' && side !== 'home') {
    return { drop: true, reason: 'home is not higher on the table, so DC 1X is not booked', applies: true };
  }
  if (kind === 'dc-x2' && side !== 'away') {
    return { drop: true, reason: 'away is not higher on the table, so DC X2 is not booked', applies: true };
  }
  return { drop: false, reason: '', applies: true };
}

export function dcBacksLeader(market, hpos, apos, meta = {}) {
  return !dcStandingsVerdict(market, hpos, apos, meta).drop;
}

function legIsDc12(leg) {
  if (isDc12(leg?.market) || isDc12(leg?.grade)) return true;
  const label = String(leg?.label || '').toLowerCase().replace(/\s+/g, ' ').trim();
  return label === 'double chance 12' || label === 'dc 12' || label === 'dc12';
}

/**
 * A stored or candidate leg that must come off an unstarted slip.
 * Country exclusions and Double chance 12 always count.
 * A top-5 v top-5 or bottom-3 v bottom-3 clash counts only when the official table is known.
 * Team to score, draw no bet, and double chance 1X or X2 count only when one side is higher on that table.
 * A missing or level table does not invent a side, so a booked leg is not stripped for lack of a table here.
 */
export function knownStandingBreach(leg) {
  if (!leg || typeof leg !== 'object') return '';
  const country = excludedCountryReason(leg);
  if (country) return country;
  if (legIsDc12(leg)) return 'Double chance 12 is never booked';
  if (hasLeagueTable(leg)) {
    const clash = tableClash(leg.hpos, leg.apos, leg.tableN);
    if (clash) return clash;
  }
  const market = dcMarketId(leg) || String(leg.market || leg.grade || '');
  const known = Boolean(strongerSide(leg.hpos, leg.apos)) || hasLeagueTable(leg);
  if (known) {
    const dc = dcStandingsVerdict(market, leg.hpos, leg.apos, {
      league: leg.league || leg.tournament,
      tableSource: leg.tableSource,
    });
    if (dc.applies && dc.drop) return dc.reason;
    if (backedSide(market)) {
      const side = sideAllowed(market, leg.hpos, leg.apos);
      if (!side.keep) return side.reason;
    }
  }
  return '';
}

/**
 * @returns {{ drop: boolean, missing: boolean, reason: string }}
 * `missing` means the clash rule could not be applied. In a top league that
 * is also a drop; otherwise the pick is kept. Cups stay kept when there is
 * no table.
 */
export function standingsVerdict(event, { freeMissing = false } = {}) {
  const league = leagueName(event);
  const cup = isCupLeague(league);
  if (!hasLeagueTable(event)) {
    // NerdyTips codes: the clash rule applies only when the table is known; no table is allowed.
    if (freeMissing) return { drop: false, missing: true, reason: 'no league table' };
    if (!cup && isTopLeague(league, event?.country)) {
      return { drop: true, missing: true, reason: 'no official league table for a top league' };
    }
    return { drop: false, missing: true, reason: cup ? 'cup has no league table' : 'no league table' };
  }
  const reason = tableClash(event.hpos, event.apos, event.tableN);
  return { drop: Boolean(reason), missing: false, reason };
}

/** Drop clash fixtures; keep everything else, including those with no table, except top leagues. */
export function excludeTableClashes(events, options = {}) {
  const kept = [];
  const dropped = [];
  const missing = [];
  for (const event of Array.isArray(events) ? events : []) {
    const country = excludedCountryReason(event);
    if (country) {
      dropped.push({ event, reason: country });
      continue;
    }
    const verdict = standingsVerdict(event, options);
    if (verdict.missing) missing.push({ event, reason: verdict.reason });
    if (verdict.drop) {
      dropped.push({ event, reason: verdict.reason });
      continue;
    }
    kept.push(event);
  }
  return { events: kept, dropped, missing };
}

export function standingsCoverage(events) {
  const list = Array.isArray(events) ? events : [];
  let covered = 0;
  let missing = 0;
  let clashes = 0;
  for (const event of list) {
    const verdict = standingsVerdict(event);
    if (verdict.drop && !verdict.missing) clashes += 1;
    else if (verdict.missing) missing += 1;
    else covered += 1;
  }
  return { total: list.length, covered, missing, clashes };
}

export function standingsNotes(result, label = 'fixtures') {
  const notes = [];
  const dropped = result?.dropped || [];
  const missing = result?.missing || [];
  if (dropped.length) {
    notes.push(`${dropped.length} ${label} were left off because both sides are in the top 5 or both are in the bottom 3, the table was missing in a top league, or double chance did not back the higher side.`);
    for (const row of dropped.slice(0, 8)) {
      const event = row.event || {};
      const table = event.tableN ? ` (table ${event.hpos}–${event.apos} of ${event.tableN})` : '';
      notes.push(`${matchLabel(event)} ${row.reason}${table}.`);
    }
  }
  const keptMissing = missing.filter((row) => !row.event || !standingsVerdict(row.event).drop);
  if (keptMissing.length) {
    notes.push(`${keptMissing.length} ${label} had no league table, so the standing rule was not applied.`);
  }
  return notes;
}

export function logStandingsMisses(missing, log) {
  if (typeof log !== 'function' || !missing?.length) return;
  for (const row of missing.slice(0, 12)) {
    const event = row.event || row;
    log(`[standings] ${matchLabel(event)} kept: ${row.reason || 'no league table'} (${leagueName(event) || 'unknown competition'}).`);
  }
  if (missing.length > 12) log(`[standings] ${missing.length - 12} more fixtures had no league table.`);
}

function catalogueMap(catalogue = []) {
  const byId = new Map();
  for (const event of catalogue || []) {
    for (const key of eventIdKeys(event?.eventId || event?.id || '')) {
      if (!byId.has(key)) byId.set(key, event);
    }
  }
  return byId;
}

function findInCatalogue(byId, eventId) {
  for (const key of eventIdKeys(eventId)) {
    const event = byId.get(key);
    if (event) return event;
  }
  return null;
}

/** Enrich legs from a fixture catalogue, then drop standing-rule clashes and illegal DC. */
export function applyStandingRule(legs, catalogue = []) {
  const byId = catalogueMap(catalogue);
  const enriched = (Array.isArray(legs) ? legs : []).map((leg) => {
    const event = findInCatalogue(byId, leg?.eventId);
    if (!event) return { ...leg, market: leg?.market || leg?.grade || dcMarketId(leg) || '' };
    const live = event.tableSource === 'live' && hasLeagueTable(event);
    return {
      ...leg,
      hpos: live ? event.hpos : (leg.hpos || event.hpos),
      apos: live ? event.apos : (leg.apos || event.apos),
      tableN: live ? event.tableN : (leg.tableN || event.tableN),
      tableSource: live ? 'live' : (event.tableSource || leg.tableSource || ''),
      home: leg.home || event.home || event.homeTeamName || '',
      away: leg.away || event.away || event.awayTeamName || '',
      country: leg.country || event.country || event.category || '',
      match: leg.match || event.match || '',
      tournament: leg.tournament || leg.league || event.tournament || event.league,
      league: leg.league || event.league || event.tournament,
      market: leg.market || leg.grade || dcMarketId(leg) || '',
    };
  });
  const standing = { events: [], dropped: [], missing: [] };
  for (const leg of enriched) {
    const one = excludeTableClashes([leg], { freeMissing: leg?.free === true });
    standing.events.push(...one.events);
    standing.dropped.push(...one.dropped);
    standing.missing.push(...one.missing);
  }
  const kept = [];
  const dropped = [...standing.dropped];
  for (const leg of standing.events) {
    if (legIsDc12(leg)) {
      dropped.push({ event: leg, reason: 'Double chance 12 is never booked' });
      continue;
    }
    const market = dcMarketId(leg) || leg.market || leg.grade || '';
    const tableKnown = Boolean(strongerSide(leg.hpos, leg.apos)) || hasLeagueTable(leg);
    const dc = dcStandingsVerdict(market, leg.hpos, leg.apos, {
      league: leg.league || leg.tournament,
      tableSource: leg.tableSource,
    });
    // Free legs (NerdyTips, Sure, Venue Goals) keep a double chance when the table is missing.
    // When the table is known, DC still has to back the higher side, including a level table.
    if (dc.applies && dc.drop && (leg?.free !== true || tableKnown)) {
      dropped.push({ event: leg, reason: dc.reason });
      continue;
    }
    if (tableKnown && backedSide(market)) {
      const side = sideAllowed(market, leg.hpos, leg.apos);
      if (!side.keep) {
        dropped.push({ event: leg, reason: side.reason });
        continue;
      }
    }
    kept.push(leg);
  }
  return { events: kept, dropped, missing: standing.missing };
}
