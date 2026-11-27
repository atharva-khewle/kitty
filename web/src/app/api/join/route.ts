import { isAddress } from "@solana/kit";
import { authenticate } from "@/server/auth";
import { HttpError, json, readJson, route, str } from "@/server/http";
import { getStore } from "@/server/store";

export const runtime = "nodejs";

/** Public: look up a club by invite code so the join page can show its name and rules. */
export const GET = route(async (req: Request) => {
  const code = new URL(req.url).searchParams.get("code") ?? "";
  const club = code ? await getStore().getClubByInvite(code) : null;
  if (!club) throw new HttpError(404, "This invite link is not valid");
  return json({
    club: {
      id: club.id,
      name: club.name,
      autoPayLimitMinor: club.policy_json.autoPayLimitMinor,
      categories: (club.policy_json.categories ?? []).map((c) => c.name),
      approvers: club.policy_json.approvers?.length ?? 0,
      threshold: club.policy_json.threshold,
    },
  });
});

interface Body {
  code?: string;
  wallet?: string;
  payout?: string;
  displayName?: string;
  email?: string;
  /** "pollar" when the payout address is a Pollar custodial wallet (receive-only) */
  payoutKind?: string;
}

/** Invite code -> pending member (wallet + payout address). The admin then signs add_member to activate. */
export const POST = route(async (req: Request) => {
  const { raw, body } = await readJson<Body>(req);
  const caller = await authenticate(req, raw);
  if (!caller) throw new HttpError(401, "Connect your wallet and sign in first");
  const store = getStore();
  const club = await store.getClubByInvite(str(body.code, "code"));
  if (!club) throw new HttpError(404, "This invite link is not valid");
  const wallet = str(body.wallet, "wallet");
  if (!isAddress(wallet) || wallet !== caller.wallet) throw new HttpError(403, "wallet must be the signed-in wallet");
  const payout = body.payout ? str(body.payout, "payout") : wallet;
  if (!isAddress(payout)) throw new HttpError(400, "payout must be a valid Solana address");

  const existing = await store.getMember(club.id, wallet);
  if (existing?.status === "active") return json({ status: "active", clubId: club.id, clubName: club.name });
  const member = await store.upsertMember({
    club_id: club.id,
    wallet,
    payout,
    display_name: body.displayName ? String(body.displayName).slice(0, 80) : undefined,
    email: body.email ? String(body.email).slice(0, 120) : undefined,
    status: "pending",
  });
  const payoutKind = body.payoutKind === "pollar" ? "pollar" : undefined;
  if (!existing || existing.payout !== payout) {
    await store.addEvent({ club_id: club.id, kind: "member_requested", data: { wallet, payout, ...(payoutKind ? { payout_kind: payoutKind } : {}) } });
  }
  return json({ status: member.status, clubId: club.id, clubName: club.name });
});
