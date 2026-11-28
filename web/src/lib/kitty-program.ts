/**
 * Client for the `kitty` Anchor program: a thin, stable facade over the Codama client that
 * `npm run codama` renders from idl/kitty.json into src/generated/kitty.
 *
 * Account order, roles, argument encoding, discriminators and the account layouts all come from the
 * generated code (so they cannot drift from the program). This module only
 *   - adds the two PDAs the IDL cannot express (Budget: seeded by an instruction arg; Claim: seeded by
 *     club.claim_count),
 *   - keeps the caller-friendly input shapes (numbers instead of bigints, TransactionSigner inputs), and
 *   - decodes accounts to plain `number`s (all amounts stay far below 2^53 base units).
 *
 * Isomorphic: used by browser wallets (init_club, approve_claim, ...) and by the server relayer
 * (submit_claim + agent_attest).
 */
import {
  address,
  getAddressEncoder,
  getBase64Encoder,
  getProgramDerivedAddress,
  type Address,
  type GetAccountInfoApi,
  type Instruction,
  type ReadonlyUint8Array,
  type Rpc,
  type TransactionSigner,
} from "@solana/kit";
import {
  BUDGET_DISCRIMINATOR,
  CLAIM_DISCRIMINATOR,
  CLUB_DISCRIMINATOR,
  MEMBER_DISCRIMINATOR,
  findClubPda as genFindClubPda,
  findMemberPda as genFindMemberPda,
  findReceiptSeenPda as genFindReceiptSeenPda,
  findVaultPda as genFindVaultPda,
  getAddMemberInstructionAsync as genAddMember,
  getAgentAttestInstruction as genAgentAttest,
  getApproveClaimInstruction as genApproveClaim,
  getBudgetDecoder,
  getClaimDecoder,
  getClubDecoder,
  getDepositInstruction as genDeposit,
  getInitClubInstructionAsync as genInitClub,
  getMemberDecoder,
  getRejectClaimInstruction as genRejectClaim,
  getSetBudgetInstruction as genSetBudget,
  getSetMemberActiveInstruction as genSetMemberActive,
  getSetPausedInstruction as genSetPaused,
  getSetPolicyInstruction as genSetPolicy,
  getSetDailyAutoCapInstruction as genSetDailyAutoCap,
  getSubmitClaimInstructionAsync as genSubmitClaim,
} from "@/generated/kitty/src/generated";
import { PROGRAM_ID } from "./config";

export const SYSTEM_PROGRAM = address("11111111111111111111111111111111");
export const TOKEN_PROGRAM = address("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const ASSOCIATED_TOKEN_PROGRAM = address("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

export type KittyRpc = Rpc<GetAccountInfoApi>;

export function programAddress(programId: string = PROGRAM_ID): Address {
  if (!programId) throw new Error("NEXT_PUBLIC_KITTY_PROGRAM_ID is not set");
  return address(programId);
}

/** `{ programAddress }` override for the generated builders (the IDL's address is only their default). */
const cfg = (programId?: string) => ({ programAddress: programAddress(programId) });

// ─────────────────────────────── PDAs (CONTRACT section 1) ───────────────────────────────

const enc = new TextEncoder();
const addrEnc = getAddressEncoder();

function u64le(n: number | bigint): Uint8Array {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, BigInt(n), true);
  return out;
}

async function pda(seeds: ReadonlyUint8Array[], programId?: string): Promise<Address> {
  const [a] = await getProgramDerivedAddress({ programAddress: programAddress(programId), seeds });
  return a;
}

export const findClubPda = async (clubId: number | bigint, programId?: string) =>
  (await genFindClubPda({ clubId }, cfg(programId)))[0];
export const findVaultPda = async (club: Address, programId?: string) =>
  (await genFindVaultPda({ club }, cfg(programId)))[0];
export const findMemberPda = async (club: Address, wallet: Address, programId?: string) =>
  (await genFindMemberPda({ club, wallet }, cfg(programId)))[0];
export const findReceiptSeenPda = async (fingerprint: Uint8Array, programId?: string) =>
  (await genFindReceiptSeenPda({ fingerprint }, cfg(programId)))[0];
// Not in the IDL's PDA list (seed = instruction arg / account data), so derived here from CONTRACT section 1.
export const findBudgetPda = (club: Address, categoryId: number, programId?: string) =>
  pda([enc.encode("budget"), addrEnc.encode(club), Uint8Array.of(categoryId)], programId);
export const findClaimPda = (club: Address, claimId: number | bigint, programId?: string) =>
  pda([enc.encode("claim"), addrEnc.encode(club), u64le(claimId)], programId);

export async function findAta(owner: Address, mint: Address, tokenProgram: Address = TOKEN_PROGRAM): Promise<Address> {
  const [a] = await getProgramDerivedAddress({
    programAddress: ASSOCIATED_TOKEN_PROGRAM,
    seeds: [addrEnc.encode(owner), addrEnc.encode(tokenProgram), addrEnc.encode(mint)],
  });
  return a;
}

// ─────────────────────────────── Account decoders ───────────────────────────────

export interface ClubAccount {
  clubId: number;
  admin: Address;
  agent: Address;
  mint: Address;
  vault: Address;
  approvers: Address[];
  threshold: number;
  approverEpoch: number;
  autoPayLimit: number;
  paused: boolean;
  /** Club-wide daily auto-pay ceiling in base units; 0 = no cap. */
  dailyAutoCap: number;
  /** Unix day index (unix_timestamp / 86400) that autoSpentToday belongs to. */
  autoDay: number;
  autoSpentToday: number;
  claimCount: number;
  memberCount: number;
  totalDeposited: number;
  totalPaid: number;
  name: string;
}
export interface BudgetAccount {
  club: Address;
  categoryId: number;
  name: string;
  cap: number;
  spent: number;
  periodStart: number;
  periodSecs: number;
}
export interface MemberAccount {
  club: Address;
  wallet: Address;
  payout: Address;
  active: boolean;
  addedAt: number;
}
export const CLAIM_STATUS = ["Submitted", "AgentApproved", "AgentFlagged", "Paid", "Rejected"] as const;
export type ClaimStatusOnchain = (typeof CLAIM_STATUS)[number];
export interface ClaimAccount {
  club: Address;
  claimId: number;
  member: Address;
  payee: Address;
  submitter: Address;
  amount: number;
  categoryId: number;
  receiptHash: Uint8Array;
  fingerprint: Uint8Array;
  verdictHash: Uint8Array;
  riskScore: number;
  status: ClaimStatusOnchain;
  approvals: number;
  approvalEpoch: number;
  createdAt: number;
  decidedAt: number;
  paidAt: number;
}

function checkDisc(bytes: Uint8Array, expected: ReadonlyUint8Array, name: string) {
  for (let i = 0; i < 8; i++) if (bytes[i] !== expected[i]) throw new Error(`not a ${name} account (discriminator mismatch)`);
}

const n = (v: bigint | number) => Number(v);

export async function decodeClub(bytes: Uint8Array): Promise<ClubAccount> {
  checkDisc(bytes, CLUB_DISCRIMINATOR, "Club");
  const c = getClubDecoder().decode(bytes);
  return {
    clubId: n(c.clubId),
    admin: c.admin,
    agent: c.agent,
    mint: c.mint,
    vault: c.vault,
    approvers: [...c.approvers],
    threshold: c.threshold,
    approverEpoch: c.approverEpoch,
    autoPayLimit: n(c.autoPayLimit),
    paused: c.paused,
    dailyAutoCap: n(c.dailyAutoCap),
    autoDay: n(c.autoDay),
    autoSpentToday: n(c.autoSpentToday),
    claimCount: n(c.claimCount),
    memberCount: c.memberCount,
    totalDeposited: n(c.totalDeposited),
    totalPaid: n(c.totalPaid),
    name: c.name,
  };
}

export async function decodeBudget(bytes: Uint8Array): Promise<BudgetAccount> {
  checkDisc(bytes, BUDGET_DISCRIMINATOR, "Budget");
  const b = getBudgetDecoder().decode(bytes);
  return {
    club: b.club,
    categoryId: b.categoryId,
    name: b.name,
    cap: n(b.cap),
    spent: n(b.spent),
    periodStart: n(b.periodStart),
    periodSecs: n(b.periodSecs),
  };
}

export async function decodeMember(bytes: Uint8Array): Promise<MemberAccount> {
  checkDisc(bytes, MEMBER_DISCRIMINATOR, "Member");
  const m = getMemberDecoder().decode(bytes);
  return { club: m.club, wallet: m.wallet, payout: m.payout, active: m.active, addedAt: n(m.addedAt) };
}

export async function decodeClaim(bytes: Uint8Array): Promise<ClaimAccount> {
  checkDisc(bytes, CLAIM_DISCRIMINATOR, "Claim");
  const c = getClaimDecoder().decode(bytes);
  return {
    club: c.club,
    claimId: n(c.claimId),
    member: c.member,
    payee: c.payee,
    submitter: c.submitter,
    amount: n(c.amount),
    categoryId: c.categoryId,
    receiptHash: new Uint8Array(c.receiptHash),
    fingerprint: new Uint8Array(c.fingerprint),
    verdictHash: new Uint8Array(c.verdictHash),
    riskScore: c.riskScore,
    status: CLAIM_STATUS[c.status] ?? "Submitted",
    approvals: c.approvals,
    approvalEpoch: c.approvalEpoch,
    createdAt: n(c.createdAt),
    decidedAt: n(c.decidedAt),
    paidAt: n(c.paidAt),
  };
}

async function fetchRaw(rpc: KittyRpc, addr: Address): Promise<Uint8Array | null> {
  const res = await rpc.getAccountInfo(addr, { encoding: "base64" }).send();
  if (!res.value) return null;
  return new Uint8Array(getBase64Encoder().encode(res.value.data[0] as string));
}

export async function fetchMaybeClub(rpc: KittyRpc, addr: Address) {
  const b = await fetchRaw(rpc, addr);
  return b ? decodeClub(b) : null;
}
export async function fetchMaybeBudget(rpc: KittyRpc, addr: Address) {
  const b = await fetchRaw(rpc, addr);
  return b ? decodeBudget(b) : null;
}
export async function fetchMaybeMember(rpc: KittyRpc, addr: Address) {
  const b = await fetchRaw(rpc, addr);
  return b ? decodeMember(b) : null;
}
export async function fetchMaybeClaim(rpc: KittyRpc, addr: Address) {
  const b = await fetchRaw(rpc, addr);
  return b ? decodeClaim(b) : null;
}

/** Number of set bits of an approvals bitmap. */
export function popcount(n: number): number {
  let c = 0;
  for (let v = n; v; v >>= 1) c += v & 1;
  return c;
}

// ─────────────────────────────── Instruction builders ───────────────────────────────
// Each builder = generated builder + the PDAs/ATAs the IDL cannot derive. Return type is the kit `Instruction`.

export interface InitClubInput {
  admin: TransactionSigner;
  mint: Address;
  clubId: number | bigint;
  name: string;
  approvers: Address[];
  threshold: number;
  autoPayLimit: number | bigint;
  agent: Address;
  tokenProgram?: Address;
  programId?: string;
}
export async function getInitClubInstructionAsync(i: InitClubInput): Promise<Instruction> {
  return genInitClub(
    {
      admin: i.admin,
      mint: i.mint,
      clubId: i.clubId,
      name: i.name,
      approvers: i.approvers,
      threshold: i.threshold,
      autoPayLimit: i.autoPayLimit,
      agent: i.agent,
      ...(i.tokenProgram ? { tokenProgram: i.tokenProgram } : {}),
    },
    cfg(i.programId),
  );
}

export interface SetBudgetInput {
  admin: TransactionSigner;
  club: Address;
  categoryId: number;
  name: string;
  cap: number | bigint;
  periodSecs: number | bigint;
  programId?: string;
}
export async function getSetBudgetInstructionAsync(i: SetBudgetInput): Promise<Instruction> {
  const budget = await findBudgetPda(i.club, i.categoryId, i.programId);
  return genSetBudget(
    { admin: i.admin, club: i.club, budget, categoryId: i.categoryId, name: i.name, cap: i.cap, periodSecs: i.periodSecs },
    cfg(i.programId),
  );
}

export interface AddMemberInput {
  admin: TransactionSigner;
  club: Address;
  wallet: Address;
  payout: Address;
  programId?: string;
}
export async function getAddMemberInstructionAsync(i: AddMemberInput): Promise<Instruction> {
  return genAddMember({ admin: i.admin, club: i.club, wallet: i.wallet, payout: i.payout }, cfg(i.programId));
}

export interface SetMemberActiveInput {
  admin: TransactionSigner;
  club: Address;
  wallet: Address;
  active: boolean;
  programId?: string;
}
export async function getSetMemberActiveInstructionAsync(i: SetMemberActiveInput): Promise<Instruction> {
  const member = await findMemberPda(i.club, i.wallet, i.programId);
  return genSetMemberActive({ admin: i.admin, club: i.club, member, active: i.active }, cfg(i.programId));
}

export interface DepositInput {
  depositor: TransactionSigner;
  club: Address;
  mint: Address;
  amount: number | bigint;
  tokenProgram?: Address;
  programId?: string;
}
export async function getDepositInstructionAsync(i: DepositInput): Promise<Instruction> {
  const tokenProgram = i.tokenProgram ?? TOKEN_PROGRAM;
  const vault = await findVaultPda(i.club, i.programId);
  const depositorAta = await findAta(i.depositor.address, i.mint, tokenProgram);
  return genDeposit(
    { depositor: i.depositor, club: i.club, mint: i.mint, depositorAta, vault, tokenProgram, amount: i.amount },
    cfg(i.programId),
  );
}

export interface SubmitClaimInput {
  submitter: TransactionSigner;
  club: Address;
  /** the member's wallet (Member PDA is derived from it) */
  memberWallet: Address;
  /** claim PDA for claim_id = club.claim_count (read from the Club account just before) */
  claim: Address;
  amount: number | bigint;
  categoryId: number;
  receiptHash: Uint8Array;
  fingerprint: Uint8Array;
  programId?: string;
}
export async function getSubmitClaimInstructionAsync(i: SubmitClaimInput): Promise<Instruction> {
  const member = await findMemberPda(i.club, i.memberWallet, i.programId);
  const budget = await findBudgetPda(i.club, i.categoryId, i.programId);
  return genSubmitClaim(
    {
      submitter: i.submitter,
      club: i.club,
      member,
      budget,
      claim: i.claim,
      amount: i.amount,
      categoryId: i.categoryId,
      receiptHash: i.receiptHash,
      fingerprint: i.fingerprint,
    },
    cfg(i.programId),
  );
}

export interface AgentAttestInput {
  agent: TransactionSigner;
  club: Address;
  claim: Address;
  categoryId: number;
  mint: Address;
  /** claim.payee (the admin-fixed payout owner) */
  payee: Address;
  decision: 0 | 1;
  riskScore: number;
  verdictHash: Uint8Array;
  tokenProgram?: Address;
  programId?: string;
}
export async function getAgentAttestInstructionAsync(i: AgentAttestInput): Promise<Instruction> {
  const tokenProgram = i.tokenProgram ?? TOKEN_PROGRAM;
  const budget = await findBudgetPda(i.club, i.categoryId, i.programId);
  const vault = await findVaultPda(i.club, i.programId);
  const payeeAta = await findAta(i.payee, i.mint, tokenProgram);
  return genAgentAttest(
    {
      agent: i.agent,
      club: i.club,
      claim: i.claim,
      budget,
      mint: i.mint,
      vault,
      payee: i.payee,
      payeeAta,
      tokenProgram,
      decision: i.decision,
      riskScore: i.riskScore,
      verdictHash: i.verdictHash,
    },
    cfg(i.programId),
  );
}

export interface ApproveClaimInput {
  approver: TransactionSigner;
  club: Address;
  claim: Address;
  categoryId: number;
  mint: Address;
  payee: Address;
  tokenProgram?: Address;
  programId?: string;
}
export async function getApproveClaimInstructionAsync(i: ApproveClaimInput): Promise<Instruction> {
  const tokenProgram = i.tokenProgram ?? TOKEN_PROGRAM;
  const budget = await findBudgetPda(i.club, i.categoryId, i.programId);
  const vault = await findVaultPda(i.club, i.programId);
  const payeeAta = await findAta(i.payee, i.mint, tokenProgram);
  return genApproveClaim(
    { approver: i.approver, club: i.club, claim: i.claim, budget, mint: i.mint, vault, payee: i.payee, payeeAta, tokenProgram },
    cfg(i.programId),
  );
}

export interface RejectClaimInput {
  signer: TransactionSigner;
  club: Address;
  claim: Address;
  reasonCode?: number;
  programId?: string;
}
export async function getRejectClaimInstructionAsync(i: RejectClaimInput): Promise<Instruction> {
  return genRejectClaim({ signer: i.signer, club: i.club, claim: i.claim, reasonCode: i.reasonCode ?? 0 }, cfg(i.programId));
}

export interface SetPausedInput {
  signer: TransactionSigner;
  club: Address;
  paused: boolean;
  programId?: string;
}
export async function getSetPausedInstructionAsync(i: SetPausedInput): Promise<Instruction> {
  return genSetPaused({ signer: i.signer, club: i.club, paused: i.paused }, cfg(i.programId));
}

export interface SetPolicyInput {
  admin: TransactionSigner;
  club: Address;
  approvers?: Address[] | null;
  threshold?: number | null;
  autoPayLimit?: number | bigint | null;
  agent?: Address | null;
  programId?: string;
}
export async function getSetPolicyInstructionAsync(i: SetPolicyInput): Promise<Instruction> {
  return genSetPolicy(
    {
      admin: i.admin,
      club: i.club,
      approvers: i.approvers ?? null,
      threshold: i.threshold ?? null,
      autoPayLimit: i.autoPayLimit ?? null,
      agent: i.agent ?? null,
    },
    cfg(i.programId),
  );
}

export interface SetDailyAutoCapInput {
  admin: TransactionSigner;
  club: Address;
  /** Base units per unix day; 0 = no cap. */
  cap: number | bigint;
  programId?: string;
}
export async function getSetDailyAutoCapInstructionAsync(i: SetDailyAutoCapInput): Promise<Instruction> {
  return genSetDailyAutoCap({ admin: i.admin, club: i.club, cap: i.cap }, cfg(i.programId));
}

/** Auto-paid so far on the current unix day (the on-chain counter counts as 0 once the day has rolled). */
export function autoSpentToday(club: Pick<ClubAccount, "autoDay" | "autoSpentToday">, nowSec: number = Math.floor(Date.now() / 1000)): number {
  return club.autoDay === Math.floor(nowSec / 86_400) ? club.autoSpentToday : 0;
}
