/**
 * Shared standing-rule and odds-cap filter for every Codes booking path.
 * New strategies inherit this automatically when they go through commitPacked.
 */
import { applyStandingRule } from './standingsFilter.mjs';
import { applyLastFiveRule } from './lastFiveFilter.mjs';
import { priceAllowed } from './oddsRange.mjs';

export function filterCodesLegs(legs, { catalogue = [], minFloor, maxCap, histories, now } = {}) {
  const standing = applyStandingRule(legs, catalogue);
  const form = applyLastFiveRule(standing.events, { catalogue, histories, now });
  const kept = [];
  const oddsDropped = [];
  for (const leg of form.events) {
    const market = leg?.market || leg?.grade || '';
    if (!priceAllowed(market, leg?.odds, { minFloor, maxCap, leg })) {
      oddsDropped.push(leg);
      continue;
    }
    kept.push(leg);
  }
  return { legs: kept, standingDropped: standing.dropped, formDropped: form.dropped, formMissing: form.missing, oddsDropped };
}
