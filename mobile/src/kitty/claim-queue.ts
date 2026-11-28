// Offline-safe claim sending: the persisted queue and its state machine. Pure logic over injected dependencies
// (storage, clock, photo files, the actual sender), so it is unit-tested without a device (claim-queue.test.ts).
// The React wiring (AsyncStorage, expo-file-system, the API, AppState + a 30 s timer) is in
// src/features/claims/claim-queue-provider.tsx.
//
// One entry per claim, with a client id and createdAt. Persisted statuses:
//
//   queued       The claim never reached the server (could not read the photo, upload failed, or the connection to
//                the API could not be opened). Retried automatically, with backoff.
//   unconfirmed  "Sent, not confirmed": the claim request went out but no answer came back. The server may already
//                have filed it, so it is NEVER sent automatically (that could register the same receipt twice). The
//                user checks Activity (findMatchingClaim) or deliberately sends it again.
//   failed       The server answered with an error (or sign-in was needed). Not retried automatically; "Send now"
//                tries again, "Discard" drops it.
//
// "sending" is only in memory (an entry is never sent twice at the same time). Before the claim request goes out the
// sender calls `markPosting`, which persists `postStartedAt`: if the app dies mid-request, the next start turns the
// entry into `unconfirmed` instead of blindly resending it.

import type { SubmitClaimResult } from './api'
import type { KeyValueStore } from './session-store'
import type { ClaimView } from './types'

export type QueueStatus = 'queued' | 'unconfirmed' | 'failed'

export interface QueuedClaim {
  /** Client-generated id (not the server's claim id). */
  id: string
  createdAt: number
  /** The wallet that filed it: only that wallet's session may send it. */
  wallet: string
  clubId: string
  amountMinor: number
  categoryId: number
  note: string
  filename: string
  mimeType: string
  /** Copy of the receipt photo in the app's document directory. */
  photoUri: string
  status: QueueStatus
  /** Failed attempts so far (drives the backoff). */
  attempts: number
  /** Earliest time the automatic retry may try again (epoch ms). */
  nextAttemptAt: number
  lastError?: string
  /** Set just before the claim request goes out; cleared when it provably did not reach the server. */
  postStartedAt?: number
  /** unconfirmed: when the request went out. A matching claim must have been created after this. */
  sentAt?: number
  /** unconfirmed: the server's claim id, if it announced it before the stream broke. */
  serverClaimId?: string
  /** unconfirmed: a "Check Activity" found nothing (at this time). */
  checkedAt?: number
}

export type SendOutcome =
  | { kind: 'sent'; result: SubmitClaimResult }
  | { kind: 'not-sent'; error: string }
  | { kind: 'unconfirmed'; error: string; claimId?: string }
  | { kind: 'rejected'; error: string }
  /** Not attempted (e.g. an automatic retry while the wallet is signed out: it would pop a wallet prompt). */
  | { kind: 'skipped'; reason: string }

export interface SendContext {
  /** true = the user pressed "Send now" (may prompt the wallet); false = the timer / foreground retry. */
  manual: boolean
  /** Call right before the claim request is first attempted. Resolves once the marker is persisted. */
  markPosting: () => Promise<void>
}

export interface QueueDeps {
  store: KeyValueStore
  now: () => number
  newId: () => string
  /** Copy the picked/captured photo into permanent storage. Rejects when it cannot be read. Returns the new uri. */
  copyPhoto: (sourceUri: string, id: string, mimeType: string) => Promise<string>
  deletePhoto: (uri: string) => Promise<void>
  /** Performs one filing attempt. Must not throw (an unexpected throw is handled defensively). */
  send: (entry: QueuedClaim, ctx: SendContext) => Promise<SendOutcome>
}

/** A one-off message for the UI (memory only): a queued claim went through, or "Check Activity" found it. */
export interface SentNotice {
  id: string
  at: number
  amountMinor: number
  categoryId: number
  /** 'sent' = the queue filed it; 'found' = it had been filed already, we just found it in the API data. */
  how: 'sent' | 'found'
  claimId: string
  result?: SubmitClaimResult
  claim?: ClaimView
}

export interface QueueSnapshot {
  loaded: boolean
  /** Oldest first. */
  entries: QueuedClaim[]
  /** Entries whose attempt is in flight right now. */
  sendingIds: string[]
  notices: SentNotice[]
}

export interface NewClaimInput {
  wallet: string
  clubId: string
  amountMinor: number
  categoryId: number
  note: string
  filename: string
  mimeType: string
  photoUri: string
}

export type EnqueueState =
  { status: 'queued'; error?: string } | { status: 'unconfirmed'; error?: string; sentAt: number; claimId?: string }

export type AttemptResult =
  'sent' | 'not-sent' | 'unconfirmed' | 'rejected' | 'skipped' | 'busy' | 'blocked' | 'waiting' | 'missing'

export const QUEUE_STORAGE_KEY = 'kitty.claimQueue.v1'
/** How often the app retries while it is open. */
export const RETRY_INTERVAL_MS = 30_000
/** A found claim may have been stamped by a server clock slightly behind the phone's. */
export const MATCH_SKEW_MS = 60_000

const BACKOFF_STEPS_MS = [0, 30_000, 60_000, 120_000, 240_000]
const BACKOFF_CAP_MS = 300_000

/** Wait before the automatic retry that follows the n-th failed attempt: 0, 30 s, 1 min, 2 min, 4 min, then 5 min. */
export function backoffDelayMs(failedAttempts: number): number {
  if (failedAttempts <= 0) return 0
  return BACKOFF_STEPS_MS[failedAttempts - 1] ?? BACKOFF_CAP_MS
}

/** Which entries does the automatic retry pick up? Never unconfirmed (could duplicate), never failed (server said no). */
export function isAutoRetryable(e: QueuedClaim, now: number, ignoreBackoff: boolean): boolean {
  return e.status === 'queued' && e.postStartedAt === undefined && (ignoreBackoff || e.nextAttemptAt <= now)
}

/**
 * "Check Activity": the claim the server filed for an unconfirmed entry, if it is there. Matches the server's id
 * when we learnt it, otherwise same amount + same category, same member (when the API shows it), created after the
 * attempt went out (minus a little clock skew).
 */
export function findMatchingClaim(
  entry: Pick<QueuedClaim, 'amountMinor' | 'categoryId' | 'wallet' | 'sentAt' | 'createdAt' | 'serverClaimId'>,
  claims: ClaimView[],
  opts: { skewMs?: number; excludeIds?: Iterable<string> } = {},
): ClaimView | undefined {
  const exclude = new Set(opts.excludeIds ?? [])
  if (entry.serverClaimId) {
    const byId = claims.find((c) => c.id === entry.serverClaimId)
    if (byId) return byId
  }
  const since = (entry.sentAt ?? entry.createdAt) - (opts.skewMs ?? MATCH_SKEW_MS)
  const matches = claims.filter((c) => {
    if (exclude.has(c.id)) return false
    if (c.amountMinor !== entry.amountMinor || c.categoryId !== entry.categoryId) return false
    if (c.memberWallet && entry.wallet && c.memberWallet !== entry.wallet) return false
    const created = c.createdAt ? Date.parse(c.createdAt) : NaN
    return Number.isFinite(created) && created >= since
  })
  // Several candidates (the same claim filed twice): the earliest one after the attempt is ours.
  return matches.sort((a, b) => Date.parse(a.createdAt ?? '') - Date.parse(b.createdAt ?? ''))[0]
}

// ---------------------------------------------------------------------------------------------

function parseEntries(raw: string | null): QueuedClaim[] {
  if (!raw) return []
  try {
    const v = JSON.parse(raw) as { entries?: unknown } | null
    if (!v || !Array.isArray(v.entries)) return []
    return v.entries.filter(isEntry)
  } catch {
    return []
  }
}

function isEntry(v: unknown): v is QueuedClaim {
  if (!v || typeof v !== 'object') return false
  const e = v as Record<string, unknown>
  return (
    typeof e.id === 'string' &&
    typeof e.createdAt === 'number' &&
    typeof e.wallet === 'string' &&
    typeof e.clubId === 'string' &&
    typeof e.amountMinor === 'number' &&
    typeof e.categoryId === 'number' &&
    typeof e.photoUri === 'string' &&
    (e.status === 'queued' || e.status === 'unconfirmed' || e.status === 'failed') &&
    typeof e.attempts === 'number' &&
    typeof e.nextAttemptAt === 'number'
  )
}

export interface ClaimQueue {
  load(): Promise<void>
  getSnapshot(): QueueSnapshot
  subscribe(listener: () => void): () => void
  /** Stores a claim (copies its photo first; rejects if the photo cannot be copied). */
  enqueue(input: NewClaimInput, state: EnqueueState): Promise<QueuedClaim>
  /** One attempt for one entry. Never runs the same entry twice at once, never touches an unconfirmed one. */
  attempt(id: string, opts?: { manual?: boolean; ignoreBackoff?: boolean }): Promise<AttemptResult>
  /** Automatic retry pass: all entries that are due (see isAutoRetryable), one after the other. */
  tick(opts?: { ignoreBackoff?: boolean; filter?: (e: QueuedClaim) => boolean }): Promise<AttemptResult[]>
  /** "Send now" on a queued / failed entry. */
  sendNow(id: string): Promise<AttemptResult>
  /** Deliberate "Send again" on an unconfirmed entry (the user accepted the duplicate risk). */
  sendAgain(id: string): Promise<AttemptResult>
  /** Drops the entry and its photo. Refused (false) while it is being sent. */
  discard(id: string): Promise<boolean>
  /** "Check Activity" found the claim: the entry is done. */
  resolveFound(id: string, claim: ClaimView): Promise<void>
  /** "Check Activity" found nothing (yet). */
  markChecked(id: string): Promise<void>
  dismissNotice(id: string): void
}

export function createClaimQueue(deps: QueueDeps): ClaimQueue {
  let entries: QueuedClaim[] = []
  let notices: SentNotice[] = []
  let loaded = false
  const inflight = new Set<string>()
  const listeners = new Set<() => void>()
  let snapshot: QueueSnapshot = { loaded, entries, sendingIds: [], notices }
  let writeChain: Promise<void> = Promise.resolve()
  let ticking: Promise<AttemptResult[]> | null = null

  function emit() {
    snapshot = { loaded, entries, sendingIds: [...inflight], notices }
    listeners.forEach((l) => l())
  }

  /** Writes the current entries; writes are chained so the last state always wins. */
  function persist(): Promise<void> {
    const body = JSON.stringify({ entries })
    writeChain = writeChain.then(() =>
      Promise.resolve()
        .then(() => deps.store.setItem(QUEUE_STORAGE_KEY, body))
        .catch(() => undefined),
    )
    return writeChain
  }

  function update(id: string, patch: Partial<QueuedClaim>) {
    entries = entries.map((e) => (e.id === id ? { ...e, ...patch } : e))
  }

  function remove(id: string) {
    entries = entries.filter((e) => e.id !== id)
  }

  const find = (id: string) => entries.find((e) => e.id === id)

  async function dropPhoto(uri: string) {
    try {
      await deps.deletePhoto(uri)
    } catch {
      // an orphaned file is harmless
    }
  }

  async function load() {
    let stored: string | null = null
    try {
      stored = await deps.store.getItem(QUEUE_STORAGE_KEY)
    } catch {
      stored = null
    }
    const fromDisk = parseEntries(stored)
    // Entries added while we were reading (very unlikely) win over nothing, never over what is on disk.
    const known = new Set(fromDisk.map((e) => e.id))
    let changed = false
    const recovered = fromDisk.map((e) => {
      // The app was closed while the claim request was in flight: the server may have it. Never resend blindly.
      if (e.postStartedAt !== undefined && e.status !== 'unconfirmed') {
        changed = true
        return {
          ...e,
          status: 'unconfirmed' as const,
          sentAt: e.postStartedAt,
          postStartedAt: undefined,
          lastError: 'The app was closed while this claim was being sent.',
        }
      }
      return e
    })
    entries = [...recovered, ...entries.filter((e) => !known.has(e.id))].sort((a, b) => a.createdAt - b.createdAt)
    loaded = true
    if (changed) await persist()
    emit()
  }

  async function enqueue(input: NewClaimInput, state: EnqueueState): Promise<QueuedClaim> {
    const id = deps.newId()
    const photoUri = await deps.copyPhoto(input.photoUri, id, input.mimeType)
    const now = deps.now()
    const entry: QueuedClaim = {
      id,
      createdAt: now,
      wallet: input.wallet,
      clubId: input.clubId,
      amountMinor: input.amountMinor,
      categoryId: input.categoryId,
      note: input.note,
      filename: input.filename,
      mimeType: input.mimeType,
      photoUri,
      status: state.status,
      attempts: state.status === 'queued' ? 1 : 0,
      // The direct attempt just failed: the first automatic retry is the next tick.
      nextAttemptAt: now + backoffDelayMs(state.status === 'queued' ? 1 : 0),
      lastError: state.error,
      ...(state.status === 'unconfirmed' ? { sentAt: state.sentAt, serverClaimId: state.claimId } : {}),
    }
    entries = [...entries, entry]
    await persist()
    emit()
    return entry
  }

  async function attempt(id: string, opts: { manual?: boolean; ignoreBackoff?: boolean } = {}): Promise<AttemptResult> {
    const manual = !!opts.manual
    const e = find(id)
    if (!e) return 'missing'
    // Never the same claim twice at once.
    if (inflight.has(id)) return 'busy'
    // Never an unconfirmed claim (it may exist already); the user resolves it explicitly.
    if (e.status === 'unconfirmed' || e.postStartedAt !== undefined) return 'blocked'
    // The server said no: only the user retries ("Send now").
    if (e.status === 'failed' && !manual) return 'blocked'
    if (!manual && !opts.ignoreBackoff && e.nextAttemptAt > deps.now()) return 'waiting'

    inflight.add(id)
    emit()
    let outcome: SendOutcome
    try {
      outcome = await deps.send(e, {
        manual,
        markPosting: async () => {
          update(id, { postStartedAt: deps.now() })
          await persist()
        },
      })
    } catch (err) {
      // A sender must not throw. If it did after the request may have gone out, stay on the safe side.
      const msg = err instanceof Error ? err.message : String(err)
      outcome =
        find(id)?.postStartedAt !== undefined ? { kind: 'unconfirmed', error: msg } : { kind: 'not-sent', error: msg }
    }

    const cur = find(id)
    const postStartedAt = cur?.postStartedAt
    try {
      if (!cur) return outcome.kind // discarded meanwhile (should not happen)
      switch (outcome.kind) {
        case 'sent': {
          remove(id)
          notices = [
            ...notices,
            {
              id: `sent-${id}`,
              at: deps.now(),
              amountMinor: cur.amountMinor,
              categoryId: cur.categoryId,
              how: 'sent',
              claimId: outcome.result.claimId,
              result: outcome.result,
              claim: outcome.result.claim,
            },
          ]
          await dropPhoto(cur.photoUri)
          break
        }
        case 'not-sent': {
          const attempts = cur.attempts + 1
          update(id, {
            status: 'queued',
            attempts,
            nextAttemptAt: deps.now() + backoffDelayMs(attempts),
            lastError: outcome.error,
            postStartedAt: undefined,
          })
          break
        }
        case 'unconfirmed': {
          update(id, {
            status: 'unconfirmed',
            sentAt: postStartedAt ?? deps.now(),
            postStartedAt: undefined,
            serverClaimId: outcome.claimId ?? cur.serverClaimId,
            lastError: outcome.error,
            checkedAt: undefined,
          })
          break
        }
        case 'rejected': {
          update(id, { status: 'failed', lastError: outcome.error, postStartedAt: undefined })
          break
        }
        case 'skipped': {
          update(id, { postStartedAt: undefined })
          break
        }
      }
      return outcome.kind
    } finally {
      inflight.delete(id)
      await persist()
      emit()
    }
  }

  function tick(
    opts: { ignoreBackoff?: boolean; filter?: (e: QueuedClaim) => boolean } = {},
  ): Promise<AttemptResult[]> {
    // Overlapping ticks (a foreground event while the timer pass is running) share one pass.
    if (ticking) return ticking
    ticking = (async () => {
      const results: AttemptResult[] = []
      const now = deps.now()
      const due = entries.filter(
        (e) =>
          isAutoRetryable(e, now, !!opts.ignoreBackoff) && !inflight.has(e.id) && (opts.filter ? opts.filter(e) : true),
      )
      for (const e of due) results.push(await attempt(e.id, { manual: false, ignoreBackoff: opts.ignoreBackoff }))
      return results
    })().finally(() => {
      ticking = null
    })
    return ticking
  }

  async function sendNow(id: string) {
    const e = find(id)
    if (!e || e.status === 'unconfirmed') return e ? ('blocked' as const) : ('missing' as const)
    return attempt(id, { manual: true })
  }

  async function sendAgain(id: string) {
    const e = find(id)
    if (!e) return 'missing' as const
    if (e.status !== 'unconfirmed') return 'blocked' as const
    if (inflight.has(id)) return 'busy' as const
    update(id, {
      status: 'queued',
      sentAt: undefined,
      serverClaimId: undefined,
      checkedAt: undefined,
      postStartedAt: undefined,
    })
    await persist()
    emit()
    return attempt(id, { manual: true })
  }

  async function discard(id: string) {
    const e = find(id)
    if (!e) return true
    if (inflight.has(id)) return false
    remove(id)
    await persist()
    emit()
    await dropPhoto(e.photoUri)
    return true
  }

  async function resolveFound(id: string, claim: ClaimView) {
    const e = find(id)
    if (!e) return
    remove(id)
    notices = [
      ...notices,
      {
        id: `found-${id}`,
        at: deps.now(),
        amountMinor: e.amountMinor,
        categoryId: e.categoryId,
        how: 'found',
        claimId: claim.id,
        claim,
      },
    ]
    await persist()
    emit()
    await dropPhoto(e.photoUri)
  }

  async function markChecked(id: string) {
    if (!find(id)) return
    update(id, { checkedAt: deps.now() })
    await persist()
    emit()
  }

  return {
    load,
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    enqueue,
    attempt,
    tick,
    sendNow,
    sendAgain,
    discard,
    resolveFound,
    markChecked,
    dismissNotice(id) {
      notices = notices.filter((n) => n.id !== id)
      emit()
    },
  }
}
