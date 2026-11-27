/**
 * Thin hand-written client for the `kitty` Anchor program.
 *
 * Function names mirror what Codama generates from idl/kitty.json (getInitClubInstructionAsync, ...),
 * and the account order / names / arg order are copied from programs/kitty/src (the source of truth
 * until `npm run codama` has rendered src/generated/kitty). To swap to generated code later, re-export
 * from "@/generated/kitty" here: callers only import from this module.
 *
 * Isomorphic: used by browser wallets (init_club, approve_claim, ...) and by the server relayer
 * (submit_claim + agent_attest).
 */
import {
  AccountRole,
  address,
  getAddressDecoder,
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
import { PROGRAM_ID } from "./config";
import { sha256Bytes } from "./canonical";

export const SYSTEM_PROGRAM = address("11111111111111111111111111111111");
export const TOKEN_PROGRAM = address("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const ASSOCIATED_TOKEN_PROGRAM = address("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

export type KittyRpc = Rpc<GetAccountInfoApi>;

export function programAddress(programId: string = PROGRAM_ID): Address {
  if (!programId) throw new Error("NEXT_PUBLIC_KITTY_PROGRAM_ID is not set");
  return address(programId);
}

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

export const findClubPda = (clubId: number | bigint, programId?: string) =>
  pda([enc.encode("club"), u64le(clubId)], programId);
export const findVaultPda = (club: Address, programId?: string) =>
  pda([enc.encode("vault"), addrEnc.encode(club)], programId);
export const findBudgetPda = (club: Address, categoryId: number, programId?: string) =>
  pda([enc.encode("budget"), addrEnc.encode(club), Uint8Array.of(categoryId)], programId);
export const findMemberPda = (club: Address, wallet: Address, programId?: string) =>
  pda([enc.encode("member"), addrEnc.encode(club), addrEnc.encode(wallet)], programId);
export const findClaimPda = (club: Address, claimId: number | bigint, programId?: string) =>
  pda([enc.encode("claim"), addrEnc.encode(club), u64le(claimId)], programId);
export const findReceiptSeenPda = (fingerprint: Uint8Array, programId?: string) =>
  pda([enc.encode("receipt"), fingerprint], programId);

export async function findAta(owner: Address, mint: Address, tokenProgram: Address = TOKEN_PROGRAM): Promise<Address> {
  const [a] = await getProgramDerivedAddress({
    programAddress: ASSOCIATED_TOKEN_PROGRAM,
    seeds: [addrEnc.encode(owner), addrEnc.encode(tokenProgram), addrEnc.encode(mint)],
  });
  return a;
}

// ─────────────────────────────── Borsh helpers ───────────────────────────────

class Writer {
  private chunks: Uint8Array[] = [];
  raw(b: Uint8Array) {
    this.chunks.push(b);
    return this;
  }
  u8(n: number) {
    return this.raw(Uint8Array.of(n));
  }
  bool(b: boolean) {
    return this.u8(b ? 1 : 0);
  }
  u32(n: number) {
    const o = new Uint8Array(4);
    new DataView(o.buffer).setUint32(0, n, true);
    return this.raw(o);
  }
  u64(n: number | bigint) {
    return this.raw(u64le(n));
  }
  i64(n: number | bigint) {
    const o = new Uint8Array(8);
    new DataView(o.buffer).setBigInt64(0, BigInt(n), true);
    return this.raw(o);
  }
  pubkey(a: Address) {
    return this.raw(new Uint8Array(addrEnc.encode(a)));
  }
  bytes32(b: Uint8Array) {
    if (b.length !== 32) throw new Error("expected 32 bytes");
    return this.raw(b);
  }
  string(s: string) {
    const b = enc.encode(s);
    return this.u32(b.length).raw(b);
  }
  vecPubkey(list: Address[]) {
    this.u32(list.length);
    list.forEach((a) => this.pubkey(a));
    return this;
  }
  option<T>(v: T | null | undefined, write: (w: Writer, v: T) => void) {
    if (v === null || v === undefined) return this.u8(0);
    this.u8(1);
    write(this, v);
    return this;
  }
  done(): Uint8Array {
    const len = this.chunks.reduce((a, c) => a + c.length, 0);
    const out = new Uint8Array(len);
    let o = 0;
    for (const c of this.chunks) {
      out.set(c, o);
      o += c.length;
    }
    return out;
  }
}

class Reader {
  private o = 8; // skip Anchor discriminator
  private dv: DataView;
  constructor(private b: Uint8Array) {
    this.dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }
  u8() {
    return this.b[this.o++];
  }
  bool() {
    return this.u8() === 1;
  }
  u32() {
    const v = this.dv.getUint32(this.o, true);
    this.o += 4;
    return v;
  }
  u64(): number {
    const v = this.dv.getBigUint64(this.o, true);
    this.o += 8;
    return Number(v);
  }
  i64(): number {
    const v = this.dv.getBigInt64(this.o, true);
    this.o += 8;
    return Number(v);
  }
  pubkey(): Address {
    const v = getAddressDecoder().decode(this.b.slice(this.o, this.o + 32));
    this.o += 32;
    return v;
  }
  bytes(n: number) {
    const v = this.b.slice(this.o, this.o + n);
    this.o += n;
    return v;
  }
  string() {
    const n = this.u32();
    return new TextDecoder().decode(this.bytes(n));
  }
}

const discCache = new Map<string, Uint8Array>();
async function disc(kind: "global" | "account", name: string): Promise<Uint8Array> {
  const key = `${kind}:${name}`;
  let d = discCache.get(key);
  if (!d) {
    d = (await sha256Bytes(key)).slice(0, 8);
    discCache.set(key, d);
  }
  return d;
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

async function checkDisc(bytes: Uint8Array, name: string) {
  const d = await disc("account", name);
  for (let i = 0; i < 8; i++) if (bytes[i] !== d[i]) throw new Error(`not a ${name} account (discriminator mismatch)`);
}

export async function decodeClub(bytes: Uint8Array): Promise<ClubAccount> {
  await checkDisc(bytes, "Club");
  const r = new Reader(bytes);
  const clubId = r.u64();
  const admin = r.pubkey();
  const agent = r.pubkey();
  const mint = r.pubkey();
  const vault = r.pubkey();
  const n = r.u32();
  const approvers: Address[] = [];
  for (let i = 0; i < n; i++) approvers.push(r.pubkey());
  return {
    clubId,
    admin,
    agent,
    mint,
    vault,
    approvers,
    threshold: r.u8(),
    approverEpoch: r.u32(),
    autoPayLimit: r.u64(),
    paused: r.bool(),
    claimCount: r.u64(),
    memberCount: r.u32(),
    totalDeposited: r.u64(),
    totalPaid: r.u64(),
    name: r.string(),
  };
}

export async function decodeBudget(bytes: Uint8Array): Promise<BudgetAccount> {
  await checkDisc(bytes, "Budget");
  const r = new Reader(bytes);
  return {
    club: r.pubkey(),
    categoryId: r.u8(),
    name: r.string(),
    cap: r.u64(),
    spent: r.u64(),
    periodStart: r.i64(),
    periodSecs: r.i64(),
  };
}

export async function decodeMember(bytes: Uint8Array): Promise<MemberAccount> {
  await checkDisc(bytes, "Member");
  const r = new Reader(bytes);
  return { club: r.pubkey(), wallet: r.pubkey(), payout: r.pubkey(), active: r.bool(), addedAt: r.i64() };
}

export async function decodeClaim(bytes: Uint8Array): Promise<ClaimAccount> {
  await checkDisc(bytes, "Claim");
  const r = new Reader(bytes);
  return {
    club: r.pubkey(),
    claimId: r.u64(),
    member: r.pubkey(),
    payee: r.pubkey(),
    submitter: r.pubkey(),
    amount: r.u64(),
    categoryId: r.u8(),
    receiptHash: r.bytes(32),
    fingerprint: r.bytes(32),
    verdictHash: r.bytes(32),
    riskScore: r.u8(),
    status: CLAIM_STATUS[r.u8()] ?? "Submitted",
    approvals: r.u8(),
    approvalEpoch: r.u32(),
    createdAt: r.i64(),
    decidedAt: r.i64(),
    paidAt: r.i64(),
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

type Meta = { address: Address; role: AccountRole; signer?: TransactionSigner };
const R = (a: Address): Meta => ({ address: a, role: AccountRole.READONLY });
const W = (a: Address): Meta => ({ address: a, role: AccountRole.WRITABLE });
const RS = (s: TransactionSigner): Meta => ({ address: s.address, role: AccountRole.READONLY_SIGNER, signer: s });
const WS = (s: TransactionSigner): Meta => ({ address: s.address, role: AccountRole.WRITABLE_SIGNER, signer: s });

async function ix(name: string, accounts: Meta[], data: Uint8Array, programId?: string): Promise<Instruction> {
  const d = await disc("global", name);
  const payload = new Uint8Array(8 + data.length);
  payload.set(d, 0);
  payload.set(data, 8);
  return { programAddress: programAddress(programId), accounts, data: payload } as unknown as Instruction;
}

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
export async function getInitClubInstructionAsync(i: InitClubInput) {
  const club = await findClubPda(i.clubId, i.programId);
  const vault = await findVaultPda(club, i.programId);
  const data = new Writer()
    .u64(i.clubId)
    .string(i.name)
    .vecPubkey(i.approvers)
    .u8(i.threshold)
    .u64(i.autoPayLimit)
    .pubkey(i.agent)
    .done();
  return ix(
    "init_club",
    [WS(i.admin), W(club), R(i.mint), W(vault), R(i.tokenProgram ?? TOKEN_PROGRAM), R(SYSTEM_PROGRAM)],
    data,
    i.programId,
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
export async function getSetBudgetInstructionAsync(i: SetBudgetInput) {
  const budget = await findBudgetPda(i.club, i.categoryId, i.programId);
  const data = new Writer().u8(i.categoryId).string(i.name).u64(i.cap).i64(i.periodSecs).done();
  return ix("set_budget", [WS(i.admin), R(i.club), W(budget), R(SYSTEM_PROGRAM)], data, i.programId);
}

export interface AddMemberInput {
  admin: TransactionSigner;
  club: Address;
  wallet: Address;
  payout: Address;
  programId?: string;
}
export async function getAddMemberInstructionAsync(i: AddMemberInput) {
  const member = await findMemberPda(i.club, i.wallet, i.programId);
  const data = new Writer().pubkey(i.wallet).pubkey(i.payout).done();
  return ix("add_member", [WS(i.admin), W(i.club), W(member), R(SYSTEM_PROGRAM)], data, i.programId);
}

export interface SetMemberActiveInput {
  admin: TransactionSigner;
  club: Address;
  wallet: Address;
  active: boolean;
  programId?: string;
}
export async function getSetMemberActiveInstructionAsync(i: SetMemberActiveInput) {
  const member = await findMemberPda(i.club, i.wallet, i.programId);
  return ix("set_member_active", [RS(i.admin), R(i.club), W(member)], new Writer().bool(i.active).done(), i.programId);
}

export interface DepositInput {
  depositor: TransactionSigner;
  club: Address;
  mint: Address;
  amount: number | bigint;
  tokenProgram?: Address;
  programId?: string;
}
export async function getDepositInstructionAsync(i: DepositInput) {
  const tokenProgram = i.tokenProgram ?? TOKEN_PROGRAM;
  const vault = await findVaultPda(i.club, i.programId);
  const depositorAta = await findAta(i.depositor.address, i.mint, tokenProgram);
  return ix(
    "deposit",
    [RS(i.depositor), W(i.club), R(i.mint), W(depositorAta), W(vault), R(tokenProgram)],
    new Writer().u64(i.amount).done(),
    i.programId,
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
export async function getSubmitClaimInstructionAsync(i: SubmitClaimInput) {
  const member = await findMemberPda(i.club, i.memberWallet, i.programId);
  const budget = await findBudgetPda(i.club, i.categoryId, i.programId);
  const receiptSeen = await findReceiptSeenPda(i.fingerprint, i.programId);
  const data = new Writer().u64(i.amount).u8(i.categoryId).bytes32(i.receiptHash).bytes32(i.fingerprint).done();
  return ix(
    "submit_claim",
    [WS(i.submitter), W(i.club), R(member), R(budget), W(i.claim), W(receiptSeen), R(SYSTEM_PROGRAM)],
    data,
    i.programId,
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
export async function getAgentAttestInstructionAsync(i: AgentAttestInput) {
  const tokenProgram = i.tokenProgram ?? TOKEN_PROGRAM;
  const budget = await findBudgetPda(i.club, i.categoryId, i.programId);
  const vault = await findVaultPda(i.club, i.programId);
  const payeeAta = await findAta(i.payee, i.mint, tokenProgram);
  const data = new Writer().u8(i.decision).u8(i.riskScore).bytes32(i.verdictHash).done();
  return ix(
    "agent_attest",
    [
      WS(i.agent),
      W(i.club),
      W(i.claim),
      W(budget),
      R(i.mint),
      W(vault),
      R(i.payee),
      W(payeeAta),
      R(tokenProgram),
      R(ASSOCIATED_TOKEN_PROGRAM),
      R(SYSTEM_PROGRAM),
    ],
    data,
    i.programId,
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
export async function getApproveClaimInstructionAsync(i: ApproveClaimInput) {
  const tokenProgram = i.tokenProgram ?? TOKEN_PROGRAM;
  const budget = await findBudgetPda(i.club, i.categoryId, i.programId);
  const vault = await findVaultPda(i.club, i.programId);
  const payeeAta = await findAta(i.payee, i.mint, tokenProgram);
  return ix(
    "approve_claim",
    [
      WS(i.approver),
      W(i.club),
      W(i.claim),
      W(budget),
      R(i.mint),
      W(vault),
      R(i.payee),
      W(payeeAta),
      R(tokenProgram),
      R(ASSOCIATED_TOKEN_PROGRAM),
      R(SYSTEM_PROGRAM),
    ],
    new Uint8Array(0),
    i.programId,
  );
}

export interface RejectClaimInput {
  signer: TransactionSigner;
  club: Address;
  claim: Address;
  reasonCode?: number;
  programId?: string;
}
export async function getRejectClaimInstructionAsync(i: RejectClaimInput) {
  return ix("reject_claim", [RS(i.signer), R(i.club), W(i.claim)], new Writer().u8(i.reasonCode ?? 0).done(), i.programId);
}

export interface SetPausedInput {
  signer: TransactionSigner;
  club: Address;
  paused: boolean;
  programId?: string;
}
export async function getSetPausedInstructionAsync(i: SetPausedInput) {
  return ix("set_paused", [RS(i.signer), W(i.club)], new Writer().bool(i.paused).done(), i.programId);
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
export async function getSetPolicyInstructionAsync(i: SetPolicyInput) {
  const data = new Writer()
    .option(i.approvers, (w, v) => w.vecPubkey(v))
    .option(i.threshold, (w, v) => w.u8(v))
    .option(i.autoPayLimit, (w, v) => w.u64(v))
    .option(i.agent, (w, v) => w.pubkey(v))
    .done();
  return ix("set_policy", [RS(i.admin), W(i.club)], data, i.programId);
}
