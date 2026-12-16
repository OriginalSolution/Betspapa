import { describe, expect, it } from 'vitest';
import { hasPro, limitsApply, canAddFollow, canSeeCode, canSeeTier, canUseLineupAlerts, canUseSavedFilters, canListStrategy, canOpenStrategy, codesTabLine, redactBookingCode, isEarlyCode, isEntitled, isExpertStrategy, FREE_FOLLOW_LIMIT, CODES_LOCK_NOTE, EXPERT_LOCK_NOTE, PRO_PRODUCTS } from './proAccess';

describe('Pro fallback prices', () => {
  it('uses the prices Joe approved on 16 Dec 2026 when Play does not answer', () => {
    expect(PRO_PRODUCTS.map((item) => [item.id, item.fallback, item.period])).toEqual([
      ['betspapa_pro_weekly', 'GHS 20', 'week'],
      ['betspapa_pro_monthly', 'GHS 59', 'month'],
      ['betspapa_pro_yearly', 'GHS 449', 'year'],
    ]);
  });
});

describe('Pro access while the flag is on', () => {
  const now = Date.parse('2026-11-26T12:00:00.000Z');

  it('keeps the 80% picks and locks 100% and 90% without Pro', () => {
    expect(canSeeTier('80', false, true)).toBe(true);
    expect(canSeeTier('90', false, true)).toBe(false);
    expect(canSeeTier('100', false, true)).toBe(false);
    expect(canSeeTier('100', true, true)).toBe(true);
  });

  it('caps free follows and leaves Pro uncapped', () => {
    expect(canAddFollow(FREE_FOLLOW_LIMIT - 1, false, true)).toBe(true);
    expect(canAddFollow(FREE_FOLLOW_LIMIT, false, true)).toBe(false);
    expect(canAddFollow(40, true, true)).toBe(true);
  });

  it('keeps saved filters and lineup alerts for Pro', () => {
    expect(canUseSavedFilters(false, true)).toBe(false);
    expect(canUseSavedFilters(true, true)).toBe(true);
    expect(canUseLineupAlerts(false, true)).toBe(false);
    expect(canUseLineupAlerts(true, true)).toBe(true);
  });

  it('still names a code more than six hours out as early', () => {
    const soon = new Date(now + 2 * 60 * 60 * 1000).toISOString();
    const early = new Date(now + 8 * 60 * 60 * 1000).toISOString();
    expect(isEarlyCode(soon, now)).toBe(false);
    expect(isEarlyCode(early, now)).toBe(true);
  });

  it('locks every Codes-tab booking code without Pro, and opens them with Pro', () => {
    expect(canSeeCode(false, true)).toBe(false);
    expect(canSeeCode(true, true)).toBe(true);
    // Website, sideload and iOS pass limits off: they cannot sell or restore Pro.
    expect(canSeeCode(false, false)).toBe(true);
    expect(CODES_LOCK_NOTE).toBe('Codes are part of Pro.');
  });

  it('keeps Expert for the yearly plan and hides it from a user with no Pro', () => {
    expect(isExpertStrategy('nerdytips')).toBe(true);
    expect(isExpertStrategy('nerdyladder')).toBe(true);
    expect(isExpertStrategy('nerdycombo')).toBe(true);
    expect(isExpertStrategy('nerdym-over25')).toBe(true);
    expect(isExpertStrategy('nerdybest')).toBe(true);
    expect(isExpertStrategy('ladder')).toBe(false);
    expect(isExpertStrategy('oneup')).toBe(false);
    expect(EXPERT_LOCK_NOTE).toBe('Expert is part of the yearly plan.');

    const limitsOn = true;
    expect(canListStrategy('nerdytips', false, limitsOn)).toBe(false);
    expect(canListStrategy('classic', false, limitsOn)).toBe(true);
    expect(canOpenStrategy('classic', false, false, limitsOn)).toBe(false);
    expect(canOpenStrategy('classic', true, false, limitsOn)).toBe(true);

    expect(canListStrategy('nerdytips', true, limitsOn)).toBe(true);
    expect(canOpenStrategy('nerdytips', true, false, limitsOn)).toBe(false);
    expect(canOpenStrategy('nerdym-btts', true, false, limitsOn)).toBe(false);
    expect(canOpenStrategy('nerdytips', true, true, limitsOn)).toBe(true);

    // Website, sideload and iOS do not sell Pro, so NerdyTips stays open without a yearly plan.
    expect(canListStrategy('nerdytips', false, false)).toBe(true);
    expect(canOpenStrategy('nerdytips', false, false, false)).toBe(true);
  });

  it('keeps a locked Codes-tab line free of the booking code', () => {
    const code = 'FTQU5Q';
    const detail = '13 legs · 4.20 · SHORT';
    expect(codesTabLine(code, detail, false)).toBe(detail);
    expect(codesTabLine(code, detail, false).includes(code)).toBe(false);
    expect(codesTabLine(code, detail, true)).toBe(`${code} · ${detail}`);
    expect(codesTabLine(code, '', true)).toBe(code);
    expect(codesTabLine(code, '', false)).toBe('');
  });

  it('strips booking codes from Codes-tab alerts when the tab is locked', () => {
    expect(redactBookingCode('Best Mon FTQU5Q booked', 'FTQU5Q')).toBe('Best Mon booked');
    expect(redactBookingCode('Gold OLD1 replaced by FTQU5Q', 'FTQU5Q')).toBe('Gold a new code replaced the previous one');
    expect(redactBookingCode('Open FTQU5Q. The previous code is no longer current.', 'FTQU5Q')).toBe('A new code is in. The previous code is no longer current.');
    expect(redactBookingCode('4 legs: Arsenal vs Chelsea.', 'FTQU5Q')).toBe('4 legs: Arsenal vs Chelsea.');
    expect(redactBookingCode('Best Mon FTQU5Q lost', 'FTQU5Q').includes('FTQU5Q')).toBe(false);
  });

  it('counts a subscription only until it expires', () => {
    expect(isEntitled({ productId: 'betspapa_pro_monthly', expiryMs: now + 1000, token: 't' }, now)).toBe(true);
    expect(isEntitled({ productId: 'betspapa_pro_monthly', expiryMs: now - 1, token: 't' }, now)).toBe(false);
    expect(isEntitled(null, now)).toBe(false);
  });
});

describe('Pro access outside the Play build', () => {
  it('applies no limit on the website or the sideload APK, where Play cannot sell anything', () => {
    // Tests run without VITE_STORE_BUILD=play, like the website and the sideload APK.
    expect(limitsApply()).toBe(false);
    expect(hasPro()).toBe(true);
  });
});
