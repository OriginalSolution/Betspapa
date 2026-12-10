import { describe, expect, it } from 'vitest';
import { ADS_ENABLED, PRO_UI_ENABLED, proUiOn } from './proFlag';

describe('Pro UI flag', () => {
  it('is on, and only the Play build sells or limits anything', () => {
    expect(PRO_UI_ENABLED).toBe(true);
    expect(proUiOn(true)).toBe(true);
    expect(proUiOn(false)).toBe(false);
  });

  it('keeps ads off until real AdMob units exist', () => {
    expect(ADS_ENABLED).toBe(false);
  });
});
