// How a failed claim filing is classified. Pure logic (no React Native, no network) so it is unit-tested.
//
// Filing a claim is three steps: (1) wallet sign-in, (2) upload the photo (upload-url + PUT), (3) POST /api/claims.
// The server creates the claim (and sends the on-chain transactions) only in step 3, so what matters is whether that
// request could have reached the server:
//   'not-sent'    : it provably did not (could not read the photo, upload failed, or the connection to the API could
//                   not even be opened). Safe to keep the claim and send it again later.
//   'unconfirmed' : the request went out but no answer came back (timeout, connection dropped, stream cut). The server
//                   may have filed it. Sending it again could register the same receipt twice, so it is never resent
//                   automatically.
//   'rejected'    : the server answered with an error (or the failure is not about the network, e.g. the wallet
//                   declined to sign). Shown as the usual error with "Try again".

export type FailureKind = 'not-sent' | 'unconfirmed' | 'rejected'
export type FilingStage = 'auth' | 'upload' | 'claim'

/**
 * Android blocks the app's network (even DNS for "localhost") for a moment after a wallet screen closes. Those
 * failures happen before any byte is sent, so they are safe to retry for every method, writes included.
 */
export const CONNECT_FAILURE =
  /UnknownHost|Unable to resolve|ConnectException|Failed to connect|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|No address associated|Network is unreachable|Network request failed/i

/** Thrown by `submitClaim` for failures of the POST /api/claims request itself that are not an HTTP error response. */
export class ClaimSendError extends Error {
  /** 'not-sent': the connection could not be opened. 'sent': the request went out, no (complete) answer came back. */
  phase: 'not-sent' | 'sent'
  /** The server's claim id, when it had already told us before the stream broke. */
  claimId?: string
  constructor(message: string, phase: 'not-sent' | 'sent', opts: { claimId?: string; cause?: unknown } = {}) {
    super(message)
    this.name = 'ClaimSendError'
    this.phase = phase
    this.claimId = opts.claimId
    if (opts.cause !== undefined) (this as { cause?: unknown }).cause = opts.cause
  }
}

function isClaimSendError(e: unknown): e is ClaimSendError {
  return (
    !!e &&
    typeof e === 'object' &&
    (e as { name?: unknown }).name === 'ClaimSendError' &&
    ((e as { phase?: unknown }).phase === 'sent' || (e as { phase?: unknown }).phase === 'not-sent')
  )
}

function httpStatus(e: unknown): number | undefined {
  if (!e || typeof e !== 'object' || (e as { name?: unknown }).name !== 'ApiError') return undefined
  const s = (e as { status?: unknown }).status
  return typeof s === 'number' ? s : undefined
}

/**
 * @param stage where it failed: wallet sign-in, photo upload (upload-url + PUT) or the claim POST itself.
 */
export function classifyFailure(e: unknown, stage: FilingStage): FailureKind {
  if (stage === 'auth') return 'rejected' // wallet declined / not connected: waiting will not fix it
  if (stage === 'claim') {
    if (isClaimSendError(e)) return e.phase === 'sent' ? 'unconfirmed' : 'not-sent'
    return 'rejected' // an HTTP error answer from the server, or an error line in the stream
  }
  // upload: nothing about the claim reached the server yet.
  const status = httpStatus(e)
  if (status === undefined) return 'not-sent' // network error, unreadable photo, malformed answer
  // The server answered. Transient answers are worth a retry; the rest (400/401/403/404...) will not change by waiting.
  return status >= 500 || status === 408 || status === 429 ? 'not-sent' : 'rejected'
}
