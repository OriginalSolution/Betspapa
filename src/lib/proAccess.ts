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

/** The Play shell mirrors the plan so a code alert can stay locked before the page opens. */
let entitlementMirror: ((row: ProEntitlement | null) => void) | null = null;

export function onEntitlementSaved(mirror: (row: ProEntitlement | null) => void) {
  entitlementMirror = mirror;
}

export function saveEntitlement(row: ProEntitlement | null) {
  const before = hasPro();
  const beforeYearly = hasYearly();
  try {
    if (!row) localStorage.removeItem(ENTITLEMENT_KEY);
    else localStorage.setItem(ENTITLEMENT_KEY, JSON.stringify(row));
  } catch {
    /* a private store must not block the board */
  }
  try {
    entitlementMirror?.(row);
  } catch {
    /* the page lock still follows the saved entitlement */
  }
  if (typeof window !== 'undefined' && (hasPro() !== before || hasYearly() !== beforeYearly)) window.dispatchEvent(new Event(PRO_CHANGED_EVENT));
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

/**
 * Yearly Play, or the owner forever grant.
 * Limits off (website, sideload, iOS) keeps Expert open. Do not compare productId to the yearly id alone.
 */
export function hasYearlyPro(now = Date.now(), limitsOn = limitsApply()): boolean {
  if (!limitsOn) return true;
  return coversYearly(loadEntitlement(), now);
}

/** Same check as hasYearlyPro. The Codes screen uses this name. */
export function hasYearly(now = Date.now(), limitsOn = limitsApply()): boolean {
  return hasYearlyPro(now, limitsOn);
}

/** The Codes tab is a Pro feature where limits apply. The owner grant counts. */
export function canOpenCodes(pro = hasPro(), limitsOn = limitsApply()): boolean {
  return !limitsOn || pro;
}

/** NerdyTips strategies, shown as Expert in the Play build. */
export function isExpertStrategy(id: string): boolean {
  return String(id || '').toLowerCase().startsWith('nerdy');
}

/** Expert is yearly Pro where limits apply. The owner grant counts as yearly. */
export function canUseExpert(yearly = hasYearlyPro(), limitsOn = limitsApply()): boolean {
  return !limitsOn || yearly;
}

export function canUseStrategy(id: string, pro = hasPro(), yearly = hasYearlyPro(), limitsOn = limitsApply()): boolean {
  if (!limitsOn) return true;
  if (isExpertStrategy(id)) return yearly;
  return pro;
}

/** Free users do not see Expert. A weekly or monthly plan still lists it, locked. */
export function canListStrategy(id: string, pro = hasPro(), limitsOn = limitsApply()): boolean {
  if (!limitsOn || !isExpertStrategy(id)) return true;
  return pro;
}

/** Any active Pro plan opens a normal code. Expert opens for yearly Pro or the owner grant. */
export function canOpenStrategy(id: string, pro = hasPro(), yearly = hasYearlyPro(), limitsOn = limitsApply()): boolean {
  return canUseStrategy(id, pro, yearly, limitsOn);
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

/** Kept for the hidden rewarded-video button. It does not open a Codes-tab booking code. */
export function saveReward(code: string, now = Date.now()) {
  try {
    localStorage.setItem(REWARD_KEY, JSON.stringify({ day: todayKey(now), code }));
  } catch {
    /* the code can still be shown this session */
  }
}

/**
 * Booking codes on the Codes tab. This is canOpenCodes.
 * Limits off (website, sideload, iOS) shows every code. Limits on requires Pro.
 * Kick-off time and a rewarded video do not open a code. Do not use isPlayStoreBuild() here.
 */
export function canSeeCode(pro = hasPro(), limitsOn = limitsApply()): boolean {
  return canOpenCodes(pro, limitsOn);
}

/** Shown in place of a booking code. The link next to it opens the existing Pro screen. */
export const CODES_LOCK_NOTE = 'Codes are part of Pro.';

/** Expert stays on the yearly plan. Weekly and monthly do not open it. */
export const EXPERT_LOCK_NOTE = 'Expert is part of the yearly plan.';

/** Card line for one share code. A locked line never contains the booking code. */
export function codesTabLine(code: string, detail: string, open = canSeeCode()): string {
  const rest = detail.trim();
  if (open) return rest ? `${code} · ${rest}` : code;
  return rest;
}

function stripCode(text: string, code: string): string {
  if (!code || code.length < 4) return text;
  const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp(`\\b${escaped}\\b`, 'g'), '');
}

/**
 * Codes-tab alert copy with the booking code removed.
 * "OLD replaced by NEW" is the other code a rebooked notice names, so that phrase goes too.
 */
export function redactBookingCode(text: string, code: string): string {
  let out = String(text || '');
  out = out.replace(/\b[A-Za-z0-9]{4,12}\s+replaced by\s+[A-Za-z0-9]{4,12}\b/g, 'a new code replaced the previous one');
  out = stripCode(out, code);
  out = out.replace(/\bOpen\s*\./g, 'A new code is in.');
  return out.replace(/[ \t]{2,}/g, ' ').replace(/\s+([.,])/g, '$1').trim();
}
