import type { Reason } from '../types';
import { outcome, reason, usd, type CheckContext, type CheckOutcome } from './types';

/** spent + amount <= cap for the claim's category, plus the optional per-claim maximum. */
export function categoryCapCheck(ctx: CheckContext): CheckOutcome {
  const cat = ctx.policy.categories.find((c) => c.id === ctx.claim.categoryId);
  if (!cat) {
    return outcome('category_cap', 'fail', [
      reason('UNKNOWN_CATEGORY', 'block', `Category ${ctx.claim.categoryId} does not exist in this club's budget.`),
    ]);
  }
  const reasons: Reason[] = [];
  const amount = ctx.claim.amountMinor;
  if (cat.maxPerClaimMinor !== undefined && cat.maxPerClaimMinor > 0 && amount > cat.maxPerClaimMinor) {
    reasons.push(
      reason('PER_CLAIM_LIMIT_EXCEEDED', 'warn', `${cat.name}: requested ${usd(amount)} exceeds the per-claim maximum ${usd(cat.maxPerClaimMinor)}.`),
    );
  }
  if (cat.spentMinor + amount > cat.capMinor) {
    reasons.push(
      reason(
        'CATEGORY_CAP_EXCEEDED',
        'warn',
        `${cat.name}: ${usd(cat.spentMinor)} already spent + ${usd(amount)} requested exceeds the ${usd(cat.capMinor)} cap.`,
      ),
    );
  }
  return outcome('category_cap', reasons.length ? 'fail' : 'pass', reasons);
}
