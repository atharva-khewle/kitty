/**
 * Policy what-if simulator: replay the DETERMINISTIC rules over past claims under a proposed policy and show what
 * would have changed. The AI extraction is NOT re-run (the stored extracted fields are the input), and nothing is
 * written anywhere: this is a pure function.
 *
 * How a claim is replayed (the stored verdict keeps its reasons, extracted fields, amount and category):
 *  1. Reasons whose outcome depends on the policy are DROPPED and recomputed with the real check functions under the
 *     policy being simulated: ABOVE_AUTO_PAY_LIMIT, BLOCKED_KEYWORD, DATE_TOO_OLD / DATE_MISSING,
 *     CATEGORY_CAP_EXCEEDED, PER_CLAIM_LIMIT_EXCEEDED, UNKNOWN_CATEGORY.
 *  2. Every other stored reason (duplicates, provenance, arithmetic, FX, GSTIN, sanctions, anomaly signals, ...) is
 *     kept as stored: it does not depend on the policy.
 *  3. decide() (the production decision function) runs over the result, once with the current policy ("before") and
 *     once with the proposed one ("after"), so both sides use the same replay and the comparison is like for like.
 *
 * Approximations (also returned in `approximations`):
 *  - Category budget "spent so far" is not stored per claim. It is rebuilt as the sum of earlier PAID claims in the
 *    same category (within the category's period when periodSecs > 0). The on-chain value at the time may differ.
 *  - SPLIT_PURCHASE depends on the auto-pay limit but needs the member's other claims of that day; it is kept as stored.
 *  - Claim notes are used for the keyword check only when the history row carries them.
 *  - The submission time is the claim's created_at.
 *  - Claims with no stored verdict / extracted fields (still processing, failed) are skipped and counted.
 *  - "before" is the current policy REPLAYED, not the stored decision; `stored` shows what actually happened and
 *    `totals.baselineDrift` counts claims where the replay of the current policy disagrees with it.
 */
import { autoPayLimitCheck, blockedKeywordsCheck, categoryCapCheck, dateWindowCheck } from './checks';
import type { CheckContext } from './checks';
import { decide } from './policy';
import type { ExtractedReceipt, Reason } from './types';

export interface SimPolicy {
  /** USDC base units. */
  autoPayLimitMinor: number;
  blockedKeywords?: string[];
  dateWindowDays: number;
  categories: { id: number; name: string; capMinor: number; periodSecs?: number; maxPerClaimMinor?: number }[];
}

export interface SimHistoryClaim {
  id: string;
  /** ISO timestamp the claim was filed. */
  createdAt: string;
  amountMinor: number;
  categoryId: number;
  /** claim status as stored ("paid", "agent_approved", "agent_flagged", "rejected", "failed", "processing"). */
  status: string;
  note?: string | null;
  /** stored extracted fields (null when extraction never completed). */
  extracted: Partial<ExtractedReceipt> | null;
  /** stored verdict reasons (null/empty when there is no verdict). */
  reasons: Reason[] | null;
  /** stored agent decision, if any. */
  decision?: 'approve' | 'flag' | null;
}

export type SimRoute = 'auto_pay' | 'needs_approval' | 'flagged' | 'rejected';

export interface SimOutcome {
  decision: 'approve' | 'flag';
  riskScore: number;
  route: SimRoute;
  reasonCodes: string[];
}

export interface SimClaimResult {
  id: string;
  createdAt: string;
  amountMinor: number;
  categoryId: number;
  before: SimOutcome;
  after: SimOutcome;
  changed: boolean;
  /** "auto_pay -> needs_approval" etc. (equals "same" when nothing changed) */
  transition: string;
  reasonsAdded: string[];
  reasonsRemoved: string[];
  stored: { status: string; decision: 'approve' | 'flag' | null };
}

export interface SimBucket {
  count: number;
  minor: number;
}

export interface SimTotals {
  claims: number;
  skipped: number;
  changed: SimBucket;
  autoPaidBefore: SimBucket;
  autoPaidAfter: SimBucket;
  /** autoPaidAfter.minor - autoPaidBefore.minor (negative = less money flows without a human) */
  autoPaidDeltaMinor: number;
  needsApprovalBefore: SimBucket;
  needsApprovalAfter: SimBucket;
  flaggedBefore: SimBucket;
  flaggedAfter: SimBucket;
  byTransition: Record<string, SimBucket>;
  /** claims whose REPLAYED current-policy outcome differs from what was stored */
  baselineDrift: number;
}

export interface SimulationResult {
  claims: SimClaimResult[];
  totals: SimTotals;
  approximations: string[];
  note: string;
}

export const SIM_NOTE = 'Replays the deterministic rules over past claims; the AI extraction is not re-run.';

export const SIM_APPROXIMATIONS = [
  'Category budget "spent so far" is rebuilt from earlier PAID claims in the same category (within the period), not read from the chain as it was then.',
  'SPLIT_PURCHASE, duplicate, provenance, arithmetic, FX, GSTIN, sanctions and anomaly reasons are kept as stored (they do not depend on the policy).',
  'Claim submission time is the claim\'s created_at; claim notes count for the keyword check only where stored.',
  'Claims with no stored verdict (processing, failed) are skipped.',
];

/** reason codes whose outcome depends on the policy and are recomputed on replay */
const POLICY_CODES = new Set([
  'ABOVE_AUTO_PAY_LIMIT',
  'BLOCKED_KEYWORD',
  'DATE_TOO_OLD',
  'DATE_MISSING',
  'CATEGORY_CAP_EXCEEDED',
  'PER_CLAIM_LIMIT_EXCEEDED',
  'UNKNOWN_CATEGORY',
]);

const DUPLICATE_CODES = new Set(['DUPLICATE_RECEIPT_HASH', 'DUPLICATE_FINGERPRINT']);

function toReceipt(e: Partial<ExtractedReceipt>): ExtractedReceipt {
  return {
    vendor: e.vendor ?? '',
    date: typeof e.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.date) ? e.date : null,
    currency: e.currency ?? 'XXX',
    total: typeof e.total === 'number' ? e.total : 0,
    tax: typeof e.tax === 'number' ? e.tax : 0,
    invoice_no: e.invoice_no ?? '',
    line_items: Array.isArray(e.line_items) ? e.line_items.map((li) => ({ description: li.description ?? '', qty: li.qty ?? 1, amount: li.amount ?? 0 })) : [],
    gstin: e.gstin ?? null,
  };
}

function outcomeOf(reasons: Reason[], amountMinor: number, autoPayLimitMinor: number): SimOutcome {
  const d = decide(reasons);
  const route: SimRoute = reasons.some((r) => DUPLICATE_CODES.has(r.code))
    ? 'rejected'
    : d.decision === 'flag'
      ? 'flagged'
      : amountMinor <= autoPayLimitMinor
        ? 'auto_pay'
        : 'needs_approval';
  return { decision: d.decision, riskScore: d.risk_score, route, reasonCodes: reasons.map((r) => r.code) };
}

const bucket = (): SimBucket => ({ count: 0, minor: 0 });
const add = (b: SimBucket, minor: number) => {
  b.count += 1;
  b.minor += minor;
};

/** Re-run the deterministic rules for one claim under `policy` (spentMinor per category given by the caller). */
function replay(c: SimHistoryClaim, policy: SimPolicy, spentMinor: number): Reason[] {
  const kept = (c.reasons ?? []).filter((r) => !POLICY_CODES.has(r.code));
  if (!c.extracted) return kept;
  const submittedAt = new Date(c.createdAt);
  const ctx: CheckContext = {
    receipt: toReceipt(c.extracted),
    claim: { amountMinor: c.amountMinor, categoryId: c.categoryId, ...(c.note ? { note: c.note } : {}), memberWallet: 'history', submittedAt: c.createdAt },
    policy: {
      clubName: 'simulation',
      categories: policy.categories.map((x) => ({
        id: x.id,
        name: x.name,
        capMinor: x.capMinor,
        spentMinor: x.id === c.categoryId ? spentMinor : 0,
        ...(x.maxPerClaimMinor ? { maxPerClaimMinor: x.maxPerClaimMinor } : {}),
      })),
      autoPayLimitMinor: policy.autoPayLimitMinor,
      dateWindowDays: policy.dateWindowDays,
      ...(policy.blockedKeywords?.length ? { blockedKeywords: policy.blockedKeywords } : {}),
    },
    fx: { rate: 0, source: 'none', total_usd: 0 },
    now: submittedAt,
    submittedAt,
    receiptHash: '',
    fingerprint: '',
  };
  const fresh = [
    ...dateWindowCheck(ctx).reasons,
    ...categoryCapCheck(ctx).reasons,
    ...blockedKeywordsCheck(ctx).reasons,
    ...autoPayLimitCheck(ctx).reasons,
  ];
  return [...kept, ...fresh];
}

function spentBefore(c: SimHistoryClaim, history: SimHistoryClaim[], periodSecs: number | undefined): number {
  const t = Date.parse(c.createdAt);
  const from = periodSecs && periodSecs > 0 ? t - periodSecs * 1000 : -Infinity;
  let s = 0;
  for (const o of history) {
    if (o.id === c.id || o.status !== 'paid' || o.categoryId !== c.categoryId) continue;
    const ot = Date.parse(o.createdAt);
    if (ot < t && ot >= from) s += o.amountMinor;
  }
  return s;
}

export function simulatePolicy(history: readonly SimHistoryClaim[], currentPolicy: SimPolicy, proposedPolicy: SimPolicy): SimulationResult {
  const all = [...history].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const totals: SimTotals = {
    claims: 0,
    skipped: 0,
    changed: bucket(),
    autoPaidBefore: bucket(),
    autoPaidAfter: bucket(),
    autoPaidDeltaMinor: 0,
    needsApprovalBefore: bucket(),
    needsApprovalAfter: bucket(),
    flaggedBefore: bucket(),
    flaggedAfter: bucket(),
    byTransition: {},
    baselineDrift: 0,
  };
  const claims: SimClaimResult[] = [];

  for (const c of all) {
    if (!c.reasons || (c.reasons.length === 0 && !c.extracted) || c.status === 'processing' || c.status === 'failed') {
      totals.skipped++;
      continue;
    }
    const periodOf = (p: SimPolicy) => p.categories.find((x) => x.id === c.categoryId)?.periodSecs;
    const before = outcomeOf(replay(c, currentPolicy, spentBefore(c, all, periodOf(currentPolicy))), c.amountMinor, currentPolicy.autoPayLimitMinor);
    const afterReasons = replay(c, proposedPolicy, spentBefore(c, all, periodOf(proposedPolicy)));
    const after = outcomeOf(afterReasons, c.amountMinor, proposedPolicy.autoPayLimitMinor);
    const changed = before.route !== after.route;
    const transition = changed ? `${before.route} -> ${after.route}` : 'same';
    const bSet = new Set(before.reasonCodes);
    const aSet = new Set(after.reasonCodes);
    const storedDecision = c.decision ?? null;
    if (storedDecision && storedDecision !== before.decision) totals.baselineDrift++;
    totals.claims++;
    const put = (b: SimOutcome, ap: SimBucket, na: SimBucket, fl: SimBucket) => {
      if (b.route === 'auto_pay') add(ap, c.amountMinor);
      else if (b.route === 'needs_approval') add(na, c.amountMinor);
      else if (b.route === 'flagged') add(fl, c.amountMinor);
    };
    put(before, totals.autoPaidBefore, totals.needsApprovalBefore, totals.flaggedBefore);
    put(after, totals.autoPaidAfter, totals.needsApprovalAfter, totals.flaggedAfter);
    if (changed) {
      add(totals.changed, c.amountMinor);
      add((totals.byTransition[transition] ??= bucket()), c.amountMinor);
    }
    claims.push({
      id: c.id,
      createdAt: c.createdAt,
      amountMinor: c.amountMinor,
      categoryId: c.categoryId,
      before,
      after,
      changed,
      transition,
      reasonsAdded: [...aSet].filter((x) => !bSet.has(x)),
      reasonsRemoved: [...bSet].filter((x) => !aSet.has(x)),
      stored: { status: c.status, decision: storedDecision },
    });
  }
  totals.autoPaidDeltaMinor = totals.autoPaidAfter.minor - totals.autoPaidBefore.minor;
  return { claims, totals, approximations: SIM_APPROXIMATIONS, note: SIM_NOTE };
}
