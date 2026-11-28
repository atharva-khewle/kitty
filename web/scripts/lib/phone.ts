/**
 * Make a PHONE wallet (the Solana Mobile fakewallet on the Android emulator, or any wallet) an approver of the demo
 * club, and a member who can file claims. Local chain only. Used by demo-phone.ts and, when PHONE_WALLET is set,
 * by demo-reset.ts.
 *
 *   approvers  [approver1, <phone>]   (threshold stays 2; approver2 is swapped out, `reset` puts it back)
 *   member     <phone>, payout = <phone>
 *   SOL        top up <phone> to 2 SOL (fees, and the payee-ATA rent when its approval triggers a payout)
 */
import { address, isAddress, type Address } from "@solana/kit";
import {
  fetchMaybeClub,
  fetchMaybeMember,
  findMemberPda,
  getAddMemberInstructionAsync,
  getSetPolicyInstructionAsync,
} from "@/lib/kitty-program";
import type { ClubRow } from "@/lib/types";
import { createRpc, ensureSol, fmtUsdc, programIdFromIdl, solBalance, rpcUrl, sendInstructions, signerFor, waitForRpc, assertLocalRpc } from "./local";

export interface PhoneSetup {
  club: ClubRow;
  inviteCode: string;
  approvers: string[];
  threshold: number;
  phone: string | null;
  pending: { id: string; vendor: string; amountMinor: number; status: string }[];
  changes: string[];
}

/** The demo club: a uuid / on-chain id / name prefix, default "Dev3pack" (newest match). */
async function findClub(ref: string): Promise<ClubRow> {
  const { getServiceClient } = await import("@/server/supabase");
  const db = getServiceClient();
  const isUuid = /^[0-9a-f-]{36}$/i.test(ref);
  const q = db.from("clubs").select("*").order("created_at", { ascending: false }).limit(1);
  const { data, error } = isUuid ? await q.eq("id", ref) : /^\d+$/.test(ref) ? await q.eq("onchain_id", Number(ref)) : await q.ilike("name", `${ref}%`);
  if (error) throw new Error(`could not look up the club: ${error.message}`);
  const row = (data as ClubRow[] | null)?.[0];
  if (!row) throw new Error(`no club matching "${ref}" in local Supabase. Run \`npm run demo:reset\` (or \`npm run seed:local\`) first.`);
  return row;
}

/** The app shows the wallet shortened ("AbCd..WxYz", Activity tab). Resolve it from the club's join requests and members. */
const SHORT_KEY = /^([1-9A-HJ-NP-Za-km-z]{3,8})\.{2,3}([1-9A-HJ-NP-Za-km-z]{3,8})$/;

async function resolveShortKey(clubId: string, short: string): Promise<string> {
  const [, head, tail] = short.match(SHORT_KEY)!;
  const { createSupabaseStore } = await import("@/server/store/supabase");
  const hits = (await createSupabaseStore().listMembers(clubId)).map((m) => m.wallet).filter((w) => w.startsWith(head) && w.endsWith(tail));
  if (hits.length === 1) return hits[0];
  if (hits.length === 0) throw new Error(`no join request or member matches ${short}. On the phone, tap "Request to join" for this club first, or pass the full public key`);
  throw new Error(`${short} matches several wallets (${hits.join(", ")}); pass the full public key`);
}

export async function setupPhoneApprover(opts: { phone?: string; reset?: boolean; club?: string }): Promise<PhoneSetup> {
  assertLocalRpc();
  const reset = Boolean(opts.reset);
  if (!reset) {
    if (!opts.phone) throw new Error("pass the phone wallet's public key: npm run demo:phone -- <PUBKEY>   (or set PHONE_WALLET)");
    if (!isAddress(opts.phone) && !SHORT_KEY.test(opts.phone)) throw new Error(`"${opts.phone}" is not a valid Solana public key (base58, 32 bytes) or a shortened one like AbCd..WxYz`);
  }
  const programId = programIdFromIdl();
  const rpc = createRpc(rpcUrl());
  await waitForRpc(rpc);

  const club = await findClub(opts.club ?? "Dev3pack");
  const phone = reset ? null : address(isAddress(opts.phone!) ? opts.phone! : await resolveShortKey(club.id, opts.phone!));
  if (club.onchain_id === null || !club.pda) throw new Error(`club "${club.name}" has no on-chain account`);
  const clubPda = address(club.pda);
  const onchain = await fetchMaybeClub(rpc, clubPda);
  if (!onchain) throw new Error(`the club account ${club.pda} does not exist on this ledger (was localnet restarted without a re-seed?). Run \`npm run demo:reset\`.`);
  const admin = await signerFor("admin");
  if (onchain.admin !== admin.address) throw new Error(`club ${club.pda} has a different admin (${onchain.admin}); this script only knows the seeded admin key`);

  const approver1 = (await signerFor("approver1")).address;
  const approver2 = (await signerFor("approver2")).address;
  const want: Address[] = reset ? [approver1, approver2] : [approver1, phone!];
  if (phone && (phone === approver1 || phone === admin.address || phone === onchain.agent)) throw new Error("that public key is already one of the seeded wallets (approver1 / admin / agent); give the phone wallet's own key");
  const changes: string[] = [];

  // 1. approvers = [approver1, phone] (threshold stays as it is)
  const same = onchain.approvers.length === want.length && want.every((a, i) => onchain.approvers[i] === a);
  if (!same) {
    const ix = await getSetPolicyInstructionAsync({ admin, club: clubPda, approvers: want, threshold: onchain.threshold, programId });
    const { signature } = await sendInstructions({ rpc, payer: admin, instructions: [ix] });
    changes.push(`set_policy: approvers ${reset ? "restored to approver1 + approver2" : "= approver1 + phone"} (tx ${signature.slice(0, 8)}…)`);
  }
  const fresh = (await fetchMaybeClub(rpc, clubPda))!;

  const { createSupabaseStore } = await import("@/server/store/supabase");
  const store = createSupabaseStore();

  // 2. the phone is a member too, so it can file claims (payout to itself)
  if (phone) {
    const memberPda = await findMemberPda(clubPda, phone, programId);
    const existing = await fetchMaybeMember(rpc, memberPda);
    let sig: string | null = null;
    if (!existing) {
      const ix = await getAddMemberInstructionAsync({ admin, club: clubPda, wallet: phone, payout: phone, programId });
      sig = (await sendInstructions({ rpc, payer: admin, instructions: [ix] })).signature;
      changes.push(`add_member: phone wallet, payout = itself (tx ${sig.slice(0, 8)}…)`);
    } else if (existing.payout !== phone) {
      throw new Error(`the phone wallet is already a member with payout ${existing.payout}; the payout of a member cannot be changed on chain`);
    }
    const prev = await store.getMember(club.id, phone);
    await store.upsertMember({ club_id: club.id, wallet: phone, payout: phone, display_name: prev?.display_name ?? "Phone wallet (demo)", status: "active", member_pda: memberPda });
    if (!prev || prev.status !== "active") await store.addEvent({ club_id: club.id, kind: "member_added", data: { wallet: phone, simulated: false }, tx_sig: sig });

    // 3. SOL for fees and ATA rent
    if ((await solBalance(rpc, phone)) < 2) {
      await ensureSol(rpc, phone, 2);
      changes.push("airdropped SOL: phone wallet topped up to 2 SOL");
    }
  }

  // 4. mirror the approver set into Supabase (the API's staff checks read policy_json.approvers)
  const approvers = fresh.approvers as string[];
  if (JSON.stringify(club.policy_json.approvers) !== JSON.stringify(approvers) || club.policy_json.threshold !== fresh.threshold) {
    await store.updateClubPolicy(club.id, { ...club.policy_json, approvers, threshold: fresh.threshold });
    await store.addEvent({ club_id: club.id, kind: "policy_updated", data: { approvers: approvers.length, threshold: fresh.threshold, simulated: false } });
    changes.push("Supabase mirror updated");
  }

  const claims = await store.listClaims(club.id);
  const pending = claims
    .filter((c) => c.status === "agent_approved" || c.status === "agent_flagged")
    .map((c) => ({ id: c.id, vendor: (c.extracted?.vendor as string | undefined) ?? c.verdict?.extracted?.vendor ?? "?", amountMinor: c.amount_minor, status: c.status }))
    .sort((a, b) => b.amountMinor - a.amountMinor);
  const row = (await store.getClub(club.id))!;
  return { club: row, inviteCode: row.invite_code, approvers, threshold: fresh.threshold, phone, pending, changes };
}

export function printPhoneSetup(s: PhoneSetup, base: string): void {
  console.log("\n=== Phone approver ===");
  for (const c of s.changes.length ? s.changes : ["nothing to change, already set up"]) console.log(`  ${c}`);
  console.log(`club        ${s.club.name}`);
  console.log(`club id     ${s.club.id}`);
  console.log(`invite code ${s.inviteCode}      join link: ${base}/join/${s.inviteCode}`);
  console.log(`approvers   ${s.approvers.join("  ")}   (threshold ${s.threshold})`);
  if (s.phone) console.log(`phone       ${s.phone}  (approver + member)`);
  console.log("pending claims (largest first):");
  for (const c of s.pending) console.log(`  ${c.status === "agent_approved" ? "AWAITING APPROVALS" : "flagged            "}  ${fmtUsdc(c.amountMinor).padStart(7)} USDC  ${c.vendor}   claim ${c.id}`);
}
