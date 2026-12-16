import { proUiOn } from './proFlag';
import type { CodeTier } from './pickCodes';

export const PRO_PRODUCTS = [
  { id: 'betspapa_pro_weekly', fallback: 'GHS 20', period: 'week' },
  { id: 'betspapa_pro_monthly', fallback: 'GHS 59', period: 'month' },
  { id: 'betspapa_pro_yearly', fallback: 'GHS 449', period: 'year' },
] as const;

/**
 * Owner forever grant. Not sold on Play and not charged.
 * Codes locks use canOpenCodes or hasPro. The yearly-only Expert lock uses
 * hasYearlyPro, canUseExpert or canUseStrategy. This grant counts as yearly.
 * Do not decide Expert by comparing productId to betspapa_pro_yearly alone.
 */
export const OWNER_PRODUCT_ID = 'betspapa_pro_owner' as const;
export const OWNER_TOKEN = 'owner';
/** 1 Jan 9999 UTC. Far enough that the grant does not expire on a phone clock. */
export const OWNER_EXPIRY_MS = Date.UTC(9999, 0, 1);

export type ProProductId = (typeof PRO_PRODUCTS)[number]['id'] | typeof OWNER_PRODUCT_ID;

/** Free follows, teams and matches together. Pro is not capped. */
export const FREE_FOLLOW_LIMIT = 5;

/** A code whose first kick-off is further away than this is an early code. */
export const EARLY_CODE_MS = 6 * 60 * 60 * 1000;

const ENTITLEMENT_KEY = 'betspapa.pro.v1';
const REWARD_KEY = 'betspapa.proCode.v1';
/** How often a Play build re-checks a paid plan. An owner grant is never re-checked. */
export const PLAY_REFRESH_MS = 15 * 60 * 1000;
/** A paid plan ending further out than this is left alone until the next check. */
export const PLAY_RENEW_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;
const FIFTY_YEARS_MS = 50 * 365.25 * 24 * 60 * 60 * 1000;

export type ProEntitlement = { productId: ProProductId; expiryMs: number; token: string; email?: string };

function knownProduct(id: string): id is ProProductId {
  return id === OWNER_PRODUCT_ID || PRO_PRODUCTS.some((item) => item.id === id);
}

/**
 * Free-tier locks apply only where Pro can be bought.
 * The iOS store build cannot sell Pro until StoreKit exists, so Codes, Expert,
 * early codes, pick tiers and the follow cap stay open there.
 * Do not replace this with isPlayStoreBuild(): that is true for the iOS build as well as Play.
 */
export function limitsApply(storeBuild: string | undefined = import.meta.env.VITE_STORE_BUILD): boolean {
  if (storeBuild === 'ios') return false;
  return proUiOn(storeBuild === 'play');
}

export function loadEntitlement(): ProEntitlement | null {
  try {
    const raw = JSON.parse(localStorage.getItem(ENTITLEMENT_KEY) || 'null') as ProEntitlement | null;
    if (!raw || typeof raw.expiryMs !== 'number' || typeof raw.productId !== 'string' || typeof raw.token !== 'string') return null;
    if (!knownProduct(raw.productId)) return null;
    return raw;
  } catch {
    return null;
  }
}

/** Fired when the saved Pro state changes, so screens that kept their old lock can redraw. */
export const PRO_CHANGED_EVENT = 'betspapa:pro-changed';

export function saveEntitlement(row: ProEntitlement | null) {
  const before = hasPro();
  try {
    if (!row) localStorage.removeItem(ENTITLEMENT_KEY);
    else localStorage.setItem(ENTITLEMENT_KEY, JSON.stringify(row));
  } catch {
    /* a private store must not block the board */
  }
  if (typeof window !== 'undefined' && hasPro() !== before) window.dispatchEvent(new Event(PRO_CHANGED_EVENT));
}

export function isEntitled(row: ProEntitlement | null, now = Date.now()): boolean {
  return Boolean(row && row.expiryMs > now);
}

export function isOwnerGrant(row: ProEntitlement | null, now = Date.now()): boolean {
  return Boolean(row && row.productId === OWNER_PRODUCT_ID && row.token === OWNER_TOKEN && isEntitled(row, now));
}

/** Yearly Play, or the owner forever grant. Expert locks must use this. */
export function coversYearly(row: ProEntitlement | null, now = Date.now()): boolean {
  if (!row || !isEntitled(row, now)) return false;
  return row.productId === 'betspapa_pro_yearly' || row.productId === OWNER_PRODUCT_ID;
}

/** Flag off keeps today's access. Flag on requires a verified Play subscription or the owner grant. */
export function hasPro(now = Date.now()): boolean {
  if (!limitsApply()) return true;
  return isEntitled(loadEntitlement(), now);
}

export function hasYearlyPro(now = Date.now()): boolean {
  if (!limitsApply()) return true;
  return coversYearly(loadEntitlement(), now);
}

/** The Codes tab is a Pro feature in the Play build. The owner grant counts. */
export function canOpenCodes(pro = hasPro(), limitsOn = limitsApply()): boolean {
  return !limitsOn || pro;
}

/** NerdyTips strategies, shown as Expert in the Play build. */
export function isExpertStrategy(id: string): boolean {
  return String(id || '').toLowerCase().startsWith('nerdy');
}

/** Expert is yearly Pro in the Play build. The owner grant counts as yearly. */
export function canUseExpert(yearly = hasYearlyPro(), limitsOn = limitsApply()): boolean {
  return !limitsOn || yearly;
}

export function canUseStrategy(id: string, pro = hasPro(), yearly = hasYearlyPro(), limitsOn = limitsApply()): boolean {
  if (!limitsOn) return true;
  if (isExpertStrategy(id)) return yearly;
  return pro;
}

/** False for an owner grant, so Play restore cannot replace forever Pro. */
export function shouldAskPlay(saved: ProEntitlement | null, now = Date.now(), lastAsk = 0, force = false): boolean {
  if (isOwnerGrant(saved, now)) return false;
  if (!force && now - lastAsk < PLAY_REFRESH_MS) return false;
  if (!force && saved && isEntitled(saved, now) && saved.expiryMs - now > PLAY_RENEW_WINDOW_MS) return false;
  return true;
}

export type OwnerRedeemFailure = 'rejected' | 'unavailable' | 'slow' | 'unreachable';

export function ownerRedeemFailure(status: number): OwnerRedeemFailure {
  if (status === 401 || status === 403) return 'rejected';
  if (status === 404 || status === 405) return 'unavailable';
  if (status === 429) return 'slow';
  return 'unreachable';
}

/** A server grant becomes the saved row. The code itself is never stored. */
export function ownerEntitlementFrom(body: unknown, now = Date.now()): ProEntitlement | null {
  if (!body || typeof body !== 'object') return null;
  const row = body as { entitled?: unknown; productId?: unknown; expiryMs?: unknown; email?: unknown; yearly?: unknown; forever?: unknown };
  if (row.entitled !== true || row.productId !== OWNER_PRODUCT_ID || row.yearly !== true || row.forever !== true) return null;
  if (typeof row.expiryMs !== 'number' || !Number.isFinite(row.expiryMs) || row.expiryMs - now < FIFTY_YEARS_MS) return null;
  const email = typeof row.email === 'string' ? row.email.trim().toLowerCase() : '';
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return {
    productId: OWNER_PRODUCT_ID,
    expiryMs: row.expiryMs,
    token: OWNER_TOKEN,
    ...(email ? { email } : {}),
  };
}

export function canSeeTier(tier: CodeTier, pro = hasPro(), limitsOn = limitsApply()): boolean {
  if (!limitsOn || pro) return true;
  return tier === '80';
}

export function canAddFollow(count: number, pro = hasPro(), limitsOn = limitsApply()): boolean {
  if (!limitsOn || pro) return true;
  return count < FREE_FOLLOW_LIMIT;
}

export function canUseSavedFilters(pro = hasPro(), limitsOn = limitsApply()): boolean {
  return !limitsOn || pro;
}

export function canUseLineupAlerts(pro = hasPro(), limitsOn = limitsApply()): boolean {
  return !limitsOn || pro;
}

export function isEarlyCode(firstKick: string | null | undefined, now = Date.now()): boolean {
  const kick = Date.parse(firstKick || '');
  if (!Number.isFinite(kick)) return false;
  return kick - now > EARLY_CODE_MS;
}

type Reward = { day: string; code: string };

function todayKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function loadReward(now = Date.now()): Reward | null {
  try {
    const raw = JSON.parse(localStorage.getItem(REWARD_KEY) || 'null') as Reward | null;
    if (!raw || raw.day !== todayKey(now) || typeof raw.code !== 'string' || !raw.code) return null;
    return raw;
  } catch {
    return null;
  }
}

export function saveReward(code: string, now = Date.now()) {
  try {
    localStorage.setItem(REWARD_KEY, JSON.stringify({ day: todayKey(now), code }));
  } catch {
    /* the code can still be shown this session */
  }
}

export function canSeeCode(
  code: string,
  firstKick: string | null | undefined,
  pro = hasPro(),
  now = Date.now(),
  limitsOn = limitsApply(),
  rewardedCode = loadReward(now)?.code || '',
): boolean {
  if (!limitsOn || pro) return true;
  if (!isEarlyCode(firstKick, now)) return true;
  return rewardedCode === code;
}
