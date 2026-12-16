import { apiJson } from './apiJson';
import { weekMondayIso } from './codes';
import type { DeskId } from './engineSlips';
import { kickoffGmtDay } from './kickoffDays';

export type CodeHubLeg = {
  eventId: string;
  home: string;
  away: string;
  label: string;
  market: string;
  odds: number;
  kickoff: string;
  /** Set when the pick is in a lower league and there is no official table. */
  lowerLeague?: boolean;
};

export type CodeHubBook = {
  desk: DeskId;
  code: string;
  link: string;
};

export type CodeHubSlip = {
  id: string;
  marketId: string;
  marketName: string;
  legCount: number;
  totalOdds: number;
  legs: CodeHubLeg[];
  books: CodeHubBook[];
  lowerLeague?: boolean;
};

export type CodeHubMasterSlip = {
  id: string;
  marketId: string;
  marketName: string;
  legCount: number;
  totalOdds: number;
  books: CodeHubBook[];
  lowerLeague?: boolean;
};

export type CodeHubDaily = {
  day: string;
  slips: CodeHubSlip[];
};

export type CodeHubView = {
  label: string;
  day: string;
  /** Monday–Sunday GMT dates for the week that contains `day`. */
  days?: string[];
  markets: Array<{ id: string; name: string; slips: CodeHubSlip[] }>;
  masters: Array<{ index: number; label: string; full: boolean; size: number; slips: CodeHubMasterSlip[] }>;
  /** Slips booked from one kickoff day. A day under 5 picks in a market is absent. */
  dailies?: CodeHubDaily[];
};

/** Monday to Sunday, GMT, for the week that contains `now`. */
export function codeHubWeekDays(now = Date.now()): string[] {
  const monday = weekMondayIso(now);
  const [year, month, date] = monday.split('-').map(Number);
  return Array.from({ length: 7 }, (_, index) => new Date(Date.UTC(year, (month || 1) - 1, (date || 1) + index)).toISOString().slice(0, 10));
}

/**
 * Picks whose kickoff is `day`. A booked daily slip is shown with its own code.
 * Picks that were not booked (a market under 5 that day) are shown with no code.
 * The week slip's code is not reused, because that code includes other days.
 */
export function codeHubDailyMarkets(view: CodeHubView, day: string): Array<{ id: string; name: string; slips: CodeHubSlip[] }> {
  const booked = (view.dailies || []).find((row) => row.day === day)?.slips || [];
  const seen = new Set(booked.flatMap((slip) => slip.legs.map((leg) => `${leg.eventId}|${leg.market}`)));
  const extras = new Map<string, { name: string; legs: CodeHubLeg[] }>();
  for (const market of view.markets || []) {
    for (const slip of market.slips || []) {
      for (const leg of slip.legs || []) {
        if (kickoffGmtDay(leg.kickoff) !== day) continue;
        const key = `${leg.eventId}|${leg.market}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const bucket = extras.get(market.id) || { name: market.name, legs: [] };
        bucket.legs.push(leg);
        extras.set(market.id, bucket);
      }
    }
  }
  const slips = [
    ...booked,
    ...[...extras.entries()].map(([marketId, bucket]) => ({
      id: `open-${day}-${marketId}`,
      marketId,
      marketName: bucket.name,
      legCount: bucket.legs.length,
      totalOdds: Math.round(bucket.legs.reduce((acc, leg) => acc * (Number(leg.odds) || 1), 1) * 100) / 100,
      legs: bucket.legs,
      books: [],
    })),
  ];
  const order: string[] = [];
  const grouped = new Map<string, CodeHubSlip[]>();
  for (const slip of slips) {
    if (!grouped.has(slip.marketId)) {
      grouped.set(slip.marketId, []);
      order.push(slip.marketId);
    }
    grouped.get(slip.marketId)?.push(slip);
  }
  return order.map((id) => ({
    id,
    name: grouped.get(id)?.[0]?.marketName || id,
    slips: grouped.get(id) || [],
  }));
}

export function fetchCodeHub(): Promise<CodeHubView> {
  return apiJson<CodeHubView>('/api/code-hub', 'Code Hub');
}
