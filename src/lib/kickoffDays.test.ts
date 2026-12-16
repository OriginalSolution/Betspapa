import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { gmtDay } from './codes';
import { groupByKickoffDay, kickoffGmtDay } from './kickoffDays';

describe('groupByKickoffDay', () => {
  it('groups by the GMT kickoff day, earliest day first, and keeps every pick in its original order', () => {
    const rows = [
      { id: 'thu-late', kickoff: '2026-12-17T20:00:00.000Z', lowerLeague: true },
      { id: 'wed-early', kickoff: '2026-12-16T18:00:00.000Z', lowerLeague: false },
      { id: 'wed-late', kickoff: '2026-12-16T23:30:00.000Z', lowerLeague: true },
      { id: 'thu-open', kickoff: '2026-12-17T00:00:00.000Z', lowerLeague: false },
      { id: 'next-year', kickoff: '2027-01-02T15:00:00.000Z', lowerLeague: false },
      { id: 'offset', kickoff: '2026-12-16T23:30:00-02:00', lowerLeague: true },
    ];
    const groups = groupByKickoffDay(rows, (row) => row.kickoff);

    expect(groups.map((group) => group.day)).toEqual(['2026-12-16', '2026-12-17', '2027-01-02']);
    expect(groups.map((group) => group.label)).toEqual([gmtDay('2026-12-16'), gmtDay('2026-12-17'), gmtDay('2027-01-02')]);
    expect(groups[0]?.label).toBe('Wed 16 Dec');
    expect(groups[0]?.items.map((row) => row.id)).toEqual(['wed-early', 'wed-late']);
    expect(groups[1]?.items.map((row) => row.id)).toEqual(['thu-late', 'thu-open', 'offset']);
    expect(groups[2]?.items.map((row) => row.id)).toEqual(['next-year']);
    expect(groups.flatMap((group) => group.items)).toHaveLength(rows.length);
    expect(groups[0]?.items[1]?.lowerLeague).toBe(true);
    expect(kickoffGmtDay('2026-12-16T23:30:00-02:00')).toBe('2026-12-17');
  });

  it('keeps a pick with no kickoff after the dated days and gives it no heading', () => {
    const groups = groupByKickoffDay(
      [
        { id: 'blank', kickoff: '' },
        { id: 'dated', kickoff: '2026-12-16T12:00:00.000Z' },
        { id: 'bad', kickoff: 'soon' },
      ],
      (row) => row.kickoff,
    );
    expect(groups.map((group) => [group.label, group.items.map((row) => row.id)])).toEqual([
      ['Wed 16 Dec', ['dated']],
      ['', ['blank', 'bad']],
    ]);
  });
});

describe('day headings on the website pages', () => {
  const codeHub = readFileSync(new URL('../pages/CodeHubPage.tsx', import.meta.url), 'utf8');
  const codes = readFileSync(new URL('../pages/CodesPage.tsx', import.meta.url), 'utf8');

  it('groups Code Hub picks inside the slip and leaves the booking code on the slip', () => {
    const legsAt = codeHub.indexOf('groupByKickoffDay(slip.legs');
    const booksAt = codeHub.indexOf('slip.books.map', legsAt);
    const daysAt = codeHub.indexOf('days.map', booksAt);
    expect(legsAt).toBeGreaterThan(-1);
    expect(booksAt).toBeGreaterThan(legsAt);
    expect(daysAt).toBeGreaterThan(booksAt);
    expect(codeHub).toContain('{leg.lowerLeague ? <em className="lower-league">Lower league</em> : null}');
  });

  it('shows Codes day headings only when codeHubVisible and keeps the mark on one line under the teams', () => {
    expect(codes).toContain('codeHubVisible()\n      ? groupByKickoffDay(visibleLegs, (leg) => leg.kickoff)');
    expect(codes).toContain('{codeHubVisible() && group.label ? <h3 className="code-day-heading">{group.label}</h3> : null}');
    expect(codes).toContain('{codeHubVisible() && leg.lowerLeague && <em className="lower-league">Lower league</em>}');
    const legStart = codes.indexOf('<div className="code-leg"');
    const pickAt = codes.indexOf('<div className="code-leg-pick">', legStart);
    const teams = codes.slice(legStart, pickAt);
    expect(teams.lastIndexOf('leg.away')).toBeGreaterThan(-1);
    expect(teams.indexOf('className="lower-league"')).toBeGreaterThan(teams.lastIndexOf('leg.away'));
    expect(codes.slice(pickAt, codes.indexOf('code-leg-reason', pickAt))).not.toContain('lower-league');
  });
});
