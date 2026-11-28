import { describe, expect, it } from 'vitest';
import { attachGradedPicks, dayRecordLabel, pastDayEmpty, picksByMatch } from './pastDay';
import type { Match } from '../types';

describe('past day copy', () => {
  it('builds the day summary Joe asked for', () => {
    expect(dayRecordLabel({ picks: 14, won: 10, lost: 4 })).toBe('Picks 14 · 10 won · 4 bust');
    expect(dayRecordLabel({ picks: 5, won: 0, lost: 0, open: 5 })).toBe('Picks 5 · 5 open');
    expect(dayRecordLabel({ picks: 0, won: 0, lost: 0 })).toBeNull();
    expect(dayRecordLabel(null)).toBeNull();
  });

  it('says clearly when a past day has no matches', () => {
    expect(pastDayEmpty({ date: '2026-11-25', today: '2026-11-28', feedNote: null, filtered: false })).toEqual({
      title: 'No fixtures on Wed 25 Nov',
      body: 'We have no matches stored for this day.',
    });
    expect(pastDayEmpty({ date: '2026-11-28', today: '2026-11-28', feedNote: null, filtered: false }).title).toBe('No fixtures');
    expect(pastDayEmpty({ date: '2026-11-25', today: '2026-11-28', feedNote: 'Fixture feed failed', filtered: false }).title).toBe(
      'Fixtures unavailable',
    );
    expect(pastDayEmpty({ date: '2026-11-25', today: '2026-11-28', feedNote: null, filtered: true }).title).toBe('No fixtures for this filter');
  });

  it('attaches graded picks to the matching fixture', () => {
    const match = { id: 'sr:match:1', home: { name: 'A' }, away: { name: 'B' }, gradedPicks: undefined } as unknown as Match;
    const attached = attachGradedPicks([match], [
      { eventId: 'sr:match:1', market: 'over15', status: 'won', odds: 1.2 } as never,
      { eventId: 'sr:match:2', market: 'home', status: 'lost', odds: 1.8 } as never,
    ]);
    expect(attached[0]?.gradedPicks).toEqual([{ market: 'over15', status: 'won', odds: 1.2 }]);
    expect(picksByMatch([{ eventId: 'sr:match:1' }, { eventId: 'sr:match:1' }] as never).get('sr:match:1')).toHaveLength(2);
  });
});
