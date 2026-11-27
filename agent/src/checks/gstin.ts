import { outcome, reason, type CheckContext, type CheckOutcome } from './types';

const CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const GSTIN_FORMAT = /^(\d{2})[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/**
 * GST state / UT codes: 01-38 plus 97 (other territory) and 99 (centre jurisdiction).
 */
export function isValidStateCode(code: string): boolean {
  const n = Number(code);
  return (n >= 1 && n <= 38) || n === 97 || n === 99;
}

/**
 * Official GSTIN check character: Luhn mod-36 over the first 14 characters.
 * value = index in 0-9A-Z; factor alternates 1,2,1,2... from the left;
 * digit = floor(product / 36) + product % 36; check = (36 - sum % 36) % 36.
 */
export function gstinCheckChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < first14.length; i++) {
    const value = CHARSET.indexOf(first14[i] as string);
    if (value < 0) throw new Error('invalid GSTIN character');
    const product = value * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return CHARSET[(36 - (sum % 36)) % 36] as string;
}

export type GstinProblem = 'format' | 'state' | 'checksum';

/** Validate format, state code and check character. */
export function validateGstin(input: string): { valid: true } | { valid: false; problem: GstinProblem } {
  const g = input.replace(/\s+/g, '').toUpperCase();
  const m = GSTIN_FORMAT.exec(g);
  if (!m) return { valid: false, problem: 'format' };
  if (!isValidStateCode(m[1] as string)) return { valid: false, problem: 'state' };
  if (gstinCheckChar(g.slice(0, 14)) !== g[14]) return { valid: false, problem: 'checksum' };
  return { valid: true };
}

/**
 * Format + checksum only. This does NOT prove the GSTIN is active or belongs to
 * the vendor (that needs the GST portal / a GSP API).
 */
export function gstinCheck(ctx: CheckContext): CheckOutcome {
  const { gstin, currency, tax, vendor } = ctx.receipt;
  if (!gstin) {
    const indian = currency === 'INR' && (ctx.policy.homeCurrency ?? 'INR') === 'INR';
    if (indian && tax > 0) {
      return outcome('gstin', 'skip', [
        reason('GSTIN_MISSING', 'info', `${vendor || 'The vendor'} charged GST but no GSTIN is printed (small unregistered sellers often omit it).`),
      ]);
    }
    return outcome('gstin', 'skip');
  }
  const result = validateGstin(gstin);
  if (result.valid) return outcome('gstin', 'pass');
  if (result.problem === 'checksum') {
    return outcome('gstin', 'fail', [
      reason('GSTIN_CHECKSUM_FAIL', 'warn', `GSTIN ${gstin} has the right shape but fails the official check-character test (mistyped or fabricated).`),
    ]);
  }
  return outcome('gstin', 'fail', [
    reason(
      'GSTIN_INVALID_FORMAT',
      'warn',
      result.problem === 'state' ? `GSTIN ${gstin} starts with an unknown state code.` : `GSTIN ${gstin} is not a valid 15-character GSTIN.`,
    ),
  ]);
}
