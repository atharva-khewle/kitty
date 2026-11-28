import { diffLeaves, isDiffEmpty } from "@/lib/ledger-close";
import { HttpError, json, route } from "@/server/http";
import { computePeriod, listCloses } from "@/server/ledger-period";
import { getStore } from "@/server/store";

export const runtime = "nodejs";

/**
 * Public record of one closed period: the leaves stored when it was closed, and the ledger of the same period as the
 * database has it NOW, with the difference. The browser re-derives both roots itself and compares them with the root
 * on chain; the `changed` summary here is a convenience, not the proof.
 */
export const GET = route(async (_req: Request, ctx: { params: Promise<{ id: string; closeId: string }> }) => {
  const { id, closeId } = await ctx.params;
  const store = getStore();
  const club = await store.getClub(id);
  if (!club) throw new HttpError(404, "Club not found");
  const close = (await listCloses(store, club.id)).find((c) => String(c.id) === closeId);
  if (!close) throw new HttpError(404, "Closed period not found");
  const now = await computePeriod(store, club, close.from, close.to);
  const diff = diffLeaves(close.leaves, now.leaves);
  return json({
    club: { id: club.id, name: club.name, pda: club.pda, mint: club.mint, admin: club.admin_wallet },
    close,
    current: { root: now.root, leaves: now.leaves, claims: now.claims, deposits: now.deposits, paid: now.paid, deposited: now.deposited },
    changed: !isDiffEmpty(diff),
    diff,
  });
});
