import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { codeHubDailyMarkets, codeHubWeekDays, type CodeHubView } from './codeHub';

const page = readFileSync(new URL('../pages/CodeHubPage.tsx', import.meta.url), 'utf8');

function view(over: Partial<CodeHubView> = {}): CodeHubView {
  return {
    label: 'Code Hub',
    day: '2026-12-16',
    days: codeHubWeekDays(Date.parse('2026-12-16T12:00:00Z')),
    markets: [{
      id: 'home',
      name: 'Home win',
      slips: [{
        id: 'home-1',
        marketId: 'home',
        marketName: 'Home win',
        legCount: 3,
        totalOdds: 2,
        books: [{ desk: 'sportybet', code: 'WEEKSB', link: 'https://www.sportybet.com/gh/?shareCode=WEEKSB' }],
        legs: [
          { eventId: 'sr:match:1', home: 'A', away: 'B', label: 'Home win', market: 'home', odds: 1.2, kickoff: '2026-12-16T18:00:00Z', lowerLeague: true },
          { eventId: 'sr:match:2', home: 'C', away: 'D', label: 'Home win', market: 'home', odds: 1.3, kickoff: '2026-12-16T19:00:00Z' },
          { eventId: 'sr:match:3', home: 'E', away: 'F', label: 'Home win', market: 'home', odds: 1.4, kickoff: '2026-12-17T18:00:00Z' },
        ],
      }],
    }],
    masters: [],
    dailies: [],
    ...over,
  };
}

describe('Code Hub week and daily', () => {
  it('uses the same Monday to Sunday chips as the Codes page', () => {
    expect(codeHubWeekDays(Date.parse('2026-12-16T12:00:00Z'))).toEqual([
      '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20',
    ]);
    expect(codeHubWeekDays(Date.parse('2026-12-20T23:00:00Z'))[0]).toBe('2026-12-14');
    expect(codeHubWeekDays(Date.parse('2026-12-21T00:00:00Z'))[0]).toBe('2026-12-21');
  });

  it('shows that day’s picks and only a code booked for that day', () => {
    const open = codeHubDailyMarkets(view(), '2026-12-16');
    expect(open).toHaveLength(1);
    expect(open[0].slips[0].legs.map((leg) => leg.eventId)).toEqual(['sr:match:1', 'sr:match:2']);
    expect(open[0].slips[0].books).toEqual([]);
    expect(open[0].slips[0].legs[0].lowerLeague).toBe(true);
    expect(codeHubDailyMarkets(view(), '2026-12-18')).toEqual([]);

    const booked = codeHubDailyMarkets(view({
      dailies: [{
        day: '2026-12-16',
        slips: [{
          id: 'daily-2026-12-16-home-1',
          marketId: 'home',
          marketName: 'Home win',
          legCount: 2,
          totalOdds: 1.56,
          legs: [
            { eventId: 'sr:match:1', home: 'A', away: 'B', label: 'Home win', market: 'home', odds: 1.2, kickoff: '2026-12-16T18:00:00Z', lowerLeague: true },
            { eventId: 'sr:match:2', home: 'C', away: 'D', label: 'Home win', market: 'home', odds: 1.3, kickoff: '2026-12-16T19:00:00Z' },
          ],
          books: [{ desk: 'footballcom', code: 'DAYFB1', link: 'https://www.football.com/gh/?shareCode=DAYFB1' }],
        }],
      }],
    }), '2026-12-16');
    expect(booked[0].slips).toHaveLength(1);
    expect(booked[0].slips[0].books.map((row) => row.code)).toEqual(['DAYFB1']);
    expect(JSON.stringify(booked)).not.toContain('WEEKSB');
  });

  it('puts Week and Daily on the Code Hub page and does not add Record', () => {
    expect(page).toContain('code-seg is-pair');
    expect(page).toContain("item === 'week' ? 'Week' : 'Daily'");
    expect(page).toContain('className="code-days"');
    expect(page).toContain('dayChip');
    expect(page).not.toContain('Record');
    expect(page).toContain('codeHubDailyMarkets');
    expect(page).toContain('lower-league');
  });
});
