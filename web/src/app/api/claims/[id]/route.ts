import { appealOf } from "@/lib/appeal";
import { authenticate } from "@/server/auth";
import { HttpError, json, route } from "@/server/http";
import { signedReceiptQuery } from "@/server/signing";
import { getStore } from "@/server/store";

export const runtime = "nodejs";

/** Staff / owner view of one claim: private fields (note, extracted) plus a short-lived link to the receipt file. */
export const GET = route(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const caller = await authenticate(req, "");
  if (!caller) throw new HttpError(401, "Sign in with your wallet first");
  const store = getStore();
  const claim = await store.getClaim(id);
  if (!claim) throw new HttpError(404, "Claim not found");
  const club = await store.getClub(claim.club_id);
  if (!club) throw new HttpError(404, "Club not found");
  const staff = caller.wallet === club.admin_wallet || club.policy_json.approvers?.includes(caller.wallet);
  if (!staff && caller.wallet !== claim.member_wallet) throw new HttpError(403, "Only the member, the admin and approvers can see this");
  // `?via=api` (mobile): a link to our own /api/receipt-file, so the phone never needs the Supabase host.
  const viaApi = new URL(req.url).searchParams.get("via") === "api";
  const receiptUrl = !claim.file_path
    ? null
    : viaApi
      ? `/api/receipt-file?${signedReceiptQuery(claim.file_path, 300)}`
      : await store.signedReceiptUrl(claim.file_path, 300);
  const appeal = appealOf(claim.extracted);
  return json({ claim: { ...claim, appeal }, receiptUrl, appeal });
});
