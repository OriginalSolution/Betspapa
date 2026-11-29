/**
 * Booking packs for the both-teams-agree board. Each slip holds 25 tips;
 * the last slip holds the remainder.
 */
export const AGREE_PART = 25;
export const AGREE_STRATEGY = 'bothagree';

export function agreeLegKey(leg) {
  return `${leg?.eventId || ''}|${leg?.market || leg?.grade || ''}`;
}

/** Open, priced agree rows, in board order, ready to book. */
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
      label: String(row.market?.label || market),
      tier: row.market?.tier || '',
    });
  }
  return legs;
}

/** Blocks of 25. Only the last block is shorter, when fewer than 25 tips remain. */
export function packAgreeParts(legs, size = AGREE_PART) {
  const width = Math.max(1, Number(size) || AGREE_PART);
  const rows = Array.isArray(legs) ? legs : [];
  const groups = [];
  for (let index = 0; index < rows.length; index += width) groups.push(rows.slice(index, index + width));
  return groups;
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
