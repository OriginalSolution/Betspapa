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
