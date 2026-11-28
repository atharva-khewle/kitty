/**
 * Human decisions on a claim: approve / reject.
 *  - live chain: the approver's browser wallet signed approve_claim / reject_claim and sent it through our RPC; the
 *    client reports the tx signature and we SYNC from the chain (the Claim account is the source of truth).
 *  - simulated: apply the same M-of-N rule off-chain and say so in the event payload.
 */
import { popcount } from "@/lib/kitty-program";
import type { ClaimRow, ClubRow } from "@/lib/types";
import { derivedSpent, isPaused } from "./club-view";
import { chainLive } from "./env";
import { HttpError } from "./http";
import { invalidateChainCache, readClaimChain, readClubChain, txSucceeded } from "./solana";
import type { Store } from "./store";

export async function applyDecision(
  store: Store,
  club: ClubRow,
  claim: ClaimRow,
  wallet: string,
  action: "approve" | "reject",
  txSig: string | null,
  /**
   * Set only by the chain reconciler, which replays a decision the chain already holds (so `txSig` is the real signature
   * of that transaction): `approvals` = the approver count right after THAT transaction, `paid` = whether it released the
   * payout. Events are then tagged data.source = "chain-sync". Nothing else changes: same checks, same recording.
   */
  replay?: { approvals: number; paid: boolean },
): Promise<ClaimRow> {
  if (claim.status !== "agent_approved" && claim.status !== "agent_flagged") {
    throw new HttpError(409, `This claim is ${claim.status.replace("_", " ")}; it can't be ${action}d.`);
  }
  const live = chainLive() && Boolean(claim.claim_pda);
  const chain = await readClubChain(club, (club.policy_json.categories ?? []).map((c) => c.id));
  const approvers = chain ? chain.club.approvers : club.policy_json.approvers ?? [];
  const isApprover = approvers.includes(wallet);
  const isAdmin = wallet === club.admin_wallet;

  if (action === "approve") {
    if (!isApprover) throw new HttpError(403, "Only the club's approvers can approve claims.");
    if (wallet === claim.member_wallet) throw new HttpError(403, "You can't approve your own claim.");
  } else if (!isApprover && !isAdmin) {
    throw new HttpError(403, "Only an approver or the admin can reject a claim.");
  }

  // ───────────── live: sync from the chain after the approver's own transaction ─────────────
  if (live) {
    const src = replay ? { source: "chain-sync" } : {};
    if (!txSig) throw new HttpError(400, "txSig is required: sign the transaction in your wallet first.");
    if (!(await txSucceeded(txSig))) throw new HttpError(409, "That transaction is not confirmed on the cluster.");
    invalidateChainCache();
    const acct = await readClaimChain(claim.claim_pda!);
    if (!acct) throw new HttpError(502, "Could not read the claim account from chain.");
    const fresh = await readClubChain(club, (club.policy_json.categories ?? []).map((c) => c.id));
    if (action === "reject") {
      if (acct.status !== "Rejected") throw new HttpError(409, "The chain does not show this claim as rejected.");
      await store.addEvent({ club_id: club.id, claim_id: claim.id, kind: "rejected", data: { by: wallet, ...src }, tx_sig: txSig });
      return store.updateClaim(claim.id, { status: "rejected" });
    }
    const count = replay ? replay.approvals : popcount(acct.approvals);
    await store.addEvent({
      club_id: club.id,
      claim_id: claim.id,
      kind: "approved",
      data: { approver: wallet, approvals: count, threshold: fresh?.club.threshold ?? club.policy_json.threshold, ...src },
      tx_sig: txSig,
    });
    if (replay ? replay.paid : acct.status === "Paid") {
      await store.addEvent({ club_id: club.id, claim_id: claim.id, kind: "paid", data: { amount_minor: claim.amount_minor, via: "approvals", ...src }, tx_sig: txSig });
      return store.updateClaim(claim.id, { status: "paid", tx_pay: txSig });
    }
    return claim;
  }

  // ───────────── simulated ─────────────
  if (action === "reject") {
    await store.addEvent({ club_id: club.id, claim_id: claim.id, kind: "rejected", data: { by: wallet, simulated: true } });
    return store.updateClaim(claim.id, { status: "rejected" });
  }
  const events = await store.listEvents(club.id, 500);
  const already = new Set(events.filter((e) => e.claim_id === claim.id && e.kind === "approved").map((e) => String(e.data.approver)));
  if (already.has(wallet)) throw new HttpError(409, "You already approved this claim.");
  already.add(wallet);
  const threshold = club.policy_json.threshold;
  await store.addEvent({ club_id: club.id, claim_id: claim.id, kind: "approved", data: { approver: wallet, approvals: already.size, threshold, simulated: true } });
  if (already.size < threshold) return claim;

  if (isPaused(club, chain)) throw new HttpError(409, "The club is paused; the claim can't be paid until it is resumed.");
  const cat = (club.policy_json.categories ?? []).find((c) => c.id === claim.category_id);
  const claims = await store.listClaims(club.id);
  if (cat && derivedSpent(club, claims, cat.id, cat.periodSecs) + claim.amount_minor > cat.capMinor) {
    throw new HttpError(409, "Paying this claim would exceed the category budget.");
  }
  await store.addEvent({ club_id: club.id, claim_id: claim.id, kind: "paid", data: { amount_minor: claim.amount_minor, via: "approvals", simulated: true } });
  return store.updateClaim(claim.id, { status: "paid" });
}
