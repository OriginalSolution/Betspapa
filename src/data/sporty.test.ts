import { describe, expect, it } from 'vitest';
import { mapSportyEvent, mapSportyEvents, type SportyEvent } from './sporty';

function event(partial: Partial<SportyEvent> = {}): SportyEvent {
  return {
    eventId: 'sr:match:76711706',
    home: 'Boca Juniors',
    away: 'Independiente Rivadavia',
    kickoff: '2026-11-26T00:00:00.000Z',
    tournament: 'Liga Profesional',
    country: 'Argentina',
    ...partial,
  };
}

describe('mapSportyEvent', () => {
  it('keeps a finished score instead of forcing scheduled', () => {
    const match = mapSportyEvent(
      event({ status: 'finished', homeScore: 2, awayScore: 0, htHome: 1, htAway: 0, picks: [{ market: 'home', status: 'won', odds: 1.33 }] }),
    );
    expect(match.status).toBe('finished');
    expect(match.homeScore).toBe(2);
    expect(match.awayScore).toBe(0);
    expect(match.htHome).toBe(1);
    expect(match.gradedPicks).toEqual([{ market: 'home', status: 'won', odds: 1.33 }]);
  });

  it('still treats a catalogue row as scheduled', () => {
    const match = mapSportyEvent(event());
    expect(match.status).toBe('scheduled');
    expect(match.homeScore).toBeNull();
  });

  it('keeps a finished past-day fixture inside the requested window', () => {
    const matches = mapSportyEvents(
      [event({ status: 'finished', homeScore: 2, awayScore: 0, kickoff: '2026-11-26T15:00:00.000Z' })],
      '2026-11-26T00:00:00.000Z',
      '2026-11-26T23:59:59.999Z',
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.status).toBe('finished');
    expect(matches[0]?.homeScore).toBe(2);
  });
});
