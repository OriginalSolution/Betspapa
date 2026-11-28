import { describe, expect, it } from 'vitest';
import { teamInitials } from './Crest';

describe('teamInitials', () => {
  it('uses the first two meaningful words', () => {
    expect(teamInitials('Orlando Pirates FC')).toBe('OP');
    expect(teamInitials('AFC Telford United')).toBe('TU');
    expect(teamInitials('Arsenal FC')).toBe('A');
    expect(teamInitials('Al-Seeb')).toBe('S');
    expect(teamInitials('NK Osijek')).toBe('O');
    expect(teamInitials('Lopburi Poma FC')).toBe('LP');
  });
  it('never returns an empty badge', () => {
    expect(teamInitials('FC')).toBe('F');
    expect(teamInitials('')).toBe('?');
  });
});

describe('crest stand-in', () => {
  it('gives each club a steady tint', async () => {
    const { crestTint } = await import('./Crest');
    expect(crestTint('Lopburi Poma FC')).toBe(crestTint('Lopburi Poma FC'));
    expect(crestTint('Lopburi Poma FC')).toMatch(/^hsl\(\d+ 32% 26%\)$/);
    expect(crestTint('Bangkapi FC')).not.toBe(crestTint('Lopburi Poma FC'));
  });
  it('remembers no badge until one has loaded', async () => {
    const { crestShown } = await import('./Crest');
    expect(crestShown('https://api.betspapa.com/crests/id/1.png')).toBe(false);
  });
});
