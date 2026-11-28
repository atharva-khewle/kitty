// ALL on-chain code for the Kitty app lives in this file: program id, PDA derivation, account
// decoding, instruction builders and the MWA sign-and-send flow.
//
// The account layouts, discriminators and instruction builders come from the Codama client rendered from
// idl/kitty.json (npm run kitty:idl -> anchor/src/client/js/generated), so they cannot drift from the program.
// This module adds what the IDL cannot express (Budget / Claim PDAs), the program-id override used by the app
// and the tests, friendly error messages, the React hooks and the MWA send flow.

import {
  address,
  appendTransactionMessageInstruction,
  assertIsTransactionMessageWithSingleSendingSigner,
  createTransactionMessage,
  getAddressEncoder,
  getBase58Decoder,
  getBase64Encoder,
  getProgramDerivedAddress,
  getU64Encoder,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signAndSendTransactionMessageWithSigners,
  signature,
  type Address,
  type Instruction,
  type ReadonlyUint8Array,
  type Rpc,
  type SolanaRpcApi,
  type TransactionSigner,
} from '@solana/kit'
import {
  createRecentSignatureConfirmationPromiseFactory,
  getTimeoutPromise,
  waitForRecentTransactionConfirmationUntilTimeout,
} from '@solana/transaction-confirmation'
import {
  BUDGET_DISCRIMINATOR,
  CLAIM_DISCRIMINATOR,
  CLUB_DISCRIMINATOR,
  findClubPda as generatedFindClubPda,
  findMemberPda as generatedFindMemberPda,
  findVaultPda as generatedFindVaultPda,
  getApproveClaimInstructionAsync,
  getBudgetDecoder,
  getClaimDecoder,
  getClubDecoder,
  getRejectClaimInstruction,
  type Budget,
  type Claim,
  type Club,
} from '../../anchor/src/client/js'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { AppState } from 'react-native'
import { KITTY_PROGRAM_ID, POLL_INTERVAL_MS } from './config'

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
// PDAs (CONTRACT section 1). Club / vault / member come from the generated client; Budget (seeded by an
// instruction argument) and Claim (seeded by club.claim_count) are not in the IDL's PDA list.
// ---------------------------------------------------------------------------------------------

const u64le = (n: bigint | number) => getU64Encoder().encode(BigInt(n))
const addr = (a: Address) => getAddressEncoder().encode(a)
const programConfig = () => ({ programAddress: getKittyProgramAddress() })

export async function findClubPda(clubId: bigint | number): Promise<Address> {
  return (await generatedFindClubPda({ clubId }, programConfig()))[0]
}

export async function findVaultPda(club: Address): Promise<Address> {
  return (await generatedFindVaultPda({ club }, programConfig()))[0]
}

export async function findBudgetPda(club: Address, categoryId: number): Promise<Address> {
  const [pda] = await getProgramDerivedAddress({
    programAddress: getKittyProgramAddress(),
    seeds: ['budget', addr(club), new Uint8Array([categoryId])],
  })
  return pda
}

export async function findMemberPda(club: Address, wallet: Address): Promise<Address> {
  return (await generatedFindMemberPda({ club, wallet }, programConfig()))[0]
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
// Accounts (decoded with the generated codecs; the discriminator is checked here so a wrong account => null)
// ---------------------------------------------------------------------------------------------

export type ClubAccount = Club
export type BudgetAccount = Budget
export type ClaimAccountRaw = Claim

export const CLAIM_STATUSES = ['Submitted', 'AgentApproved', 'AgentFlagged', 'Paid', 'Rejected'] as const
export type OnchainClaimStatus = (typeof CLAIM_STATUSES)[number]
export type ClaimAccount = Omit<ClaimAccountRaw, 'status'> & { status: OnchainClaimStatus }

function decodeAnchorAccount<T>(
  discriminator: ReadonlyUint8Array,
  decoder: { decode: (b: Uint8Array) => T },
  data: Uint8Array,
): T | null {
  if (data.length < 8 || discriminator.some((b, i) => data[i] !== b)) return null
  return decoder.decode(data)
}

type Rpcs = Rpc<SolanaRpcApi>

async function fetchAccountBytes(rpc: Rpcs, account: Address): Promise<Uint8Array | null> {
  const { value } = await rpc.getAccountInfo(account, { encoding: 'base64' }).send()
  if (!value) return null
  return new Uint8Array(getBase64Encoder().encode(value.data[0]))
}

export async function fetchClub(rpc: Rpcs, clubAddress: Address): Promise<ClubAccount | null> {
  const bytes = await fetchAccountBytes(rpc, clubAddress)
  return bytes ? decodeAnchorAccount(CLUB_DISCRIMINATOR, getClubDecoder(), bytes) : null
}

export async function fetchBudget(rpc: Rpcs, budgetAddress: Address): Promise<BudgetAccount | null> {
  const bytes = await fetchAccountBytes(rpc, budgetAddress)
  return bytes ? decodeAnchorAccount(BUDGET_DISCRIMINATOR, getBudgetDecoder(), bytes) : null
}

function toClaim(raw: ClaimAccountRaw): ClaimAccount {
  return { ...raw, status: CLAIM_STATUSES[raw.status] ?? 'Submitted' }
}

export async function fetchClaim(rpc: Rpcs, claimAddress: Address): Promise<ClaimAccount | null> {
  const bytes = await fetchAccountBytes(rpc, claimAddress)
  const raw = bytes ? decodeAnchorAccount(CLAIM_DISCRIMINATOR, getClaimDecoder(), bytes) : null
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
      const raw = decodeAnchorAccount(
        CLAIM_DISCRIMINATOR,
        getClaimDecoder(),
        new Uint8Array(getBase64Encoder().encode(acc.data[0])),
      )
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
// Instruction builders (generated builders + the accounts the IDL cannot derive)
// ---------------------------------------------------------------------------------------------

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
 * approve_claim(). The payee comes from the Claim account (fixed at submission), never from the UI; the
 * budget, vault and payee ATA are derived from the on-chain Club / Claim accounts.
 */
export async function buildApproveClaimInstruction(
  rpc: Rpcs,
  approver: TransactionSigner,
  args: { clubId: bigint; claimId: bigint },
): Promise<Instruction> {
  const clubAddress = await findClubPda(args.clubId)
  const club = await fetchClub(rpc, clubAddress)
  if (!club) throw new Error(`Club ${args.clubId} not found on-chain (wrong cluster or program id?)`)
  const claimAddress = await findClaimPda(clubAddress, args.claimId)
  const claim = await fetchClaim(rpc, claimAddress)
  if (!claim) throw new Error(`Claim ${args.claimId} not found on-chain`)

  const budget = await findBudgetPda(clubAddress, claim.categoryId)
  const tokenProgram = await tokenProgramOf(rpc, club.mint)
  const payeeAta = await findAssociatedTokenAddress(claim.payee, club.mint, tokenProgram)

  return getApproveClaimInstructionAsync(
    {
      approver,
      club: clubAddress,
      claim: claimAddress,
      budget,
      mint: club.mint,
      vault: club.vault,
      payee: claim.payee,
      payeeAta,
      tokenProgram,
    },
    programConfig(),
  )
}

/** reject_claim(reason_code u8). Signer = approver or admin. */
export async function buildRejectClaimInstruction(
  signer: TransactionSigner,
  args: { clubId: bigint; claimId: bigint; reasonCode: number },
): Promise<Instruction> {
  const clubAddress = await findClubPda(args.clubId)
  const claimAddress = await findClaimPda(clubAddress, args.claimId)
  return getRejectClaimInstruction(
    { signer, club: clubAddress, claim: claimAddress, reasonCode: args.reasonCode & 0xff },
    programConfig(),
  )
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
  'You cannot approve a claim filed for yourself',
]

/** Best-effort text of anything that can be thrown: Error, native module error ({ code, message }), string, object. */
function textOf(e: unknown): string {
  if (typeof e === 'string') return e.trim()
  if (e && typeof e === 'object') {
    const o = e as { message?: unknown; code?: unknown; name?: unknown }
    if (typeof o.message === 'string' && o.message.trim()) return o.message.trim()
    // Native MWA failures (e.g. java.util.concurrent.CancellationException) can arrive with an empty message.
    const bits = [o.name, o.code].filter((x): x is string | number => typeof x === 'string' || typeof x === 'number')
    const label = bits.filter((b) => b !== 'Error' && String(b).length > 0).join(' ')
    if (label) return label
    const str = String(e)
    if (str && str !== '[object Object]' && str !== 'Error') return str
  }
  return ''
}

/**
 * Turn a thrown error (kit SolanaError, wallet / MWA error, RPC error) into one readable sentence.
 * Never returns an empty string: callers show it directly and an empty error used to look like "nothing happened".
 */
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
    const msg = textOf(e)
    const m = /custom program error[: #]*(0x[0-9a-f]+|[0-9]+)/i.exec(msg)
    const parsed = code ?? (m ? (m[1].startsWith('0x') ? parseInt(m[1], 16) : parseInt(m[1], 10)) : undefined)
    if (parsed !== undefined && parsed >= 6000 && parsed - 6000 < KITTY_ERRORS.length) {
      return KITTY_ERRORS[parsed - 6000]
    }
  }
  const all = seen.map(textOf).filter(Boolean)
  const first = all[0] ?? ''
  const joined = all.join(' | ')
  // java.util.concurrent.CancellationException = the wallet gave up, e.g. it could not reach the cluster to send.
  if (/cancellation/i.test(joined)) {
    return 'The wallet cancelled the request: it could not send the transaction. Check that it is on the same network, then try again.'
  }
  if (/cancel|declin|reject/i.test(joined)) return 'Request was declined in the wallet'
  // MWA errors arrive as "<code>/<message>" (e.g. "-4/transactions not submitted"): the code means nothing to a user.
  if (first) return first.replace(/^-?\d+\//, '')
  return 'The wallet request failed without a message. Check that the wallet is open and on the same network, then try again.'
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
