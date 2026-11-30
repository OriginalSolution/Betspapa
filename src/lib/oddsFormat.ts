/** Compact total-odds text for tight screens. Full value stays in a title/tooltip. */

const SUPERSCRIPT: Record<string, string> = {
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
  '-': '⁻',
};

function superscript(value: number): string {
  return String(value).replace(/[0-9-]/g, (char) => SUPERSCRIPT[char] || char);
}

function grouped(value: number): string {
  return value.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function scaled(value: number, unit: number, suffix: string): string {
  let amount = value / unit;
  if (amount >= 999.995) {
    if (suffix === 'M') return scaled(value, 1e9, 'B');
    if (suffix === 'B') return scaled(value, 1e12, 'T');
    return scientific(value);
  }
  return `${amount.toFixed(2)}${suffix}`;
}

function scientific(value: number): string {
  if (value <= 0) return grouped(value);
  const exp = Math.floor(Math.log10(value));
  let mantissa = Number((value / 10 ** exp).toFixed(2));
  let power = exp;
  if (mantissa >= 10) {
    mantissa = 1;
    power += 1;
  }
  return `${mantissa.toFixed(2)}×10${superscript(power)}`;
}

/** Up to 999,999.99 as 2 d.p. grouped; then 2.86M / 1.00B / 1.00T; then 7.83×10¹⁹. */
export function formatCompactOdds(value: number): string {
  if (!Number.isFinite(value)) return '';
  const abs = Math.abs(value);
  if (abs <= 999_999.99) return grouped(value);
  if (abs < 1e15) {
    if (abs < 1e9) return scaled(value, 1e6, 'M');
    if (abs < 1e12) return scaled(value, 1e9, 'B');
    return scaled(value, 1e12, 'T');
  }
  return scientific(value);
}

/** The exact 2 d.p. figure, for a tooltip. */
export function formatFullOdds(value: number): string {
  if (!Number.isFinite(value)) return '';
  return grouped(value);
}
