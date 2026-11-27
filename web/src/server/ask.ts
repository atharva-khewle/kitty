import type { ClubDetail, EventRow } from "@/lib/types";
import type { TreasuryData } from "./pipeline";

/**
 * Compact, PUBLIC-ONLY snapshot handed to the agent's answerTreasuryQuestion: budgets, claim fields that are
 * already public on the proof page, and deposits. Never notes, emails, member wallets or names.
 * Statuses are mapped to plain words the Q&A prompt understands.
 */
export function buildTreasurySnapshot(detail: ClubDetail, events: EventRow[]): TreasuryData {
  const cats = new Map(detail.club.policy.categories.map((c) => [c.id, c.name]));
  const status = (s: string): string =>
    s === "paid" ? "paid" : s === "rejected" ? "rejected" : s === "agent_flagged" ? "flagged" : s === "agent_approved" ? "approved (waiting for approvers)" : s === "processing" ? "submitted" : s;
  return {
    club: {
      name: detail.club.name,
      balanceMinor: detail.totals.vaultMinor,
      autoPayLimitMinor: detail.club.policy.autoPayLimitMinor,
      threshold: detail.club.policy.threshold,
    },
    budgets: detail.budgets.map((b) => ({ name: b.name, capMinor: b.capMinor, spentMinor: b.spentMinor, periodSecs: b.periodSecs })),
    claims: detail.claims.slice(0, 200).map((c) => ({
      id: c.id,
      ...(c.vendor ? { vendor: c.vendor } : {}),
      amountMinor: c.amount_minor,
      status: status(c.status),
      ...(cats.get(c.category_id) ? { category: cats.get(c.category_id)! } : {}),
      // the receipt date when known, else the filing date (YYYY-MM-DD) so "this week" style questions work
      date: (c.receipt_date ?? c.created_at).slice(0, 10),
      ...(c.risk_score !== null ? { riskScore: c.risk_score } : {}),
    })),
    deposits: events
      .filter((e) => e.kind === "deposit" && typeof e.data.amount_minor === "number")
      .map((e) => ({ amountMinor: e.data.amount_minor as number, date: e.created_at.slice(0, 10) })),
  };
}

// ─────────────── tiny in-memory rate limiter (Claude calls cost money) ───────────────
const hits = new Map<string, number[]>();

export function rateLimited(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (list.length >= max) {
    hits.set(key, list);
    return true;
  }
  list.push(now);
  hits.set(key, list);
  if (hits.size > 2000) hits.clear();
  return false;
}
