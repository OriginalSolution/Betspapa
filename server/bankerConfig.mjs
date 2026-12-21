/**
 * Banker Codes defaults. Riddim Boss can still change these; nothing else
 * should hard-code the same numbers. Times are GMT, which is Africa/Accra
 * all year.
 */

import { STANDING_RULE } from './standingsFilter.mjs';
import { LAST_FIVE_RULE } from './lastFiveFilter.mjs';
import { MIN_SLIP_RULE } from './packSlips.mjs';
import { isExtraStrategy, rulesForExtra, NT_NEW_ROWS, TABLE_PEDIGREE, VENUE_GOALS } from './extraStrategies.mjs';
import { allMasterBoards, isMasterStrategy, rulesForMaster } from './masterSlips.mjs';
import { ultimateRules } from './ultimate.mjs';

/** Week codes book at 00:05 GMT on Monday for the Monday–Sunday week that has just started. */
export const WEEK_BOOK_WEEKDAY = 1;
export const WEEK_BOOK_HOUR = 0;
export const WEEK_BOOK_MINUTE = 5;

/** A daily is built at this time on the day before it. */
export const DAILY_BOOK_HOUR = 21;
export const DAILY_BOOK_MINUTE = 0;

/** Open codes are read back through this window, and again before kick-off. */
export const READBACK_FROM_HOUR = 6;
export const READBACK_TO_HOUR = 23;
export const READBACK_EVERY_MS = 60 * 60 * 1000;
export const READBACK_BEFORE_KO_MS = 30 * 60 * 1000;
/** Unstarted slips are re-read against live SportyBet prices at least this often, then rebooked if a leg has left its band. */
export const DRIFT_CHECK_EVERY_MS = 15 * 60 * 1000;

/** The refresh button only reads codes back. It never books. */
export const MANUAL_REFRESH = 'readback';

export const AH_MAX_INCL = 2;
export const AH_1UP_FROM = 1.8;
export const FAV_1X2_SKIP_UNDER = 1.3;
export const MIN_LEG = 1.2;
export const WEEK_MAX_LEGS = 50;
export const DAILY_MAX_LEGS = 50;
export const DAILY_ODDS_TARGET = 25;
export const HIGH_RISK_UNDER = 25;
/** A match may sit on the week code and one daily of the same strategy. */
export const MAX_CODES_PER_MATCH = 2;

export const GOLD_O25_UNDER = 1.4;
export const CAPPED_CAP = 1.45;
export const CAPPED_AH_O25_UNDER = 1.6;

/** Shield: current-season league games, at least this many at the venue. */
export const SHIELD_MIN_VENUE_GAMES = 6;
/** 1 means at or below the league average. A lower number is a tighter cut. */
export const SHIELD_GA_RATIO = 1;
export const SHIELD_O25_MAX_EXCL = 1.6;

/**
 * Under 4.5 Goals. Under 4.5 is only the filter. The booked leg is Over 1.5
 * or Over 2.5, and this strategy does not use the general odds table.
 */
export const U45_FILTER_OVER = 1.25;
export const U45_LEG_MAX = 1.5;
export const U45_O15_PUSH_UNDER = 1.17;
export const U45_O25_XG = 2.8;
export const U45_O15_XG = 2.0;
export const U45_LAST_N = 10;
export const U45_MIN_GAMES = 8;
/** Of a full last 10, both teams must have scored in at least this many. */
export const U45_REGULAR_SCORED = 7;
export const U45_PART = 50;
/** Second Under 4.5 strategy. Every booked leg, Over 1.5 or Over 2.5, sits in this band. */
export const U45_PLUS_MIN = 1.29;

export function isUnder45Strategy(id) {
  return id === 'under45' || id === 'under45plus';
}

/** Bump when a booked Under 4.5 week must be built again. 2 adds the table extremes. */
export const U45_RULES = 2;

/** Ladder: how often the weaker side has scored in its last 10. */
export const LADDER_WEAK_RARE_MAX = 3;
export const LADDER_WEAK_OFTEN = 6;
export const LADDER_FAV_TWO_PLUS = 6;
export const LADDER_LAST_N = 10;
export const LADDER_O25_MIN = 1.2;
export const LADDER_O25_MAX_EXCL = 1.6;

/** Away favourites: last 5 competitive away games, cups included, no friendlies. */
export const AWAY_LAST_N = 5;
export const AWAY_WINS_MIN = 3;
export const AWAY_SCORED_GAMES_MIN = 3;
export const AWAY_INCLUDES_CUPS = true;

/** Busy days keep leagues Betspapa can grade from Sportradar, not a hand-written list. */
export const BUSY_FIXTURE_THRESHOLD = 300;
export const BUSY_LEAGUE_SOURCE = 'sportradar-coverage';

export const ODDS_LABEL = 'Banker rules - own odds limits';
export const HIGH_RISK_WARNING = 'High risk: a week code, or under 25 total odds. One losing leg loses the code.';

export const SPORTY_SHARE = 'https://www.sportybet.com/api/gh/orders/share';
export const FOOTBALL_SHARE = 'https://www.football.com/api/gh/orders/share';
export const BOOK_MARKETS = new Set(['1', '10', '11', '16', '18', '19', '20', '60100', '60110', '60200', '800054', '857']);

/**
 * Codes already booked for 23–29 Nov 2026. They are shown after a live
 * readback and never rebooked. Ladder has no week code.
 */
export const SEED_CODES = [
  { strategy: 'classic', slot: 'week', week: '2026-11-23', code: '9JFZPW' },
  { strategy: 'gold', slot: 'week', week: '2026-11-23', code: 'FTY1VD' },
  { strategy: 'shield', slot: 'week', week: '2026-11-23', code: 'APWHWQ' },
  { strategy: 'capped', slot: 'week', week: '2026-11-23', code: 'AAA8MR', cap: 1.45, part: 1 },
  { strategy: 'capped', slot: 'week', week: '2026-11-23', code: 'B11KYD', cap: 1.4, part: 2 },
  { strategy: 'ladder', slot: 'daily', day: '2026-11-23', code: '9B4CVQ' },
  { strategy: 'ladder', slot: 'daily', day: '2026-11-24', code: 'A3H3TU' },
  { strategy: 'ladder', slot: 'daily', day: '2026-11-25', code: '8K0WSL' },
  { strategy: 'ladder', slot: 'daily', day: '2026-11-26', code: 'BGTUGF' },
  { strategy: 'ladder', slot: 'daily', day: '2026-11-27', code: 'A4VBHK' },
  { strategy: 'ladder', slot: 'daily', day: '2026-11-28', code: 'BG03EA' },
  { strategy: 'ladder', slot: 'daily', day: '2026-11-29', code: 'E968A3' },
];

export const STRATEGIES = [
  { id: 'classic', code: 'S1', name: 'Banker Classic', week: true },
  { id: 'gold', code: 'S2', name: 'Banker Gold', week: true },
  { id: 'shield', code: 'S3', name: 'Banker Shield', week: true },
  { id: 'capped', code: 'S4', name: 'Banker Capped', week: true },
  { id: 'ladder', code: 'S5', name: 'Banker Ladder', week: false },
  { id: 'under45', code: 'S6', name: 'Under 4.5 Goals', week: true },
  { id: 'under45plus', code: 'S7', name: 'Under 4.5 Goals 1.29+', week: true },
  { id: 'outsidebox', code: 'S8', name: 'Shots Outside Box', week: true },
  { id: 'bothagree', code: 'S9', name: 'Both teams agree', week: false },
  { id: 'leaguestats', code: 'S10', name: 'League Stats', week: false },
  { id: 'fortress', code: 'S11', name: 'Fortress home', week: false },
  { id: 'lategoals', code: 'S12', name: 'Late goals', week: false },
  { id: 'youth', code: 'S13', name: 'Women’s & youth', week: false },
  { id: 'safety', code: 'S14', name: 'Safety slip', week: false },
  { id: 'bounce', code: 'S15', name: 'Bounce-back', week: false },
  { id: 'congestion', code: 'S16', name: 'Fixture congestion', week: false },
  { id: 'sleepers', code: 'S17', name: 'Defensive sleepers', week: false },
  { id: 'dnb', code: 'S18', name: 'Draw no bet', week: false },
  { id: 'h2h', code: 'S19', name: 'Head to head', week: false },
  { id: 'movers', code: 'S20', name: 'Market movers', week: false },
  { id: 'nowin', code: 'S21', name: 'No win', week: false },
  { id: 'totalgoals', code: 'S22', name: 'Total goals', week: false },
  { id: 'under25', code: 'S23', name: 'Under 2.5 filter', week: false },
  { id: 'perfect', code: 'S24', name: 'Perfect record', week: false },
  { id: 'home2plus', code: 'S25', name: 'Home win or 2+', week: false },
  { id: 'similar', code: 'S26', name: 'Similar opponents', week: false },
  { id: 'handicap', code: 'S27', name: 'Handicap balance', week: false },
  { id: 'nerdytips', code: 'S28', name: 'NerdyTips 50', week: false },
  { id: 'nerdyladder', code: 'S29', name: 'NerdyTips Ladder', week: false },
  { id: 'nerdytreble', code: 'S30', name: 'NerdyTips Treble', week: false },
  { id: 'nerdyasc', code: 'S31', name: 'NerdyTips Ascending', week: false },
  { id: 'nerdydesc', code: 'S32', name: 'NerdyTips Descending', week: false },
  { id: 'nerdyconf', code: 'S33', name: 'NerdyTips Confidence', week: false },
  { id: 'nerdycombo', code: 'S34', name: 'NerdyTips Combos', week: false },
  ...NT_NEW_ROWS,
  { id: 'sure80', code: 'S35', name: '80% Sure', week: false },
  { id: 'sure100', code: 'S36', name: '100-odds Sure', week: false },
  { id: 'oneup', code: 'S53', name: '1UP early', week: false },
  TABLE_PEDIGREE,
  VENUE_GOALS,
  { id: 'ultimate', code: 'ULT', name: 'Ultimate', week: false },
  ...allMasterBoards(),
];

export function strategyById(id) {
  return STRATEGIES.find((row) => row.id === id) || null;
}

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function gmtParts(ms) {
  const date = new Date(ms);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth(),
    date: date.getUTCDate(),
    dow: date.getUTCDay(),
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
  };
}

export function isoDay(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

export function parseDay(iso) {
  const [year, month, day] = String(iso || '').split('-').map(Number);
  if (!year || !month || !day) return NaN;
  return Date.UTC(year, month - 1, day);
}

export function addDays(iso, days) {
  return isoDay(parseDay(iso) + days * 86400000);
}

export function shortDow(iso) {
  const ms = parseDay(iso);
  return Number.isFinite(ms) ? DAY[new Date(ms).getUTCDay()] : '';
}

/** Monday of the Monday–Sunday week that contains this moment. */
export function weekMonday(ms) {
  const parts = gmtParts(ms);
  const delta = parts.dow === 0 ? -6 : 1 - parts.dow;
  return isoDay(Date.UTC(parts.year, parts.month, parts.date + delta));
}

export function weekDays(monday) {
  return Array.from({ length: 7 }, (_, index) => addDays(monday, index));
}

/** Monday 00:05 books the current Monday–Sunday week. Later in the same week this still returns that Monday, so a missed rollover can catch up. */
export function dueWeek(ms) {
  const monday = weekMonday(ms);
  const start = parseDay(monday) + WEEK_BOOK_HOUR * 60 * 60 * 1000 + WEEK_BOOK_MINUTE * 60 * 1000;
  if (!Number.isFinite(start) || ms < start) return '';
  return monday;
}

/** 21:00 books the next calendar day. */
export function dueDaily(ms) {
  const parts = gmtParts(ms);
  const minutes = parts.hour * 60 + parts.minute;
  if (minutes < DAILY_BOOK_HOUR * 60 + DAILY_BOOK_MINUTE) return '';
  return isoDay(Date.UTC(parts.year, parts.month, parts.date + 1));
}

export function slotKey(strategy, slot, id) {
  return `${strategy}:${slot}:${id}`;
}

export function rulesFor(id) {
  const pool = 'Favourite on AH −1 at 2.00 or under. Skip a favourite under 1.30 on 1X2, an away favourite without 3 wins in its last 5 away games, top-5 v top-5, bottom-3 v bottom-3, a match with no official league table of at least 8 teams, a mid-table clash with no pedigree top team, a lose market that does not back a top team against a bottom team, and youth, reserve, women and SRL.';
  const floor = 'Every leg is 1.20 or more. No padding. A match sits on at most this strategy’s week code and one of its dailies.';
  if (id === 'classic') {
    return [pool, 'AH −1 under 1.80: favourite 2UP. AH −1 from 1.80 to 2.00: favourite 1UP, or drop the game if 1UP is not offered.', 'Every leg sits in the published odds table, and 1UP or 2UP is at most 1.45. Packed into slips of at least 5 and at most 50 tips, lowest AH −1 first. SportyBet accepts up to 50 legs on one code.', MIN_SLIP_RULE, LAST_FIVE_RULE, floor];
  }
  if (id === 'gold') {
    return [pool, 'Same legs as Classic, and only when match Over 2.5 is under 1.40. Over 2.5 is a filter, not the leg.', MIN_SLIP_RULE, LAST_FIVE_RULE, floor];
  }
  if (id === 'shield') {
    return [
      pool,
      `Good defence: at least ${SHIELD_MIN_VENUE_GAMES} games at that venue this season, and goals conceded per game ${SHIELD_GA_RATIO >= 1 - 1e-9 ? 'at or below the league average' : `at most ${Math.round(SHIELD_GA_RATIO * 100)}% of the league average`} on the same split. Then 2UP if AH −1 is under 1.80, or 1UP from 1.80 to 2.00.`,
      `Leaky defence: match Over 2.5 under ${SHIELD_O25_MAX_EXCL.toFixed(2)}. No usable defence table: drop the game.`,
      MIN_SLIP_RULE,
      LAST_FIVE_RULE,
      floor,
    ];
  }
  if (id === 'capped') {
    return [
      pool,
      `AH −1 under 1.60: match Over 2.5. From 1.60 to under 2.00: favourite 2UP. Every leg at or under ${CAPPED_CAP.toFixed(2)}.`,
      'If the main pick is over the cap, use the favourite’s team Over 1.5 when that is at or under the cap. Otherwise drop the game.',
      MIN_SLIP_RULE,
      LAST_FIVE_RULE,
      floor,
    ];
  }
  if (id === 'under45') {
    return [
      `Under 4.5 goals above ${U45_FILTER_OVER.toFixed(2)} is the filter, not the leg. Youth, reserve, women and SRL matches are skipped. No live league table: skip the match. Top-5 v top-5 and bottom-3 v bottom-3 are skipped. A top-5 side against a bottom-3 side can still be booked.`,
      `Last ${U45_LAST_N} competitive games, at least ${U45_MIN_GAMES} for each team. Expected goals = average of home scored and away conceded, plus average of away scored and home conceded.`,
      `Over 2.5 when expected goals are ${U45_O25_XG.toFixed(1)} or more and both teams scored in at least ${U45_REGULAR_SCORED} of their last 10 (70% when the sample is 8 or 9). Otherwise Over 1.5 when expected goals are ${U45_O15_XG.toFixed(1)} or more. Otherwise skip the game.`,
      `No booked price above ${U45_LEG_MAX.toFixed(2)}. Over 1.5 below ${U45_O15_PUSH_UNDER.toFixed(2)} moves to Over 2.5 only when that bar is met and Over 2.5 is ${U45_LEG_MAX.toFixed(2)} or under. Otherwise the game is dropped.`,
      MIN_SLIP_RULE,
      LAST_FIVE_RULE,
      `Booked Over 1.5 and Over 2.5 also sit inside the published odds table, and never above 1.50. Parts of at least 5 and at most ${U45_PART} tips, each with its own code. If fewer than 5 games qualify, no slip is published. SportyBet and Football.com only. A blacklisted team, competition, or market is left off this phone.`,
    ];
  }
  if (id === 'under45plus') {
    return [
      `Same games as Under 4.5 Goals: Under 4.5 above ${U45_FILTER_OVER.toFixed(2)} is the filter, not the leg. Youth, reserve, women and SRL matches are skipped. No live league table: skip the match. Top-5 v top-5 and bottom-3 v bottom-3 are skipped. A top-5 side against a bottom-3 side can still be booked.`,
      `Last ${U45_LAST_N} competitive games, at least ${U45_MIN_GAMES} for each team. Expected goals = average of home scored and away conceded, plus average of away scored and home conceded.`,
      `Over 2.5 when expected goals are ${U45_O25_XG.toFixed(1)} or more and both teams scored in at least ${U45_REGULAR_SCORED} of their last 10 (70% when the sample is 8 or 9). Otherwise Over 1.5 when expected goals are ${U45_O15_XG.toFixed(1)} or more. Otherwise skip the game.`,
      `Every booked leg is from ${U45_PLUS_MIN.toFixed(2)} to ${U45_LEG_MAX.toFixed(2)}. Over 2.5 below ${U45_PLUS_MIN.toFixed(2)} is dropped. Over 1.5 below ${U45_PLUS_MIN.toFixed(2)} moves to Over 2.5 only when that bar is met and Over 2.5 is from ${U45_PLUS_MIN.toFixed(2)} to ${U45_LEG_MAX.toFixed(2)}. Otherwise the game is dropped.`,
      MIN_SLIP_RULE,
      LAST_FIVE_RULE,
      `The 1.29 floor stays, and every booked leg also sits inside the published odds table and the 1.50 cap. Parts of at least 5 and at most ${U45_PART} tips, each with its own code. If fewer than 5 games qualify, no slip is published. SportyBet and Football.com only. A blacklisted team, competition, or market is left off this phone.`,
    ];
  }
  if (id === 'outsidebox') {
    return [
      STANDING_RULE,
      MIN_SLIP_RULE,
      LAST_FIVE_RULE,
      'Match Shots Outside Box. A shot is outside the 18-yard box when the timeline places it more than 16.5m from the goal line, or wider than the box. Home attacks the high X, away the low X.',
      'Each line is checked on both teams’ last 10 competitive games. A match with no shot positions is left out of the sample. A team needs at least 8 positioned games. Both teams must have reached the line in at least 8 of that sample.',
      'The tier is the lower of the two rates. 100 is 10/10 only. 90+ is at least 9 in 10, or every game of a shorter sample. 80+ is at least 8 in 10. The highest line at the best tier is the one booked.',
      'Prices are the ones offered. Parts of at least 5 and at most 50 tips for each tier, each with its own code. If fewer than 5 games qualify, no slip is published. SportyBet and Football.com only. A blacklisted team, competition, or market is left off this phone.',
    ];
  }
  if (id === 'bothagree') {
    return [
      STANDING_RULE,
      MIN_SLIP_RULE,
      LAST_FIVE_RULE,
      'Both teams’ last 10 competitive games agree on the same line, at 80% or better from a sample of at least 8.',
      'Every tip on the board is booked. The lead market is used when SportyBet offers that selection; otherwise the next agreeing market on the card (for example Over 1.5, 2nd half over 0.5, or to score). There is no odds-band filter on this board.',
      'Dailies only. The current board is packed into slips of at least 5 and at most 50 tips, with no match repeated on a slip. If fewer than 5 games qualify, no slip is published. A last slip is rebalanced so it never has fewer than 5 picks. An open slip with room and no kicked-off leg is rebooked when new tips arrive, instead of starting a tiny extra slip.',
      'SportyBet and Football.com only. A blacklisted team, competition, or market is left off this phone.',
    ];
  }
  if (id === 'ultimate') return ultimateRules();
  if (isExtraStrategy(id)) return rulesForExtra(id);
  if (isMasterStrategy(id)) return rulesForMaster(id);
  if (id === 'leaguestats') {
    return [
      STANDING_RULE,
      MIN_SLIP_RULE,
      LAST_FIVE_RULE,
      'League Stats first finds each league’s banker markets from settled results: 1X2, double chance, over/under 0.5–3.5, BTTS, home or away to score, and second-half over 0.5. A banker needs at least 30 matches and an 80% hit rate, counted only from games that had already finished.',
      'Some leagues have a favourite that often fails to win but rarely loses. In those leagues the booked market is double chance to the stronger side, from the league table or, if there is no table, from season-to-date form.',
      'Today’s fixtures are weighed against those bankers using each team’s own home and away record and the gap in strength. The best-fitting priced market is booked, with a short reason on the leg, for example “Ligue 2: DC 1X hits 86% when stronger at home”. A selection under 1.18 is skipped so a 1.02 Over 0.5 does not crowd out a real banker. Youth, reserve, women and SRL matches are skipped.',
      'Dailies only. Selections that SportyBet Ghana prices are packed into slips of at least 5 and at most 50 tips, with no match repeated on a slip. If fewer than 5 games qualify, no slip is published. A last slip is rebalanced so it never has fewer than 5 picks. An open slip with room and no kicked-off leg is rebooked when new tips arrive, instead of starting a tiny extra slip. SportyBet and Football.com only. A blacklisted team, competition, or market is left off this phone.',
    ];
  }
  return [
    pool,
    `Weaker side scored in ${LADDER_WEAK_OFTEN} or more of its last ${LADDER_LAST_N}: match Over 2.5 from ${LADDER_O25_MIN.toFixed(2)} to under ${LADDER_O25_MAX_EXCL.toFixed(2)}. If Over 2.5 is ${LADDER_O25_MAX_EXCL.toFixed(2)} or more, fall through to 2UP when that qualifies, otherwise drop the game.`,
    `Weaker side scored in ${LADDER_WEAK_RARE_MAX} or fewer, and the favourite scored 2 or more in ${LADDER_FAV_TWO_PLUS} or more of its last ${LADDER_LAST_N}: favourite team Over 1.5. Otherwise favourite 2UP.`,
    'Dailies only, packed into slips of at least 5 and at most 50 tips. There is no week code.',
    MIN_SLIP_RULE,
    LAST_FIVE_RULE,
    floor,
  ];
}
