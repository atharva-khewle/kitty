import { NextResponse } from "next/server";
import type { ClaimLeafData } from "@/lib/ledger-close";
import { programId } from "@/server/env";
import { HttpError, route } from "@/server/http";
import { computePeriod, listCloses } from "@/server/ledger-period";
import { getStore } from "@/server/store";

export const runtime = "nodejs";

/**
 * Audit bundle of a closed period, for the offline verifier (`npm run verify:bundle`). The leaves are the ledger as the
 * database has it NOW; `root` and `memoTxSig` are what was anchored on chain. If anything changed since the close, the
 * verifier's recomputed root will not equal the anchored one. Public data only.
 */
export const GET = route(async (_req: Request, ctx: { params: Promise<{ id: string; closeId: string }> }) => {
  const { id, closeId } = await ctx.params;
  const store = getStore();
  const club = await store.getClub(id);
  if (!club) throw new HttpError(404, "Club not found");
  const close = (await listCloses(store, club.id)).find((c) => String(c.id) === closeId);
  if (!close) throw new HttpError(404, "Closed period not found");
  const now = await computePeriod(store, club, close.from, close.to);
  const claims = now.leaves
    .filter((l) => l.data.type === "claim")
    .map((l) => {
      const c = l.data as ClaimLeafData;
      return { claimId: c.id, claimPda: c.claim_pda, expectedVerdictHash: c.verdict_hash, status: c.status, amountMinor: c.amount_minor, categoryId: c.category_id, payoutTx: c.tx_pay };
    });
  const bundle = {
    format: "kitty-audit-bundle",
    version: 1,
    generatedAt: new Date().toISOString(),
    club: { id: club.id, name: club.name, pda: club.pda, mint: club.mint, admin: club.admin_wallet },
    programId: programId(),
    period: { from: close.from, to: close.to },
    root: close.root,
    memo: close.memo,
    memoTxSig: close.txSig,
    totals: { claims: close.claims, deposits: close.deposits, paid: close.paid, deposited: close.deposited },
    openAtClose: close.openAtClose,
    leaves: now.leaves,
    claims,
  };
  return new NextResponse(JSON.stringify(bundle, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "content-disposition": `attachment; filename="kitty-audit-${close.from}_${close.to}.json"`,
    },
  });
});
