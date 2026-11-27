import { authenticate } from "@/server/auth";
import { toPublicClaim } from "@/server/club-view";
import { applyDecision } from "@/server/decision-flow";
import { HttpError, json, readJson, route, str } from "@/server/http";
import { getStore } from "@/server/store";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Record an approver's decision. In live mode `txSig` is the approve_claim / reject_claim tx their wallet signed. */
export const POST = route(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const { raw, body } = await readJson<{ action?: string; txSig?: string }>(req);
  const caller = await authenticate(req, raw);
  if (!caller) throw new HttpError(401, "Sign in with your wallet first");
  const action = body.action;
  if (action !== "approve" && action !== "reject") throw new HttpError(400, "action must be approve or reject");

  const store = getStore();
  const claim = await store.getClaim(id);
  if (!claim) throw new HttpError(404, "Claim not found");
  const club = await store.getClub(claim.club_id);
  if (!club) throw new HttpError(404, "Club not found");

  const updated = await applyDecision(store, club, claim, caller.wallet, action, body.txSig ? str(body.txSig, "txSig", { max: 120 }) : null);
  const events = await store.listEvents(club.id, 300);
  return json({ claim: toPublicClaim(updated, events, { wallet: caller.wallet, role: "approver" }, new Map()) });
});
