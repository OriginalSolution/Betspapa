/**
 * NerdyTips-family owner rules of 14 Dec 2026 (weekly review weekly-2026-12-14, approved by the owner at 09:06 GMT).
 *
 * ONE place for every rule the weekly review produced, so they are easy to read and easy to reverse (delete an entry, or set
 * NT_RULES_ENABLED to false). The learning loop (server/ntIndex.mjs, the nightly refresh and the weekly review) only reads
 * and reports; it never writes this file. Changing a rule here needs the owner's yes.
 *
 * Applies to the NerdyTips family: S28 NerdyTips 50, S29 Ladder, S30 Bankers Treble (built from S28), S31-S33, S34 Combos,
 * S37 and the nerdym-* desks. It sits on top of the standing rules (top-5 v top-5 and bottom-3 v bottom-3 exclusion, never DC 12,
 * stronger side first); it never relaxes them, and the boost never relaxes SCORE_MIN or the item-4 floor.
 *
 * Leagues are matched by folded league name AND country (foldName: ASCII, lower case, letters and digits). When a rule names a
 * country and the fixture's country is unknown, the rule does NOT match (a block never fires on a guess; a boost never applies).
 */
import { foldName } from './ntScore.mjs';

/** Master switch. false = every rule below is ignored. */
export const NT_RULES_ENABLED = true;

/**
 * 1-3. Hard exclusions. 30-day record from the weekly review: every one of these legs busted (no bad-luck flags).
 * 'Premier League' with country England only: Armenian, Egyptian and other "Premier League"s are untouched.
 */
export const NT_BLOCKED = Object.freeze([
  { id: 'dcx2-premier-league', market: 'dc-x2', league: 'Premier League', country: 'England', since: '2026-12-14', evidence: '9 of 9 busted in 30 days' },
  { id: 'dc1x-bundesliga', market: 'dc-1x', league: 'Bundesliga', country: 'Germany', since: '2026-12-14', evidence: '9 of 9 busted in 30 days (2. Bundesliga is a different league and is NOT blocked)' },
  { id: 'under35-primera-federacion', market: 'under35', league: 'Primera Federacion', country: 'Spain', since: '2026-12-14', evidence: '8 of 8 busted in 30 days' },
]);

/**
 * 4. Stricter bar for dc-x2 priced 1.20-1.29 (price below 1.30). The league index expected 78% for this band but it hit 56%
 * over 32 legs in 30 days. SCORE_MIN (68%) is far under that expectation, so it filtered nothing. A dc-x2 leg in this band now
 * needs BOTH:
 *   - index expected hit rate of at least minExpected (80%: 2 points above the 78% the index promised for the band, which it
 *     failed to deliver), and
 *   - NerdyTips confidence/trust of at least minConfidence (8.0 of 10). In the 7 days of settled NerdyTips-family legs
 *     the dc-x2 1.20-1.29 events went 4 of 4 at confidence 8.0+ and 0 of 2 below it (small sample: documented, revisit).
 * Outside the band (price 1.30 and up) the market follows the normal SCORE_MIN rule.
 */
export const NT_DCX2_STRICT = Object.freeze({
  market: 'dc-x2', minOdds: 1.2, maxOddsExclusive: 1.3, minExpected: 0.8, minConfidence: 8.0, since: '2026-12-14',
});

/**
 * 5. Prefer (never require) these league+market pairs, which won every leg in the last 30 days. A match adds NT_BOOST to the
 * ranking score only (S28 ordering and so Ladder/Treble rungs, S37 and nerdym-* ordering). It is not added before the
 * SCORE_MIN / item-4 checks, so it can never admit a leg that failed them. Modest: 1.5 points of expected hit rate, enough to
 * break ties between close scores, not to jump a clearly better leg. Bulgarian Cup and 2. Bundesliga busted heavily in the
 * 7-day data, hence the small size.
 * Countries were fixed from the settled fixtures: First Division = UAE, Division 1 = Saudi Arabia, Challenge League = Switzerland.
 */
export const NT_BOOST = 0.015;
export const NT_PREFERRED = Object.freeze([
  { market: 'dc-1x', league: '2. Bundesliga', country: 'Germany' },
  { market: 'dc-1x', league: 'First Division', country: 'United Arab Emirates' },
  { market: 'dc-1x', league: 'Challenge League', country: 'Switzerland' },
  { market: 'dc-1x', league: 'Division 1', country: 'Saudi Arabia' },
  { market: 'dc-1x', league: 'Ekstraklasa', country: 'Poland' },
  { market: 'home', league: 'Bulgarian Cup', country: 'Bulgaria' },
  { market: 'home', league: 'Saudi Pro League', country: 'Saudi Arabia' },
  { market: 'over15', league: 'Ligue 2', country: 'France' },
  { market: 'dc-x2', league: 'Ligue 1', country: 'France' },
  { market: 'dc-x2', league: 'LaLiga', country: 'Spain' },
  { market: 'over25', league: 'Division Profesional', country: 'Bolivia' },
]);

const COUNTRY_ALIAS = { uae: 'unitedarabemirates', usa: 'unitedstates', ksa: 'saudiarabia' };
const countryKey = (country) => { const k = foldName(country); return COUNTRY_ALIAS[k] || k; };

function matches(rule, { market, league, country }) {
  if (String(market || '') !== rule.market) return false;
  if (foldName(league) !== foldName(rule.league)) return false;
  const have = countryKey(country);
  return Boolean(have) && have === countryKey(rule.country);
}

/** Reason text when a rule excludes this tip, else ''. */
export function ntBlockedReason(tip) {
  if (!NT_RULES_ENABLED) return '';
  const rule = NT_BLOCKED.find((row) => matches(row, tip || {}));
  return rule ? `owner rule 14 Dec: no ${rule.market} in ${rule.country} ${rule.league} (${rule.evidence})` : '';
}

/**
 * Item 4. Reason text when the tip is a dc-x2 priced 1.20-1.29 that misses the stricter bar, else ''.
 * `expected` is the index rate (null/undefined = unknown, which fails the bar); `confidence` is NerdyTips 0-10.
 */
export function ntDcx2StrictReason({ market, price, expected, confidence } = {}) {
  if (!NT_RULES_ENABLED) return '';
  const rule = NT_DCX2_STRICT;
  const odds = Number(price);
  if (String(market || '') !== rule.market || !(odds >= rule.minOdds - 1e-9) || !(odds < rule.maxOddsExclusive - 1e-9)) return '';
  const exp = Number(expected);
  if (!Number.isFinite(exp) || exp < rule.minExpected - 1e-9) return `owner rule 14 Dec: dc-x2 at ${odds.toFixed(2)} needs an index rate of ${Math.round(rule.minExpected * 100)}%+ (has ${Number.isFinite(exp) ? Math.round(exp * 100) + '%' : 'none'})`;
  const conf = Number(confidence);
  if (!Number.isFinite(conf) || conf < rule.minConfidence - 1e-9) return `owner rule 14 Dec: dc-x2 at ${odds.toFixed(2)} needs NerdyTips confidence ${rule.minConfidence}+ (has ${Number.isFinite(conf) ? conf : 'none'})`;
  return '';
}

/** Item 5. The ranking boost for this tip: NT_BOOST for a preferred pair, else 0. */
export function ntBoost(tip) {
  if (!NT_RULES_ENABLED) return 0;
  return NT_PREFERRED.some((row) => matches(row, tip || {})) ? NT_BOOST : 0;
}
