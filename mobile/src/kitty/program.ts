// ALL on-chain code for the Kitty app lives in this file: program id, PDA derivation, account
// decoding, instruction builders and the MWA sign-and-send flow.
//
// STATUS: written by hand against the program source (programs/kitty/src, Anchor 1.2.2) and
// docs/CONTRACT.md section 1, using the same @solana/kit codecs Codama generates, so every
// builder below can be swapped 1:1 for the generated one.
//
// TODO(codama): once idl/kitty.json exists run
//   cp ../idl/kitty.json anchor/target/idl/kitty.json   (and point anchor/codama.mjs at it)
//   npm run codama:js
// then replace the "Accounts" and "Instruction builders" sections with
//   import { fetchMaybeClub, fetchMaybeClaim, getApproveClaimInstructionAsync, getRejectClaimInstructionAsync } from '@project/anchor'
// Everything else (PDA helpers for tokens, the send flow, the hooks) stays as is.

import {
  AccountRole,
  addDecoderSizePrefix,
  address,
  appendTransactionMessageInstruction,
  assertIsTransactionMessageWithSingleSendingSigner,
  createTransactionMessage,
  fixDecoderSize,
  getAddressDecoder,
  getAddressEncoder,
  getArrayDecoder,
  getBase58Decoder,
  getBase64Encoder,
  getBooleanDecoder,
  getBytesDecoder,
  getI64Decoder,
  getProgramDerivedAddress,
  getStructDecoder,
  getU32Decoder,
  getU64Decoder,
  getU64Encoder,
  getU8Decoder,
  getUtf8Decoder,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signAndSendTransactionMessageWithSigners,
  signature,
  type AccountMeta,
  type AccountSignerMeta,
  type Address,
  type Instruction,
  type Rpc,
  type SolanaRpcApi,
  type TransactionSigner,
} from '@solana/kit'
import {
  createRecentSignatureConfirmationPromiseFactory,
  getTimeoutPromise,
  waitForRecentTransactionConfirmationUntilTimeout,
} from '@solana/transaction-confirmation'
import { sha256 } from '@noble/hashes/sha2.js'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { AppState } from 'react-native'
import { KITTY_PROGRAM_ID, POLL_INTERVAL_MS } from './config'
import { utf8Encode } from './utf8'

// ---------------------------------------------------------------------------------------------
// Program id + well-known programs
// ---------------------------------------------------------------------------------------------

export const SYSTEM_PROGRAM = address('11111111111111111111111111111111')
export const TOKEN_PROGRAM = address('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
export const TOKEN_2022_PROGRAM = address('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb')
export const ASSOCIATED_TOKEN_PROGRAM = address('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')

let runtimeProgramId: string | undefined

/** Set from GET /api/config at startup (the web side knows the deployed / local program id). */
export function setKittyProgramId(id: string | null | undefined) {
  runtimeProgramId = id || undefined
}

/** EXPO_PUBLIC_KITTY_PROGRAM_ID wins over the id advertised by the API. */
export function currentProgramId(): string | undefined {
  return KITTY_PROGRAM_ID ?? runtimeProgramId
}

export function isProgramConfigured(): boolean {
  return !!currentProgramId()
}

export function getKittyProgramAddress(): Address {
  const id = currentProgramId()
  if (!id) {
    // TODO(codama): fall back to KITTY_PROGRAM_ADDRESS from '@project/anchor' once the client is generated.
    throw new Error(
      'Kitty program id is not known. Start the web app (its /api/config advertises it) or set EXPO_PUBLIC_KITTY_PROGRAM_ID.',
    )
  }
  return address(id)
}

// ---------------------------------------------------------------------------------------------
// PDAs (CONTRACT section 1, seeds verified against programs/kitty/src/state.rs)
// ---------------------------------------------------------------------------------------------

const u64le = (n: bigint | number) => getU64Encoder().encode(BigInt(n))
const addr = (a: Address) => getAddressEncoder().encode(a)

export async function findClubPda(clubId: bigint | number): Promise<Address> {
  const [pda] = await getProgramDerivedAddress({
    programAddress: getKittyProgramAddress(),
    seeds: ['club', u64le(clubId)],
  })
  return pda
}

export async function findVaultPda(club: Address): Promise<Address> {
  const [pda] = await getProgramDerivedAddress({
    programAddress: getKittyProgramAddress(),
    seeds: ['vault', addr(club)],
  })
  return pda
}

export async function findBudgetPda(club: Address, categoryId: number): Promise<Address> {
  const [pda] = await getProgramDerivedAddress({
    programAddress: getKittyProgramAddress(),
    seeds: ['budget', addr(club), new Uint8Array([categoryId])],
  })
  return pda
}

export async function findMemberPda(club: Address, wallet: Address): Promise<Address> {
  const [pda] = await getProgramDerivedAddress({
    programAddress: getKittyProgramAddress(),
    seeds: ['member', addr(club), addr(wallet)],
  })
  return pda
}

export async function findClaimPda(club: Address, claimId: bigint | number): Promise<Address> {
  const [pda] = await getProgramDerivedAddress({
    programAddress: getKittyProgramAddress(),
    seeds: ['claim', addr(club), u64le(claimId)],
  })
  return pda
}

export async function findAssociatedTokenAddress(
  owner: Address,
  mint: Address,
  tokenProgram: Address = TOKEN_PROGRAM,
): Promise<Address> {
  const [pda] = await getProgramDerivedAddress({
    programAddress: ASSOCIATED_TOKEN_PROGRAM,
    seeds: [addr(owner), addr(tokenProgram), addr(mint)],
  })
  return pda
}

// ---------------------------------------------------------------------------------------------
// Accounts (Borsh layouts; field order is the Rust struct order)
// ---------------------------------------------------------------------------------------------

const anchorDiscriminator = (prefix: 'account' | 'global', name: string): Uint8Array =>
  sha256(utf8Encode(`${prefix}:${name}`)).slice(0, 8)

const hash32 = () => fixDecoderSize(getBytesDecoder(), 32)
const string32 = () => addDecoderSizePrefix(getUtf8Decoder(), getU32Decoder())

const clubDecoder = getStructDecoder([
  ['clubId', getU64Decoder()],
  ['admin', getAddressDecoder()],
  ['agent', getAddressDecoder()],
  ['mint', getAddressDecoder()],
  ['vault', getAddressDecoder()],
  ['approvers', getArrayDecoder(getAddressDecoder())],
  ['threshold', getU8Decoder()],
  ['approverEpoch', getU32Decoder()],
  ['autoPayLimit', getU64Decoder()],
  ['paused', getBooleanDecoder()],
  ['claimCount', getU64Decoder()],
  ['memberCount', getU32Decoder()],
  ['totalDeposited', getU64Decoder()],
  ['totalPaid', getU64Decoder()],
  ['name', string32()],
  ['bump', getU8Decoder()],
  ['vaultBump', getU8Decoder()],
])

const budgetDecoder = getStructDecoder([
  ['club', getAddressDecoder()],
  ['categoryId', getU8Decoder()],
  ['name', string32()],
  ['cap', getU64Decoder()],
  ['spent', getU64Decoder()],
  ['periodStart', getI64Decoder()],
  ['periodSecs', getI64Decoder()],
  ['bump', getU8Decoder()],
])

const claimDecoder = getStructDecoder([
  ['club', getAddressDecoder()],
  ['claimId', getU64Decoder()],
  ['member', getAddressDecoder()],
  ['payee', getAddressDecoder()],
  ['submitter', getAddressDecoder()],
  ['amount', getU64Decoder()],
  ['categoryId', getU8Decoder()],
  ['receiptHash', hash32()],
  ['fingerprint', hash32()],
  ['verdictHash', hash32()],
  ['riskScore', getU8Decoder()],
  ['status', getU8Decoder()],
  ['approvals', getU8Decoder()],
  ['approvalEpoch', getU32Decoder()],
  ['createdAt', getI64Decoder()],
  ['decidedAt', getI64Decoder()],
  ['paidAt', getI64Decoder()],
  ['bump', getU8Decoder()],
])

export type ClubAccount = ReturnType<typeof clubDecoder.decode>
export type BudgetAccount = ReturnType<typeof budgetDecoder.decode>
export type ClaimAccountRaw = ReturnType<typeof claimDecoder.decode>

export const CLAIM_STATUSES = ['Submitted', 'AgentApproved', 'AgentFlagged', 'Paid', 'Rejected'] as const
export type OnchainClaimStatus = (typeof CLAIM_STATUSES)[number]
export type ClaimAccount = Omit<ClaimAccountRaw, 'status'> & { status: OnchainClaimStatus }

function decodeAnchorAccount<T>(name: string, decoder: { decode: (b: Uint8Array) => T }, data: Uint8Array): T | null {
  const disc = anchorDiscriminator('account', name)
  if (data.length < 8 || disc.some((b, i) => data[i] !== b)) return null
  return decoder.decode(data.subarray(8))
}

type Rpcs = Rpc<SolanaRpcApi>

async function fetchAccountBytes(rpc: Rpcs, account: Address): Promise<Uint8Array | null> {
  const { value } = await rpc.getAccountInfo(account, { encoding: 'base64' }).send()
  if (!value) return null
  return new Uint8Array(getBase64Encoder().encode(value.data[0]))
}

export async function fetchClub(rpc: Rpcs, clubAddress: Address): Promise<ClubAccount | null> {
  const bytes = await fetchAccountBytes(rpc, clubAddress)
  return bytes ? decodeAnchorAccount('Club', clubDecoder, bytes) : null
}

export async function fetchBudget(rpc: Rpcs, budgetAddress: Address): Promise<BudgetAccount | null> {
  const bytes = await fetchAccountBytes(rpc, budgetAddress)
  return bytes ? decodeAnchorAccount('Budget', budgetDecoder, bytes) : null
}

function toClaim(raw: ClaimAccountRaw): ClaimAccount {
  return { ...raw, status: CLAIM_STATUSES[raw.status] ?? 'Submitted' }
}

export async function fetchClaim(rpc: Rpcs, claimAddress: Address): Promise<ClaimAccount | null> {
  const bytes = await fetchAccountBytes(rpc, claimAddress)
  const raw = bytes ? decodeAnchorAccount('Claim', claimDecoder, bytes) : null
  return raw ? toClaim(raw) : null
}

/** One RPC round trip for many claims of one club. Missing / undecodable accounts are skipped. */
export async function fetchClaimsByIds(
  rpc: Rpcs,
  clubAddress: Address,
  claimIds: bigint[],
): Promise<Map<string, { address: Address; claim: ClaimAccount }>> {
  const out = new Map<string, { address: Address; claim: ClaimAccount }>()
  if (claimIds.length === 0) return out
  const pdas = await Promise.all(claimIds.map((id) => findClaimPda(clubAddress, id)))
  for (let i = 0; i < pdas.length; i += 100) {
    const chunk = pdas.slice(i, i + 100)
    const { value } = await rpc.getMultipleAccounts(chunk, { encoding: 'base64' }).send()
    value.forEach((acc, j) => {
      if (!acc) return
      const raw = decodeAnchorAccount('Claim', claimDecoder, new Uint8Array(getBase64Encoder().encode(acc.data[0])))
      if (raw) out.set(raw.claimId.toString(), { address: chunk[j], claim: toClaim(raw) })
    })
  }
  return out
}

/** Which approver slot (bit index) a wallet holds in the club, or -1. */
export function approverIndex(club: Pick<ClubAccount, 'approvers'>, wallet: string | Address): number {
  return club.approvers.findIndex((a) => a === wallet)
}

/** Has `wallet` already approved this claim in the current approver epoch? */
export function hasApproved(
  club: Pick<ClubAccount, 'approvers' | 'approverEpoch'>,
  claim: Pick<ClaimAccount, 'approvals' | 'approvalEpoch'>,
  wallet: string | Address,
): boolean {
  const idx = approverIndex(club, wallet)
  if (idx < 0 || claim.approvalEpoch !== club.approverEpoch) return false
  return (claim.approvals & (1 << idx)) !== 0
}

/** Approvals that count today (the bitmap is void if the approver set changed). */
export function approvalCount(
  club: Pick<ClubAccount, 'approverEpoch'>,
  claim: Pick<ClaimAccount, 'approvals' | 'approvalEpoch'>,
): number {
  if (claim.approvalEpoch !== club.approverEpoch) return 0
  let n = 0
  for (let b = claim.approvals; b > 0; b >>= 1) n += b & 1
  return n
}

// ---------------------------------------------------------------------------------------------
// Instruction builders
// ---------------------------------------------------------------------------------------------

function signerMeta(signer: TransactionSigner, writable: boolean): AccountSignerMeta {
  return {
    address: signer.address,
    role: writable ? AccountRole.WRITABLE_SIGNER : AccountRole.READONLY_SIGNER,
    signer,
  }
}
const writable = (a: Address): AccountMeta => ({ address: a, role: AccountRole.WRITABLE })
const readonly = (a: Address): AccountMeta => ({ address: a, role: AccountRole.READONLY })

/** Reason codes for `reject_claim(reason_code u8)`. The program stores the code verbatim (event only). */
export const REJECT_REASONS = [
  { code: 0, label: 'Other' },
  { code: 1, label: 'Not a club expense' },
  { code: 2, label: 'Duplicate or suspicious' },
  { code: 3, label: 'Missing details' },
] as const

async function tokenProgramOf(rpc: Rpcs, mint: Address): Promise<Address> {
  const { value } = await rpc.getAccountInfo(mint, { encoding: 'base64' }).send()
  if (!value) throw new Error('Club mint account not found on this cluster')
  return value.owner
}

/**
 * approve_claim(). Account order = programs/kitty/src/instructions/approve_claim.rs:
 * approver(mut,signer), club(mut), claim(mut), budget(mut), mint, vault(mut), payee,
 * payee_ata(mut), token_program, associated_token_program, system_program.
 * The payee comes from the Claim account (fixed at submission), never from the UI.
 */
export async function buildApproveClaimInstruction(
  rpc: Rpcs,
  approver: TransactionSigner,
  args: { clubId: bigint; claimId: bigint },
): Promise<Instruction> {
  const programAddress = getKittyProgramAddress()
  const clubAddress = await findClubPda(args.clubId)
  const club = await fetchClub(rpc, clubAddress)
  if (!club) throw new Error(`Club ${args.clubId} not found on-chain (wrong cluster or program id?)`)
  const claimAddress = await findClaimPda(clubAddress, args.claimId)
  const claim = await fetchClaim(rpc, claimAddress)
  if (!claim) throw new Error(`Claim ${args.claimId} not found on-chain`)

  const budgetAddress = await findBudgetPda(clubAddress, claim.categoryId)
  const tokenProgram = await tokenProgramOf(rpc, club.mint)
  const payeeAta = await findAssociatedTokenAddress(claim.payee, club.mint, tokenProgram)

  return {
    programAddress,
    accounts: [
      signerMeta(approver, true),
      writable(clubAddress),
      writable(claimAddress),
      writable(budgetAddress),
      readonly(club.mint),
      writable(club.vault),
      readonly(claim.payee),
      writable(payeeAta),
      readonly(tokenProgram),
      readonly(ASSOCIATED_TOKEN_PROGRAM),
      readonly(SYSTEM_PROGRAM),
    ],
    data: anchorDiscriminator('global', 'approve_claim'),
  }
}

/** reject_claim(reason_code u8). Accounts: signer, club, claim(mut). Signer = approver or admin. */
export async function buildRejectClaimInstruction(
  signer: TransactionSigner,
  args: { clubId: bigint; claimId: bigint; reasonCode: number },
): Promise<Instruction> {
  const programAddress = getKittyProgramAddress()
  const clubAddress = await findClubPda(args.clubId)
  const claimAddress = await findClaimPda(clubAddress, args.claimId)
  const data = new Uint8Array(9)
  data.set(anchorDiscriminator('global', 'reject_claim'), 0)
  data[8] = args.reasonCode & 0xff
  return {
    programAddress,
    accounts: [signerMeta(signer, false), readonly(clubAddress), writable(claimAddress)],
    data,
  }
}

// ---------------------------------------------------------------------------------------------
// Error mapping (KittyError, in declaration order; Anchor custom errors start at 6000)
// ---------------------------------------------------------------------------------------------

const KITTY_ERRORS = [
  'Signer is not allowed to perform this action',
  "Signer is not one of the club's approvers",
  'Threshold must be between 1 and the number of approvers',
  'A club can have at most 5 approvers',
  'Approver list contains a duplicate key',
  'Name is too long',
  'Club is paused',
  'Amount must be greater than zero',
  'Member is not active',
  'Claim is not in a valid status for this action',
  'You already approved this claim',
  'Payment would exceed the category budget',
  'Arithmetic overflow',
  'Agent decision must be 0 (approve) or 1 (flag)',
  'Risk score must be 0..=100',
  'Token mint does not match the club mint',
]

/** Turn a thrown error (kit SolanaError, wallet error, RPC error) into one readable sentence. */
export function describeKittyError(error: unknown): string {
  const seen: unknown[] = []
  let cur: unknown = error
  while (cur && seen.length < 6 && !seen.includes(cur)) {
    seen.push(cur)
    cur = (cur as { cause?: unknown }).cause
  }
  for (const e of seen) {
    const ctx = (e as { context?: { code?: unknown } }).context
    const code = typeof ctx?.code === 'number' ? ctx.code : undefined
    const msg = e instanceof Error ? e.message : String(e)
    const m = /custom program error[: #]*(0x[0-9a-f]+|[0-9]+)/i.exec(msg)
    const parsed = code ?? (m ? (m[1].startsWith('0x') ? parseInt(m[1], 16) : parseInt(m[1], 10)) : undefined)
    if (parsed !== undefined && parsed >= 6000 && parsed - 6000 < KITTY_ERRORS.length) {
      return KITTY_ERRORS[parsed - 6000]
    }
  }
  const first = error instanceof Error ? error.message : typeof error === 'string' ? error : 'Unknown error'
  if (/cancel|declin|reject/i.test(first)) return 'Request was declined in the wallet'
  return first
}

// ---------------------------------------------------------------------------------------------
// Hooks: reads
// ---------------------------------------------------------------------------------------------

/** On-chain Club account (approvers, threshold, mint, vault, paused...). Polls like the rest of the app. */
export function useOnchainClub(clubId: bigint | null | undefined) {
  const { chain, client } = useMobileWallet()
  return useQuery({
    enabled: clubId !== null && clubId !== undefined && isProgramConfigured(),
    queryKey: ['onchain-club', chain, clubId?.toString()],
    refetchInterval: POLL_INTERVAL_MS,
    queryFn: async () => {
      const clubAddress = await findClubPda(clubId as bigint)
      const club = await fetchClub(client.rpc, clubAddress)
      return club ? { address: clubAddress, club } : null
    },
  })
}

/** On-chain Claim accounts (approval bitmap, payee, status) for the given claim ids. */
export function useOnchainClaims(clubId: bigint | null | undefined, claimIds: bigint[]) {
  const { chain, client } = useMobileWallet()
  const key = claimIds.map((c) => c.toString()).join(',')
  return useQuery({
    enabled: clubId !== null && clubId !== undefined && isProgramConfigured() && claimIds.length > 0,
    queryKey: ['onchain-claims', chain, clubId?.toString(), key],
    refetchInterval: POLL_INTERVAL_MS,
    queryFn: async () => fetchClaimsByIds(client.rpc, await findClubPda(clubId as bigint), claimIds),
  })
}

// ---------------------------------------------------------------------------------------------
// Hooks: writes (Mobile Wallet Adapter sign + send)
// ---------------------------------------------------------------------------------------------

/**
 * MWA flow, same as the template's counter demo:
 *   blockhash -> ONE sending signer (fee payer AND instruction signer) -> compile message ->
 *   signAndSendTransactionMessageWithSigners() opens the wallet, the user approves, the WALLET submits ->
 *   wait for this app to be foregrounded again (Android blocks the network while the wallet is in front) ->
 *   confirm the signature on the cluster.
 */
export function useKittyProgram() {
  const { account, chain, client, getTransactionSigner } = useMobileWallet()
  const queryClient = useQueryClient()

  async function sendInstruction(createInstruction: (signer: TransactionSigner) => Promise<Instruction>) {
    if (!account) throw new Error('Wallet not connected')
    const {
      context: { slot: minContextSlot },
      value: latestBlockhash,
    } = await client.rpc.getLatestBlockhash().send()

    const signer = getTransactionSigner(account.address, minContextSlot)
    const instruction = await createInstruction(signer)

    const message = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(signer, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, m),
      (m) => appendTransactionMessageInstruction(instruction, m),
    )
    assertIsTransactionMessageWithSingleSendingSigner(message)

    const signatureBytes = await signAndSendTransactionMessageWithSigners(message)
    const transactionSignature = signature(getBase58Decoder().decode(signatureBytes))

    if (AppState.currentState !== 'active') {
      await new Promise<void>((resolve) => {
        const subscription = AppState.addEventListener('change', (state) => {
          if (state === 'active') {
            subscription.remove()
            resolve()
          }
        })
      })
    }
    await waitForRecentTransactionConfirmationUntilTimeout({
      commitment: 'confirmed',
      getRecentSignatureConfirmationPromise: createRecentSignatureConfirmationPromiseFactory(client),
      getTimeoutPromise,
      signature: transactionSignature,
    })
    return transactionSignature
  }

  // Refresh even on failure: the wallet may have submitted after the app stopped waiting.
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['club'] }),
      queryClient.invalidateQueries({ queryKey: ['onchain-club', chain] }),
      queryClient.invalidateQueries({ queryKey: ['onchain-claims', chain] }),
    ])

  return {
    /** Builds approve_claim from the on-chain Club/Claim accounts, signs + sends it through MWA. Returns the signature. */
    approveClaim: (v: { clubId: bigint; claimId: bigint }) =>
      sendInstruction((signer) => buildApproveClaimInstruction(client.rpc, signer, v)),
    /** Builds reject_claim(reason_code), signs + sends it through MWA. Returns the signature. */
    rejectClaim: (v: { clubId: bigint; claimId: bigint; reasonCode: number }) =>
      sendInstruction((signer) => buildRejectClaimInstruction(signer, v)),
    refresh,
  }
}
