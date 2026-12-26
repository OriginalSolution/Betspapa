import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NT_BEST_NAME, NT_MARKET_NAMES, ntMarketTitle } from './ntMarkets';
import { rebrandPayload, withoutSourceBrand } from './storeBuild';

const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
const settings = readFileSync(new URL('../pages/SettingsPage.tsx', import.meta.url), 'utf8');
const codesPage = readFileSync(new URL('../pages/CodesPage.tsx', import.meta.url), 'utf8');

const INTERNAL_IDS = [
  'nerdytips',
  'nerdyladder',
  'nerdytreble',
  'nerdyasc',
  'nerdydesc',
  'nerdyconf',
  'nerdycombo',
  'nerdybest',
  'nerdym-over15',
  'nerdym-btts',
];

describe('Expert strategy names', () => {
  it('never shows NerdyTips on web, sideload, Play, or iOS labels', () => {
    expect(app).not.toMatch(/NerdyTips/);
    expect(settings).not.toMatch(/NerdyTips/);
    expect(codesPage).not.toMatch(/NerdyTips/);
    expect(app).toContain("nerdytips: 'Expert 50'");
    expect(app).toContain("nerdyladder: 'Expert Ladder'");
    expect(app).toContain("nerdytreble: 'Expert Treble'");
    expect(app).toContain("nerdyasc: 'Expert Ascending'");
    expect(app).toContain("nerdydesc: 'Expert Descending'");
    expect(app).toContain("nerdyconf: 'Expert Confidence'");
    expect(app).toContain("nerdycombo: 'Expert Combos'");
    expect(settings).toContain("{ id: 'nerdytips', label: 'Expert 50' }");
    expect(settings).toContain("{ id: 'nerdyladder', label: 'Expert Ladder' }");
    expect(NT_BEST_NAME).toBe('Expert Best ≤1.45');
    expect(ntMarketTitle('nerdybest')).toBe('Expert Best ≤1.45');
    for (const row of NT_MARKET_NAMES) {
      expect(ntMarketTitle(row.id)).toBe(`Expert · ${row.name}`);
      expect(ntMarketTitle(row.id)).not.toMatch(/NerdyTips/);
    }
  });

  it('keeps internal strategy ids unchanged', () => {
    for (const id of ['nerdytips', 'nerdyladder', 'nerdytreble', 'nerdyasc', 'nerdydesc', 'nerdyconf', 'nerdycombo', 'nerdybest']) {
      expect(settings).toContain(`id: '${id}'`);
    }
    expect(app).toContain('nerdytips:');
    expect(NT_MARKET_NAMES.map((row) => row.id)).toEqual(expect.arrayContaining(['nerdym-over15', 'nerdym-btts']));
    expect(INTERNAL_IDS.every((id) => id.startsWith('nerdy'))).toBe(true);
    expect(rebrandPayload({ id: 'nerdytips', strategy: 'nerdytips', name: 'NerdyTips 50' })).toEqual({
      id: 'nerdytips',
      strategy: 'nerdytips',
      name: 'Expert 50',
    });
    expect(withoutSourceBrand('NerdyTips Ladder')).toBe('Expert Ladder');
  });
});
