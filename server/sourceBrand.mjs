/**
 * Customer-facing copy never names the third-party tip source.
 * Internal strategy ids (`nerdytips`, `nerdym-*`, …) stay unchanged.
 */
const KEEP_AS_IS = new Set(['link', 'footballLink', 'code', 'footballCode', 'id', 'strategy', 'slipId']);

export function withoutSourceBrand(text) {
  return String(text ?? '')
    .replace(/\bNerdyTips\s+50\b/g, 'Expert 50')
    .replace(/\bNerdyTips\s+Ladder\b/g, 'Expert Ladder')
    .replace(/\bNerdyTips\s+Treble\b/g, 'Expert Treble')
    .replace(/\bNerdyTips\s+(Ascending|Descending|Confidence|Combos)\b/g, 'Expert $1')
    .replace(/\bNerdyTips\s+Best\b/g, 'Expert Best')
    .replace(/\bNerdyTips\s+·\s+/g, 'Expert · ')
    .replace(/\bNerdyTips[’']\s*/g, 'the experts’ ')
    .replace(/\bNerdyTips\b/gi, 'expert');
}

/** Deep copy of a public payload with the source brand rewritten. Ids, codes and links stay. */
export function rebrandPublicPayload(value) {
  const walk = (node, key = '') => {
    if (typeof node === 'string') return KEEP_AS_IS.has(key) ? node : withoutSourceBrand(node);
    if (Array.isArray(node)) return node.map((item) => walk(item, key));
    if (node && typeof node === 'object') {
      return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, walk(v, k)]));
    }
    return node;
  };
  return walk(value);
}
