import { PHASH_MAX_DISTANCE } from '../phash';
import { safeText } from '../text';
import type { DuplicateStore, Reason } from '../types';
import { normalizeAlnum } from '../hashing';
import { DAY_MS, outcome, reason, type CheckContext, type CheckOutcome } from './types';

/**
 * Exact duplicates: same file bytes (receipt_hash) or same keyed fingerprint of
 * the canonical fields (vendor|date|total|currency|invoice). If the store is
 * unreachable we cannot claim "no duplicate": the check is skipped with a WARN so
 * the claim is flagged (fail safe). The on-chain ReceiptSeen PDA still rejects
 * exact fingerprint repeats at submit time.
 */
export async function duplicateCheck(ctx: CheckContext, store: DuplicateStore): Promise<CheckOutcome> {
  try {
    const [byHash, byFp] = await Promise.all([store.findByReceiptHash(ctx.receiptHash), store.findByFingerprint(ctx.fingerprint)]);
    const reasons: Reason[] = [];
    if (byHash) {
      reasons.push(reason('DUPLICATE_RECEIPT_HASH', 'block', `This exact file was already submitted (claim ${safeText(byHash.claimId, 40)}).`));
    }
    if (byFp) {
      reasons.push(
        reason(
          'DUPLICATE_FINGERPRINT',
          'block',
          `A receipt with the same vendor, date, total and invoice number was already submitted (claim ${safeText(byFp.claimId, 40)}).`,
        ),
      );
    }
    return outcome('duplicate', reasons.length ? 'fail' : 'pass', reasons);
  } catch {
    return outcome('duplicate', 'skip', [
      reason('DUPLICATE_CHECK_UNAVAILABLE', 'warn', 'The duplicate-receipt lookup failed, so this claim cannot be cleared automatically.'),
    ]);
  }
}

/** Re-photographed / re-scanned duplicates via 64-bit dHash. A flag, never an auto-reject. */
export async function perceptualDuplicateCheck(ctx: CheckContext, store: DuplicateStore): Promise<CheckOutcome> {
  if (!ctx.phash) return outcome('perceptual_dup', 'skip');
  try {
    const similar = await store.findSimilarPhash(ctx.phash, PHASH_MAX_DISTANCE);
    if (similar.length === 0) return outcome('perceptual_dup', 'pass');
    const best = [...similar].sort((a, b) => a.distance - b.distance)[0]!;
    return outcome('perceptual_dup', 'fail', [
      reason(
        'PERCEPTUAL_DUPLICATE',
        'warn',
        `The image looks like an earlier submission (claim ${safeText(best.claimId, 40)}, difference ${best.distance}/64 bits).`,
      ),
    ]);
  } catch {
    return outcome('perceptual_dup', 'skip');
  }
}

/**
 * Split purchases: the same member, vendor and day, where each part is under the
 * auto-pay limit but together they exceed it.
 */
export async function splitPurchaseCheck(ctx: CheckContext, store: DuplicateStore): Promise<CheckOutcome> {
  const limit = ctx.policy.autoPayLimitMinor;
  const { date, vendor } = ctx.receipt;
  const vendorNorm = normalizeAlnum(vendor);
  if (limit <= 0 || !date || !vendorNorm) return outcome('split_purchase', 'skip');
  if (ctx.claim.amountMinor > limit) return outcome('split_purchase', 'pass'); // already needs humans
  try {
    const since = new Date(ctx.submittedAt.getTime() - 7 * DAY_MS).toISOString();
    const recent = await store.recentClaimsByMember(ctx.claim.memberWallet, since);
    const sameDay = recent.filter((r) => r.date === date && normalizeAlnum(r.vendor) === vendorNorm);
    if (sameDay.length === 0) return outcome('split_purchase', 'pass');
    const allUnder = sameDay.every((r) => r.amountMinor <= limit);
    const total = sameDay.reduce((s, r) => s + r.amountMinor, 0) + ctx.claim.amountMinor;
    if (allUnder && total > limit) {
      return outcome('split_purchase', 'fail', [
        reason(
          'SPLIT_PURCHASE',
          'warn',
          `${sameDay.length + 1} claims from the same member at ${safeText(vendor, 40)} on ${date} add up to $${(total / 1e6).toFixed(2)}, above the $${(limit / 1e6).toFixed(2)} auto-pay limit, though each is below it.`,
        ),
      ]);
    }
    return outcome('split_purchase', 'pass');
  } catch {
    return outcome('split_purchase', 'skip');
  }
}
