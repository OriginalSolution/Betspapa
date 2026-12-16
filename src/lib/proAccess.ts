import { proUiOn } from './proFlag';
import type { CodeTier } from './pickCodes';

export const PRO_PRODUCTS = [
  { id: 'betspapa_pro_weekly', fallback: 'GHS 15', period: 'week' },
  { id: 'betspapa_pro_monthly', fallback: 'GHS 45', period: 'month' },
  { id: 'betspapa_pro_yearly', fallback: 'GHS 399', period: 'year' },
] as const;

export type ProProductId = (typeof PRO_PRODUCTS)[number]['id'];

/** Free follows, teams and matches together. Pro is not capped. */
export const FREE_FOLLOW_LIMIT = 5;

/** A code whose first kick-off is further away than this is an early code. */
export const EARLY_CODE_MS = 6 * 60 * 60 * 1000;

const ENTITLEMENT_KEY = 'betspapa.pro.v1';
const REWARD_KEY = 'betspapa.proCode.v1';

export type ProEntitlement = { productId: ProProductId; expiryMs: number; token: string };

export function limitsApply(): boolean {
  return proUiOn();
}

export function loadEntitlement(): ProEntitlement | null {
  try {
    const raw = JSON.parse(localStorage.getItem(ENTITLEMENT_KEY) || 'null') as ProEntitlement | null;
    if (!raw || typeof raw.expiryMs !== 'number' || typeof raw.productId !== 'string' || typeof raw.token !== 'string') return null;
    if (!PRO_PRODUCTS.some((item) => item.id === raw.productId)) return null;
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

/** Flag off keeps today's access. Flag on requires a verified Play subscription. */
export function hasPro(now = Date.now()): boolean {
  if (!limitsApply()) return true;
  return isEntitled(loadEntitlement(), now);
}

/** The saved plan, when it is still active. Weekly, monthly and yearly are different products. */
export function activeProduct(now = Date.now()): ProProductId | null {
  const row = loadEntitlement();
  if (!isEntitled(row, now) || !row) return null;
  return row.productId;
}

/**
 * Expert (Play) / NerdyTips (website and sideload) opens only on the yearly plan.
 * Limits off means this build cannot sell Pro, so the strategies stay open.
 */
export function hasYearly(now = Date.now(), limitsOn = limitsApply()): boolean {
  if (!limitsOn) return true;
  return activeProduct(now) === 'betspapa_pro_yearly';
}

/** Strategy ids whose Play name is Expert and whose other-build name is NerdyTips. */
export function isExpertStrategy(id: string): boolean {
  return id.startsWith('nerdy');
}

/** Free Play users do not see Expert. A weekly or monthly plan still lists it, locked. */
export function canListStrategy(id: string, pro = hasPro(), limitsOn = limitsApply()): boolean {
  if (!limitsOn || !isExpertStrategy(id)) return true;
  return pro;
}

/** Any active Pro plan opens a normal code. Expert opens only on the yearly plan. */
export function canOpenStrategy(id: string, pro = hasPro(), yearly = hasYearly(), limitsOn = limitsApply()): boolean {
  if (!limitsOn) return true;
  if (isExpertStrategy(id)) return yearly;
  return pro;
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
 * Booking codes on the Codes tab.
 * Limits off (website, sideload APK, iOS) shows every code: those builds cannot sell or restore Pro.
 * Limits on (Play) requires an active subscription. Kick-off time and a rewarded video do not open a code.
 */
export function canSeeCode(pro = hasPro(), limitsOn = limitsApply()): boolean {
  return !limitsOn || pro;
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
