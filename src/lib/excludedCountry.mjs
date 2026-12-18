/**
 * Standing rule: never include a team, league, or match from Vietnam.
 * One check for every pick, slip, catalogue row, and Code Hub leg.
 * Country and league text is matched on its own. Club names are matched
 * as whole words so Hannover, Huesca, Longford, Venezuela, and DR Congo stay.
 */

const PLACE_PHRASES = ['vietnam', 'viet nam', 'vietnamese', 'v league', 'vleague'];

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

const PLACE_KEYS = ['country', 'category', 'categoryName', 'area', '_country'];
const LEAGUE_KEYS = ['tournament', 'league', 'competition', 'competitionName', '_league', 'tournamentName'];
const HOME_KEYS = ['home', 'homeTeam', 'homeTeamName'];
const AWAY_KEYS = ['away', 'awayTeam', 'awayTeamName'];

export const EXCLUDED_COUNTRY_REASON = 'Vietnam';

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
export function isVietnamMatch(input) {
  const { places, teams } = blobs(input);
  return phrasesHit(places, PLACE_PHRASES) || phrasesHit(teams, TEAM_PHRASES);
}

/**
 * Standing exclusion. Vietnam is the excluded country. Further countries
 * belong in this function so every gate keeps one call.
 */
export function isExcludedCountryMatch(input) {
  return isVietnamMatch(input);
}

/** '' when the row may be used, otherwise the standing-rule reason. */
export function excludedCountryReason(input) {
  return isExcludedCountryMatch(input) ? EXCLUDED_COUNTRY_REASON : '';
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
 * What to do with a stored share code that contains a Vietnam leg.
 * `keep` — the share has no Vietnam leg.
 * `rebook` — every leg is still open and unstarted, and at least `minLegs` other legs remain.
 * Empty gradeStatus with status "Not start" is unstarted. Kick-off (kickMs, startTime,
 * estimateStartTime) and a settled grade (won, lost, void, push, half won, half lost) are not.
 * The old share code must not be served; those clean legs are booked again.
 * `drop` — it has started, a leg has settled, or fewer than `minLegs` clean legs remain.
 * The share code is invalidated and not served.
 * A settled share that still names a Vietnam match is also `drop`, so the code is not served.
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
