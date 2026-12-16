import { describe, expect, it } from 'vitest';
import { hasPro, hasYearlyPro, limitsApply, canAddFollow, canOpenCodes, canSeeCode, canSeeTier, canUseExpert, canUseLineupAlerts, canUseSavedFilters, canUseStrategy, coversYearly, isEarlyCode, isEntitled, isExpertStrategy, isOwnerGrant, ownerEntitlementFrom, ownerRedeemFailure, shouldAskPlay, FREE_FOLLOW_LIMIT, OWNER_EXPIRY_MS, OWNER_PRODUCT_ID, OWNER_TOKEN, PLAY_REFRESH_MS, PLAY_RENEW_WINDOW_MS, PRO_PRODUCTS } from './proAccess';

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

  it('treats a code more than six hours out as early, unless that code was the rewarded one', () => {
    const soon = new Date(now + 2 * 60 * 60 * 1000).toISOString();
    const early = new Date(now + 8 * 60 * 60 * 1000).toISOString();
    expect(isEarlyCode(soon, now)).toBe(false);
    expect(isEarlyCode(early, now)).toBe(true);
    expect(canSeeCode('ABC', early, false, now, true)).toBe(false);
    expect(canSeeCode('ABC', early, true, now, true)).toBe(true);
    expect(canSeeCode('ABC', soon, false, now, true)).toBe(true);
    expect(canSeeCode('ABC', early, false, now, true, 'ABC')).toBe(true);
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
    expect(limitsApply(undefined)).toBe(false);
    expect(hasPro()).toBe(true);
    expect(hasYearlyPro()).toBe(true);
    expect(canOpenCodes()).toBe(true);
    expect(canUseExpert()).toBe(true);
    expect(canUseStrategy('nerdytips')).toBe(true);
  });
});

describe('owner forever grant', () => {
  const now = Date.parse('2026-12-16T02:13:00.000Z');
  const owner = { productId: OWNER_PRODUCT_ID, expiryMs: OWNER_EXPIRY_MS, token: OWNER_TOKEN, email: 'riddimbossit@gmail.com' } as const;

  it('never expires and counts as yearly Pro, so Codes and Expert stay open', () => {
    expect(isEntitled(owner, now)).toBe(true);
    expect(isEntitled(owner, Date.UTC(9999, 0, 1))).toBe(false);
    expect(isOwnerGrant(owner, now)).toBe(true);
    expect(coversYearly(owner, now)).toBe(true);
    expect(coversYearly({ productId: 'betspapa_pro_yearly', expiryMs: now + 1000, token: 'play' }, now)).toBe(true);
    expect(coversYearly({ productId: 'betspapa_pro_monthly', expiryMs: now + 1000, token: 'play' }, now)).toBe(false);
    expect(coversYearly({ productId: 'betspapa_pro_weekly', expiryMs: now + 1000, token: 'play' }, now)).toBe(false);
    expect(canOpenCodes(true, true)).toBe(true);
    expect(canOpenCodes(false, true)).toBe(false);
    expect(canUseExpert(true, true)).toBe(true);
    expect(canUseExpert(false, true)).toBe(false);
    for (const id of ['nerdytips', 'nerdyladder', 'nerdytreble', 'nerdyasc', 'nerdydesc', 'nerdyconf', 'nerdycombo', 'nerdybest', 'nerdym-over25', 'nerdym-btts']) {
      expect(isExpertStrategy(id)).toBe(true);
      expect(canUseStrategy(id, true, true, true)).toBe(true);
      expect(canUseStrategy(id, true, false, true)).toBe(false);
    }
    expect(isExpertStrategy('ultimate')).toBe(false);
    expect(canUseStrategy('ultimate', true, false, true)).toBe(true);
    expect(canUseStrategy('ultimate', false, false, true)).toBe(false);
  });

  it('keeps the code off the phone and ignores a short or non-owner reply', () => {
    const saved = ownerEntitlementFrom({
      entitled: true,
      productId: OWNER_PRODUCT_ID,
      expiryMs: OWNER_EXPIRY_MS,
      email: ' RiddimBossit@gmail.com ',
      forever: true,
      yearly: true,
    }, now);
    expect(saved).toEqual({ productId: OWNER_PRODUCT_ID, expiryMs: OWNER_EXPIRY_MS, token: OWNER_TOKEN, email: 'riddimbossit@gmail.com' });
    expect(JSON.stringify(saved)).not.toMatch(/code/i);
    expect(ownerEntitlementFrom({ entitled: true, productId: 'betspapa_pro_yearly', expiryMs: OWNER_EXPIRY_MS, forever: true, yearly: true }, now)).toBeNull();
    expect(ownerEntitlementFrom({ entitled: true, productId: OWNER_PRODUCT_ID, expiryMs: now + 365 * 24 * 60 * 60 * 1000, forever: true, yearly: true }, now)).toBeNull();
    expect(ownerEntitlementFrom({ entitled: false, productId: OWNER_PRODUCT_ID, expiryMs: OWNER_EXPIRY_MS, forever: true, yearly: true }, now)).toBeNull();
  });

  it('does not ask Play to replace an owner grant, and names a missing route', () => {
    expect(shouldAskPlay(owner, now, 0, true)).toBe(false);
    const yearly = { productId: 'betspapa_pro_yearly' as const, expiryMs: now + 10 * 24 * 60 * 60 * 1000, token: 'play' };
    expect(shouldAskPlay(yearly, now, 0, false)).toBe(false);
    expect(shouldAskPlay(yearly, now, 0, true)).toBe(true);
    expect(shouldAskPlay({ ...yearly, expiryMs: now + 24 * 60 * 60 * 1000 }, now, 0, false)).toBe(true);
    expect(shouldAskPlay(null, now, now, false)).toBe(false);
    expect(shouldAskPlay(null, now, now - PLAY_REFRESH_MS, false)).toBe(true);
    expect(PLAY_RENEW_WINDOW_MS).toBe(2 * 24 * 60 * 60 * 1000);
    expect(ownerRedeemFailure(401)).toBe('rejected');
    expect(ownerRedeemFailure(404)).toBe('unavailable');
    expect(ownerRedeemFailure(405)).toBe('unavailable');
    expect(ownerRedeemFailure(429)).toBe('slow');
    expect(ownerRedeemFailure(502)).toBe('unreachable');
  });

  it('keeps Codes and Expert open on iOS, where Pro cannot be bought', () => {
    const now = Date.parse('2026-11-26T12:00:00.000Z');
    const early = new Date(now + 8 * 60 * 60 * 1000).toISOString();
    expect(limitsApply('ios')).toBe(false);
    expect(limitsApply('play')).toBe(true);
    expect(canSeeTier('100', false, limitsApply('ios'))).toBe(true);
    expect(canSeeCode('ABC', early, false, now, limitsApply('ios'))).toBe(true);
    expect(canSeeCode('ABC', early, false, now, limitsApply('play'))).toBe(false);
    expect(canAddFollow(40, false, limitsApply('ios'))).toBe(true);
  });
});
