import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const hub = readFileSync(new URL('./CodeHubPage.tsx', import.meta.url), 'utf8');
const codes = readFileSync(new URL('./CodesPage.tsx', import.meta.url), 'utf8');

/** Winning value of one property, walking every matching rule in source order. */
function cascaded(source: string, selector: string, prop: string): string {
  const blocks = [...source.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  let value = '';
  for (const match of blocks) {
    const listed = match[1].split(',').some((part) => part.trim() === selector);
    if (!listed) continue;
    for (const decl of match[2].split(';')) {
      const [rawKey, ...rest] = decl.split(':');
      if (rawKey?.trim() === prop && rest.length) value = rest.join(':').trim();
    }
  }
  return value;
}

describe('Codes leg and Code Hub row layout', () => {
  it('puts the pick under the team names, on one line, and keeps the day groups', () => {
    expect(cascaded(css, '.code-leg', 'grid-template-columns')).toBe('3.3em minmax(0, 1fr)');
    expect(cascaded(css, '.code-leg-pick', 'grid-column')).toBe('2');
    expect(cascaded(css, '.code-leg-pick b', 'white-space')).toBe('nowrap');
    expect(cascaded(css, '.code-leg-pick span', 'white-space')).toBe('nowrap');

    const mark = css.match(/\.code-leg \.lower-league\s*\{[^}]+\}/)?.[0] ?? '';
    expect(mark).toContain('display: block');
    expect(mark).toContain('width: fit-content');
    expect(cascaded(css, '.lower-league', 'white-space')).toBe('nowrap');

    expect(codes).toContain('<RecordsSection data={data} />');
    expect(codes).toContain('aria-label="Records"');
    expect(codes).toContain('groupByKickoffDay');
    expect(codes).toContain('code-day-heading');
    expect(codes).toContain('className="lower-league"');
    const legStart = codes.indexOf('<div className="code-leg"');
    const pickAt = codes.indexOf('code-leg-pick', legStart);
    const teams = codes.slice(legStart, pickAt);
    expect(teams.indexOf('className="lower-league"')).toBeGreaterThan(teams.lastIndexOf('leg.away'));
  });

  it('keeps a Code Hub booking code on the bookmaker row', () => {
    expect(hub).toContain('className="code-foot code-book-row"');
    expect(hub).toContain('className="code-book-name"');
    expect(hub).toContain('groupByKickoffDay');
    expect(cascaded(css, '.code-book-row', 'flex-wrap')).toBe('nowrap');
    expect(cascaded(css, '.code-book-name', 'white-space')).toBe('nowrap');
    expect(cascaded(css, '.code-book-row .code-pair', 'flex-wrap')).toBe('nowrap');
    expect(cascaded(css, '.code-book-row .code-pair-code', 'white-space')).toBe('nowrap');
  });

  it('keeps the Code Hub tab label on one line on phones, and hides the bar on desktop', () => {
    expect(cascaded(css, '.tabbar.has-code-hub .tab-name', 'white-space')).toBe('nowrap');
    expect(cascaded(css, '.tabbar.has-code-hub .tab', 'flex')).toBe('1 0 auto');
    expect(cascaded(css, '.tabbar.has-code-hub', 'grid-template-columns')).toBe('repeat(7, minmax(0, 1fr))');
    const flexAt = css.indexOf('.tabbar.has-code-hub { display: flex; }');
    const noneAt = css.indexOf('.tabbar.has-code-hub { display: none; }');
    expect(flexAt).toBeGreaterThan(css.lastIndexOf('@media (max-width: 799px)', flexAt));
    expect(noneAt).toBeGreaterThan(css.lastIndexOf('@media (min-width: 800px)', noneAt));
  });

  it('keeps the Strategies tab label on one line on phones', () => {
    expect(cascaded(css, '.tab-name', 'white-space')).toBe('nowrap');
    expect(cascaded(css, '.tab-name', 'overflow')).toBe('visible');
    expect(cascaded(css, '.tab-name', 'text-overflow')).toBe('clip');
  });
});
