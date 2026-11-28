"use client";

/** Browser-side on-chain actions. The connected wallet SIGNS; the app sends through its own RPC (sign-only flow). */
import { address, type Address, type TransactionSigner } from "@solana/kit";
import {
  fetchMaybeClaim,
  fetchMaybeClub,
  findClubPda,
  getAddMemberInstructionAsync,
  getApproveClaimInstructionAsync,
  getDepositInstructionAsync,
  getInitClubInstructionAsync,
  getRejectClaimInstructionAsync,
  getSetBudgetInstructionAsync,
  getSetDailyAutoCapInstructionAsync,
  getSetPausedInstructionAsync,
} from "./kitty-program";
import { encodeSponsorMemo, memoInstruction } from "./sponsor-memo";
import { createRpc, sendInstructions } from "./tx";

export interface TxStep {
  label: string;
  sig: string | null;
  simulated: boolean;
}

export type Phase = "signing" | "sending" | "confirming";

export interface CreateClubInput {
  signer: TransactionSigner;
  mint: string;
  agent: string;
  name: string;
  approvers: string[];
  threshold: number;
  autoPayLimitMinor: number;
  categories: { id: number; name: string; capMinor: number; periodSecs: number }[];
  depositMinor?: number;
  onStep?: (steps: TxStep[], pending: string | null, phase?: Phase) => void;
}

/** A fresh u64 that is also a safe JS integer (so it fits a Postgres bigint and JSON). */
export function newClubId(): number {
  return Math.floor(Date.now() / 1000) * 1000 + Math.floor(Math.random() * 1000);
}

export async function createClubOnchain(i: CreateClubInput) {
  const rpc = createRpc();
  const clubId = newClubId();
  const clubPda = await findClubPda(clubId);
  const steps: TxStep[] = [];
  const emit = (pending: string | null, phase?: Phase) => i.onStep?.([...steps], pending, phase);

  const run = async (label: string, instructions: Awaited<ReturnType<typeof getInitClubInstructionAsync>>[]) => {
    emit(label);
    const { signature } = await sendInstructions({ rpc, payer: i.signer, instructions, onPhase: (p) => emit(label, p) });
    steps.push({ label, sig: signature, simulated: false });
    emit(null);
    return signature;
  };

  const init = await getInitClubInstructionAsync({
    admin: i.signer,
    mint: address(i.mint),
    clubId,
    name: i.name,
    approvers: i.approvers.map((a) => address(a)),
    threshold: i.threshold,
    autoPayLimit: i.autoPayLimitMinor,
    agent: address(i.agent),
  });
  const initSig = await run("init_club: create the club and its USDC vault", [init]);

  const budgetIxs = await Promise.all(
    i.categories.map((c) =>
      getSetBudgetInstructionAsync({ admin: i.signer, club: clubPda, categoryId: c.id, name: c.name, cap: c.capMinor, periodSecs: c.periodSecs }),
    ),
  );
  const budgetSig = await run(`set_budget: ${i.categories.length} spending categor${i.categories.length === 1 ? "y" : "ies"}`, budgetIxs);

  let depositSig: string | undefined;
  if (i.depositMinor && i.depositMinor > 0) {
    const dep = await getDepositInstructionAsync({ depositor: i.signer, club: clubPda, mint: address(i.mint), amount: i.depositMinor });
    depositSig = await run("deposit: fund the vault with USDC", [dep]);
  }
  return { clubId, clubPda: clubPda as string, steps, initSig, budgetSig, depositSig };
}

export async function addMemberOnchain(a: { signer: TransactionSigner; club: string; wallet: string; payout: string }): Promise<string> {
  const ix = await getAddMemberInstructionAsync({ admin: a.signer, club: address(a.club), wallet: address(a.wallet), payout: address(a.payout) });
  return (await sendInstructions({ rpc: createRpc(), payer: a.signer, instructions: [ix] })).signature;
}

/**
 * Deposit USDC into the club's vault. With `sponsor`, an SPL Memo `kitty:sponsor:v1:{name, earmark}` goes into the SAME
 * transaction, so the tag is permanently tied to this deposit on chain. Without it the deposit is untagged ("Unattributed").
 */
export async function depositOnchain(a: {
  signer: TransactionSigner;
  club: string;
  mint: string;
  amountMinor: number;
  sponsor?: { name: string; earmark: number[] };
}): Promise<string> {
  const ix = await getDepositInstructionAsync({ depositor: a.signer, club: address(a.club), mint: address(a.mint), amount: a.amountMinor });
  const instructions = [ix];
  if (a.sponsor) instructions.push(memoInstruction(encodeSponsorMemo(a.sponsor).memo, a.signer));
  return (await sendInstructions({ rpc: createRpc(), payer: a.signer, instructions })).signature;
}

export async function setPausedOnchain(a: { signer: TransactionSigner; club: string; paused: boolean }): Promise<string> {
  const ix = await getSetPausedInstructionAsync({ signer: a.signer, club: address(a.club), paused: a.paused });
  return (await sendInstructions({ rpc: createRpc(), payer: a.signer, instructions: [ix] })).signature;
}

export async function setDailyAutoCapOnchain(a: { signer: TransactionSigner; club: string; capMinor: number }): Promise<string> {
  const ix = await getSetDailyAutoCapInstructionAsync({ admin: a.signer, club: address(a.club), cap: a.capMinor });
  return (await sendInstructions({ rpc: createRpc(), payer: a.signer, instructions: [ix] })).signature;
}

async function loadClaimContext(clubPda: string, claimPda: string) {
  const rpc = createRpc();
  const [club, claim] = await Promise.all([fetchMaybeClub(rpc, address(clubPda)), fetchMaybeClaim(rpc, address(claimPda))]);
  if (!club || !claim) throw new Error("Could not read the club or claim account from the chain.");
  return { club, claim, rpc };
}

export async function approveClaimOnchain(a: { signer: TransactionSigner; club: string; claimPda: string }): Promise<string> {
  const { club, claim, rpc } = await loadClaimContext(a.club, a.claimPda);
  const ix = await getApproveClaimInstructionAsync({
    approver: a.signer,
    club: address(a.club),
    claim: address(a.claimPda),
    categoryId: claim.categoryId,
    mint: club.mint,
    payee: claim.payee as Address,
  });
  return (await sendInstructions({ rpc, payer: a.signer, instructions: [ix] })).signature;
}

export async function rejectClaimOnchain(a: { signer: TransactionSigner; club: string; claimPda: string; reasonCode?: number }): Promise<string> {
  const ix = await getRejectClaimInstructionAsync({ signer: a.signer, club: address(a.club), claim: address(a.claimPda), reasonCode: a.reasonCode });
  return (await sendInstructions({ rpc: createRpc(), payer: a.signer, instructions: [ix] })).signature;
}
