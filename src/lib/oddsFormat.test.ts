import { describe, expect, it } from 'vitest';
import { formatCompactOdds, formatFullOdds } from './oddsFormat';

describe('formatCompactOdds', () => {
  it('keeps ordinary prices grouped to two decimals', () => {
    expect(formatCompactOdds(1.18)).toBe('1.18');
    expect(formatCompactOdds(12.3)).toBe('12.30');
    expect(formatCompactOdds(898_240.07)).toBe('898,240.07');
    expect(formatCompactOdds(999_999.99)).toBe('999,999.99');
  });

  it('shortens millions, billions and trillions', () => {
    expect(formatCompactOdds(1_000_000)).toBe('1.00M');
    expect(formatCompactOdds(2_860_933.18)).toBe('2.86M');
    expect(formatCompactOdds(9_827_770.59)).toBe('9.83M');
    expect(formatCompactOdds(1_500_000_000)).toBe('1.50B');
    expect(formatCompactOdds(2_000_000_000_000)).toBe('2.00T');
  });

  it('uses scientific form for the huge week-code totals', () => {
    expect(formatCompactOdds(78_318_174_454_832_900_000)).toBe('7.83×10¹⁹');
    expect(formatFullOdds(78_318_174_454_832_900_000)).toMatch(/\.00$/);
  });

  it('returns an empty string for junk', () => {
    expect(formatCompactOdds(Number.NaN)).toBe('');
    expect(formatFullOdds(Number.POSITIVE_INFINITY)).toBe('');
  });
});
