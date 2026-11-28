/**
 * Deterministic decision engine. The LLM never decides: the decision is a pure
 * function of the reasons produced by deterministic checks.
 *
 *   decision = "approve" iff there is no reason with severity warn or block
 *   risk_score = min(100, sum of per-reason weights)
 *
 * The on-chain program independently enforces caps, budgets and the auto-pay
 * limit; this engine only decides what the agent attests ("approve" or "flag").
 */
import type { Reason, ReasonCode, Severity } from './types';

export const SEVERITY_WEIGHT: Readonly<Record<Severity, number>> = { info: 0, warn: 20, block: 45 };

/** Per-code weights (override the severity default). */
export const REASON_WEIGHTS: Readonly<Partial<Record<ReasonCode, number>>> = {
  DUPLICATE_RECEIPT_HASH: 100,
  DUPLICATE_FINGERPRINT: 100,
  AI_GENERATED_IMAGE: 90,
  SANCTIONS_MATCH: 80,
  NOT_A_RECEIPT: 70,
  DATE_IN_FUTURE: 70,
  PROMPT_INJECTION_SUSPECTED: 60,
  EXTRACTION_FAILED: 60,
  INVALID_TOTAL: 60,
  AMOUNT_EXCEEDS_RECEIPT: 55,
  BLOCKED_KEYWORD: 50,
  UNKNOWN_CATEGORY: 50,
  PERCEPTUAL_DUPLICATE: 40,
  SPLIT_PURCHASE: 35,
  GSTIN_CHECKSUM_FAIL: 30,
  GSTIN_INVALID_FORMAT: 30,
  EDITING_SOFTWARE: 30,
  CATEGORY_CAP_EXCEEDED: 25,
  PER_CLAIM_LIMIT_EXCEEDED: 20,
  DATE_TOO_OLD: 20,
  DATE_MISSING: 20,
  LOW_LEGIBILITY: 20,
  DUPLICATE_CHECK_UNAVAILABLE: 20,
  VENDOR_MISSING: 15,
  FX_UNAVAILABLE: 15,
  // History-aware anomaly signals (checks/anomaly.ts). INFO severity, so none flags a claim alone; the weights only
  // add to risk and combine with other reasons. All three together add 26.
  AMOUNT_OUTLIER: 12,
  NEW_VENDOR_HIGH_AMOUNT: 8,
  CLAIM_BURST: 6,
  NO_LINE_ITEMS: 5,
  NO_CAMERA_EXIF: 5,
  ROUND_TOTAL: 3,
  GSTIN_MISSING: 3,
  FX_FALLBACK_RATE: 2,
  SANCTIONS_UNAVAILABLE: 2,
  MOCK_EXTRACTOR: 0,
  ABOVE_AUTO_PAY_LIMIT: 0,
};

export function reasonWeight(r: Reason): number {
  // ARITHMETIC_MISMATCH is warn for small gaps and block for >10% gaps: weigh by severity.
  if (r.code === 'ARITHMETIC_MISMATCH') return r.severity === 'block' ? 55 : 30;
  const byCode = REASON_WEIGHTS[r.code as ReasonCode];
  return byCode ?? SEVERITY_WEIGHT[r.severity];
}

export interface Decision {
  decision: 'approve' | 'flag';
  risk_score: number;
}

export function decide(reasons: readonly Reason[]): Decision {
  const flagged = reasons.some((r) => r.severity === 'warn' || r.severity === 'block');
  const score = reasons.reduce((s, r) => s + reasonWeight(r), 0);
  return { decision: flagged ? 'flag' : 'approve', risk_score: Math.max(0, Math.min(100, Math.round(score))) };
}
