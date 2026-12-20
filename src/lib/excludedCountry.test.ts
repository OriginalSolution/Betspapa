import { describe, expect, it } from 'vitest';
import { isExcludedCountryMatch, isGreeceMatch, isIsraelLeague, isVietnamMatch } from './excludedCountry.mjs';
import { isRealMatch } from './liveBoard';
import { realLegs } from './trendDesk';
import type { EngineLeg } from './engineSlips';
import type { Match } from '../types';

function match(patch: Partial<Match> = {}): Match {
  return {
    id: 'sr:match:1',
    competition: { id: 'pl', name: 'Premier League', area: 'England', code: 'ENG', priority: 1 },
    utcDate: '2026-12-18T15:00:00.000Z',
    status: 'scheduled',
    minute: null,
    injuryTime: null,
    home: { id: 'arsenal', name: 'Arsenal', shortName: 'Arsenal', abbr: 'ARS', color: '#e11d2e' },
    away: { id: 'chelsea', name: 'Chelsea', shortName: 'Chelsea', abbr: 'CHE', color: '#111' },
    homeScore: null,
    awayScore: null,
    htHome: null,
    htAway: null,
    events: [],
    venue: null,
    odds: null,
    feed: 'sporty',
    ...patch,
  };
}

function leg(matchName: string): EngineLeg {
  return {
    eventId: 'sr:match:1',
    market: 'over15',
    match: matchName,
    kickoff: '2026-12-18T15:00:00.000Z',
    odds: 1.3,
    occurrence: 0.8,
    sample: '8/10',
  };
}

describe('Vietnam exclusion on the boards', () => {
  it('drops a Vietnam match from the live and today board and keeps an ordinary one', () => {
    expect(isRealMatch(match())).toBe(true);
    expect(isRealMatch(match({
      competition: { id: 'vl', name: 'V.League 1', area: 'Việt Nam', code: 'VNM', priority: 20 },
      home: { id: 'hanoi', name: 'Hanoi FC', shortName: 'Hanoi', abbr: 'HAN', color: '#111' },
      away: { id: 'hp', name: 'Hai Phong', shortName: 'Hai Phong', abbr: 'HP', color: '#222' },
    }))).toBe(false);
    expect(isVietnamMatch({ country: 'International', tournament: 'AFC Champions League', home: 'Viettel', away: 'Al Hilal' })).toBe(true);
    expect(isExcludedCountryMatch({ country: 'Venezuela', tournament: 'Primera Division', home: 'Caracas', away: 'Tachira' })).toBe(false);
  });

  it('drops a Vietnam leg from an engine slip and keeps Arsenal', () => {
    const kept = realLegs([leg('Arsenal vs Chelsea'), leg('Hanoi FC vs Hai Phong')]);
    expect(kept.map((item) => item.match)).toEqual(['Arsenal vs Chelsea']);
  });

  it('drops an Israeli league and keeps another Premier League', () => {
    expect(isRealMatch(match({
      competition: { id: 'il', name: 'Premier League', area: 'Israel', code: 'ISR', priority: 20 },
      home: { id: 'haifa', name: 'Maccabi Haifa', shortName: 'Haifa', abbr: 'HAI', color: '#111' },
      away: { id: 'tlv', name: 'Maccabi Tel Aviv', shortName: 'Tel Aviv', abbr: 'MTA', color: '#222' },
    }))).toBe(false);
    expect(isIsraelLeague({ country: 'Israel', league: 'State Cup', home: 'Hapoel Haifa', away: 'Beitar Jerusalem' })).toBe(true);
    expect(isIsraelLeague({ country: '', league: "Ligat Ha'Al", home: 'Maccabi Haifa', away: 'Maccabi Tel Aviv' })).toBe(true);
    expect(isExcludedCountryMatch({ country: 'England', league: 'Premier League', home: 'Arsenal', away: 'Chelsea' })).toBe(false);
    expect(isExcludedCountryMatch({ country: 'International', tournament: 'Friendly', home: 'Israel', away: 'Italy' })).toBe(false);
    expect(isRealMatch(match())).toBe(true);
  });

  it('drops a Greek league and a Greek club, and keeps Switzerland and Cyprus', () => {
    expect(isRealMatch(match({
      competition: { id: 'gr', name: 'Super League', area: 'Greece', code: 'GRC', priority: 20 },
      home: { id: 'oly', name: 'Olympiacos', shortName: 'Olympiacos', abbr: 'OLY', color: '#111' },
      away: { id: 'paok', name: 'PAOK', shortName: 'PAOK', abbr: 'PAOK', color: '#222' },
    }))).toBe(false);
    expect(isGreeceMatch({ country: '', league: 'Super League 2', home: 'Levadiakos', away: 'Lamia' })).toBe(true);
    expect(isGreeceMatch({ country: '', league: 'Gamma Ethniki', home: 'Club A', away: 'Club B' })).toBe(true);
    expect(isGreeceMatch({ country: 'International', tournament: 'Champions League', home: 'Olympiacos', away: 'Arsenal' })).toBe(true);
    expect(isExcludedCountryMatch({ country: 'Switzerland', league: 'Super League', home: 'Young Boys', away: 'Basel' })).toBe(false);
    expect(isExcludedCountryMatch({ country: 'Cyprus', league: '1st Division', home: 'AEK Larnaca', away: 'Aris Limassol' })).toBe(false);
    expect(isRealMatch(match())).toBe(true);
  });
});
