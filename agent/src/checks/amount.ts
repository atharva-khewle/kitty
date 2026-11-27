import { formatMoney } from '../money';
import { outcome, reason, usd, type CheckContext, type CheckOutcome } from './types';

/** FX tolerance on top of the receipt total (CONTRACT §2: +2%); widened when only the static fallback table is available. */
export const FX_TOLERANCE = 0.02;
export const FX_TOLERANCE_FALLBACK = 0.1;

/** Requested USDC must not exceed the receipt total converted to USD (+ tolerance). */
export function amountVsReceiptCheck(ctx: CheckContext): CheckOutcome {
  const { fx, receipt, claim } = ctx;
  const requestedUsd = claim.amountMinor / 1_000_000;
  const reasons = [];

  if (fx.source === 'none' || fx.rate <= 0 || fx.total_usd <= 0) {
    reasons.push(
      reason(
        'FX_UNAVAILABLE',
        'warn',
        `No exchange rate available for ${receipt.currency}, so the requested ${usd(claim.amountMinor)} could not be compared to the receipt.`,
      ),
    );
    return outcome('amount_vs_receipt', 'skip', reasons);
  }

  const tol = fx.source === 'fixed-fallback' ? FX_TOLERANCE_FALLBACK : FX_TOLERANCE;
  if (fx.source === 'fixed-fallback') {
    reasons.push(
      reason(
        'FX_FALLBACK_RATE',
        'info',
        `Live FX unavailable; used a static approximate ${receipt.currency}/USD rate (${fx.rate}), tolerance widened to ${Math.round(tol * 100)}%.`,
      ),
    );
  }
  if (requestedUsd > fx.total_usd * (1 + tol) + 1e-9) {
    reasons.push(
      reason(
        'AMOUNT_EXCEEDS_RECEIPT',
        'block',
        `Requested ${usd(claim.amountMinor)} exceeds the receipt total ${formatMoney(receipt.total, receipt.currency)} (about $${fx.total_usd.toFixed(2)}) by more than ${Math.round(tol * 100)}%.`,
      ),
    );
    return outcome('amount_vs_receipt', 'fail', reasons);
  }
  return outcome('amount_vs_receipt', 'pass', reasons);
}

/** Informational: above the auto-pay limit a claim still needs human approvals on-chain. Never blocks. */
export function autoPayLimitCheck(ctx: CheckContext): CheckOutcome {
  const limit = ctx.policy.autoPayLimitMinor;
  if (ctx.claim.amountMinor <= limit) return outcome('auto_pay_limit', 'pass');
  return outcome('auto_pay_limit', 'skip', [
    reason(
      'ABOVE_AUTO_PAY_LIMIT',
      'info',
      `Requested ${usd(ctx.claim.amountMinor)} is above the auto-pay limit of ${usd(limit)}; it will wait for human approval.`,
    ),
  ]);
}

/** Round totals are a weak padding signal. Info only, never affects the decision. */
export function roundNumberCheck(ctx: CheckContext): CheckOutcome {
  const { total, currency } = ctx.receipt;
  const isRound = total >= 50 && Math.abs(total / 50 - Math.round(total / 50)) < 1e-9;
  if (!isRound) return outcome('round_number', 'pass');
  return outcome('round_number', 'pass', [
    reason('ROUND_TOTAL', 'info', `The total ${formatMoney(total, currency)} is a round number (weak signal, informational).`),
  ]);
}
