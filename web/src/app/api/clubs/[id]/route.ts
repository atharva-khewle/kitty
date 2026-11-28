import { authenticate } from "@/server/auth";
import { buildClubDetail } from "@/server/club-view";
import { HttpError, json, route } from "@/server/http";
import { autoHeal } from "@/server/reconcile";
import { getStore } from "@/server/store";

export const runtime = "nodejs";

/** Club + budgets + claims + recent events. Public data for anyone; private fields only for the admin / approvers / the member. */
export const GET = route(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const store = getStore();
  const club = await store.getClub(id);
  if (!club) throw new HttpError(404, "Club not found");
  let wallet: string | null = null;
  try {
    wallet = (await authenticate(req, ""))?.wallet ?? null;
  } catch {
    wallet = null;
  }
  // light auto-heal: reconcile with the chain in the background (throttled, never blocks or fails this request)
  autoHeal(club);
  return json(await buildClubDetail(store, club, wallet));
});
