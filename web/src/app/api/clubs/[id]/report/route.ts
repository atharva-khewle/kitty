import { HttpError, route } from "@/server/http";
import { getStore } from "@/server/store";
import { formatUsdc } from "@/lib/usdc";

export const runtime = "nodejs";

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Public grant report (CSV) for sponsors: only fields that are public by design (no notes, no member identity). */
export const GET = route(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const store = getStore();
  const club = await store.getClub(id);
  if (!club) throw new HttpError(404, "Club not found");
  const claims = await store.listClaims(club.id);
  const cats = new Map((club.policy_json.categories ?? []).map((c) => [c.id, c.name]));
  const header = ["claim_date", "receipt_date", "vendor", "category", "amount_usdc", "status", "decision", "risk_score", "receipt_hash", "verdict_hash", "tx_attest", "tx_pay", "onchain_claim_id"];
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
    ]
      .map(csvCell)
      .join(","),
  );
  const csv = [header.join(","), ...rows].join("\n") + "\n";
  const filename = `${club.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-grant-report.csv`;
  return new Response(csv, {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${filename}"`, "cache-control": "no-store" },
  });
});
