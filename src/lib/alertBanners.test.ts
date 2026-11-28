import { describe, expect, it } from 'vitest';
import { BANNER_MS, boardArrived, intakeNotices, isCatchUp, makeDigest, maxVisible, startCatchUp, type Banner, type CatchUp } from './alertBanners';
import type { InboxItem } from '../types';

function result(n: number, kind: 'win' | 'bust' = 'win'): InboxItem {
  return { id: `settle:sr:match:${n}:over15:${kind === 'win' ? 'won' : 'bust'}`, matchId: `sr:match:${n}`, kind, title: `${kind === 'win' ? 'Won' : 'Bust'} · Over 1.5 goals`, body: `Home ${n} vs Away ${n}`, createdAt: 1, read: false };
}

/** A phone: the inbox and the alerted ids live on past a restart. The banners and catch-up do not. */
function phone() {
  const alerted = new Set<string>();
  const deleted = new Set<string>();
  let inbox: InboxItem[] = [];
  let toasts: Banner[] = [];
  let catchUp: CatchUp = startCatchUp(0);
  return {
    open(now: number) {
      toasts = [];
      catchUp = startCatchUp(now);
    },
    board(now: number) {
      catchUp = boardArrived(catchUp, now);
    },
    push(items: InboxItem[], now: number) {
      const out = intakeNotices({ inbox, toasts, catchUp }, items, { alerted, deleted }, now);
      inbox = out.inbox;
      toasts = out.toasts;
      for (const item of inbox) alerted.add(item.id);
    },
    get inbox() {
      return inbox;
    },
    get toasts() {
      return toasts;
    },
  };
}

describe('alert banners', () => {
  it('opening with 10 old results gives 1 summary and 0 banners', () => {
    const p = phone();
    p.open(1000);
    p.board(1500);
    p.push([...Array(7).keys()].map((n) => result(n)).concat([7, 8, 9].map((n) => result(n, 'bust'))), 2000);
    expect(p.toasts).toHaveLength(1);
    expect(p.toasts[0].digest).toMatchObject({ count: 10, won: 7, bust: 3, since: true });
    expect(p.toasts[0].title).toBe('10 results since you last looked');
    expect(p.toasts[0].body).toContain('7 won · 3 bust');
    expect(p.toasts.filter((toast) => !toast.digest)).toHaveLength(0);
    expect(p.inbox).toHaveLength(10);
  });

  it('results that arrive in two catch-up pushes still make one summary', () => {
    const p = phone();
    p.open(0);
    p.push([result(1), result(2)], 100);
    p.push([result(3, 'bust')], 200);
    expect(p.toasts).toHaveLength(1);
    expect(p.toasts[0].digest).toMatchObject({ count: 3, won: 2, bust: 1 });
  });

  it('reopening shows nothing again', () => {
    const p = phone();
    const old = [...Array(10).keys()].map((n) => result(n));
    p.open(0);
    p.push(old, 10);
    expect(p.toasts).toHaveLength(1);
    p.open(60_000);
    p.board(60_500);
    p.push(old, 61_000);
    expect(p.toasts).toHaveLength(0);
    expect(p.inbox).toHaveLength(10);
  });

  it('reopening after the inbox was cleared still shows nothing for results already alerted', () => {
    const p = phone();
    const old = [result(1), result(2), result(3)];
    p.open(0);
    p.push(old, 10);
    // the inbox may be cleared or trimmed, the alerted ids stay
    const again = phone();
    again.open(0);
    again.push(old, 20);
    expect(again.toasts).toHaveLength(1);
    p.open(90_000);
    p.board(90_100);
    p.push(old, 95_000);
    expect(p.toasts).toHaveLength(0);
  });

  it('a live burst of 5 gives 1 visible banner and one summary behind it', () => {
    const p = phone();
    p.open(0);
    p.board(100);
    p.push([result(1)], 10_000); // live and quiet: settled, then a settle window passed
    expect(p.toasts).toHaveLength(1);
    const q = phone();
    q.open(0);
    q.board(100);
    q.push([1, 2, 3, 4, 5].map((n) => result(n)), 20_000);
    expect(q.toasts).toHaveLength(2);
    expect(q.toasts[0].digest).toBeUndefined();
    expect(q.toasts[1].digest).toMatchObject({ count: 4, since: false });
    expect(q.toasts[1].title).toBe('+4 more results');
    expect(q.inbox).toHaveLength(5);
    expect(q.toasts.slice(0, maxVisible(393)).filter((toast) => !toast.digest)).toHaveLength(1);
  });

  it('later results in the same burst fold into the same summary', () => {
    const p = phone();
    p.open(0);
    p.board(0);
    p.push([1, 2, 3].map((n) => result(n)), 20_000);
    p.push([result(4, 'bust'), result(5)], 21_000);
    expect(p.toasts).toHaveLength(2);
    expect(p.toasts[1].digest).toMatchObject({ count: 4, won: 3, bust: 1 });
  });

  it('one or two live results queue one after another, never as a pile', () => {
    const p = phone();
    p.open(0);
    p.board(0);
    p.push([result(1)], 20_000);
    p.push([result(2)], 22_000);
    expect(p.toasts.map((toast) => toast.digest)).toEqual([undefined, undefined]);
    expect(p.toasts.slice(0, maxVisible(393))).toHaveLength(1);
    expect(p.toasts.slice(0, maxVisible(900))).toHaveLength(2);
  });

  it('the same id is never shown twice in one run', () => {
    const p = phone();
    p.open(0);
    p.board(0);
    p.push([result(1)], 20_000);
    p.push([result(1)], 21_000);
    expect(p.toasts).toHaveLength(1);
    expect(p.inbox).toHaveLength(1);
  });

  it('catch-up lasts until the first board is read, then a short settle window', () => {
    const state = startCatchUp(1000);
    expect(isCatchUp(state, 30_000)).toBe(true);
    const arrived = boardArrived(state, 31_000);
    expect(isCatchUp(arrived, 32_000)).toBe(true);
    expect(isCatchUp(arrived, 40_000)).toBe(false);
    expect(isCatchUp(state, 60_000)).toBe(false);
  });

  it('summary wording and sizes', () => {
    expect(makeDigest([{ kind: 'goal' }, { kind: 'win' }], true, 0).title).toBe('2 updates since you last looked');
    expect(makeDigest([{ kind: 'win' }], true, 0).title).toBe('1 result since you last looked');
    expect(maxVisible(360)).toBe(1);
    expect(maxVisible(1024)).toBe(2);
    expect(BANNER_MS).toBe(4000);
  });
});
