/**
 * Booking packs for the both-teams-agree board. Each slip holds 50 tips;
 * a last slip is rebalanced so it has at least 5 tips.
 */
import { packCleanParts } from './packSlips.mjs';
import { agreeEngineId } from './agreeMarkets.mjs';

export const AGREE_PART = 50;
export const AGREE_STRATEGY = 'bothagree';

export function agreeLegKey(leg) {
  return `${leg?.eventId || ''}|${leg?.market || leg?.grade || ''}`;
}

/** Open board rows that SportyBet offers a selection for, in board order. */
export function agreeBookableLegs(fixtures, now = Date.now()) {
  const clock = now instanceof Date ? now.getTime() : Number(now);
  const legs = [];
  for (const row of Array.isArray(fixtures) ? fixtures : []) {
    const quote = row?.quote;
    const market = String(quote?.market || '');
    const odds = Number(quote?.odds);
    const kick = Date.parse(row?.kickoff || '');
    const eventId = String(row?.id || row?.eventId || '');
    if (!market || !Number.isFinite(odds) || odds <= 1) continue;
    if (!Number.isFinite(kick) || kick < clock) continue;
    if (!/^sr:match:\d+$/.test(eventId)) continue;
    legs.push({
      eventId,
      market,
      odds,
      kickoff: new Date(kick).toISOString(),
      kickMs: kick,
      home: String(row.home || ''),
      away: String(row.away || ''),
      homeId: String(row.homeId || ''),
      awayId: String(row.awayId || ''),
      match: `${row.home || ''} vs ${row.away || ''}`.replace(/\s+/g, ' ').trim(),
      label: labelForBooked(row, market),
      tier: row.market?.tier || '',
      league: row.league || row.tournament || '',
      tournament: row.tournament || row.league || '',
      country: row.country || '',
      hpos: row.hpos,
      apos: row.apos,
      tableN: row.tableN,
      tableSource: row.tableSource,
    });
  }
  return legs;
}

/** Blocks of 50, with no match repeated on a slip, and no published slip under 5 tips. */
export function packAgreeParts(legs, size = AGREE_PART) {
  return packCleanParts(legs, Math.max(1, Number(size) || AGREE_PART));
}

function labelForBooked(row, market) {
  const wanted = String(market || '');
  for (const item of [row?.market, ...(Array.isArray(row?.also) ? row.also : [])]) {
    if (item?.label && (agreeEngineId(item) === wanted || item.id === wanted)) return String(item.label);
  }
  return String(row?.market?.label || market);
}

export function freshAgreeLegs(legs, bookedKeys) {
  const seen = bookedKeys instanceof Set ? bookedKeys : new Set(bookedKeys || []);
  return (Array.isArray(legs) ? legs : []).filter((leg) => !seen.has(agreeLegKey(leg)));
}

/** Codes tab / board payload from the banker view's both-agree daily slot. */
export function codesFromView(view) {
  const strategy = (view?.strategies || []).find((row) => row.id === AGREE_STRATEGY);
  const parts = strategy?.today?.parts || [];
  return parts.map((part, index, all) => ({
    code: part.code,
    link: part.link || '',
    footballCode: part.footballCode || '',
    footballLink: part.footballLink || '',
    legs: part.legCount,
    selections: part.legs || [],
    odds: part.totalOdds,
    index: index + 1,
    total: all.length,
    bookedAt: part.readAt || '',
  }));
}
