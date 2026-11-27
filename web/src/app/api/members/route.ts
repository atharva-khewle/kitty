import { address, isAddress } from "@solana/kit";
import { fetchMaybeMember, findClubPda, findMemberPda } from "@/lib/kitty-program";
import { authenticate } from "@/server/auth";
import { chainLive } from "@/server/env";
import { HttpError, json, readJson, route, str } from "@/server/http";
import { clubAddressOf, serverRpc } from "@/server/solana";
import { getStore } from "@/server/store";

export const runtime = "nodejs";
export const maxDuration = 60;

interface Body {
  clubId?: string;
  wallet?: string;
  payout?: string;
  displayName?: string;
  email?: string;
  txSig?: string;
}

/** Admin activates a member record after signing add_member in the browser (or approves a pending join request). */
export const POST = route(async (req: Request) => {
  const { raw, body } = await readJson<Body>(req);
  const caller = await authenticate(req, raw);
  if (!caller) throw new HttpError(401, "Sign in with your wallet first");
  const store = getStore();
  const club = await store.getClub(str(body.clubId, "clubId"));
  if (!club) throw new HttpError(404, "Club not found");
  if (caller.wallet !== club.admin_wallet) throw new HttpError(403, "Only the club admin can add members");

  const wallet = str(body.wallet, "wallet");
  if (!isAddress(wallet)) throw new HttpError(400, "wallet must be a valid Solana address");
  const existing = await store.getMember(club.id, wallet);
  const payout = body.payout ? str(body.payout, "payout") : (existing?.payout ?? wallet);
  if (!isAddress(payout)) throw new HttpError(400, "payout must be a valid Solana address");

  let memberPda: string | null = null;
  const live = chainLive() && club.onchain_id !== null;
  if (live) {
    const clubAddr = (await clubAddressOf(club)) ?? (await findClubPda(club.onchain_id!));
    memberPda = await findMemberPda(clubAddr, address(wallet));
    const acct = await fetchMaybeMember(serverRpc(), address(memberPda));
    if (!acct || !acct.active) throw new HttpError(409, "Member account not found on-chain. Sign add_member with the admin wallet first.");
    if (acct.payout !== payout) throw new HttpError(409, "On-chain payout address differs from the one provided");
  }
  const member = await store.upsertMember({
    club_id: club.id,
    wallet,
    payout,
    display_name: body.displayName ? String(body.displayName).slice(0, 80) : undefined,
    email: body.email ? String(body.email).slice(0, 120) : undefined,
    status: "active",
    member_pda: memberPda,
  });
  await store.addEvent({ club_id: club.id, kind: "member_added", data: { wallet, simulated: !live }, tx_sig: body.txSig ?? null });
  return json({ member: { wallet: member.wallet, payout: member.payout, status: member.status, simulated: !live } });
});
