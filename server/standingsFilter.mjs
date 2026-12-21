/**
 * Standing rule for every board: no top-5 v top-5, and no bottom-3 v
 * bottom-3. Every match needs an official league table of at least 8 teams
 * and at least one pedigree top team. Cups, internationals, and missing
 * tables do not bypass that gate. Tables smaller than 8 (typical cup
 * groups) are treated as missing. Double chance 1X or X2 is only booked
 * when the backed team sits higher on an official league table. If the
 * table is missing or the sides are level, DC is not booked. Cup ties have
 * no league table, so DC is not booked there. A table reconstructed from
 * match history is not used for DC. `free: true` does not skip this check.
 */
import { canon, isCupLeague, tableClash } from './bankerFilters.mjs';
import { isDc12 } from './dc12.mjs';
import { backedSide, sideAllowed, strongerSide } from './strongerSide.mjs';
import { excludedCountryReason, storedKickMs } from '../src/lib/excludedCountry.mjs';
import { loseMarketVerdict, pedigreeGameVerdict, PEDIGREE_RULE } from './pedigreeGate.mjs';

export const MIN_TABLE_SIZE = 8;
export const STANDING_RULE =
  `Standing rule: no bottom-3 versus bottom-3, and no top-5 versus top-5. ${PEDIGREE_RULE} Double chance 1X or X2 is only booked when the backed team sits higher on an official league table; if there is no table, DC is not booked. Cup ties have no league table, so DC is not booked. A reconstructed history table is not used for DC. Double chance 12 is never booked. Team to score, team 2+, draw no bet, and double chance 1X or X2 need an official league table of at least 8 teams and back the higher-placed side. A missing table drops the leg. Indonesian leagues, Israeli leagues, and Greece are never booked.`;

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

const INTERNATIONAL_RE =
  /\b(world cup|uefa euro|european championship|copa america|asian cup|gold cup|africa cup|afcon|nations league|friendly|friendlies|qualifier|qualifiers|international)\b/;
const INTERNATIONAL_PLACE_RE = /^(international|world|europe|africa|asia|south america|north america|oceania)$/;

/**
 * Competitions where a league table is not expected: knockout cups and
 * internationals. Domestic leagues are not in this set.
 */
export function isTablelessCompetition(league, country = '') {
  if (isCupLeague(league)) return true;
  const name = canon(league);
  const place = canon(country);
  if (name && INTERNATIONAL_RE.test(name)) return true;
  if (place && INTERNATIONAL_PLACE_RE.test(place) && (!name || isCupLeague(league) || INTERNATIONAL_RE.test(name))) return true;
  return false;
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
  const size = Number(meta.tableN);
  if (Number.isFinite(size) && size > 0 && size < MIN_TABLE_SIZE) {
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

const CLUB_NOISE = new Set(['fc', 'sc', 'cf', 'afc', 'ac', 'fk', 'sk', 'bk', 'if', 'ff', 'the', 'club']);

/** Team name used to join a saved leg to a live fixture. Club tokens and accents are ignored. */
export function teamMatchKey(name) {
  return canon(name).split(' ').filter((part) => part && !CLUB_NOISE.has(part)).join(' ');
}

function sidesOf(row) {
  let home = String(row?.home || row?.homeTeam || row?.homeTeamName || '').trim();
  let away = String(row?.away || row?.awayTeam || row?.awayTeamName || '').trim();
  if (home && away) return { home, away };
  const match = String(row?.match || row?.fixture || '').trim();
  const parts = match.split(/\s+v(?:s\.?)?\s+/i);
  if (parts.length === 2) return { home: parts[0].trim(), away: parts[1].trim() };
  return { home, away };
}

/** UTC calendar day of a fixture or a stored leg. */
export function kickDay(row) {
  const ms = storedKickMs(row) || Date.parse(row?.kickoff || '') || 0;
  if (!ms) return '';
  return new Date(ms).toISOString().slice(0, 10);
}

function pushHit(map, key, hit) {
  if (!key || !hit) return;
  const list = map.get(key);
  if (list) list.push(hit);
  else map.set(key, [hit]);
}

/** Index a live fixture list once, by event id and by UTC day plus both team names. */
export function indexLiveFixtures(catalogue = []) {
  const byId = new Map();
  const byTeams = new Map();
  for (const event of catalogue || []) {
    if (!event || typeof event !== 'object') continue;
    const ids = new Set([
      ...eventIdKeys(event.eventId),
      ...eventIdKeys(event.id),
      ...eventIdKeys(event.matchId),
    ]);
    for (const key of ids) pushHit(byId, key, event);
    const day = kickDay(event);
    const { home, away } = sidesOf(event);
    const homeKey = teamMatchKey(home);
    const awayKey = teamMatchKey(away);
    if (day && homeKey.length >= 3 && awayKey.length >= 3) pushHit(byTeams, `${day}|${homeKey}|${awayKey}`, event);
  }
  return { byId, byTeams };
}

function hitsFor(map, key) {
  return key ? (map.get(key) || []) : [];
}

/**
 * Live fixtures for one saved leg. Event id wins as the identity, and the same
 * UTC day plus both team names is the fallback when the id is missing or different.
 * A reversed home/away is returned with `swapped: true`.
 */
export function liveFixtureHits(leg, catalogue, index = null) {
  const idx = index || indexLiveFixtures(catalogue);
  const seen = new Set();
  const out = [];
  const add = (event, swapped) => {
    if (!event || seen.has(event)) return;
    seen.add(event);
    out.push({ event, swapped });
  };
  const ids = new Set([
    ...eventIdKeys(leg?.eventId),
    ...eventIdKeys(leg?.id),
    ...eventIdKeys(leg?.matchId),
  ]);
  for (const key of ids) for (const event of hitsFor(idx.byId, key)) add(event, false);
  const day = kickDay(leg);
  const { home, away } = sidesOf(leg);
  const homeKey = teamMatchKey(home);
  const awayKey = teamMatchKey(away);
  if (day && homeKey.length >= 3 && awayKey.length >= 3) {
    for (const event of hitsFor(idx.byTeams, `${day}|${homeKey}|${awayKey}`)) add(event, false);
    for (const event of hitsFor(idx.byTeams, `${day}|${awayKey}|${homeKey}`)) add(event, true);
  }
  return out;
}

function placeValue(event, ...keys) {
  for (const key of keys) {
    const n = Number(event?.[key]);
    if (n > 0) return n;
  }
  return 0;
}

/** Official places on a live fixture. A reconstructed or history table is not official. */
export function officialPlaces(event, swapped = false) {
  const source = String(event?.tableSource || '');
  if (source === 'reconstructed' || source === 'history') return null;
  const hpos = placeValue(event, 'hpos', 'homePos');
  const apos = placeValue(event, 'apos', 'awayPos');
  const tableN = placeValue(event, 'tableN', 'teamCount', 'n');
  if (!(hpos && apos && tableN >= MIN_TABLE_SIZE)) return null;
  if (source && source !== 'live') return null;
  return {
    hpos: swapped ? apos : hpos,
    apos: swapped ? hpos : apos,
    tableN,
    tableSource: 'live',
    rank: source === 'live' ? 2 : 1,
  };
}

function liveCountry(event) {
  return String(event?.country || event?.category || event?.categoryName || '').trim();
}

/**
 * Copy country and the live official table onto a saved leg.
 * Event id is tried first; normalized team names plus the UTC kickoff date are the fallback.
 * Official places replace missing or stale rebuilt places. A reconstructed table does not.
 * The same leg is returned when the live list adds nothing.
 */
export function enrichSavedLeg(leg, catalogue, index = null) {
  if (!leg || typeof leg !== 'object') return leg;
  const hits = liveFixtureHits(leg, catalogue, index);
  if (!hits.length) return leg;
  let country = '';
  let places = null;
  for (const hit of hits) {
    const nextCountry = liveCountry(hit.event);
    if (nextCountry && !country) country = nextCountry;
    const nextPlaces = officialPlaces(hit.event, hit.swapped);
    if (nextPlaces && (!places || nextPlaces.rank > places.rank)) places = nextPlaces;
  }
  const next = { ...leg };
  let changed = false;
  if (country && next.country !== country) {
    next.country = country;
    changed = true;
  }
  if (places && (Number(next.hpos) !== places.hpos || Number(next.apos) !== places.apos || Number(next.tableN) !== places.tableN || next.tableSource !== 'live')) {
    next.hpos = places.hpos;
    next.apos = places.apos;
    next.tableN = places.tableN;
    next.homePos = places.hpos;
    next.awayPos = places.apos;
    next.teamCount = places.tableN;
    next.tableSource = 'live';
    changed = true;
  }
  return changed ? next : leg;
}

export function enrichSavedLegs(legs, catalogue) {
  const index = indexLiveFixtures(catalogue);
  return (Array.isArray(legs) ? legs : []).map((leg) => enrichSavedLeg(leg, catalogue, index));
}

/**
 * A stored or candidate leg that must come off an unstarted slip.
 * Country exclusions and Double chance 12 always count.
 * A domestic league match with no official table is a breach. A cup or international
 * with no table may still pass the clash check. A top-5 v top-5 or bottom-3 v bottom-3
 * clash counts when the official table is known.
 * Team to score, team 2+, draw no bet, and double chance 1X or X2 are dropped when there is no official
 * league table of at least 8 teams, or when the backed side is not the higher one.
 * Pass the live fixture list to fill a missing country and to replace stale table places first.
 */
export function knownStandingBreach(leg, catalogue) {
  const judged = Array.isArray(catalogue) && catalogue.length ? enrichSavedLeg(leg, catalogue) : leg;
  if (!judged || typeof judged !== 'object') return '';
  const country = excludedCountryReason(judged);
  if (country) return country;
  if (legIsDc12(judged)) return 'Double chance 12 is never booked';
  const standing = standingsVerdict(judged);
  if (standing.drop) return standing.reason;
  const market = dcMarketId(judged) || String(judged.market || judged.grade || '');
  const dc = dcStandingsVerdict(market, judged.hpos, judged.apos, {
    league: judged.league || judged.tournament,
    tableSource: judged.tableSource,
    tableN: judged.tableN,
  });
  if (dc.applies && dc.drop) return dc.reason;
  if (backedSide(market)) {
    if (!hasLeagueTable(judged)) return 'no official league table, so the side was not guessed';
    const side = sideAllowed(market, judged.hpos, judged.apos);
    if (!side.keep) return side.reason;
  }
  const lose = loseMarketVerdict({ ...judged, market: market || judged.market || judged.grade });
  if (lose.applies && lose.drop) return lose.reason;
  return '';
}

/**
 * @returns {{ drop: boolean, missing: boolean, reason: string }}
 * `missing` means the clash rule could not be applied. A domestic league
 * match is dropped in that case. A genuine knockout cup or international
 * with no league table may still pass. `free: true` and `freeMissing` do
 * not keep a domestic match.
 */
export function standingsVerdict(event, _options = {}) {
  if (!hasLeagueTable(event)) {
    return { drop: true, missing: true, reason: 'no official league table' };
  }
  const reason = tableClash(event.hpos, event.apos, event.tableN);
  if (reason) return { drop: true, missing: false, reason };
  const pedigree = pedigreeGameVerdict(event);
  if (pedigree.drop) return pedigree;
  const market = event?.market || event?.grade || '';
  if (market) {
    const lose = loseMarketVerdict(event);
    if (lose.applies && lose.drop) return { drop: true, missing: false, reason: lose.reason };
  }
  return { drop: false, missing: false, reason: '' };
}

/** Drop clash fixtures and domestic matches with no official league table. */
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
    notes.push(`${dropped.length} ${label} were left off because both sides are in the top 5 or both are in the bottom 3, the official league table was missing, the match had no pedigree top team, a lose market did not back a top team against a bottom team, or double chance did not back the higher side.`);
    for (const row of dropped.slice(0, 8)) {
      const event = row.event || {};
      const table = event.tableN ? ` (table ${event.hpos}–${event.apos} of ${event.tableN})` : '';
      notes.push(`${matchLabel(event)} ${row.reason}${table}.`);
    }
  }
  const keptMissing = missing.filter((row) => !row.event || !standingsVerdict(row.event).drop);
  if (keptMissing.length) {
    notes.push(`${keptMissing.length} ${label} had no league table in a cup or international, so the clash rule was not applied.`);
  }
  return notes;
}

export function logStandingsMisses(missing, log) {
  if (typeof log !== 'function' || !missing?.length) return;
  for (const row of missing.slice(0, 12)) {
    const event = row.event || row;
    const verdict = standingsVerdict(event);
    const fate = verdict.drop ? 'left off' : 'kept';
    log(`[standings] ${matchLabel(event)} ${fate}: ${row.reason || 'no league table'} (${leagueName(event) || 'unknown competition'}).`);
  }
  if (missing.length > 12) log(`[standings] ${missing.length - 12} more fixtures had no league table.`);
}

/** Enrich legs from a fixture catalogue, then drop standing-rule clashes and illegal DC. */
export function applyStandingRule(legs, catalogue = []) {
  const index = indexLiveFixtures(catalogue);
  const enriched = (Array.isArray(legs) ? legs : []).map((leg) => {
    const next = enrichSavedLeg(leg, catalogue, index);
    const hit = liveFixtureHits(next, catalogue, index)[0];
    const event = hit?.event;
    if (!event) return { ...next, market: next?.market || next?.grade || dcMarketId(next) || '' };
    return {
      ...next,
      home: next.home || event.home || event.homeTeamName || '',
      away: next.away || event.away || event.awayTeamName || '',
      match: next.match || event.match || '',
      tournament: next.tournament || next.league || event.tournament || event.league,
      league: next.league || event.league || event.tournament,
      market: next.market || next.grade || dcMarketId(next) || '',
    };
  });
  const standing = { events: [], dropped: [], missing: [] };
  for (const leg of enriched) {
    const one = excludeTableClashes([leg]);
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
    const dc = dcStandingsVerdict(market, leg.hpos, leg.apos, {
      league: leg.league || leg.tournament,
      tableSource: leg.tableSource,
      tableN: leg.tableN,
    });
    if (dc.applies && dc.drop) {
      dropped.push({ event: leg, reason: dc.reason });
      continue;
    }
    if (backedSide(market)) {
      if (!hasLeagueTable(leg)) {
        dropped.push({ event: leg, reason: 'no official league table, so the side was not guessed' });
        continue;
      }
      const side = sideAllowed(market, leg.hpos, leg.apos);
      if (!side.keep) {
        dropped.push({ event: leg, reason: side.reason });
        continue;
      }
    }
    const lose = loseMarketVerdict({ ...leg, market: market || leg.market || leg.grade });
    if (lose.applies && lose.drop) {
      dropped.push({ event: leg, reason: lose.reason });
      continue;
    }
    kept.push(leg);
  }
  return { events: kept, dropped, missing: standing.missing };
}
