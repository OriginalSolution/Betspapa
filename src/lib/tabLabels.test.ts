import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const chrome = readFileSync(new URL('../components/Chrome.tsx', import.meta.url), 'utf8');
const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
const pages = readFileSync(new URL('../../.github/workflows/pages.yml', import.meta.url), 'utf8');
const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');

describe('Strategies tab label', () => {
  it('names the Codes navigation tab Strategies in the side menu and the bottom bar', () => {
    expect(chrome).toContain("{ to: '/codes', label: 'Strategies', icon: <IconCodes />, end: false }");
    expect(chrome).not.toContain("{ to: '/codes', label: 'Codes'");
    expect(chrome).toContain("'Back to Strategies'");
    expect(chrome).not.toContain("'Back to Codes'");
  });

  it('uses Strategies as the /codes screen title and keeps /codes plus a /strategies alias', () => {
    expect(app).toContain("'/codes': 'Strategies'");
    expect(app).toContain("'/strategies': 'Strategies'");
    expect(app).toContain('<Route path="/codes" element={<CodesPage />} />');
    expect(app).toContain('<Route path="/codes/:strategy" element={<CodesPage />} />');
    expect(app).toContain('<Route path="/strategies" element={<StrategiesAlias />} />');
    expect(app).toContain('<Route path="/strategies/:strategy" element={<StrategiesAlias />} />');
    expect(app).toContain("open.route === 'codes' || open.route === 'strategies'");
  });

  it('keeps the GitHub Pages deep-link folder for /codes and adds /strategies', () => {
    expect(pages).toMatch(/\bcodes\b/);
    expect(pages).toMatch(/\bstrategies\b/);
  });

  it('keeps tab labels on one line so Strategies does not wrap or clip', () => {
    expect(css).toMatch(/\.tab-name[\s\S]*white-space:\s*nowrap/);
    expect(css).toContain('.tab-name');
  });
});
