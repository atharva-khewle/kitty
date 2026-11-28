// HTTP client for the Kitty web API (Next.js route handlers in web/src/app/api).
//   GET  /api/config                 public: program id, chain mode (live|simulated), supabase (optional)
//   GET  /api/join?code=             public: invite code -> club summary
//   POST /api/join                   signed: request to join (pending until the admin activates you)
//   GET  /api/clubs/[id]             club + budgets + claims + events. Signed-in viewers also get the
//                                    private claim fields (member, note, has_file)
//   POST /api/upload-url             signed: upload target for the receipt photo. We ask for `via: "api"`: the bytes
//                                    are PUT to the API itself (never to a Supabase host the phone cannot reach)
//   POST /api/claims                 signed: AI check + relay; NDJSON stream of pipeline steps
//   POST /api/claims/[id]/decision   signed: record an approver's approve/reject (+ the on-chain txSig)
//   GET  /api/claims/[id]            signed: private claim + short-lived receipt URL
//
// Auth (web/src/server/auth.ts accepts either):
//   * session  : x-kitty-session = base64url({w, exp, sig}); sig = ed25519(wallet) over a fixed
//                human-readable message. ONE MWA signMessages, valid <= 1 h, then no wallet prompts.
//   * request  : x-kitty-wallet / x-kitty-ts / x-kitty-sig = ed25519 over `kitty:${ts}:${sha256hex(body)}`.
//                One MWA signMessages PER request (set EXPO_PUBLIC_AUTH_MODE=request).

import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { getBase58Decoder, getBase64Decoder } from '@solana/kit'
import { fetch as streamingFetch } from 'expo/fetch'
import { API_URL, AUTH_SIG_ENCODING, AUTH_TS_UNIT } from './config'
import { ClaimSendError, CONNECT_FAILURE } from './send-errors'
import { utf8Decode, utf8Encode } from './utf8'
import {
  normalizeClaim,
  normalizeClubResponse,
  normalizeConfig,
  normalizeInvite,
  type AppConfig,
  type ClaimView,
  type ClubView,
  type InviteSummary,
} from './types'

export class ApiError extends Error {
  status: number
  body: unknown
  constructor(message: string, status: number, body?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.body = body
  }
}

const utf8 = utf8Encode

export const sha256Hex = (data: string | Uint8Array) => bytesToHex(sha256(typeof data === 'string' ? utf8(data) : data))

/** Signs a message with the connected wallet (MWA) and returns the raw 64-byte ed25519 signature. */
export type MessageSigner = (message: Uint8Array) => Promise<Uint8Array>

/**
 * MWA `signMessages` returns each payload as the signed message, i.e. the message bytes followed by
 * the 64-byte signature (some wallets return just the signature). Accept both.
 */
export function extractSignature(signed: Uint8Array, original: Uint8Array): Uint8Array {
  if (signed.length === 64) return signed
  if (signed.length === original.length + 64) return signed.slice(original.length)
  if (signed.length > 64) return signed.slice(signed.length - 64)
  throw new Error(`Wallet returned an unexpected signature (${signed.length} bytes)`)
}

// ---------------------------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------------------------

export interface AuthContext {
  wallet: string
  /** Pre-signed session token (x-kitty-session). When present no wallet prompt is needed. */
  session?: string | null
  /** Per-request signer (MWA signMessages), used when there is no session. */
  sign?: MessageSigner
}

/** Same text as web/src/lib/auth-message.ts `sessionMessage` (the server re-creates it to verify). */
export function sessionMessage(wallet: string, expiresAtMs: number): string {
  return `Sign in to Kitty\n\nWallet: ${wallet}\nValid until: ${new Date(expiresAtMs).toISOString()}\n\nThis signature does not move funds or cost anything.`
}

export const SESSION_TTL_MS = 55 * 60 * 1000 // the server accepts at most 61 min

export interface Session {
  token: string
  exp: number
}

/** One wallet signature -> a 1 h bearer for this app (header x-kitty-session). */
export async function createSession(wallet: string, sign: MessageSigner): Promise<Session> {
  const exp = Date.now() + SESSION_TTL_MS
  const sig = await sign(utf8(sessionMessage(wallet, exp)))
  const payload = JSON.stringify({ w: wallet, exp, sig: getBase64Decoder().decode(sig) })
  const token = getBase64Decoder().decode(utf8(payload)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return { token, exp }
}

export function authMessage(ts: string, body: string): string {
  return `kitty:${ts}:${sha256Hex(body)}`
}

export async function buildAuthHeaders(
  wallet: string,
  body: string,
  sign: MessageSigner,
): Promise<Record<string, string>> {
  const now = Date.now()
  const ts = String(AUTH_TS_UNIT === 'ms' ? now : Math.floor(now / 1000))
  const sig = await sign(utf8(authMessage(ts, body)))
  const encoded = AUTH_SIG_ENCODING === 'base58' ? getBase58Decoder().decode(sig) : getBase64Decoder().decode(sig)
  return { 'x-kitty-wallet': wallet, 'x-kitty-ts': ts, 'x-kitty-sig': encoded }
}

async function authHeaders(auth: AuthContext | undefined, body: string): Promise<Record<string, string>> {
  if (!auth) return {}
  if (auth.session) return { 'x-kitty-session': auth.session }
  if (!auth.sign) throw new Error('Not signed in. Connect your wallet and sign in first.')
  return buildAuthHeaders(auth.wallet, body, auth.sign)
}

// ---------------------------------------------------------------------------------------------
// Plumbing
// ---------------------------------------------------------------------------------------------

async function parse(res: { text: () => Promise<string> }): Promise<unknown> {
  const text = await res.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function errorMessage(body: unknown, status: number): string {
  if (body && typeof body === 'object') {
    const b = body as Record<string, unknown>
    const m = b.error ?? b.message
    if (typeof m === 'string') return m
    if (m && typeof m === 'object' && typeof (m as Record<string, unknown>).message === 'string') {
      return (m as Record<string, string>).message
    }
  }
  if (typeof body === 'string' && body.length > 0 && body.length < 200 && !body.startsWith('<')) return body
  return `API error ${status}`
}

export function absoluteUrl(urlOrPath: string): string {
  return /^https?:\/\//i.test(urlOrPath) ? urlOrPath : `${API_URL}${urlOrPath.startsWith('/') ? '' : '/'}${urlOrPath}`
}

/**
 * Android blocks the app's network (even DNS for "localhost") for a moment after a wallet screen closes. Those
 * failures happen before any byte is sent, so they are safe to retry for every method, writes included
 * (CONNECT_FAILURE lives in send-errors.ts, next to the rest of the "did it reach the server" logic).
 */
const RETRY_DELAYS_MS = [500, 1000, 2000]

async function retryConnect<T>(op: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await op()
    } catch (e) {
      const delay = RETRY_DELAYS_MS[attempt]
      if (
        delay === undefined ||
        (e as Error)?.name === 'AbortError' ||
        !CONNECT_FAILURE.test(String((e as Error)?.message))
      ) {
        throw e
      }
      await new Promise((resolve) => setTimeout(resolve, delay))
    }
  }
}

async function request(path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<unknown> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 30_000)
  try {
    const res = await retryConnect(() => fetch(`${API_URL}${path}`, { ...init, signal: controller.signal }))
    const body = await parse(res)
    if (!res.ok) throw new ApiError(errorMessage(body, res.status), res.status, body)
    return body
  } catch (e) {
    if (e instanceof ApiError) throw e
    if ((e as Error)?.name === 'AbortError') throw new Error(`API request timed out (${API_URL})`)
    throw new Error(`Cannot reach the Kitty API at ${API_URL} (${(e as Error)?.message ?? 'network error'})`)
  } finally {
    clearTimeout(timer)
  }
}

async function signedJson(path: string, auth: AuthContext, payload: unknown, timeoutMs?: number): Promise<unknown> {
  const body = JSON.stringify(payload)
  const headers = await authHeaders(auth, body)
  return request(path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body, timeoutMs })
}

// ---------------------------------------------------------------------------------------------
// Config, clubs, invites
// ---------------------------------------------------------------------------------------------

export async function fetchAppConfig(): Promise<AppConfig> {
  return normalizeConfig(await request('/api/config', { headers: { accept: 'application/json' }, timeoutMs: 8000 }))
}

/** `ref` is the club's id in the API (uuid). Pass the session token to also receive private claim fields. */
export async function fetchClubView(ref: string, session?: string | null): Promise<ClubView> {
  const body = await request(`/api/clubs/${encodeURIComponent(ref)}`, {
    headers: { accept: 'application/json', ...(session ? { 'x-kitty-session': session } : {}) },
  })
  const club = normalizeClubResponse(body)
  if (!club.id) throw new Error('Club not found')
  return club
}

export async function lookupInvite(code: string): Promise<InviteSummary> {
  const body = await request(`/api/join?code=${encodeURIComponent(code)}`, { headers: { accept: 'application/json' } })
  const invite = normalizeInvite(body)
  if (!invite) throw new Error('This invite code is not valid')
  return invite
}

export interface JoinResult {
  status: 'pending' | 'active' | string
  clubId: string
  clubName: string
}

export async function joinClub(
  auth: AuthContext,
  input: { code: string; displayName?: string; payout?: string },
): Promise<JoinResult> {
  const res = (await signedJson('/api/join', auth, {
    code: input.code,
    wallet: auth.wallet,
    payout: input.payout || undefined,
    displayName: input.displayName || undefined,
  })) as Record<string, string>
  return { status: res.status, clubId: res.clubId, clubName: res.clubName }
}

// ---------------------------------------------------------------------------------------------
// Claim submission
// ---------------------------------------------------------------------------------------------

export interface UploadTarget {
  /** 'api' = PUT to our own API (the phone only needs the API host); 'signed' = a Supabase signed upload (older servers). */
  mode: 'api' | 'signed' | 'memory' | string
  /** Storage object path to quote back in POST /api/claims. */
  path: string
  /** Absolute URL to PUT the bytes to. */
  url: string
}

export async function requestUploadUrl(
  auth: AuthContext,
  input: { clubId: string; contentType: string },
): Promise<UploadTarget> {
  const res = (await signedJson('/api/upload-url', auth, {
    clubId: input.clubId,
    contentType: input.contentType,
    via: 'api',
  })) as Record<string, any>
  if (!res?.url || !res?.path) throw new Error('Upload URL response is missing `path` or `url`')
  return { mode: String(res.mode ?? 'api'), path: String(res.path), url: absoluteUrl(String(res.url)) }
}

/** PUT the local file to the upload target (raw body). Normally our own API, which writes it to private storage. */
export async function uploadReceipt(
  target: UploadTarget,
  fileUri: string,
  contentType: string,
  supabaseAnonKey?: string | null,
): Promise<void> {
  let blob: Blob
  try {
    blob = await (await fetch(fileUri)).blob()
  } catch (e) {
    throw new Error(`Could not read the receipt photo from the phone (${(e as Error)?.message ?? 'unknown error'})`)
  }
  const headers: Record<string, string> = {
    'content-type': contentType,
    'cache-control': 'max-age=3600',
    'x-upsert': 'false',
  }
  if (target.mode === 'signed' && supabaseAnonKey) {
    headers.apikey = supabaseAnonKey
    headers.authorization = `Bearer ${supabaseAnonKey}`
  }
  let res: Response
  try {
    res = await retryConnect(() => fetch(target.url, { method: 'PUT', headers, body: blob }))
  } catch (e) {
    throw new Error(
      `Cannot upload the receipt: the phone cannot reach ${new URL(target.url).origin} (${(e as Error)?.message ?? 'network error'})`,
    )
  }
  if (!res.ok) {
    const body = await parse(res)
    throw new ApiError(`Receipt upload failed: ${errorMessage(body, res.status)}`, res.status, body)
  }
}

export interface PipelineStepEvent {
  key: string
  status: 'running' | 'done' | 'failed'
  detail?: string
}

export interface SubmitClaimInput {
  clubId: string
  amountMinor: number
  categoryId: number
  note: string
  filePath: string
  filename: string
  mimeType: string
}

export interface SubmitClaimResult {
  claimId: string
  claim?: ClaimView
  outcome?: string
  simulated: boolean
  extractorMock: boolean
  txSignature: string | null
  approvals: number
  threshold: number
  summary?: string
}

/** The server answered, in the NDJSON stream, that the claim failed. Not a network problem: shown as a normal error. */
class PipelineError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PipelineError'
  }
}

function parseLine(
  line: string,
  handlers: { onStep?: (s: PipelineStepEvent) => void; onClaimId?: (id: string) => void },
) {
  if (!line.trim()) return undefined
  let msg: Record<string, any>
  try {
    msg = JSON.parse(line)
  } catch {
    return undefined
  }
  switch (msg.type) {
    case 'claim':
      handlers.onClaimId?.(String(msg.claimId))
      return undefined
    case 'step':
      handlers.onStep?.({ key: String(msg.key), status: msg.status, detail: msg.detail })
      return undefined
    case 'chain':
      handlers.onStep?.({
        key: msg.simulated ? 'chain (simulated)' : 'chain',
        status: msg.status,
        detail: msg.phase ?? msg.detail,
      })
      return undefined
    case 'error':
      throw new PipelineError(String(msg.message ?? 'Claim failed'))
    case 'result':
      return msg.result as Record<string, any>
    default:
      return undefined
  }
}

/**
 * POST /api/claims with `accept: application/x-ndjson`: the server streams the AI pipeline steps and ends
 * with the full result (verdict + decision + risk + reasons + tx). Falls back to reading the whole body
 * when the runtime cannot stream.
 */
export async function submitClaim(
  auth: AuthContext,
  input: SubmitClaimInput,
  handlers: {
    onStep?: (s: PipelineStepEvent) => void
    onClaimId?: (id: string) => void
    /**
     * Called right before the request is first attempted, i.e. from this moment the server may see it. The offline
     * queue persists a marker here so a crash mid-request is treated as "sent, not confirmed" (never resent blindly).
     */
    onBeforePost?: () => void | Promise<void>
  } = {},
): Promise<SubmitClaimResult> {
  const body = JSON.stringify({
    clubId: input.clubId,
    amountMinor: input.amountMinor,
    categoryId: input.categoryId,
    note: input.note || undefined,
    source: { type: 'photo', path: input.filePath, filename: input.filename, mimeType: input.mimeType },
  })
  const headers = await authHeaders(auth, body)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 180_000)
  let result: Record<string, any> | undefined
  let seenClaimId: string | undefined
  const lineHandlers = {
    onStep: handlers.onStep,
    onClaimId: (id: string) => {
      seenClaimId = id
      handlers.onClaimId?.(id)
    },
  }
  try {
    await handlers.onBeforePost?.()
    let res
    try {
      res = await retryConnect(() =>
        streamingFetch(`${API_URL}/api/claims`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/x-ndjson', ...headers },
          body,
          signal: controller.signal,
        }),
      )
    } catch (e) {
      const msg = (e as Error)?.message ?? 'network error'
      // Timed out waiting for the server: the request went out, we just never heard back.
      if ((e as Error)?.name === 'AbortError') {
        throw new ClaimSendError('The AI check timed out: no answer from the server.', 'sent', { cause: e })
      }
      // The connection could not even be opened: the server never saw the request.
      if (CONNECT_FAILURE.test(msg)) {
        throw new ClaimSendError(`Cannot reach the Kitty API at ${API_URL} (${msg})`, 'not-sent', { cause: e })
      }
      // Any other failure may have happened after the request left the phone.
      throw new ClaimSendError(`The connection to the Kitty API was lost${msg ? ` (${msg})` : ''}.`, 'sent', {
        cause: e,
      })
    }
    if (!res.ok) {
      const errBody = await parse(res)
      throw new ApiError(errorMessage(errBody, res.status), res.status, errBody)
    }
    try {
      const reader = res.body?.getReader()
      if (reader) {
        let buffered: number[] = []
        const flushLine = () => {
          const line = utf8Decode(new Uint8Array(buffered))
          buffered = []
          result = parseLine(line, lineHandlers) ?? result
        }
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          for (const byte of value) {
            if (byte === 10) flushLine()
            else buffered.push(byte)
          }
        }
        if (buffered.length) flushLine()
      } else {
        for (const line of (await res.text()).split('\n')) result = parseLine(line, lineHandlers) ?? result
      }
    } catch (e) {
      // The server's own "claim failed" line is an answer. Anything else here is a broken or timed-out stream.
      if (e instanceof PipelineError) throw e
      const timedOut = (e as Error)?.name === 'AbortError'
      throw new ClaimSendError(
        timedOut
          ? 'The AI check timed out: the server stopped answering.'
          : `The connection broke while the server was checking the claim${(e as Error)?.message ? ` (${(e as Error).message})` : ''}.`,
        'sent',
        { claimId: seenClaimId, cause: e },
      )
    }
  } finally {
    clearTimeout(timer)
  }
  if (!result) {
    throw new ClaimSendError('The server closed the stream without a verdict', 'sent', { claimId: seenClaimId })
  }
  return {
    claimId: String(result.claimId ?? ''),
    claim: normalizeClaim(result.claim, { summary: result.summary, reasons: result.reasons }),
    outcome: result.outcome,
    simulated: Boolean(result.simulated),
    extractorMock: Boolean(result.extractorMock),
    txSignature: (result.txSignature as string | null) ?? null,
    approvals: Number(result.approvals ?? 0),
    threshold: Number(result.threshold ?? 0),
    summary: result.summary,
  }
}

// ---------------------------------------------------------------------------------------------
// Approver actions
// ---------------------------------------------------------------------------------------------

/** Tell the server about the decision (live: with the approve/reject tx the wallet just signed). */
export async function recordDecision(
  auth: AuthContext,
  claimId: string,
  action: 'approve' | 'reject',
  txSig?: string | null,
): Promise<ClaimView | undefined> {
  const res = (await signedJson(`/api/claims/${encodeURIComponent(claimId)}/decision`, auth, {
    action,
    txSig: txSig || undefined,
  })) as Record<string, unknown>
  return normalizeClaim(res?.claim)
}

/** The member who filed a flagged claim appeals once, with a short note (the server cleans and re-checks it). */
export async function appealClaim(auth: AuthContext, claimId: string, note: string): Promise<ClaimView | undefined> {
  const res = (await signedJson(`/api/claims/${encodeURIComponent(claimId)}/appeal`, auth, { note })) as Record<
    string,
    unknown
  >
  return normalizeClaim(res?.claim)
}

/** Staff / owner only: a short-lived URL for the receipt image. */
export async function fetchReceiptUrl(auth: AuthContext, claimId: string): Promise<string | null> {
  const headers = await authHeaders(auth, '')
  // `via=api`: the receipt link points at the API itself (/api/receipt-file), not at a Supabase host.
  const res = (await request(`/api/claims/${encodeURIComponent(claimId)}?via=api`, {
    headers: { accept: 'application/json', ...headers },
  })) as Record<string, unknown>
  return typeof res?.receiptUrl === 'string' ? absoluteUrl(res.receiptUrl) : null
}
