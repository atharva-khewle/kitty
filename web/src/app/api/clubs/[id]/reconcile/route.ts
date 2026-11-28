import { authenticate } from "@/server/auth";
import { HttpError, json, route } from "@/server/http";
import { reconcileClub } from "@/server/reconcile";
import { getStore } from "@/server/store";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Chain sync. The chain is the source of truth; these routes compare the club's database mirror with it.
 *   GET   anyone: a dry-run report. Public data only (claim ids, public wallet addresses, transaction signatures, amounts).
 *   POST  the club's admin or one of its approvers: repair the drift (recorded through the app's own decision code,
 *         events carry the real signature and data.source "chain-sync"). One repair per club per 10 s; concurrent calls share.
 */
export const GET = route(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  if (!(await getStore().getClub(id))) throw new HttpError(404, "Club not found");
  return json(await reconcileClub(id, { repair: false }));
});

export const POST = route(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const raw = await req.text();
  const caller = await authenticate(req, raw);
  if (!caller) throw new HttpError(401, "Sign in with your wallet first");
  const club = await getStore().getClub(id);
  if (!club) throw new HttpError(404, "Club not found");
  const staff = caller.wallet === club.admin_wallet || Boolean(club.policy_json.approvers?.includes(caller.wallet));
  if (!staff) throw new HttpError(403, "Only the club's admin or an approver can sync it with the chain.");
  return json(await reconcileClub(id, { repair: true }));
});
