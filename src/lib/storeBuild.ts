/**
 * Store-safe copy: the Play AAB sets VITE_STORE_BUILD=play and the App Store build sets ios.
 * Both hide bookmaker names and logos, and both strip bookmaker links from share text.
 * Play shows Load and opens the bookmaker. The App Store build stays copy-only.
 * The website and the sideload APK do not set the flag.
 */
export function isPlayStoreBuild(value: string | undefined = import.meta.env.VITE_STORE_BUILD): boolean {
  return value === 'play' || value === 'ios';
}

/** The App Store (iOS) build. Extra iOS-only review gates key off this (HANDOFF §3a). */
export function isIosStoreBuild(value: string | undefined = import.meta.env.VITE_STORE_BUILD): boolean {
  return value === 'ios';
}

/** Load sits beside Copy on the website, the sideload APK and Play. The App Store build hides it. */
export function showsCodeLoad(value: string | undefined = import.meta.env.VITE_STORE_BUILD): boolean {
  return !isIosStoreBuild(value);
}

const BOOKMAKER_URL = /https?:\/\/(?:www\.)?(?:sportybet\.com|football\.com|msport\.com|betika\.com|betpawa\.com(?:\.gh)?)(?:\/[^\s]*)?/gi;

/** Play share text keeps the code and drops any bookmaker link. */
export function withoutBookmakerUrls(text: string): string {
  return text.replace(BOOKMAKER_URL, '').replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

const BOOKMAKER_NAME = /\b(?:sportybet|football\.com|msport|betika|betpawa|betway)(?:\s+ghana)?\b/gi;

/** Play copy shows the NerdyTips 50 strategy as "Expert 50" and never names the tip source. */
export function withoutSourceBrand(text: string): string {
  return text
    .replace(/\bNerdyTips\s+50\b/g, 'Expert 50')
    .replace(/\bNerdyTips\s+Ladder\b/g, 'Expert Ladder')
    .replace(/\bNerdyTips\s+Treble\b/g, 'Expert Treble')
    .replace(/\bNerdyTips\s+(Ascending|Descending|Confidence|Combos)\b/g, 'Expert $1')
    .replace(/\bNerdyTips\s+Best\b/g, 'Expert Best')
    .replace(/\bNerdyTips\s+·\s+/g, 'Expert · ')
    .replace(/\bNerdyTips[’']\s*/g, 'the experts’ ')
    .replace(/\bNerdyTips\b/gi, 'expert');
}

/** Play copy never names a bookmaker. Server rules and notes that do are reworded for the Play build. */
export function withoutBookmakerNames(text: string): string {
  return withoutSourceBrand(text)
    .replace(/\b(?:sportybet|football\.com|msport|betika|betpawa|betway)(?:\s+ghana)?(?:\s*(?:,|and|or|&)\s*(?:sportybet|football\.com|msport|betika|betpawa|betway)(?:\s+ghana)?)+/gi, 'the bookmaker')
    .replace(BOOKMAKER_NAME, 'the bookmaker')
    .replace(/\bthe bookmaker(?:\s+only)?\s+only\b/gi, 'the bookmaker only');
}

const KEEP_AS_IS = new Set(['link', 'footballLink', 'code', 'footballCode', 'id', 'strategy']);

/** Deep copy of a server payload with bookmaker names removed from every display string. Links and codes are untouched. */
export function neutralizePayload<T>(value: T): T {
  const walk = (node: unknown, key = ''): unknown => {
    if (typeof node === 'string') return KEEP_AS_IS.has(key) ? node : withoutBookmakerNames(node);
    if (Array.isArray(node)) return node.map((item) => walk(item, key));
    if (node && typeof node === 'object') {
      return Object.fromEntries(Object.entries(node as Record<string, unknown>).map(([k, v]) => [k, walk(v, k)]));
    }
    return node;
  };
  return walk(value) as T;
}
