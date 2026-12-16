import { describe, expect, it } from 'vitest';
import { isPlayStoreBuild, showsCodeLoad, withoutBookmakerUrls } from './storeBuild';

describe('Play store build', () => {
  it('is only the play flag', () => {
    expect(isPlayStoreBuild('play')).toBe(true);
    expect(isPlayStoreBuild(undefined)).toBe(false);
    expect(isPlayStoreBuild('')).toBe(false);
    expect(isPlayStoreBuild('sideload')).toBe(false);
  });

  it('treats the App Store build as store-safe too', async () => {
    const { isIosStoreBuild } = await import('./storeBuild');
    expect(isPlayStoreBuild('ios')).toBe(true);
    expect(isIosStoreBuild('ios')).toBe(true);
    expect(isIosStoreBuild('play')).toBe(false);
    expect(isIosStoreBuild(undefined)).toBe(false);
  });

  it('shows Load on Play and hides it on the App Store build', () => {
    expect(showsCodeLoad('play')).toBe(true);
    expect(showsCodeLoad(undefined)).toBe(true);
    expect(showsCodeLoad('sideload')).toBe(true);
    expect(showsCodeLoad('ios')).toBe(false);
  });

  it('strips bookmaker links from share text and leaves the code', () => {
    const text = withoutBookmakerUrls('SportyBet ABC123 https://www.sportybet.com/gh/?shareCode=ABC123\nBetika https://betika.com/en-gh/share/BK1 and https://www.betpawa.com.gh/share-betslip/P1');
    expect(text).not.toMatch(/sportybet\.com|football\.com|msport\.com|betika\.com|betpawa/);
    expect(text).toContain('ABC123');
    expect(text).not.toContain('BK1');
  });
});

describe('Play wording', () => {
  it('removes bookmaker names but keeps codes and links', async () => {
    const { neutralizePayload, withoutBookmakerNames } = await import('./storeBuild');
    expect(withoutBookmakerNames('SportyBet and Football.com only. Selections that SportyBet Ghana prices.')).toBe('the bookmaker only. Selections that the bookmaker prices.');
    const out = neutralizePayload({ rules: ['Prices on SportyBet'], empty: '8 no 10%+ SportyBet odds drop', link: 'https://www.sportybet.com/x', code: 'ABC123' });
    expect(out.rules[0]).toBe('Prices on the bookmaker');
    expect(out.empty).not.toMatch(/sportybet/i);
    expect(out.link).toContain('sportybet.com');
    expect(out.code).toBe('ABC123');
  });
  it('shows the NerdyTips Ladder as Expert Ladder and never names the tip source', async () => {
    const { withoutBookmakerNames, withoutSourceBrand } = await import('./storeBuild');
    expect(withoutBookmakerNames('NerdyTips Ladder')).toBe('Expert Ladder');
    expect(withoutBookmakerNames('NerdyTips Treble')).toBe('Expert Treble');
    expect(withoutSourceBrand('NerdyTips Ascending, NerdyTips Descending and NerdyTips Confidence')).toBe('Expert Ascending, Expert Descending and Expert Confidence');
    expect(withoutBookmakerNames('NerdyTips Ladder books NerdyTips’ own tips on SportyBet')).not.toMatch(/nerdytips|sportybet/i);
  });
});

describe('NerdyTips market cards', () => {
  it('shows NerdyTips · Over 1.5 and NerdyTips Best as Expert on the store builds', async () => {
    const { withoutSourceBrand } = await import('./storeBuild');
    expect(withoutSourceBrand('NerdyTips · Over 1.5')).toBe('Expert · Over 1.5');
    expect(withoutSourceBrand('NerdyTips Best ≤1.45')).toBe('Expert Best ≤1.45');
  });
  it('names every card for the screen title and the alert switches', async () => {
    const { NT_MARKET_NAMES, ntMarketTitle } = await import('./ntMarkets');
    expect(NT_MARKET_NAMES).toHaveLength(15);
    expect(ntMarketTitle('nerdym-over15', false)).toBe('NerdyTips · Over 1.5');
    expect(ntMarketTitle('nerdym-dc', true)).toBe('Expert · 1X / X2');
    expect(ntMarketTitle('nerdybest', false)).toBe('NerdyTips Best ≤1.45');
    expect(ntMarketTitle('classic', false)).toBeNull();
  });
});

