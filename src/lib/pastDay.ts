import type { RecordPick, ResultsView } from './results';
import { formatDay } from './format';
import type { Match } from '../types';

export type DaySummary = { picks: number; won: number; lost: number; open?: number; void?: number; graded?: number };

/** Compact line under the date strip, e.g. "Picks 14 · 10 won · 4 bust". */
export function dayRecordLabel(summary: DaySummary | null | undefined): string | null {
  if (!summary || !summary.picks) return null;
  const parts = [`Picks ${summary.picks}`];
  if (summary.won) parts.push(`${summary.won} won`);
  if (summary.lost) parts.push(`${summary.lost} bust`);
  if (summary.open) parts.push(`${summary.open} open`);
  return parts.join(' · ');
}

export function pastDayEmpty(options: {
  date: string;
  today: string;
  feedNote: string | null;
  filtered: boolean;
}): { title: string; body: string } {
  if (options.feedNote) return { title: 'Fixtures unavailable', body: options.feedNote };
  if (options.filtered) {
    return { title: 'No fixtures for this filter', body: 'Nothing on this day matches. Try another day or clear the filter.' };
  }
  const label = formatDay(options.date);
  if (options.date < options.today) {
    return { title: `No fixtures on ${label}`, body: 'We have no matches stored for this day.' };
  }
  return { title: 'No fixtures', body: 'Nothing on this day matches. Try another day or clear the filter.' };
}

export function picksByMatch(picks: RecordPick[] | undefined): Map<string, RecordPick[]> {
  const map = new Map<string, RecordPick[]>();
  for (const pick of picks || []) {
    if (!pick?.eventId) continue;
    const list = map.get(pick.eventId) || [];
    list.push(pick);
    map.set(pick.eventId, list);
  }
  return map;
}

export function attachGradedPicks(matches: Match[], picks: RecordPick[] | undefined): Match[] {
  if (!picks?.length) return matches;
  const byId = picksByMatch(picks);
  return matches.map((match) => {
    const rows = byId.get(match.id);
    if (!rows?.length) return match;
    return {
      ...match,
      gradedPicks: rows.map((pick) => ({ market: pick.market, status: pick.status, odds: pick.odds })),
    };
  });
}

export function recordForDay(view: ResultsView | null, date: string): ResultsView | null {
  if (!view || view.day !== date) return null;
  return view;
}
