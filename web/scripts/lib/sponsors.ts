/**
 * Tagged sponsor deposits for the LOCAL scripts (demo-reset.ts, check-sponsors.ts): the same transaction the dashboard
 * builds (deposit instruction + SPL Memo `kitty:sponsor:v1:{name, earmark}` in ONE transaction), then the same
 * signed API call that records it.
 */
import type { Address } from "@solana/kit";
import { getDepositInstructionAsync } from "@/lib/kitty-program";
import { encodeSponsorMemo, memoInstruction } from "@/lib/sponsor-memo";
import { http, signers, type Json } from "./api";
import { sendInstructions, type Role, type Rpc } from "./local";

/** Send [deposit] or [deposit, memo] as one transaction signed by `who`; returns its signature. */
export async function sendDepositTx(o: { rpc: Rpc; programId: string; clubPda: Address; mint: Address; who: Role; amountMinor: bigint; memo?: string }): Promise<string> {
  const signer = signers[o.who];
  const dep = await getDepositInstructionAsync({ depositor: signer, club: o.clubPda, mint: o.mint, amount: o.amountMinor, programId: o.programId });
  const instructions = o.memo ? [dep, memoInstruction(o.memo, signer)] : [dep];
  return (await sendInstructions({ rpc: o.rpc, payer: signer, instructions })).signature;
}

/** Tell the app about a deposit transaction (what the dashboard does after the wallet sent it). `sponsor` is what the CLIENT claims. */
export function recordDeposit(o: { clubDbId: string; who: Role; amountMinor: bigint; txSig: string; sponsor?: { name: string; earmark: number[] } }) {
  const body: Json = { action: "deposit", amountMinor: Number(o.amountMinor), txSig: o.txSig };
  if (o.sponsor) body.sponsor = o.sponsor;
  return http("POST", `/api/clubs/${o.clubDbId}/action`, o.who, body);
}

/** One tagged deposit end to end: memo + deposit in one transaction, then recorded through the real API. */
export async function depositTagged(o: {
  rpc: Rpc;
  programId: string;
  clubPda: Address;
  mint: Address;
  clubDbId: string;
  who: Role;
  amountMinor: bigint;
  sponsor: { name: string; earmark: number[] };
}) {
  const { memo, tag } = encodeSponsorMemo(o.sponsor);
  const sig = await sendDepositTx({ rpc: o.rpc, programId: o.programId, clubPda: o.clubPda, mint: o.mint, who: o.who, amountMinor: o.amountMinor, memo });
  const res = await recordDeposit({ clubDbId: o.clubDbId, who: o.who, amountMinor: o.amountMinor, txSig: sig, sponsor: tag });
  return { sig, memo, tag, res };
}
