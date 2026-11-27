import { currencyExponent, formatMoney, roundTo } from '../money';
import { outcome, reason, type CheckContext, type CheckOutcome } from './types';

/**
 * Tolerance for "line items + tax = total": at least 2 minor units, up to 0.5% of
 * the total, but never more than 1 major unit (covers rupee round-offs).
 */
export function arithmeticTolerance(total: number, currency: string): number {
  const dp = currencyExponent(currency);
  const minTol = 2 * 10 ** -dp;
  return Math.max(minTol, Math.min(0.005 * Math.abs(total), Math.max(1, minTol)));
}

/**
 * sum(line items) + tax ~= total. Also accepts tax-inclusive pricing
 * (sum(line items) ~= total) because many receipts print prices with tax in.
 * Never trusts the model's own arithmetic: the numbers are recomputed here.
 */
export function arithmeticCheck(ctx: CheckContext): CheckOutcome {
  const { line_items, tax, total, currency } = ctx.receipt;
  if (line_items.length === 0) {
    return outcome('arithmetic', 'skip', [
      reason('NO_LINE_ITEMS', 'info', 'No line items were readable, so the total could not be cross-checked.'),
    ]);
  }
  const dp = currencyExponent(currency);
  const sum = roundTo(
    line_items.reduce((s, li) => s + li.amount, 0),
    dp + 2,
  );
  const tol = arithmeticTolerance(total, currency);
  const diffExclusive = Math.abs(sum + tax - total);
  const diffInclusive = Math.abs(sum - total);
  const diff = Math.min(diffExclusive, diffInclusive);
  if (diff <= tol + 1e-9) return outcome('arithmetic', 'pass');

  const rel = total !== 0 ? diff / Math.abs(total) : 1;
  const detail =
    `Line items ${formatMoney(sum, currency)} + tax ${formatMoney(tax, currency)} = ${formatMoney(roundTo(sum + tax, dp), currency)}, ` +
    `but the receipt total is ${formatMoney(total, currency)} (off by ${formatMoney(roundTo(diffExclusive, dp), currency)}).`;
  return outcome('arithmetic', 'fail', [reason('ARITHMETIC_MISMATCH', rel > 0.1 ? 'block' : 'warn', detail)]);
}
