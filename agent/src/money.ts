/** Currency helpers. Receipt amounts are decimal numbers in MAJOR units (as printed). */

const ZERO_DP = new Set(['JPY', 'KRW', 'VND', 'CLP', 'ISK', 'UGX', 'XAF', 'XOF', 'PYG', 'RWF']);
const THREE_DP = new Set(['KWD', 'BHD', 'OMR', 'JOD', 'TND', 'LYD', 'IQD']);

export function currencyExponent(code: string): number {
  const c = code.toUpperCase();
  if (ZERO_DP.has(c)) return 0;
  if (THREE_DP.has(c)) return 3;
  return 2;
}

/** Round to `dp` decimals, avoiding binary-float artefacts (1.005 -> 1.01). */
export function roundTo(n: number, dp: number): number {
  const f = 10 ** dp;
  return Math.round(Number((n * f).toPrecision(15))) / f;
}

/** Major units -> integer minor units of the currency. */
export function toMinor(amount: number, currency: string): number {
  return Math.round(Number((amount * 10 ** currencyExponent(currency)).toPrecision(15)));
}

/** USDC has 6 decimals. */
export const USDC_DECIMALS = 6;
export const USDC_UNIT = 10 ** USDC_DECIMALS;

export function usdcMinorToUsd(minor: number): number {
  return minor / USDC_UNIT;
}

export function usdToUsdcMinor(usd: number): number {
  return Math.round(Number((usd * USDC_UNIT).toPrecision(15)));
}

const SYMBOLS: Record<string, string> = {
  '₹': 'INR',
  'rs': 'INR',
  'rs.': 'INR',
  '$': 'USD',
  'us$': 'USD',
  '€': 'EUR',
  '£': 'GBP',
  '¥': 'JPY',
  'د.إ': 'AED',
};

/** Best-effort currency symbol -> ISO 4217. Returns an uppercase 3-letter code or null. */
export function normalizeCurrency(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const t = raw.trim();
  const mapped = SYMBOLS[t.toLowerCase()];
  if (mapped) return mapped;
  const up = t.toUpperCase();
  return /^[A-Z]{3}$/.test(up) ? up : null;
}

/** Format an amount for human-readable summaries, e.g. "INR 441.00". */
export function formatMoney(amount: number, currency: string): string {
  return `${currency} ${amount.toFixed(currencyExponent(currency))}`;
}
