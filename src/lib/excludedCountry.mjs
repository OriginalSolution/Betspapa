/**
 * Standing exclusions. One check for every pick, slip, catalogue row, and Code Hub leg.
 * Vietnam: never a team, league, or match from Vietnam. Club names are matched
 * as whole words so Hannover, Huesca, Longford, Venezuela, and DR Congo stay.
 * Indonesia (18 Dec 2026): never an Indonesian league. Country Indonesia, or a
 * competition name that says Indonesia, or a known Indonesian competition when
 * the country is missing. Another country's Liga 1 or Super League stays.
 * Israel (18 Dec 2026): never an Israeli league. Country Israel, a competition
 * name that says Israel or Israeli, or a known Israeli competition when the
 * country is missing. Another country's Premier League or State Cup stays.
 * Greece (20 Dec 2026): never a Greek team, league, or match. Country Greece,
 * Greek, or GRC, a competition name that says Greece or Greek, known Greek
 * competitions, and Greek clubs. Cyprus clubs that share a name stem stay.
 */

const PLACE_PHRASES = ['vietnam', 'viet nam', 'vietnamese', 'v league', 'vleague', 'vnm'];

const TEAM_PHRASES = [
  'vietnam',
  'viet nam',
  'vietnamese',
  'viettel',
  'the cong',
  'hanoi',
  'ha noi',
  'cong an',
  'hoang anh gia lai',
  'gia lai',
  'hagl',
  'nam dinh',
  'binh duong',
  'becamex',
  'ho chi minh',
  'sai gon',
  'saigon',
  'tp hcm',
  'tphcm',
  'hcmc',
  'hai phong',
  'haiphong',
  'song lam',
  'nghe an',
  'slna',
  'thanh hoa',
  'binh dinh',
  'quy nhon',
  'da nang',
  'danang',
  'quang nam',
  'hong linh',
  'ha tinh',
  'pvf cand',
  'pvf',
  'dong nai',
  'long an',
  'hue',
  'ba ria',
  'vung tau',
  'khanh hoa',
  'phu dong',
  'ninh binh',
  'binh phuoc',
  'truong tuoi',
  'can tho',
  'dong thap',
  'quang ninh',
  'pho hien',
  'bac ninh',
  'xuan thien phu tho',
  'xuan thien',
  'phu tho',
  'dh van hien',
  'dai hoc van hien',
  'van hien',
];

const PLACE_KEYS = ['country', 'category', 'categoryName', 'area', '_country', 'code'];
const LEAGUE_KEYS = ['tournament', 'league', 'competition', 'competitionName', '_league', 'tournamentName', 'tableName'];
/** Indonesian competitions that are still Indonesian when the country field is blank. Super League and Liga 1 are not in this list. */
const INDONESIA_KNOWN_RE = /\b(?:bri liga 1|pegadaian liga 2|piala presiden)\b/;
/**
 * Israeli competitions that stay Israeli when the country field is blank.
 * Premier League and State Cup are not in this list.
 * Toto Cup is only used when the country is blank: a named other country keeps its own cup.
 */
const ISRAEL_KNOWN = [
  'ligat ha al',
  'ligat haal',
  'ligat al',
  'liga leumit',
  'ligat leumit',
  'liga alef',
  'liga aleph',
  'liga bet',
  'liga gimel',
  'gvia ha medina',
  'gvia hamedina',
];
const ISRAEL_KNOWN_WHEN_BLANK = ['toto cup'];
/**
 * Greek competitions that stay Greek when the country field is blank.
 * Bare Super League is not in this list.
 */
const GREECE_KNOWN = [
  'super league greece',
  'greek super league',
  'super league greece 2',
  'super league 1',
  'super league 2',
  'stoiximan super league',
  'gamma ethniki',
  'greek cup',
  'kypello elladas',
  'kypello ellados',
];
/**
 * Greek clubs and the Greece national side. Whole words only.
 * Bare AEK, Aris, AEL, and Olympiakos Nicosia are not in this list.
 */
const GREECE_TEAMS = [
  'greece',
  'greece women',
  'olympiacos',
  'olympiacos piraeus',
  'olympiakos piraeus',
  'panathinaikos',
  'paok',
  'aek athens',
  'aris thessaloniki',
  'aris salonika',
  'asteras tripolis',
  'asteras tripoli',
  'asteras aktor',
  'atromitos',
  'ofi',
  'ofi crete',
  'volos',
  'volos nfc',
  'volos nps',
  'lamia',
  'pas giannina',
  'giannina',
  'panserraikos',
  'levadiakos',
  'athens kallithea',
  'kallithea',
  'panetolikos',
  'panionios',
  'ionikos',
  'apollon smyrnis',
  'ael larissa',
  'larissa',
  'xanthi',
  'platanias',
  'kerkyra',
  'veria',
  'ergotelis',
  'panachaiki',
  'kalamata',
  'iraklis',
];
const HOME_KEYS = ['home', 'homeTeam', 'homeTeamName'];
const AWAY_KEYS = ['away', 'awayTeam', 'awayTeamName'];

export const EXCLUDED_COUNTRY_REASON = 'Vietnam';
export const INDONESIA_LEAGUE_REASON = 'Indonesia';
export const ISRAEL_LEAGUE_REASON = 'Israel';
export const GREECE_REASON = 'Greece';

/** Lower-case, diacritics removed. Vietnamese đ/Đ does not decompose on its own. */
export function foldExcluded(value) {
  return String(value ?? '')
    .replace(/[đĐ]/g, 'd')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function hasPhrase(folded, phrase) {
  if (!folded || !phrase) return false;
  return ` ${folded} `.includes(` ${phrase} `);
}

function textOf(value) {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (typeof value === 'object') return String(value.name || value.label || '');
  return '';
}

function pushText(list, value) {
  const text = textOf(value).trim();
  if (text) list.push(text);
}

function blobs(input) {
  const places = [];
  const teams = [];
  if (!input || typeof input !== 'object') return { places, teams };
  for (const key of PLACE_KEYS) pushText(places, input[key]);
  for (const key of LEAGUE_KEYS) pushText(places, input[key]);
  for (const key of HOME_KEYS) pushText(teams, input[key]);
  for (const key of AWAY_KEYS) pushText(teams, input[key]);
  const competition = input.competition;
  if (competition && typeof competition === 'object') {
    pushText(places, competition.area);
    pushText(places, competition.name);
    pushText(places, competition.country);
    pushText(places, competition.code);
  }
  const sportCategory = input.sport?.category;
  if (sportCategory && typeof sportCategory === 'object') {
    pushText(places, sportCategory.name);
    pushText(places, sportCategory.tournament?.name);
  }
  pushText(teams, input.match);
  pushText(places, input.match);
  return { places, teams };
}

function phrasesHit(texts, phrases) {
  for (const text of texts) {
    const folded = foldExcluded(text);
    if (!folded) continue;
    for (const phrase of phrases) {
      if (hasPhrase(folded, phrase)) return true;
    }
  }
  return false;
}

/** True when the row is a Vietnam national side, club, league, or category. */
function vietnamLeagueHit(folded) {
  if (!folded) return false;
  if (hasPhrase(folded, 'v league') || hasPhrase(folded, 'vleague')) return true;
  // V.League1 / V-League1 / VLeague1 fold to "v league1" or "vleague1".
  return /\bv ?league ?[12]\b/.test(folded) || /\bvleague[12]\b/.test(folded);
}

/** True when the row is a Vietnam national side, club, league, or category. */
export function isVietnamMatch(input) {
  const { places, teams } = blobs(input);
  if (phrasesHit(places, PLACE_PHRASES) || phrasesHit(teams, TEAM_PHRASES)) return true;
  return places.some((text) => vietnamLeagueHit(foldExcluded(text)));
}

function countryAndCompetition(input) {
  const countries = [];
  const competitions = [];
  if (!input || typeof input !== 'object') return { countries, competitions };
  for (const key of PLACE_KEYS) pushText(countries, input[key]);
  for (const key of LEAGUE_KEYS) pushText(competitions, input[key]);
  const competition = input.competition;
  if (competition && typeof competition === 'object') {
    pushText(countries, competition.area);
    pushText(countries, competition.country);
    pushText(countries, competition.code);
    pushText(competitions, competition.name);
    pushText(competitions, competition.tableName);
  }
  const sportCategory = input.sport?.category;
  if (sportCategory && typeof sportCategory === 'object') {
    pushText(countries, sportCategory.name);
    pushText(competitions, sportCategory.tournament?.name);
    pushText(competitions, sportCategory.tournament?.tableName);
  }
  return { countries, competitions };
}

function indonesiaTexts(input) {
  return countryAndCompetition(input);
}

/**
 * True for an Indonesian competition on a fixture or a booked leg.
 * Country Indonesia matches on its own (Liga 1, Liga 2, Super League, Championship).
 * A competition name that contains Indonesia or Indonesian matches even when the country is blank.
 * BRI Liga 1, Pegadaian Liga 2, and Piala Presiden match when the country is blank.
 * Bare Liga 1 and bare Super League do not match, so Romania, Peru, Switzerland, India, and China stay.
 */
export function isIndonesianLeague(input) {
  const { countries, competitions } = indonesiaTexts(input);
  for (const text of countries) {
    if (/\bindonesia\b/.test(foldExcluded(text))) return true;
  }
  for (const text of competitions) {
    const folded = foldExcluded(text);
    if (!folded) continue;
    if (/\bindonesia(?:n)?\b/.test(folded) || INDONESIA_KNOWN_RE.test(folded)) return true;
  }
  return false;
}

function mentionsIsrael(folded) {
  return /\bisrael(?:i)?\b/.test(folded);
}

/**
 * True for an Israeli competition on a fixture or a booked leg.
 * Country Israel matches on its own, including a generic Premier League or State Cup.
 * A competition name that contains Israel or Israeli matches even when another country is set.
 * Ligat Ha'Al, Liga Leumit, Liga Alef, Liga Bet, Liga Gimel, and Gvia HaMedina match by name.
 * Toto Cup matches only when the country is blank. Plain Premier League and plain State Cup do not.
 */
export function isIsraelLeague(input) {
  const { countries, competitions } = countryAndCompetition(input);
  const foldedCountries = countries.map((text) => foldExcluded(text)).filter(Boolean);
  if (foldedCountries.some((text) => mentionsIsrael(text))) return true;
  const countryKnown = foldedCountries.length > 0;
  for (const text of competitions) {
    const folded = foldExcluded(text);
    if (!folded) continue;
    if (mentionsIsrael(folded)) return true;
    if (ISRAEL_KNOWN.some((phrase) => hasPhrase(folded, phrase))) return true;
    if (!countryKnown && ISRAEL_KNOWN_WHEN_BLANK.some((phrase) => hasPhrase(folded, phrase))) return true;
  }
  return false;
}

function mentionsGreece(folded) {
  return /\b(?:greece|greek|grc)\b/.test(folded);
}

function cyprusSide(folded) {
  return /\b(?:nicosia|larnaca|limassol|cyprus|lefkosia)\b/.test(folded);
}

function greekTeamHit(folded) {
  if (!folded || cyprusSide(folded)) return false;
  if (hasPhrase(folded, 'olympiakos') && !hasPhrase(folded, 'nicosia')) return true;
  return GREECE_TEAMS.some((phrase) => hasPhrase(folded, phrase));
}

/**
 * True for a Greek team, league, or match on a fixture or a booked leg.
 * Country Greece, Greek, or GRC matches on its own, including a generic Super League.
 * A competition name that contains Greece or Greek matches even when another country is set.
 * Super League Greece, Super League 2, Gamma Ethniki, Greek Cup, and Kypello Elladas match by name.
 * Greek clubs match even in an international cup. Bare Super League does not.
 * Cyprus clubs such as AEK Larnaca, Aris Limassol, AEL Limassol, and Olympiakos Nicosia stay.
 */
export function isGreeceMatch(input) {
  const { countries, competitions } = countryAndCompetition(input);
  if (countries.some((text) => mentionsGreece(foldExcluded(text)))) return true;
  for (const text of competitions) {
    const folded = foldExcluded(text);
    if (!folded) continue;
    if (mentionsGreece(folded)) return true;
    if (GREECE_KNOWN.some((phrase) => hasPhrase(folded, phrase))) return true;
  }
  const { teams } = blobs(input);
  return teams.some((text) => greekTeamHit(foldExcluded(text)));
}

/**
 * Standing exclusion. Vietnam, Indonesian leagues, Israeli leagues, and Greece.
 * Further countries belong in this function so every gate keeps one call.
 */
export function isExcludedCountryMatch(input) {
  return isVietnamMatch(input) || isIndonesianLeague(input) || isIsraelLeague(input) || isGreeceMatch(input);
}

/** '' when the row may be used, otherwise the standing-rule reason. */
export function excludedCountryReason(input) {
  if (isVietnamMatch(input)) return EXCLUDED_COUNTRY_REASON;
  if (isIndonesianLeague(input)) return INDONESIA_LEAGUE_REASON;
  if (isIsraelLeague(input)) return ISRAEL_LEAGUE_REASON;
  if (isGreeceMatch(input)) return GREECE_REASON;
  return '';
}

export function withoutExcludedCountry(rows) {
  return (Array.isArray(rows) ? rows : []).filter((row) => !isExcludedCountryMatch(row));
}

function legList(row) {
  return Array.isArray(row?.legs) ? row.legs : [];
}

const OPEN_TEXT = new Set([
  '',
  'open',
  'pending',
  'not start',
  'not started',
  'ns',
  'scheduled',
  'prematch',
  'pre match',
  'upcoming',
  '0',
]);

const SETTLED_TEXT = new Set([
  'won',
  'lost',
  'void',
  'voided',
  'push',
  'half won',
  'half lost',
  'halfwon',
  'halflost',
  'bust',
  'cancelled',
  'canceled',
  'cashout',
  'cashed out',
  'refund',
  'refunded',
  'postponed',
  'abandoned',
  'walkover',
]);

function foldStatus(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
}

function statusOpen(value) {
  const folded = foldStatus(value);
  return OPEN_TEXT.has(folded) || OPEN_TEXT.has(folded.replace(/ /g, ''));
}

function statusSettled(value) {
  const folded = foldStatus(value);
  if (!folded) return false;
  return SETTLED_TEXT.has(folded) || SETTLED_TEXT.has(folded.replace(/ /g, ''));
}

/**
 * Kick-off from the fields a stored banker leg actually carries.
 * Share read-back stores millis on kickMs (copied from estimateStartTime).
 * A raw startTime / estimateStartTime may be millis, unix seconds, or an ISO string.
 */
export function storedKickMs(leg) {
  if (!leg || typeof leg !== 'object') return 0;
  for (const value of [leg.kickMs, leg.firstKick, leg.startTime, leg.estimateStartTime]) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) continue;
    if (n >= 1e11) return n;
    if (n >= 1e9) return n * 1000;
  }
  for (const value of [leg.kickoff, leg.startTime, leg.estimateStartTime]) {
    if (typeof value !== 'string' || !value.trim()) continue;
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

/**
 * A stored leg is still open for an excluded-country rebook when it has not
 * settled and has not reached kick-off. Real banker rows keep gradeStatus ""
 * and status "Not start" until the match starts; that is unstarted, not settled.
 */
export function storedLegOpen(leg, now = Date.now()) {
  if (!leg || typeof leg !== 'object') return false;
  if (statusSettled(leg.gradeStatus) || statusSettled(leg.status)) return false;
  const grade = foldStatus(leg.gradeStatus);
  const gradeOpen = grade === '' || grade === 'open' || grade === 'pending' || statusOpen(grade);
  if (!gradeOpen || !statusOpen(leg.status)) return false;
  const clock = now instanceof Date ? now.getTime() : Number(now);
  const kick = storedKickMs(leg);
  if (Number.isFinite(clock) && kick > 0 && kick <= clock) return false;
  return true;
}

/** A booked share has started once any leg has reached kick-off. */
export function shareHasStarted(row, now = Date.now()) {
  const clock = now instanceof Date ? now.getTime() : Number(now);
  const first = storedKickMs({
    kickMs: row?.firstKick,
    startTime: row?.startTime,
    estimateStartTime: row?.estimateStartTime,
    kickoff: row?.kickoff,
  });
  if (first > 0 && first <= clock) return true;
  return legList(row).some((leg) => {
    const kick = storedKickMs(leg);
    return kick > 0 && kick <= clock;
  });
}

function shareStillOpen(row, now) {
  const legs = legList(row);
  return legs.length > 0 && legs.every((leg) => storedLegOpen(leg, now));
}

/**
 * What to do with a stored share code that contains an excluded-country leg
 * (Vietnam, an Indonesian league, an Israeli league, or Greece).
 * `keep` — the share has no excluded leg.
 * `rebook` — every leg is still open and unstarted, and at least `minLegs` other legs remain.
 * Empty gradeStatus with status "Not start" is unstarted. Kick-off (kickMs, startTime,
 * estimateStartTime) and a settled grade (won, lost, void, push, half won, half lost) are not.
 * The old share code must not be served; those clean legs are booked again.
 * `drop` — it has started, a leg has settled, or fewer than `minLegs` clean legs remain.
 * The share code is invalidated and not served.
 * A settled share that still names an excluded match is also `drop`, so the code is not served.
 */
export function excludedShareVerdict(row, { minLegs = 5, now = Date.now(), block = isExcludedCountryMatch } = {}) {
  const legs = legList(row);
  const excluded = [];
  const clean = [];
  const blocked = typeof block === 'function' ? block : isExcludedCountryMatch;
  for (const leg of legs) {
    if (blocked(leg)) excluded.push(leg);
    else clean.push(leg);
  }
  if (!excluded.length) return { action: 'keep', clean, excluded };
  if (!shareStillOpen(row, now)) return { action: 'drop', clean, excluded };
  if (!shareHasStarted(row, now) && clean.length >= minLegs) return { action: 'rebook', clean, excluded };
  return { action: 'drop', clean, excluded };
}

/**
 * Split stored booked rows. `serve` is the only list that may be shown:
 * each row keeps its original share code and its original legs.
 * `rebook` rows are removed from that list; their clean legs are booked as a new code.
 * `drop` rows are invalidated and are not served.
 */
export function reviseStoredBookings(rows, options = {}) {
  const serve = [];
  const rebook = [];
  const drop = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const verdict = excludedShareVerdict(row, options);
    if (verdict.action === 'rebook') rebook.push({ row, code: row?.code || '', legs: verdict.clean });
    else if (verdict.action === 'drop') drop.push({ row, code: row?.code || '', legs: verdict.clean });
    else serve.push(row);
  }
  return { serve, rebook, drop };
}
