import { HttpError, route } from "@/server/http";
import { buildSponsorView } from "@/server/sponsor-view";
import { getStore } from "@/server/store";
import { formatUsdc } from "@/lib/usdc";

export const runtime = "nodejs";

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const usdc = (minor: number) => formatUsdc(minor).replace(/,/g, "");

/** Sponsor names are typed by outsiders: neutralise spreadsheet formulas ("=...", "+...", "-...", "@...") before they reach a cell. */
const textCell = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

/**
 * Public grant report (CSV) for sponsors: only fields that are public by design (no notes, no member identity).
 * Default: one row per claim, with two columns at the end saying which sponsors' money paid for it (the published
 * attribution rule). `?section=sponsors`: one row per sponsor (deposited, attributed spend, remaining, deposit
 * transactions and memos).
 */
export const GET = route(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const store = getStore();
  const club = await store.getClub(id);
  if (!club) throw new HttpError(404, "Club not found");
  const claims = await store.listClaims(club.id);
  const cats = new Map((club.policy_json.categories ?? []).map((c) => [c.id, c.name]));
  const view = await buildSponsorView(store, club);
  const { sponsors, unattributed } = view.attribution;
  const catName = (n: number) => cats.get(n) ?? String(n);
  const spendText = (rows: { categoryId: number; amountMinor: number }[]) => rows.map((c) => `${catName(c.categoryId)}: ${usdc(c.amountMinor)}`).join("; ");
  const fileBase = club.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase();
  const csvResponse = (csv: string, name: string) =>
    new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" } });

  if (new URL(req.url).searchParams.get("section") === "sponsors") {
    const header = ["sponsor", "sponsor_slug", "deposited_usdc", "attributed_usdc", "remaining_usdc", "spend_by_category", "deposit_txs", "deposit_memos"];
    const lines = sponsors.map((s) => {
      const deposits = view.deposits.filter((d) => d.slug === s.slug);
      return [
        textCell(s.name),
        s.slug,
        usdc(s.depositedMinor),
        usdc(s.attributedMinor),
        usdc(s.remainingMinor),
        spendText(s.spendByCategory),
        deposits.map((d) => d.txSig ?? "simulated").join(" "),
        deposits.map((d) => d.memo ?? "").filter(Boolean).join(" "),
      ]
        .map(csvCell)
        .join(",");
    });
    if (unattributed.amountMinor > 0) {
      lines.push(["Unattributed spend (no recorded deposit covered it)", "", "", usdc(unattributed.amountMinor), "", spendText(unattributed.spendByCategory), "", ""].map(csvCell).join(","));
    }
    return csvResponse([header.join(","), ...lines].join("\n") + "\n", `${fileBase}-sponsors.csv`);
  }

  // which sponsors' money paid for each claim, and how much of it nobody's recorded deposit covered
  const paidBy = new Map<string, string[]>();
  for (const s of sponsors) for (const share of s.claims) paidBy.set(share.claimId, [...(paidBy.get(share.claimId) ?? []), `${textCell(s.name)}: ${usdc(share.amountMinor)}`]);
  const uncovered = new Map(unattributed.claims.map((x) => [x.claimId, x.amountMinor]));

  const header = ["claim_date", "receipt_date", "vendor", "category", "amount_usdc", "status", "decision", "risk_score", "receipt_hash", "verdict_hash", "tx_attest", "tx_pay", "onchain_claim_id", "sponsor_attribution", "unattributed_usdc"];
  const rows = claims.map((c) =>
    [
      c.created_at.slice(0, 10),
      c.extracted?.date ?? "",
      c.extracted?.vendor ?? "",
      cats.get(c.category_id) ?? c.category_id,
      formatUsdc(c.amount_minor).replace(/,/g, ""),
      c.status,
      c.decision ?? "",
      c.risk_score ?? "",
      c.receipt_hash ?? "",
      c.verdict_hash ?? "",
      c.tx_attest ?? "",
      c.tx_pay ?? "",
      c.onchain_claim_id ?? "",
      (paidBy.get(c.id) ?? []).join("; "),
      uncovered.has(c.id) ? usdc(uncovered.get(c.id)!) : "",
    ]
      .map(csvCell)
      .join(","),
  );
  const csv = [header.join(","), ...rows].join("\n") + "\n";
  return csvResponse(csv, `${fileBase}-grant-report.csv`);
});
