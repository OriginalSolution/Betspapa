import type { InboxItem } from '../types';

/**
 * In-app banners, kept calm.
 * Every alert still lands in the Alerts inbox and the badge. Only a few ever become a banner:
 * - opening or resuming the app turns everything that settled while away into ONE summary;
 * - a live burst shows its first result, then ONE summary for the rest;
 * - a banner is never shown twice.
 */
export type Digest = {
  count: number;
  won: number;
  bust: number;
  /** True for the "since you last looked" summary shown on open or resume. */
  since: boolean;
};

export type Banner = InboxItem & { digest?: Digest };

export const DIGEST_PREFIX = 'digest:';
/** Visible banners at once: 1 on a phone, 2 on the open Fold or a tablet. */
export const BANNER_MS = 4000;
export const DIGEST_MS = 6000;
/** More than this waiting at once and the rest fold into a summary. */
export const MAX_QUEUE = 2;

export function isDigest(banner: Banner): boolean {
  return Boolean(banner.digest);
}

export function maxVisible(width: number): number {
  return width >= 700 ? 2 : 1;
}

function tally(items: Array<Pick<InboxItem, 'kind'>>): Pick<Digest, 'count' | 'won' | 'bust'> {
  let won = 0;
  let bust = 0;
  for (const item of items) {
    if (item.kind === 'win') won += 1;
    else if (item.kind === 'bust') bust += 1;
  }
  return { count: items.length, won, bust };
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

export function digestText(digest: Digest): { title: string; body: string } {
  const results = digest.won + digest.bust;
  const split = results ? [digest.won ? `${digest.won} won` : '', digest.bust ? `${digest.bust} bust` : ''].filter(Boolean).join(' · ') : '';
  if (digest.since) {
    const title = results === digest.count ? `${plural(digest.count, 'result', 'results')} since you last looked` : `${plural(digest.count, 'update', 'updates')} since you last looked`;
    return { title, body: [split, 'Tap to open Alerts'].filter(Boolean).join(' · ') };
  }
  const title = results === digest.count ? `+${plural(digest.count, 'more result', 'more results')}` : `+${plural(digest.count, 'more update', 'more updates')}`;
  return { title, body: [split, 'Tap to open Alerts'].filter(Boolean).join(' · ') };
}

export function makeDigest(items: Array<Pick<InboxItem, 'kind'>>, since: boolean, now: number, merge?: Digest): Banner {
  const base = tally(items);
  const digest: Digest = {
    count: base.count + (merge?.count ?? 0),
    won: base.won + (merge?.won ?? 0),
    bust: base.bust + (merge?.bust ?? 0),
    since,
  };
  const text = digestText(digest);
  return {
    id: `${DIGEST_PREFIX}${since ? 'since' : 'more'}`,
    matchId: '',
    kind: 'ft',
    title: text.title,
    body: text.body,
    createdAt: now,
    read: true,
    digest,
  };
}

function flatten(banner: Banner): Array<Pick<InboxItem, 'kind'>> {
  return [banner];
}

/**
 * The next banner queue after `fresh` alerts arrive.
 * `catchUp` is true on open and resume, until the first board after it has been read.
 */
export function planBanners(current: Banner[], fresh: InboxItem[], opts: { catchUp: boolean; now: number }): Banner[] {
  if (!fresh.length) return current;
  const shown = new Set(current.map((banner) => banner.id));
  const items = fresh.filter((item) => !shown.has(item.id));
  if (!items.length) return current;
  const oldSince = current.find((banner) => banner.digest?.since);
  const oldMore = current.find((banner) => banner.digest && !banner.digest.since);
  const live = current.filter((banner) => !banner.digest);

  if (opts.catchUp) {
    // Open or resume: one small summary, and any older banners fold into it.
    const folded = [...live.flatMap(flatten)];
    const merge = oldSince?.digest ?? oldMore?.digest;
    return [makeDigest([...folded, ...items], true, opts.now, merge)];
  }

  const queue = [...live, ...items];
  if (!oldMore && !oldSince && queue.length <= MAX_QUEUE) return queue;
  const head = queue[0];
  const rest = queue.slice(1);
  const merge = oldMore?.digest;
  const out: Banner[] = oldSince ? [oldSince] : [];
  if (head) out.push(head);
  if (rest.length || merge) out.push(makeDigest(rest, false, opts.now, merge));
  return out;
}

export type CatchUp = { pending: boolean; since: number; until: number };

export const PENDING_MAX_MS = 45_000;
export const SETTLE_MS = 4_000;

export function isCatchUp(state: CatchUp, now: number): boolean {
  if (state.pending && now - state.since < PENDING_MAX_MS) return true;
  return now < state.until;
}

/** The app opened or came back: the next board is catch-up. */
export function startCatchUp(now: number): CatchUp {
  return { pending: true, since: now, until: 0 };
}

/** A board arrived. The alerts it produces are still catch-up, then a short settle window. */
export function boardArrived(state: CatchUp, now: number): CatchUp {
  if (!state.pending) return state;
  return { pending: false, since: state.since, until: now + SETTLE_MS };
}

export type Intake = { inbox: InboxItem[]; toasts: Banner[]; fresh: InboxItem[] };

/**
 * One door for every in-app alert: push, the watcher, trends and slips all come through here.
 * An id that is in the inbox, already alerted on this phone, or deleted is dropped, so it never shows twice.
 * Everything new goes to the inbox. Only a few become banners.
 */
export function intakeNotices(
  state: { inbox: InboxItem[]; toasts: Banner[]; catchUp: CatchUp },
  items: InboxItem[],
  seen: { alerted: Set<string>; deleted: Set<string> },
  now: number,
  inboxCap = 120,
): Intake {
  const known = new Set(state.inbox.map((item) => item.id));
  const picked = new Set<string>();
  const fresh = items.filter((item) => {
    if (known.has(item.id) || seen.alerted.has(item.id) || seen.deleted.has(item.id) || picked.has(item.id)) return false;
    picked.add(item.id);
    return true;
  });
  if (!fresh.length) return { inbox: state.inbox, toasts: state.toasts, fresh };
  return {
    inbox: [...fresh, ...state.inbox].slice(0, inboxCap),
    toasts: planBanners(state.toasts, fresh, { catchUp: isCatchUp(state.catchUp, now), now }),
    fresh,
  };
}
