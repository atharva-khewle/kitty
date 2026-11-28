/* eslint-disable import/first -- vi.mock calls must precede the imports they replace */
// Pure-logic tests (no device, no network). Run: npx vitest run src/kitty
// They pin the three places where the phone must agree byte-for-byte with other components:
//   1. wallet auth (session token + per-request signature) <-> web/src/server/auth.ts
//   2. account layouts + PDAs + instruction accounts      <-> programs/kitty/src
//   3. API response normalisation                          <-> web/src/lib/types.ts
import {
  address,
  generateKeyPair,
  getAddressEncoder,
  getAddressFromPublicKey,
  getBase58Encoder,
  getU64Encoder,
  signBytes,
  verifySignature,
  type Address,
  type TransactionSigner,
} from '@solana/kit'
import { sha256 } from '@noble/hashes/sha2.js'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-native', () => ({ AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } }))
vi.mock('@wallet-ui/react-native-kit', () => ({ useMobileWallet: () => ({}) }))
vi.mock('expo/fetch', () => ({
  fetch: () => {
    throw new Error('no network in tests')
  },
}))
vi.mock('./config', async (orig) => ({
  ...(await orig<typeof import('./config')>()),
  KITTY_PROGRAM_ID: 'KittyProgram1111111111111111111111111111111',
}))

import { authMessage, buildAuthHeaders, createSession, extractSignature, sessionMessage, sha256Hex } from './api'
import { formatUsdc, parseUsdc } from './format'
import { clearSession, loadSession, saveSession, SESSION_STORAGE_KEY, type KeyValueStore } from './session-store'
import {
  ASSOCIATED_TOKEN_PROGRAM,
  buildApproveClaimInstruction,
  buildRejectClaimInstruction,
  describeKittyError,
  fetchClaim,
  fetchClub,
  findAssociatedTokenAddress,
  findBudgetPda,
  findClaimPda,
  findClubPda,
  TOKEN_PROGRAM,
} from './program'
import { normalizeClaim, normalizeClubResponse, normalizeStatus } from './types'
import { utf8Encode } from './utf8'

const utf8 = utf8Encode
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64')

async function makeWallet() {
  const kp = await generateKeyPair()
  const wallet = await getAddressFromPublicKey(kp.publicKey)
  const sign = async (msg: Uint8Array) => new Uint8Array(await signBytes(kp.privateKey, msg))
  return { kp, wallet, sign }
}

describe('amounts', () => {
  it('parses and formats USDC base units', () => {
    expect(parseUsdc('12.5')).toBe(12_500_000n)
    expect(parseUsdc('0.000001')).toBe(1n)
    expect(parseUsdc('0')).toBeNull()
    expect(parseUsdc('1.2345678')).toBeNull()
    expect(parseUsdc('abc')).toBeNull()
    expect(formatUsdc(12_500_000)).toBe('12.50')
    expect(formatUsdc(1n)).toBe('0.00')
  })
})

describe('wallet auth matches web/src/server/auth.ts', () => {
  it('sha256Hex of the empty body', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  })

  it('session token decodes like decodeSession and the signature verifies over sessionMessage', async () => {
    const { kp, wallet, sign } = await makeWallet()
    const s = await createSession(wallet, sign)
    // server: decodeSession
    const b64u = s.token.replace(/-/g, '+').replace(/_/g, '/')
    const json = Buffer.from(b64u + '='.repeat((4 - (b64u.length % 4)) % 4), 'base64').toString('utf8')
    const t = JSON.parse(json) as { w: string; exp: number; sig: string }
    expect(t.w).toBe(wallet)
    expect(t.exp).toBe(s.exp)
    expect(t.exp - Date.now()).toBeLessThanOrEqual(61 * 60 * 1000)
    // server: verify(sessionMessage(t.w, t.exp), sig, pub)
    const sig = new Uint8Array(Buffer.from(t.sig, 'base64'))
    expect(sig.length).toBe(64)
    expect(await verifySignature(kp.publicKey, sig as never, utf8(sessionMessage(t.w, t.exp)) as never)).toBe(true)
  })

  it('session message text is exactly the one the server rebuilds', () => {
    const exp = Date.UTC(2026, 10, 28, 12, 0, 0)
    expect(sessionMessage('W', exp)).toBe(
      'Sign in to Kitty\n\nWallet: W\nValid until: 2026-11-28T12:00:00.000Z\n\nThis signature does not move funds or cost anything.',
    )
  })

  it('per-request headers: signature verifies over kitty:<ts>:<sha256(body)>', async () => {
    const { kp, wallet, sign } = await makeWallet()
    const body = JSON.stringify({ clubId: 'c', contentType: 'image/jpeg' })
    const h = await buildAuthHeaders(wallet, body, sign)
    expect(h['x-kitty-wallet']).toBe(wallet)
    const sig = new Uint8Array(getBase58Encoder().encode(h['x-kitty-sig']))
    expect(sig.length).toBe(64)
    expect(await verifySignature(kp.publicKey, sig as never, utf8(authMessage(h['x-kitty-ts'], body)) as never)).toBe(
      true,
    )
    expect(Math.abs(Date.now() - Number(h['x-kitty-ts']))).toBeLessThan(5000) // ms (server accepts ms or s)
  })

  it('extractSignature handles message||signature and bare signatures', () => {
    const msg = utf8('hello')
    const sig = new Uint8Array(64).fill(7)
    expect(extractSignature(sig, msg)).toEqual(sig)
    expect(extractSignature(new Uint8Array([...msg, ...sig]), msg)).toEqual(sig)
    expect(() => extractSignature(new Uint8Array(10), msg)).toThrow()
  })
})

// ---------------------------------------------------------------------------------------------
// On-chain account fixtures built exactly like Anchor/Borsh would (field order of programs/kitty/src/state.rs)
// ---------------------------------------------------------------------------------------------
const disc = (name: string) => sha256(utf8(`account:${name}`)).slice(0, 8)
const pk = (a: Address) => new Uint8Array(getAddressEncoder().encode(a))
const u64 = (n: bigint | number) => new Uint8Array(getU64Encoder().encode(BigInt(n)))
const u32 = (n: number) => new Uint8Array(new Uint32Array([n]).buffer)
const i64 = u64
const cat = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((p) => [...p]))
const str = (s: string) => cat(u32(utf8(s).length), utf8(s))

const ADMIN = address('Vote111111111111111111111111111111111111111')
const AGENT = address('Stake11111111111111111111111111111111111111')
const MINT = address('SysvarC1ock11111111111111111111111111111111')
const VAULT = address('SysvarRent111111111111111111111111111111111')
const APPR1 = address('SysvarS1otHashes111111111111111111111111111')
const APPR2 = address('SysvarStakeHistory1111111111111111111111111')
const MEMBER = address('Config1111111111111111111111111111111111111')
const PAYEE = address('Feature111111111111111111111111111111111111')

function clubBytes(clubId: bigint) {
  return cat(
    disc('Club'),
    u64(clubId),
    pk(ADMIN),
    pk(AGENT),
    pk(MINT),
    pk(VAULT),
    u32(2),
    pk(APPR1),
    pk(APPR2),
    Uint8Array.of(2), // threshold
    u32(3), // approver_epoch
    u64(5_000_000), // auto_pay_limit
    Uint8Array.of(0), // paused
    u64(4), // claim_count
    u32(7), // member_count
    u64(100), // total_deposited
    u64(10), // total_paid
    str('Robotics Club'),
    Uint8Array.of(254), // bump
    Uint8Array.of(253), // vault_bump
    u64(0), // daily_auto_cap (0 = no cap)
    u64(0), // auto_day (i64)
    u64(0), // auto_spent_today
  )
}

function claimBytes(club: Address, claimId: bigint, approvals: number, epoch: number) {
  return cat(
    disc('Claim'),
    pk(club),
    u64(claimId),
    pk(MEMBER),
    pk(PAYEE),
    pk(MEMBER),
    u64(12_340_000),
    Uint8Array.of(2), // category_id
    new Uint8Array(32).fill(1),
    new Uint8Array(32).fill(2),
    new Uint8Array(32).fill(3),
    Uint8Array.of(42), // risk
    Uint8Array.of(2), // AgentFlagged
    Uint8Array.of(approvals),
    u32(epoch),
    i64(1700000000),
    i64(1700000100),
    i64(0),
    Uint8Array.of(250),
  )
}

function fakeRpc(accounts: Map<string, { bytes: Uint8Array; owner: Address }>) {
  return {
    getAccountInfo: (a: Address) => ({
      send: async () => {
        const acc = accounts.get(a)
        return {
          value: acc
            ? { data: [b64(acc.bytes), 'base64'], owner: acc.owner, lamports: 1n, executable: false, space: 0n }
            : null,
        }
      },
    }),
  } as never
}

describe('on-chain decoding and instruction building', () => {
  it('decodes Club and Claim accounts', async () => {
    const clubAddr = await findClubPda(9n)
    const claimAddr = await findClaimPda(clubAddr, 4n)
    const rpc = fakeRpc(
      new Map([
        [clubAddr, { bytes: clubBytes(9n), owner: TOKEN_PROGRAM }],
        [claimAddr, { bytes: claimBytes(clubAddr, 4n, 0b01, 3), owner: TOKEN_PROGRAM }],
      ]),
    )
    const club = await fetchClub(rpc, clubAddr)
    expect(club).toMatchObject({
      clubId: 9n,
      name: 'Robotics Club',
      threshold: 2,
      approverEpoch: 3,
      paused: false,
      bump: 254,
    })
    expect(club?.approvers).toEqual([APPR1, APPR2])
    expect(club?.mint).toBe(MINT)
    const claim = await fetchClaim(rpc, claimAddr)
    expect(claim).toMatchObject({
      claimId: 4n,
      amount: 12_340_000n,
      categoryId: 2,
      status: 'AgentFlagged',
      approvals: 1,
      approvalEpoch: 3,
    })
    expect(claim?.payee).toBe(PAYEE)
  })

  it('returns null when the discriminator is wrong', async () => {
    const a = await findClubPda(1n)
    const bad = clubBytes(1n)
    bad[0] ^= 0xff
    expect(await fetchClub(fakeRpc(new Map([[a, { bytes: bad, owner: TOKEN_PROGRAM }]])), a)).toBeNull()
  })

  it('approve_claim: 11 accounts in the program order, payee from the Claim account, 8-byte data', async () => {
    const clubAddr = await findClubPda(9n)
    const claimAddr = await findClaimPda(clubAddr, 4n)
    const rpc = fakeRpc(
      new Map([
        [clubAddr, { bytes: clubBytes(9n), owner: TOKEN_PROGRAM }],
        [claimAddr, { bytes: claimBytes(clubAddr, 4n, 0, 3), owner: TOKEN_PROGRAM }],
        [MINT, { bytes: new Uint8Array(82), owner: TOKEN_PROGRAM }],
      ]),
    )
    const signer = { address: APPR1, signAndSendTransactions: async () => [] } as unknown as TransactionSigner
    const ix = await buildApproveClaimInstruction(rpc, signer, { clubId: 9n, claimId: 4n })
    const accs = ix.accounts as unknown as { address: Address; role: number }[]
    expect(accs.map((a) => a.address)).toEqual([
      APPR1,
      clubAddr,
      claimAddr,
      await findBudgetPda(clubAddr, 2),
      MINT,
      VAULT,
      PAYEE,
      await findAssociatedTokenAddress(PAYEE, MINT, TOKEN_PROGRAM),
      TOKEN_PROGRAM,
      ASSOCIATED_TOKEN_PROGRAM,
      address('11111111111111111111111111111111'),
    ])
    // roles: 3 = writable signer, 1 = writable, 0 = readonly (kit AccountRole)
    expect(accs.map((a) => a.role)).toEqual([3, 1, 1, 1, 0, 1, 0, 1, 0, 0, 0])
    expect(Array.from(ix.data as Uint8Array)).toEqual(Array.from(sha256(utf8('global:approve_claim')).slice(0, 8)))
  })

  it('reject_claim: signer, club, claim(mut) + discriminator + reason byte', async () => {
    const signer = { address: APPR2, signAndSendTransactions: async () => [] } as unknown as TransactionSigner
    const ix = await buildRejectClaimInstruction(signer, { clubId: 9n, claimId: 4n, reasonCode: 2 })
    expect((ix.accounts as unknown[]).length).toBe(3)
    expect((ix.data as Uint8Array).length).toBe(9)
    expect((ix.data as Uint8Array)[8]).toBe(2)
    expect(Array.from((ix.data as Uint8Array).slice(0, 8))).toEqual(
      Array.from(sha256(utf8('global:reject_claim')).slice(0, 8)),
    )
  })

  it('maps program error codes to messages', () => {
    expect(describeKittyError(new Error('Transaction failed: custom program error: 0x177a'))).toBe(
      'You already approved this claim',
    )
    expect(describeKittyError({ context: { code: 6006 } })).toBe('Club is paused')
    expect(describeKittyError({ context: { code: 6016 } })).toBe('You cannot approve a claim filed for yourself')
    expect(describeKittyError(new Error('User declined the request'))).toBe('Request was declined in the wallet')
  })

  it('never returns an empty message (native MWA errors can have none)', () => {
    class CancellationException extends Error {}
    const nativeCancel = new CancellationException('')
    nativeCancel.name = 'CancellationException'
    expect(describeKittyError(nativeCancel)).toMatch(/wallet cancelled the request/)
    expect(describeKittyError({ code: 'ERROR_WALLET_NOT_FOUND', message: '' })).toBe('ERROR_WALLET_NOT_FOUND')
    expect(describeKittyError({ name: 'java.util.concurrent.CancellationException' })).toMatch(/wallet cancelled/)
    expect(describeKittyError(new Error('boom', { cause: new Error('') }))).toBe('boom')
    expect(describeKittyError(new Error('-4/transactions not submitted'))).toBe('transactions not submitted')
    expect(describeKittyError(new Error('-32603/Error while processing sign request'))).toBe(
      'Error while processing sign request',
    )
    expect(describeKittyError(new Error(''))).toMatch(/failed without a message/)
    expect(describeKittyError(undefined)).toMatch(/failed without a message/)
    expect(describeKittyError({})).toMatch(/failed without a message/)
  })
})

describe('session persistence (secure store)', () => {
  const memory = (): KeyValueStore & { data: Map<string, string> } => {
    const data = new Map<string, string>()
    return {
      data,
      getItem: async (k) => data.get(k) ?? null,
      setItem: async (k, v) => void data.set(k, v),
      deleteItem: async (k) => void data.delete(k),
    }
  }
  const MIN = 60_000
  const now = 1_000_000_000_000

  it('round-trips a valid session', async () => {
    const store = memory()
    await saveSession(store, { wallet: 'W', token: 'tok', exp: now + 30 * 60_000 })
    expect(await loadSession(store, now, MIN)).toEqual({ wallet: 'W', token: 'tok', exp: now + 30 * 60_000 })
  })

  it('drops (and deletes) an expired or nearly expired session', async () => {
    const store = memory()
    await saveSession(store, { wallet: 'W', token: 'tok', exp: now + MIN - 1 })
    expect(await loadSession(store, now, MIN)).toBeNull()
    expect(store.data.has(SESSION_STORAGE_KEY)).toBe(false)
  })

  it('ignores garbage and storage failures', async () => {
    const store = memory()
    store.data.set(SESSION_STORAGE_KEY, '{not json')
    expect(await loadSession(store, now, MIN)).toBeNull()
    store.data.set(SESSION_STORAGE_KEY, JSON.stringify({ wallet: 'W', token: 1, exp: now + 3_600_000 }))
    expect(await loadSession(store, now, MIN)).toBeNull()
    const broken: KeyValueStore = {
      getItem: async () => {
        throw new Error('keystore locked')
      },
      setItem: async () => {
        throw new Error('keystore locked')
      },
      deleteItem: async () => {
        throw new Error('keystore locked')
      },
    }
    expect(await loadSession(broken, now, MIN)).toBeNull()
    await expect(saveSession(broken, { wallet: 'W', token: 't', exp: now + 3_600_000 })).resolves.toBeUndefined()
    await expect(clearSession(broken)).resolves.toBeUndefined()
  })

  it('clearSession removes it', async () => {
    const store = memory()
    await saveSession(store, { wallet: 'W', token: 'tok', exp: now + 3_600_000 })
    await clearSession(store)
    expect(await loadSession(store, now, MIN)).toBeNull()
  })
})

describe('API normalisation (web/src/lib/types.ts shapes)', () => {
  it('statuses', () => {
    expect(normalizeStatus('processing')).toBe('Submitted')
    expect(normalizeStatus('agent_approved')).toBe('AgentApproved')
    expect(normalizeStatus('agent_flagged')).toBe('AgentFlagged')
    expect(normalizeStatus('paid')).toBe('Paid')
    expect(normalizeStatus('failed')).toBe('Failed')
  })

  it('ClubDetail', () => {
    const club = normalizeClubResponse({
      club: {
        id: 'u-1',
        name: 'Robotics',
        onchain_id: 9,
        pda: 'P',
        admin_wallet: 'A',
        policy: { approvers: ['X', 'Y'], threshold: 2, autoPayLimitMinor: 5_000_000, categories: [] },
        paused: false,
      },
      budgets: [{ categoryId: 2, name: 'Food', capMinor: 100, spentMinor: 40, periodSecs: 0, source: 'onchain' }],
      claims: [
        {
          id: 'c-1',
          onchain_claim_id: 4,
          claim_pda: 'CP',
          amount_minor: 12_340_000,
          category_id: 2,
          vendor: 'Cafe',
          status: 'agent_flagged',
          decision: 'flag',
          risk_score: 55,
          verdict: { decision: 'flag', risk_score: 55, reasons: [{ code: 'X', severity: 'warn', detail: 'd' }] },
          approved_by: ['X'],
          simulated: false,
          created_at: '2026-11-28T00:00:00Z',
          staff: {
            member_wallet: 'M',
            member_name: 'Mia',
            note: 'lunch',
            has_file: true,
            source_type: 'photo',
            source_url: null,
          },
        },
      ],
      events: [
        {
          id: 3,
          kind: 'approved',
          claim_id: 'c-1',
          data: { approver: 'X' },
          tx_sig: 'S',
          created_at: '2026-11-28T00:00:01Z',
        },
      ],
      viewer: { wallet: 'X', role: 'approver' },
    })
    expect(club).toMatchObject({
      id: 'u-1',
      onchainId: 9n,
      threshold: 2,
      viewerRole: 'approver',
      approvers: ['X', 'Y'],
    })
    expect(club.budgets[0]).toMatchObject({ categoryId: 2, name: 'Food', capMinor: 100, spentMinor: 40 })
    expect(club.claims[0]).toMatchObject({
      id: 'c-1',
      onchainClaimId: 4n,
      status: 'AgentFlagged',
      memberWallet: 'M',
      memberName: 'Mia',
      note: 'lunch',
      hasFile: true,
      approvedBy: ['X'],
    })
    expect(club.claims[0].verdict?.reasons[0].code).toBe('X')
    expect(club.events[0].kind).toBe('approved')
  })

  it('public claim without staff fields', () => {
    const c = normalizeClaim({
      id: 'c',
      amount_minor: 5,
      category_id: 1,
      status: 'paid',
      created_at: 'x',
      approved_by: [],
      simulated: true,
    })
    expect(c).toMatchObject({ memberWallet: '', hasFile: false, simulated: true, status: 'Paid' })
  })
})
