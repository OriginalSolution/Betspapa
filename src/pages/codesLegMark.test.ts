import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const page = readFileSync(new URL('./CodesPage.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');

function legMarkup(): string {
  const start = page.indexOf('<div className="code-leg"');
  const end = page.indexOf('code-leg-reason', start);
  return page.slice(start, end);
}

describe('Codes lower-league mark', () => {
  it('sits under the team names, outside the pick column, on one line', () => {
    const leg = legMarkup();
    const pickAt = leg.indexOf('<div className="code-leg-pick">');
    const teams = leg.slice(0, pickAt);
    const pick = leg.slice(pickAt);
    const away = teams.lastIndexOf('leg.away');
    const mark = teams.indexOf('className="lower-league"');

    expect(away).toBeGreaterThan(-1);
    expect(mark).toBeGreaterThan(away);
    expect(teams).toContain('{codeHubVisible() && leg.lowerLeague && <em className="lower-league">Lower league</em>}');
    expect(pick).not.toContain('lowerLeague');
    expect(pick).not.toContain('lower-league');

    const rule = css.match(/\.lower-league\s*\{[^}]+\}/)?.[0] ?? '';
    expect(rule).toContain('white-space: nowrap');
    expect(rule).toContain('background: #3a2a12');
    expect(rule).toContain('color: #f0c36a');
    expect(css).toContain('.code-leg .lower-league');
  });
});
