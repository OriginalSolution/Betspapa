import { describe, expect, it } from 'vitest';
import { showCodeHub } from './codeHubGate';

describe('Code Hub stays on the website', () => {
  it('shows on the public website build', () => {
    expect(showCodeHub(undefined, false)).toBe(true);
    expect(showCodeHub('', false)).toBe(true);
  });

  it('hides on Play, iOS, and any native app', () => {
    expect(showCodeHub('play', false)).toBe(false);
    expect(showCodeHub('ios', false)).toBe(false);
    expect(showCodeHub(undefined, true)).toBe(false);
    expect(showCodeHub('sideload', true)).toBe(false);
  });
});
