/**
 * History-aware anomaly signals. Deterministic, explainable, and INFO-level only:
 * a single signal never flags an otherwise clean claim (decide() flags on warn/block
 * only); each adds a small weight to risk_score (see REASON_WEIGHTS in ../policy.ts)
 * and combines with the other reasons. They exist to put a number in front of the
 * human approver ("3.4x the usual Food claim"), never to decide on their own.
 *
 * Inputs come from `CheckContext.history` (the club's PAID claims, the vendors the
 * club has ever claimed from, and the member's recent claim count). All of it is
 * optional: with no history, too few samples, or a missing field the signal stays
 * silent. A brand-new club therefore never gets a false alarm.
 *
 * | code                    | fires when                                                          | weight |
 * |-------------------------|---------------------------------------------------------------------|--------|
 * | AMOUNT_OUTLIER          | >= 5 paid claims in the category AND robust z >= 3.5                 |   12   |
 * |                         | AND amount >= 2x the category median                                |        |
 * | NEW_VENDOR_HIGH_AMOUNT  | vendor never seen in this club AND >= 5 paid claims in the category  |    8   |
 * |                         | AND amount > the category's 75th percentile                         |        |
 * | CLAIM_BURST             | the member already filed >= 4 claims in the last 24 h in this club   |    6   |
 * |                         | (this one is the 5th or later, i.e. more than BURST_MAX = 4)        |        |
 *
 * Amounts are compared in USD: the requested payout (USDC, 1:1 with USD), which is the
 * same unit the history stores, so FX'd receipts (INR, EUR ...) are already converted.
 * Robust z-score = (amount - median) / (1.4826 * MAD); MAD is floored at 10% of the
 * median so a history of identical amounts does not make every different amount infinite.
 */
import { normalizeAlnum } from '../hashing';
import { safeText } from '../text';
import type { ClaimHistory, Reason } from '../types';
import { outcome, reason, type CheckContext, type CheckOutcome } from './types';

export const MIN_SAMPLES = 5;
export const OUTLIER_Z = 3.5;
export const OUTLIER_MIN_RATIO = 2;
export const MAD_SCALE = 1.4826;
export const MAD_FLOOR_RATIO = 0.1;
export const NEW_VENDOR_PERCENTILE = 0.75;
export const BURST_MAX = 4;

export function median(xs: readonly number[]): number {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Linear-interpolation percentile (p in 0..1). */
export function percentile(xs: readonly number[], p: number): number {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const idx = (s.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return s[lo]! + (s[hi]! - s[lo]!) * (idx - lo);
}

/** Robust z-score of `x` against `xs` (median / scaled MAD with a floor). */
export function robustZ(x: number, xs: readonly number[]): { z: number; median: number; sigma: number } {
  const med = median(xs);
  const mad = median(xs.map((v) => Math.abs(v - med))) * MAD_SCALE;
  const sigma = Math.max(mad, med * MAD_FLOOR_RATIO, 1e-6);
  return { z: (x - med) / sigma, median: med, sigma };
}

const money = (n: number) => (n >= 100 ? `$${Math.round(n)}` : `$${n.toFixed(n < 10 ? 2 : 0)}`);

function categorySamples(history: ClaimHistory, categoryId: number): number[] {
  if (!Array.isArray(history.paid)) return [];
  return history.paid.filter((p) => p && p.categoryId === categoryId && Number.isFinite(p.amountUsd) && p.amountUsd > 0).map((p) => p.amountUsd);
}

function describeAmount(ctx: CheckContext, usdAmount: number): string {
  const { receipt, fx } = ctx;
  const foreign = receipt.currency && receipt.currency !== 'USD' && receipt.currency !== 'XXX' && receipt.total > 0 && fx.rate > 0;
  return foreign ? `${receipt.currency} ${receipt.total.toLocaleString('en-US', { maximumFractionDigits: 2 })} (about ${money(usdAmount)})` : money(usdAmount);
}

export function anomalyCheck(ctx: CheckContext): CheckOutcome {
  const history = ctx.history;
  if (!history) return outcome('history_anomaly', 'skip');
  const reasons: Reason[] = [];
  const amountUsd = ctx.claim.amountMinor / 1_000_000;
  const catName = ctx.policy.categories.find((c) => c.id === ctx.claim.categoryId)?.name ?? `category ${ctx.claim.categoryId}`;
  const samples = categorySamples(history, ctx.claim.categoryId);

  if (samples.length >= MIN_SAMPLES && amountUsd > 0) {
    const { z, median: med } = robustZ(amountUsd, samples);
    if (z >= OUTLIER_Z && amountUsd >= OUTLIER_MIN_RATIO * med) {
      reasons.push(
        reason(
          'AMOUNT_OUTLIER',
          'info',
          `${describeAmount(ctx, amountUsd)} is ${(amountUsd / med).toFixed(1)}x the ${safeText(catName, 40)} median of ${money(med)} over ${samples.length} paid claims (robust z ${z.toFixed(1)}).`,
        ),
      );
    }

    const vendorNorm = normalizeAlnum(ctx.receipt.vendor ?? '');
    if (vendorNorm) {
      const known = new Set<string>(
        [...(history.knownVendors ?? []), ...history.paid.map((p) => p?.vendor ?? '')].map((v) => normalizeAlnum(v ?? '')).filter(Boolean),
      );
      const p75 = percentile(samples, NEW_VENDOR_PERCENTILE);
      if (!known.has(vendorNorm) && amountUsd > p75) {
        reasons.push(
          reason(
            'NEW_VENDOR_HIGH_AMOUNT',
            'info',
            `First claim ever from ${safeText(ctx.receipt.vendor, 40)} in this club, and ${describeAmount(ctx, amountUsd)} is above the ${safeText(catName, 40)} 75th percentile of ${money(p75)} (${samples.length} paid claims).`,
          ),
        );
      }
    }
  }

  const prior = history.memberClaimsLast24h;
  if (typeof prior === 'number' && Number.isFinite(prior) && prior + 1 > BURST_MAX) {
    reasons.push(
      reason('CLAIM_BURST', 'info', `This is claim number ${prior + 1} from this member in the last 24 hours (more than ${BURST_MAX} is unusual).`),
    );
  }
  return outcome('history_anomaly', reasons.length ? 'fail' : 'pass', reasons);
}
