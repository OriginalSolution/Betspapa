import { describe, expect, it } from 'vitest';
import { bookingLine, codesCacheFresh, dailyCards, detailSlot, hasCode, ladderDays, nextBookingAt, recordHasLegs, recordLine, weekBookingLine, weekCards, weekMondayIso, type CodePart, type CodeSlot, type CodeStrategy, type CodesView } from './codes';

function part(code: string, status = 'open'): CodePart {
  return {
    code, cap: null, legs: [], legCount: 13, totalOdds: 4.2, highRisk: false, highRiskWhy: '', link: '', football: false,
    footballCode: '', footballLink: '', status, settled: 0, mix: {}, marketIds: [], openCount: 13, firstKick: '', lastKick: '', readAt: '', missed: '',
  };
}
const empty: CodeSlot = { parts: [], empty: 'No Mon code · Tue books Mon 21:00 GMT' };
const slot = (code: string, status = 'open'): CodeSlot => ({ parts: [part(code, status)], empty: '' });

function strategy(id: string, week: CodeSlot = empty, today: CodeSlot = empty): CodeStrategy {
  return { id, code: id.toUpperCase(), name: id, rules: [], week, today };
}

function view(dailies: CodesView['dailies'], strategies: CodeStrategy[]): CodesView {
  return {
    oddsLabel: '', warning: '', target: 4, reading: false, readAt: '', nextReadAt: '',
    week: { id: '2026-11-23', from: '2026-11-23', to: '2026-11-29', label: 'Week 23–29 Nov' },
    today: '2026-11-23', strategies, days: Object.keys(dailies), dailies,
    record: { since: '', strategies: [] }, notices: [],
  };
}

// Mon 23 Nov 2026, 10:00 GMT
const MON_10 = Date.UTC(2026, 10, 23, 10);

describe('codes tab hides strategies without a code', () => {
  const ids = ['classic', 'gold', 'shield', 'capped', 'ladder'];
  const data = view(
    {
      '2026-11-23': { classic: empty, gold: empty, shield: empty, capped: empty, ladder: slot('9B4CVQ') },
      '2026-11-24': { classic: empty, gold: empty, shield: empty, capped: empty, ladder: empty },
      '2026-11-22': { classic: slot('LOST01', 'lost'), gold: slot('WON001', 'won'), shield: empty, capped: empty, ladder: empty },
    },
    ids.map((id) => (id === 'ladder' ? strategy(id, empty, slot('9B4CVQ')) : strategy(id))),
  );

  it('daily view keeps only the ladder on Mon 23', () => {
    expect(dailyCards(data, '2026-11-23').map((row) => row.strategy.id)).toEqual(['ladder']);
  });

  it('a day with no codes has nothing to show', () => {
    expect(dailyCards(data, '2026-11-24')).toEqual([]);
    expect(dailyCards(data, '2026-12-01')).toEqual([]);
  });

  it('settled codes stay visible', () => {
    expect(dailyCards(data, '2026-11-22').map((row) => [row.strategy.id, row.slot.parts[0].status])).toEqual([
      ['classic', 'lost'],
      ['gold', 'won'],
    ]);
  });

  it('week view keeps strategies with a week or today code', () => {
    expect(weekCards(data).map((item) => item.id)).toEqual(['ladder']);
    const none = view({}, ids.map((id) => strategy(id)));
    expect(weekCards(none)).toEqual([]);
    const week = view({}, [strategy('gold', slot('GOLDWK')), strategy('shield')]);
    expect(weekCards(week).map((item) => item.id)).toEqual(['gold']);
  });

  it('ladder dailies list only days with a code', () => {
    expect(ladderDays(data).map((row) => row.iso)).toEqual(['2026-11-23']);
  });

  it('a slot without a share code is not a code', () => {
    expect(hasCode(undefined)).toBe(false);
    expect(hasCode(empty)).toBe(false);
    expect(hasCode({ parts: [part('')], empty: '' })).toBe(false);
    expect(hasCode(slot('ABC123', 'lost'))).toBe(true);
  });
});

describe('next booking line', () => {
  it('names the soonest 21:00 GMT run', () => {
    expect(new Date(nextBookingAt(MON_10)).toISOString()).toBe('2026-11-23T21:00:00.000Z');
    expect(bookingLine(MON_10)).toBe('Next codes book Mon 21:00 GMT');
    const monLate = Date.UTC(2026, 10, 23, 21, 30);
    expect(bookingLine(monLate)).toBe('Next codes book Tue 21:00 GMT');
    expect(bookingLine(Date.UTC(2026, 10, 23, 21))).toBe('Next codes book Tue 21:00 GMT');
  });

  it('today and tomorrow point at the next run', () => {
    expect(bookingLine(MON_10, '2026-11-23')).toBe('Next codes book Mon 21:00 GMT');
    expect(bookingLine(MON_10, '2026-11-24')).toBe('Next codes book Mon 21:00 GMT');
    expect(bookingLine(MON_10, '2026-11-22')).toBe('Next codes book Mon 21:00 GMT');
  });

  it('a later day names its own run', () => {
    expect(bookingLine(MON_10, '2026-11-26')).toBe('Thu codes book Wed 21:00 GMT');
  });
});

describe('codes on the board', () => {
  it('lists every SportyBet and Football.com code once, for spotting new ones after Read back', async () => {
    const { codesIn } = await import('./codes');
    const withFootball: CodePart = { ...part('9B4CVQ'), football: true, footballCode: 'FB0001', footballLink: 'https://www.football.com/gh/?shareCode=FB0001', link: 'https://www.sportybet.com/gh/?shareCode=9B4CVQ' };
    const data = view(
      { '2026-11-23': { ladder: { parts: [withFootball], empty: '' }, gold: slot('GOLD01') } },
      [strategy('ladder', empty, { parts: [withFootball], empty: '' }), strategy('gold')],
    );
    expect(codesIn(data)).toEqual([
      { code: '9B4CVQ', desk: 'sportybet', link: 'https://www.sportybet.com/gh/?shareCode=9B4CVQ' },
      { code: 'FB0001', desk: 'footballcom', link: 'https://www.football.com/gh/?shareCode=FB0001' },
      { code: 'GOLD01', desk: 'sportybet', link: undefined },
    ]);
    expect(codesIn(null)).toEqual([]);
  });
});

describe('strategy detail slot', () => {
  it('keeps a week code on Classic', () => {
    const gold = strategy('gold', slot('GOLDWK'), empty);
    const data = view({ '2026-11-23': { gold: slot('GOLDDL') } }, [gold]);
    expect(detailSlot(data, gold).parts.map((item) => item.code)).toEqual(['GOLDWK']);
  });

  it('shows this week\'s dailies when there is no week code', () => {
    const late = strategy('lategoals', { parts: [], empty: 'Late goals has dailies only. There is no week code.' }, slot('9AW06J'));
    const data = view({
      '2026-11-23': { lategoals: empty },
      '2026-11-29': { lategoals: slot('9AW06J') },
    }, [late]);
    const slotView = detailSlot(data, late);
    expect(slotView.parts.map((item) => item.code)).toEqual(['9AW06J']);
    expect(slotView.empty).toBe('');
  });

  it('prefers today\'s empty reason over the week-only line', () => {
    const home = strategy(
      'fortress',
      { parts: [], empty: 'Fortress home has dailies only. There is no week code.' },
      { parts: [], empty: '0 qualified. Closest miss: Fortress home, 40 did not fit.' },
    );
    const data = view({ '2026-11-29': { fortress: home.today } }, [home]);
    expect(detailSlot(data, home).empty).toBe('0 qualified. Closest miss: Fortress home, 40 did not fit.');
    expect(detailSlot(data, home).parts).toEqual([]);
  });
});

describe('codes record lines', () => {
  it('shows the hit rate for decided legs', () => {
    expect(recordLine({ won: 4, lost: 1, void: 0, open: 2 })).toBe('4 of 5 won (80%) · 0 void · 2 open');
    expect(recordLine({ won: 0, lost: 0, void: 1, open: 2 })).toBe('No graded legs yet · 1 void · 2 open');
  });

  it('treats a day with only open legs as a day that has legs', () => {
    expect(recordHasLegs({ won: 0, lost: 0, void: 0, open: 2 })).toBe(true);
    expect(recordHasLegs({ won: 0, lost: 0, void: 0, open: 0 })).toBe(false);
  });
});

describe('week rollover', () => {
  it('starts a new Monday–Sunday week at Monday 00:00 GMT', () => {
    expect(weekMondayIso(Date.parse('2026-11-29T23:59:59.000Z'))).toBe('2026-11-23');
    expect(weekMondayIso(Date.parse('2026-11-30T00:00:00.000Z'))).toBe('2026-11-30');
    expect(weekMondayIso(Date.parse('2026-12-06T23:59:59.000Z'))).toBe('2026-11-30');
  });

  it('tells the week tab about Monday 00:05, not Monday 21:00', () => {
    expect(weekBookingLine(Date.parse('2026-11-30T00:04:00.000Z'))).toBe("This week's codes book Mon 00:05 GMT");
    expect(weekBookingLine(Date.parse('2026-11-30T04:06:00.000Z'))).toBe("Week codes book Mon 00:05 GMT, as soon as prices are up");
  });

  it('drops a cached Codes view once that week has ended', () => {
    const data = view({}, []);
    expect(codesCacheFresh(data, Date.parse('2026-11-29T23:00:00.000Z'))).toBe(true);
    expect(codesCacheFresh(data, Date.parse('2026-11-30T00:00:00.000Z'))).toBe(false);
  });
});

