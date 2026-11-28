import { appealNoteProblem, appealOf, cleanAppealNote } from "@/lib/appeal";
import { authenticate } from "@/server/auth";
import { toPublicClaim } from "@/server/club-view";
import { HttpError, json, readJson, route } from "@/server/http";
import { getStore } from "@/server/store";

export const runtime = "nodejs";

/**
 * The member who filed a claim appeals the AI's flag, once, while it is still waiting for approvers.
 * The text is kept on the claim's private `extracted` column (events are public); the `appealed` event carries no text.
 */
export const POST = route(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const { raw, body } = await readJson<{ note?: unknown }>(req);
  const caller = await authenticate(req, raw);
  if (!caller) throw new HttpError(401, "Sign in with your wallet first");
  const store = getStore();
  const claim = await store.getClaim(id);
  if (!claim) throw new HttpError(404, "Claim not found");
  if (caller.wallet !== claim.member_wallet) throw new HttpError(403, "Only the member who filed this claim can appeal it");
  const problem = appealNoteProblem(body.note);
  if (problem) throw new HttpError(400, problem);
  if (claim.status !== "agent_flagged" && claim.status !== "agent_approved") {
    throw new HttpError(409, `This claim is ${claim.status.replace("_", " ")}; only a claim still waiting for approvers can be appealed.`);
  }
  if (appealOf(claim.extracted)) throw new HttpError(409, "This claim was already appealed.");

  const note = cleanAppealNote(body.note);
  const at = new Date().toISOString();
  const updated = await store.updateClaim(claim.id, { extracted: { ...(claim.extracted ?? {}), appeal: { note, at } } });
  await store.addEvent({ club_id: claim.club_id, claim_id: claim.id, kind: "appealed", data: {} });
  const events = await store.listEvents(claim.club_id, 300);
  return json({ claim: toPublicClaim(updated, events, { wallet: caller.wallet, role: "member" }, new Map()) });
});
