/**
 * Server-side Solana access: the agent keypair (relayer), chain readers, and the one-transaction relay
 * [submit_claim (submitter = agent, gasless for the member), agent_attest].
 *
 * When AGENT_SECRET_KEY / program id / mint are missing, `chainLive()` is false and callers mark every
 * chain step "simulated" instead of calling anything in here.
 */
import {
  address,
  createKeyPairSignerFromBytes,
  createKeyPairSignerFromPrivateKeyBytes,
  getBase58Encoder,
  getBase64Encoder,
  type Address,
  type KeyPairSigner,
} from "@solana/kit";
import { hexToBytes } from "@/lib/canonical";
import {
  autoSpentToday,
  decodeBudget,
  fetchMaybeClaim,
  fetchMaybeClub,
  fetchMaybeMember,
  findBudgetPda,
  findClaimPda,
  findClubPda,
  findMemberPda,
  findReceiptSeenPda,
  findVaultPda,
  getAgentAttestInstructionAsync,
  getSubmitClaimInstructionAsync,
  type BudgetAccount,
  type ClaimAccount,
  type ClubAccount,
} from "@/lib/kitty-program";
import { describeTxError } from "@/lib/kitty-errors";
import { createRpc, sendInstructions } from "@/lib/tx";
import type { ClubRow } from "@/lib/types";
import { chainLive, programId, rpcUrl } from "./env";

// ───────────────────────────── agent key ─────────────────────────────

let signerPromise: Promise<KeyPairSigner | null> | null = null;

function parseSecret(raw: string): Uint8Array {
  const t = raw.trim();
  if (t.startsWith("[")) return Uint8Array.from(JSON.parse(t) as number[]);
  return new Uint8Array(getBase58Encoder().encode(t));
}

export function getAgentSigner(): Promise<KeyPairSigner | null> {
  if (!signerPromise) {
    signerPromise = (async () => {
      const raw = process.env.AGENT_SECRET_KEY;
      if (!raw) return null;
      const bytes = parseSecret(raw);
      return bytes.length === 32 ? createKeyPairSignerFromPrivateKeyBytes(bytes) : createKeyPairSignerFromBytes(bytes);
    })().catch((e) => {
      signerPromise = null;
      throw new Error(`AGENT_SECRET_KEY could not be parsed (${(e as Error).message}). Use a JSON byte array or base58.`);
    });
  }
  return signerPromise;
}

export async function agentWalletAddress(): Promise<string | null> {
  try {
    return (await getAgentSigner())?.address ?? null;
  } catch {
    return null;
  }
}

export const serverRpc = () => createRpc(rpcUrl());

// ───────────────────────────── readers ─────────────────────────────

export interface ChainClubState {
  club: ClubAccount;
  clubAddress: Address;
  budgets: Map<number, BudgetAccount>;
  vaultAmount: number;
}

const cache = new Map<string, { at: number; v: ChainClubState | null }>();

export async function clubAddressOf(club: ClubRow): Promise<Address | null> {
  if (club.pda) return address(club.pda);
  if (club.onchain_id !== null && programId()) return findClubPda(club.onchain_id);
  return null;
}

/** Club + budgets + vault balance from chain (2 s cache so UI polling does not hammer the RPC). Null if unreadable. */
export async function readClubChain(club: ClubRow, categoryIds: number[]): Promise<ChainClubState | null> {
  if (!programId() || (!club.pda && club.onchain_id === null)) return null;
  const key = `${club.id}:${categoryIds.join(",")}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 2000) return hit.v;
  let v: ChainClubState | null = null;
  try {
    const clubAddress = await clubAddressOf(club);
    if (clubAddress) {
      const rpc = serverRpc();
      const clubAcct = await fetchMaybeClub(rpc, clubAddress);
      if (clubAcct) {
        const vault = await findVaultPda(clubAddress);
        const budgetAddrs = await Promise.all(categoryIds.map((id) => findBudgetPda(clubAddress, id)));
        const { value } = await rpc
          .getMultipleAccounts([vault, ...budgetAddrs], { encoding: "base64" })
          .send();
        const b64 = getBase64Encoder();
        let vaultAmount = 0;
        const vInfo = value[0];
        if (vInfo) {
          const bytes = new Uint8Array(b64.encode(vInfo.data[0] as string));
          vaultAmount = Number(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getBigUint64(64, true));
        }
        const budgets = new Map<number, BudgetAccount>();
        for (let i = 0; i < categoryIds.length; i++) {
          const info = value[i + 1];
          if (info) budgets.set(categoryIds[i], await decodeBudget(new Uint8Array(b64.encode(info.data[0] as string))));
        }
        v = { club: clubAcct, clubAddress, budgets, vaultAmount };
      }
    }
  } catch {
    v = null;
  }
  cache.set(key, { at: Date.now(), v });
  return v;
}

export function invalidateChainCache() {
  cache.clear();
}

export async function readClaimChain(claimPda: string): Promise<ClaimAccount | null> {
  try {
    return await fetchMaybeClaim(serverRpc(), address(claimPda));
  } catch {
    return null;
  }
}

/** Is the signature known to the cluster and not failed? (used to sanity-check client-reported tx signatures) */
export async function txSucceeded(sig: string): Promise<boolean> {
  try {
    const { value } = await serverRpc()
      .getSignatureStatuses([sig as never], { searchTransactionHistory: true })
      .send();
    const st = value[0];
    return Boolean(st && !st.err && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized"));
  } catch {
    return false;
  }
}

// ───────────────────────────── relayer ─────────────────────────────

export class DuplicateReceiptError extends Error {
  constructor() {
    super("This receipt (fingerprint) was already filed on-chain.");
  }
}

export interface RelayInput {
  club: ClubRow;
  memberWallet: string;
  amountMinor: number;
  categoryId: number;
  receiptHashHex: string;
  fingerprintHex: string;
  decision: "approve" | "flag";
  riskScore: number;
  verdictHashHex: string;
  onPhase?: (p: "signing" | "sending" | "confirming") => void;
}

export interface RelayResult {
  signature: string;
  claimPda: string;
  onchainClaimId: number;
  claim: ClaimAccount | null;
  /** the agent approved a claim within the per-claim limit, but the club's daily auto-pay cap was already used up */
  capBlocked: boolean;
}

/** ONE transaction: submit_claim (agent = submitter, so the member needs no SOL) + agent_attest (auto-pays if rules allow). */
export async function relayClaim(i: RelayInput): Promise<RelayResult> {
  if (!chainLive()) throw new Error("chain is not live (agent key / program id / mint missing)");
  const agent = await getAgentSigner();
  if (!agent) throw new Error("AGENT_SECRET_KEY is not configured");
  const rpc = serverRpc();

  const clubAddress = await clubAddressOf(i.club);
  if (!clubAddress) throw new Error("club has no on-chain account yet");

  const fingerprint = hexToBytes(i.fingerprintHex);
  const receiptSeen = await findReceiptSeenPda(fingerprint);
  const seen = await rpc.getAccountInfo(receiptSeen, { encoding: "base64" }).send();
  if (seen.value) throw new DuplicateReceiptError();

  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    const clubAcct = await fetchMaybeClub(rpc, clubAddress);
    if (!clubAcct) throw new Error("club account not found on-chain");
    if (clubAcct.agent !== agent.address) throw new Error("the configured agent key is not this club's on-chain agent");
    if (clubAcct.paused) throw new Error("club is paused on-chain");

    const memberPda = await findMemberPda(clubAddress, address(i.memberWallet));
    const member = await fetchMaybeMember(rpc, memberPda);
    if (!member || !member.active) throw new Error("member is not registered (or inactive) on-chain");

    const claimId = clubAcct.claimCount;
    const claimPda = await findClaimPda(clubAddress, claimId);

    const submit = await getSubmitClaimInstructionAsync({
      submitter: agent,
      club: clubAddress,
      memberWallet: address(i.memberWallet),
      claim: claimPda,
      amount: i.amountMinor,
      categoryId: i.categoryId,
      receiptHash: hexToBytes(i.receiptHashHex),
      fingerprint,
    });
    const attest = await getAgentAttestInstructionAsync({
      agent,
      club: clubAddress,
      claim: claimPda,
      categoryId: i.categoryId,
      mint: clubAcct.mint,
      payee: member.payout,
      decision: i.decision === "approve" ? 0 : 1,
      riskScore: i.riskScore,
      verdictHash: hexToBytes(i.verdictHashHex),
    });
    try {
      const { signature } = await sendInstructions({ rpc, payer: agent, instructions: [submit, attest], onPhase: i.onPhase });
      invalidateChainCache();
      const capBlocked =
        i.decision === "approve" &&
        clubAcct.dailyAutoCap > 0 &&
        i.amountMinor <= clubAcct.autoPayLimit &&
        autoSpentToday(clubAcct) + i.amountMinor > clubAcct.dailyAutoCap;
      return { signature, claimPda, onchainClaimId: claimId, claim: await fetchMaybeClaim(rpc, claimPda), capBlocked };
    } catch (e) {
      lastErr = e;
      // two claims racing for the same claim_id: re-read claim_count and retry once
      if (attempt === 0 && /already in use|0x0\b/i.test(describeTxError(e) + String(e))) continue;
      break;
    }
  }
  throw new Error(describeTxError(lastErr));
}
