/**
 * Pure builders that turn a club's stored claims into the inputs of the agent's history-aware checks and of the
 * policy what-if simulator. No store access here: callers pass the rows they already loaded.
 */
import type { ClaimRow, PolicyJson } from "@/lib/types";
import type { ClaimHistory, SimHistoryClaim, SimPolicy } from "./pipeline";

const DAY_MS = 86_400_000;

function vendorOf(c: ClaimRow): string | undefined {
  const v = c.extracted?.vendor ?? c.verdict?.extracted?.vendor;
  return typeof v === "string" && v.trim() ? v : undefined;
}

/**
 * History for AMOUNT_OUTLIER / NEW_VENDOR_HIGH_AMOUNT / CLAIM_BURST. `claims` must not contain the claim being filed.
 *  - paid: this club's PAID claims (amount in USD = USDC payout, vendor as extracted, paidAt = updated_at: the row has no
 *    separate paid timestamp, and a paid claim is not touched again)
 *  - knownVendors: vendors of every earlier claim that got far enough to be read (paid or not)
 *  - memberClaimsLast24h: this member's claims in this club in the last 24 h (failed shells do not count)
 */
export function buildClaimHistory(claims: readonly ClaimRow[], wallet: string, now: Date = new Date()): ClaimHistory {
  const since = now.getTime() - DAY_MS;
  const paid: ClaimHistory["paid"] = [];
  const known = new Set<string>();
  let recent = 0;
  for (const c of claims) {
    const vendor = vendorOf(c);
    if (vendor && c.status !== "failed" && c.status !== "processing") known.add(vendor);
    if (c.status === "paid") {
      paid.push({ categoryId: c.category_id, amountUsd: c.amount_minor / 1_000_000, ...(vendor ? { vendor } : {}), paidAt: c.updated_at });
    }
    if (c.member_wallet === wallet && c.status !== "failed" && Date.parse(c.created_at) >= since) recent++;
  }
  return { paid, knownVendors: [...known], memberClaimsLast24h: recent };
}

/** The policy fields the simulator replays, from a club's stored policy JSON. */
export function simPolicyOf(p: PolicyJson): SimPolicy {
  return {
    autoPayLimitMinor: p.autoPayLimitMinor,
    blockedKeywords: p.blockedKeywords ?? [],
    dateWindowDays: p.dateWindowDays ?? 60,
    categories: (p.categories ?? []).map((c) => ({ id: c.id, name: c.name, capMinor: c.capMinor, periodSecs: c.periodSecs })),
  };
}

/** Stored claims -> simulator input (what the stored verdict keeps: extracted fields, reasons, amount, category, note). */
export function simHistoryOf(claims: readonly ClaimRow[]): SimHistoryClaim[] {
  return claims.map((c) => ({
    id: c.id,
    createdAt: c.created_at,
    amountMinor: c.amount_minor,
    categoryId: c.category_id,
    status: c.status,
    note: c.note,
    extracted: (c.extracted ?? c.verdict?.extracted ?? null) as SimHistoryClaim["extracted"],
    reasons: c.verdict?.reasons ?? null,
    decision: c.decision,
  }));
}
