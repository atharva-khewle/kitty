import { HttpError, json, route } from "@/server/http";
import { closeSummary, listCloses } from "@/server/ledger-period";
import { getStore } from "@/server/store";

export const runtime = "nodejs";

/** Public list of the club's closed periods (period, counts, totals, root, memo transaction). Leaves are in /closes/:closeId. */
export const GET = route(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const store = getStore();
  const club = await store.getClub(id);
  if (!club) throw new HttpError(404, "Club not found");
  const closes = await listCloses(store, club.id);
  return json({ club: { id: club.id, name: club.name, pda: club.pda, admin: club.admin_wallet }, closes: closes.map(closeSummary) });
});
