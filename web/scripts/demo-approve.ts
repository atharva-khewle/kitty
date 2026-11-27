/**
 * demo:approve — the laptop half of a 2-of-2 approval during a live demo.
 *
 * Signs approve_claim (or reject_claim) for one claim as a local dev approver, sends it to the
 * local validator, and records the decision through the app API, exactly like the web Approve
 * button does. Pair it with the phone: approve here first, then the phone's MWA signature is the
 * one that releases the payout.
 *
 *   npm run demo:approve -- <claimId> [approver1|approver2] [--reject]
 *
 * Local only: refuses to run against anything but a localhost RPC.
 */
import { address } from "@solana/kit";
import { describeTxError } from "@/lib/kitty-errors";
import { fetchMaybeClaim, getApproveClaimInstructionAsync, getRejectClaimInstructionAsync, popcount } from "@/lib/kitty-program";
import { http, loadActors, signers } from "./lib/api";
import { assertLocalRpc, createRpc, loadEnvLocal, programIdFromIdl, rpcUrl, sendInstructions, type Role } from "./lib/local";

loadEnvLocal();

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const reject = process.argv.includes("--reject");
  const [claimId, who = "approver1"] = args;
  if (!claimId) throw new Error("usage: npm run demo:approve -- <claimId> [approver1|approver2] [--reject]");
  if (who !== "approver1" && who !== "approver2") throw new Error(`role must be approver1 or approver2, got ${who}`);
  const role = who as Role;

  assertLocalRpc(rpcUrl());
  const rpc = createRpc(rpcUrl());
  const programId = programIdFromIdl();
  await loadActors();

  const cfg = (await http("GET", "/api/config", null)).json as { usdcMint: string };
  const { json } = await http("GET", `/api/claims/${claimId}`, role);
  const claimPda = (json as { claim?: { claim_pda?: string | null } }).claim?.claim_pda;
  if (!claimPda) throw new Error(`claim ${claimId} has no on-chain account (response: ${JSON.stringify(json).slice(0, 200)})`);

  const c = await fetchMaybeClaim(rpc, address(claimPda));
  if (!c) throw new Error(`claim account ${claimPda} not found on the local validator`);

  const ix = reject
    ? await getRejectClaimInstructionAsync({ signer: signers[role], club: c.club, claim: address(claimPda), reasonCode: 1, programId })
    : await getApproveClaimInstructionAsync({ approver: signers[role], club: c.club, claim: address(claimPda), categoryId: c.categoryId, mint: address(cfg.usdcMint), payee: c.payee, programId });

  let sig: string;
  try {
    sig = (await sendInstructions({ rpc, payer: signers[role], instructions: [ix] })).signature;
  } catch (e) {
    throw new Error(`transaction failed: ${describeTxError(e)}`);
  }
  await http("POST", `/api/claims/${claimId}/decision`, role, { action: reject ? "reject" : "approve", txSig: sig });

  const after = await fetchMaybeClaim(rpc, address(claimPda));
  console.log(`${reject ? "rejected" : "approved"} as ${role}: tx ${sig}`);
  console.log(`claim ${claimId}: approvals ${after ? popcount(after.approvals) : "?"}, status ${after ? String(after.status) : "?"}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
