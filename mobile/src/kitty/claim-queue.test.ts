/* eslint-disable import/first -- vi.mock calls must precede the imports they replace */
// Offline claim queue: state transitions, no double send, "sent, not confirmed" is never resent automatically,
// crash recovery, backoff, and the "Check Activity" matcher. No device, no network. Run: npx vitest run src/kitty
import { describe, expect, it, vi } from 'vitest'

// claim-queue.ts only imports types from ./api, but the failure classifier test below uses the real error classes.
vi.mock('react-native', () => ({ AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } }))
vi.mock('expo/fetch', () => ({
  fetch: () => {
    throw new Error('no network in tests')
  },
}))

import {
  backoffDelayMs,
  createClaimQueue,
  findMatchingClaim,
  isAutoRetryable,
  MATCH_SKEW_MS,
  QUEUE_STORAGE_KEY,
  type NewClaimInput,
  type QueueDeps,
  type QueuedClaim,
  type SendContext,
  type SendOutcome,
} from './claim-queue'
import { ApiError } from './api'
import { classifyFailure, ClaimSendError } from './send-errors'
import type { KeyValueStore } from './session-store'
import type { ClaimView } from './types'

function memoryStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  const store: KeyValueStore = {
    getItem: async (k) => data.get(k) ?? null,
    setItem: async (k, v) => void data.set(k, v),
    deleteItem: async (k) => void data.delete(k),
  }
  return { store, data }
}

const input: NewClaimInput = {
  wallet: 'WalletA',
  clubId: 'club-1',
  amountMinor: 6_800_000,
  categoryId: 2,
  note: 'snacks',
  filename: 'snack-box.jpg',
  mimeType: 'image/jpeg',
  photoUri: 'file:///cache/photo.jpg',
}

const sentResult = (claimId = 'claim-1') =>
  ({
    claimId,
    simulated: false,
    extractorMock: true,
    txSignature: null,
    approvals: 0,
    threshold: 2,
    outcome: 'awaiting_approvals',
  }) as const

function setup(overrides: Partial<QueueDeps> = {}, initial: Record<string, string> = {}) {
  const { store, data } = memoryStore(initial)
  let t = 1_000_000
  let n = 0
  const copied: string[] = []
  const deleted: string[] = []
  const send = vi.fn<(e: QueuedClaim, ctx: SendContext) => Promise<SendOutcome>>(async () => ({
    kind: 'sent',
    result: sentResult(),
  }))
  const deps: QueueDeps = {
    store,
    now: () => t,
    newId: () => `q${++n}`,
    copyPhoto: async (uri, id) => {
      copied.push(uri)
      return `file:///docs/kitty-queue/${id}.jpg`
    },
    deletePhoto: async (uri) => void deleted.push(uri),
    send,
    ...overrides,
  }
  const queue = createClaimQueue(deps)
  return {
    queue,
    send,
    data,
    store,
    copied,
    deleted,
    deps,
    advance: (ms: number) => void (t += ms),
    now: () => t,
    entries: () => queue.getSnapshot().entries,
    persisted: () =>
      (JSON.parse(data.get(QUEUE_STORAGE_KEY) ?? '{"entries":[]}') as { entries: QueuedClaim[] }).entries,
  }
}

const queuedState = { status: 'queued' as const, error: 'Cannot reach the Kitty API' }

describe('claim queue: enqueue and persistence', () => {
  it('keeps one entry per claim with a client id, createdAt, and a permanent copy of the photo', async () => {
    const h = setup()
    await h.queue.load()
    const a = await h.queue.enqueue(input, queuedState)
    h.advance(5)
    const b = await h.queue.enqueue({ ...input, amountMinor: 1_000_000 }, queuedState)
    expect(a.id).not.toBe(b.id)
    expect(a.createdAt).toBe(1_000_000)
    expect(b.createdAt).toBe(1_000_005)
    expect(a.photoUri).toBe(`file:///docs/kitty-queue/${a.id}.jpg`)
    expect(h.copied).toEqual(['file:///cache/photo.jpg', 'file:///cache/photo.jpg'])
    expect(h.persisted().map((e) => e.id)).toEqual([a.id, b.id])
    expect(a).toMatchObject({ status: 'queued', attempts: 1, wallet: 'WalletA', clubId: 'club-1' })
  })

  it('does not store a claim whose photo cannot be copied', async () => {
    const h = setup({
      copyPhoto: async () => {
        throw new Error('cannot read file')
      },
    })
    await h.queue.load()
    await expect(h.queue.enqueue(input, queuedState)).rejects.toThrow('cannot read file')
    expect(h.entries()).toEqual([])
    expect(h.persisted()).toEqual([])
  })

  it('survives a restart: a new queue over the same storage sees the same entries', async () => {
    const h = setup()
    await h.queue.load()
    const a = await h.queue.enqueue(input, queuedState)
    const again = setup({}, Object.fromEntries(h.data))
    await again.queue.load()
    expect(again.entries()).toEqual([a])
    expect(again.queue.getSnapshot().loaded).toBe(true)
  })

  it('ignores a corrupt or foreign storage value', async () => {
    const h = setup({}, { [QUEUE_STORAGE_KEY]: '{not json' })
    await h.queue.load()
    expect(h.entries()).toEqual([])
    const h2 = setup({}, { [QUEUE_STORAGE_KEY]: JSON.stringify({ entries: [{ id: 1 }, null, 'x'] }) })
    await h2.queue.load()
    expect(h2.entries()).toEqual([])
  })

  it('notifies subscribers on every change with a new snapshot object', async () => {
    const h = setup()
    await h.queue.load()
    const seen: unknown[] = []
    const off = h.queue.subscribe(() => seen.push(h.queue.getSnapshot()))
    await h.queue.enqueue(input, queuedState)
    expect(seen.length).toBeGreaterThan(0)
    expect(new Set(seen).size).toBe(seen.length)
    off()
    const before = seen.length
    await h.queue.enqueue(input, queuedState)
    expect(seen.length).toBe(before)
  })
})

describe('claim queue: state transitions', () => {
  it('queued -> sent: the entry and its photo are removed and a notice is left for the UI', async () => {
    const h = setup()
    await h.queue.load()
    const e = await h.queue.enqueue(input, queuedState)
    expect(await h.queue.attempt(e.id, { manual: true })).toBe('sent')
    expect(h.entries()).toEqual([])
    expect(h.persisted()).toEqual([])
    expect(h.deleted).toEqual([e.photoUri])
    expect(h.queue.getSnapshot().notices).toMatchObject([
      { how: 'sent', claimId: 'claim-1', amountMinor: input.amountMinor },
    ])
    h.queue.dismissNotice(h.queue.getSnapshot().notices[0].id)
    expect(h.queue.getSnapshot().notices).toEqual([])
  })

  it('queued -> queued (not sent): attempts and backoff grow, the error is kept, the photo stays', async () => {
    const h = setup()
    h.send.mockResolvedValue({ kind: 'not-sent', error: 'Cannot reach the Kitty API at http://localhost:3000' })
    await h.queue.load()
    const e = await h.queue.enqueue(input, queuedState)
    expect(await h.queue.attempt(e.id, { manual: true })).toBe('not-sent')
    let cur = h.entries()[0]
    expect(cur).toMatchObject({ status: 'queued', attempts: 2, lastError: expect.stringContaining('Cannot reach') })
    expect(cur.nextAttemptAt).toBe(h.now() + backoffDelayMs(2))
    expect(cur.postStartedAt).toBeUndefined()
    expect(h.deleted).toEqual([])
    h.advance(31_000)
    expect(await h.queue.attempt(e.id)).toBe('not-sent')
    cur = h.entries()[0]
    expect(cur.attempts).toBe(3)
    expect(cur.nextAttemptAt).toBe(h.now() + backoffDelayMs(3))
  })

  it('queued -> failed when the server rejects it: no automatic retry, "Send now" still works', async () => {
    const h = setup()
    h.send.mockResolvedValueOnce({ kind: 'rejected', error: 'Budget exceeded' })
    await h.queue.load()
    const e = await h.queue.enqueue(input, queuedState)
    expect(await h.queue.attempt(e.id, { manual: true })).toBe('rejected')
    expect(h.entries()[0]).toMatchObject({ status: 'failed', lastError: 'Budget exceeded' })
    h.send.mockClear()
    expect(await h.queue.tick({ ignoreBackoff: true })).toEqual([])
    expect(await h.queue.attempt(e.id)).toBe('blocked')
    expect(h.send).not.toHaveBeenCalled()
    // the user presses "Send now"
    h.send.mockResolvedValueOnce({ kind: 'sent', result: sentResult('claim-9') })
    expect(await h.queue.sendNow(e.id)).toBe('sent')
    expect(h.entries()).toEqual([])
  })

  it('queued -> unconfirmed when the request went out but no answer came back', async () => {
    const h = setup()
    h.send.mockImplementationOnce(async (_e, ctx) => {
      await ctx.markPosting()
      return { kind: 'unconfirmed', error: 'The AI check timed out: no answer from the server.', claimId: 'srv-7' }
    })
    await h.queue.load()
    const e = await h.queue.enqueue(input, queuedState)
    const postedAt = h.now() + 10
    h.advance(10)
    expect(await h.queue.attempt(e.id, { manual: true })).toBe('unconfirmed')
    expect(h.entries()[0]).toMatchObject({
      status: 'unconfirmed',
      sentAt: postedAt,
      serverClaimId: 'srv-7',
      postStartedAt: undefined,
    })
    expect(h.persisted()[0].status).toBe('unconfirmed')
    expect(h.deleted).toEqual([]) // kept: the user may still choose "Send again"
  })

  it('markPosting is persisted before the request goes out and cleared when it provably never left', async () => {
    const h = setup()
    let seenOnDisk: QueuedClaim | undefined
    h.send.mockImplementationOnce(async (e, ctx) => {
      await ctx.markPosting()
      seenOnDisk = h.persisted().find((p) => p.id === e.id)
      return { kind: 'not-sent', error: 'Failed to connect to localhost/127.0.0.1:3000' }
    })
    await h.queue.load()
    const e = await h.queue.enqueue(input, queuedState)
    await h.queue.attempt(e.id, { manual: true })
    expect(seenOnDisk?.postStartedAt).toBeTypeOf('number')
    expect(h.persisted()[0].postStartedAt).toBeUndefined()
    expect(h.persisted()[0].status).toBe('queued')
  })

  it('an automatic attempt that is skipped (signed out) changes nothing and costs no attempt', async () => {
    const h = setup()
    h.send.mockResolvedValueOnce({ kind: 'skipped', reason: 'sign in first' })
    await h.queue.load()
    const e = await h.queue.enqueue(input, queuedState)
    const before = h.entries()[0]
    expect(await h.queue.attempt(e.id, { ignoreBackoff: true })).toBe('skipped')
    expect(h.entries()[0]).toEqual(before)
  })

  it('an unexpected throw from the sender never loses the claim, and never resends one that may be out', async () => {
    const h = setup()
    h.send.mockRejectedValueOnce(new Error('boom before posting'))
    await h.queue.load()
    const e = await h.queue.enqueue(input, queuedState)
    expect(await h.queue.attempt(e.id, { manual: true })).toBe('not-sent')
    expect(h.entries()[0].status).toBe('queued')

    h.send.mockImplementationOnce(async (_e, ctx) => {
      await ctx.markPosting()
      throw new Error('boom after posting')
    })
    expect(await h.queue.attempt(e.id, { manual: true })).toBe('unconfirmed')
    expect(h.entries()[0].status).toBe('unconfirmed')
  })

  it('discard removes the entry and its photo, but not while it is being sent', async () => {
    const h = setup()
    let release!: (o: SendOutcome) => void
    h.send.mockImplementationOnce(() => new Promise<SendOutcome>((res) => (release = res)))
    await h.queue.load()
    const e = await h.queue.enqueue(input, queuedState)
    const running = h.queue.attempt(e.id, { manual: true })
    await Promise.resolve()
    expect(h.queue.getSnapshot().sendingIds).toEqual([e.id])
    expect(await h.queue.discard(e.id)).toBe(false)
    expect(h.entries()).toHaveLength(1)
    release({ kind: 'not-sent', error: 'offline' })
    await running
    expect(h.queue.getSnapshot().sendingIds).toEqual([])
    expect(await h.queue.discard(e.id)).toBe(true)
    expect(h.entries()).toEqual([])
    expect(h.persisted()).toEqual([])
    expect(h.deleted).toEqual([e.photoUri])
  })
})

describe('claim queue: no double send', () => {
  it('two simultaneous attempts for the same entry send once', async () => {
    const h = setup()
    let release!: (o: SendOutcome) => void
    h.send.mockImplementation(() => new Promise<SendOutcome>((res) => (release = res)))
    await h.queue.load()
    const e = await h.queue.enqueue(input, queuedState)
    const first = h.queue.attempt(e.id, { manual: true })
    const second = h.queue.attempt(e.id, { manual: true })
    const third = h.queue.sendNow(e.id)
    expect(await second).toBe('busy')
    expect(await third).toBe('busy')
    release({ kind: 'sent', result: sentResult() })
    expect(await first).toBe('sent')
    expect(h.send).toHaveBeenCalledTimes(1)
  })

  it('a foreground retry while the timer pass is still running does not send the entry again', async () => {
    const h = setup()
    let release!: (o: SendOutcome) => void
    h.send.mockImplementation(() => new Promise<SendOutcome>((res) => (release = res)))
    await h.queue.load()
    await h.queue.enqueue(input, queuedState)
    const timerPass = h.queue.tick()
    const foregroundPass = h.queue.tick({ ignoreBackoff: true })
    await Promise.resolve()
    release({ kind: 'sent', result: sentResult() })
    await Promise.all([timerPass, foregroundPass])
    expect(h.send).toHaveBeenCalledTimes(1)
  })

  it('a tick skips an entry that a manual "Send now" is already sending', async () => {
    const h = setup()
    let release!: (o: SendOutcome) => void
    h.send.mockImplementation(() => new Promise<SendOutcome>((res) => (release = res)))
    await h.queue.load()
    const e = await h.queue.enqueue(input, queuedState)
    const manual = h.queue.sendNow(e.id)
    await Promise.resolve()
    expect(await h.queue.tick({ ignoreBackoff: true })).toEqual([])
    release({ kind: 'not-sent', error: 'offline' })
    await manual
    expect(h.send).toHaveBeenCalledTimes(1)
  })

  it('each queued claim is sent exactly once across repeated ticks once it goes through', async () => {
    const h = setup()
    await h.queue.load()
    await h.queue.enqueue(input, queuedState)
    await h.queue.enqueue({ ...input, amountMinor: 2_000_000 }, queuedState)
    expect(await h.queue.tick({ ignoreBackoff: true })).toEqual(['sent', 'sent'])
    expect(await h.queue.tick({ ignoreBackoff: true })).toEqual([])
    expect(h.send).toHaveBeenCalledTimes(2)
  })
})

describe('claim queue: automatic retry and backoff', () => {
  it('backs off: 0, 30 s, 1 min, 2 min, 4 min, then 5 min', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 50].map(backoffDelayMs)).toEqual([
      0, 0, 30_000, 60_000, 120_000, 240_000, 300_000, 300_000,
    ])
  })

  it('the timer only retries entries that are due; coming back to the foreground retries all queued ones', async () => {
    const h = setup()
    h.send.mockResolvedValue({ kind: 'not-sent', error: 'offline' })
    await h.queue.load()
    await h.queue.enqueue(input, queuedState)
    expect(await h.queue.tick()).toEqual(['not-sent']) // due at once after the failed direct attempt
    expect(await h.queue.tick()).toEqual([]) // now backing off (30 s)
    h.advance(29_000)
    expect(await h.queue.tick()).toEqual([])
    h.advance(2_000)
    expect(await h.queue.tick()).toEqual(['not-sent'])
    expect(h.entries()[0].attempts).toBe(3)
    expect(await h.queue.tick()).toEqual([]) // 60 s backoff now
    expect(await h.queue.tick({ ignoreBackoff: true })).toEqual(['not-sent']) // app returned to the foreground
    expect(h.send).toHaveBeenCalledTimes(3)
  })

  it('goes through once the network is back, and removes the entry', async () => {
    const h = setup()
    h.send.mockResolvedValueOnce({ kind: 'not-sent', error: 'offline' })
    await h.queue.load()
    await h.queue.enqueue(input, queuedState)
    expect(await h.queue.tick()).toEqual(['not-sent'])
    h.advance(31_000)
    h.send.mockResolvedValueOnce({ kind: 'sent', result: sentResult() })
    expect(await h.queue.tick()).toEqual(['sent'])
    expect(h.entries()).toEqual([])
  })

  it('tick can be limited to one wallet', async () => {
    const h = setup()
    await h.queue.load()
    await h.queue.enqueue(input, queuedState)
    const other = await h.queue.enqueue({ ...input, wallet: 'WalletB' }, queuedState)
    const results = await h.queue.tick({ ignoreBackoff: true, filter: (e) => e.wallet === 'WalletB' })
    expect(results).toEqual(['sent'])
    expect(h.send).toHaveBeenCalledTimes(1)
    expect(h.send.mock.calls[0][0].id).toBe(other.id)
    expect(h.entries().map((e) => e.wallet)).toEqual(['WalletA'])
  })

  it('isAutoRetryable only accepts queued entries that are due and not mid-request', () => {
    const base: QueuedClaim = {
      id: 'x',
      createdAt: 1,
      wallet: 'w',
      clubId: 'c',
      amountMinor: 1,
      categoryId: 1,
      note: '',
      filename: 'f.jpg',
      mimeType: 'image/jpeg',
      photoUri: 'file:///x.jpg',
      status: 'queued',
      attempts: 1,
      nextAttemptAt: 100,
    }
    expect(isAutoRetryable(base, 100, false)).toBe(true)
    expect(isAutoRetryable(base, 99, false)).toBe(false)
    expect(isAutoRetryable(base, 99, true)).toBe(true)
    expect(isAutoRetryable({ ...base, status: 'unconfirmed' }, 1e9, true)).toBe(false)
    expect(isAutoRetryable({ ...base, status: 'failed' }, 1e9, true)).toBe(false)
    expect(isAutoRetryable({ ...base, postStartedAt: 5 }, 1e9, true)).toBe(false)
  })
})

describe('claim queue: "sent - not confirmed" is never resent automatically', () => {
  it('an unconfirmed entry is skipped by every tick, foreground or not, forever', async () => {
    const h = setup()
    await h.queue.load()
    const e = await h.queue.enqueue(input, { status: 'unconfirmed', error: 'timed out', sentAt: h.now() })
    expect(e.status).toBe('unconfirmed')
    for (let i = 0; i < 5; i++) {
      h.advance(10 * 60_000)
      expect(await h.queue.tick()).toEqual([])
      expect(await h.queue.tick({ ignoreBackoff: true })).toEqual([])
    }
    expect(await h.queue.attempt(e.id)).toBe('blocked')
    expect(await h.queue.attempt(e.id, { manual: true })).toBe('blocked')
    expect(await h.queue.sendNow(e.id)).toBe('blocked')
    expect(h.send).not.toHaveBeenCalled()
  })

  it('stays unconfirmed after a restart', async () => {
    const h = setup()
    await h.queue.load()
    await h.queue.enqueue(input, { status: 'unconfirmed', error: 'timed out', sentAt: h.now() })
    const again = setup({}, Object.fromEntries(h.data))
    await again.queue.load()
    expect(await again.queue.tick({ ignoreBackoff: true })).toEqual([])
    expect(again.send).not.toHaveBeenCalled()
    expect(again.entries()[0].status).toBe('unconfirmed')
  })

  it('a crash while the claim request was in flight becomes unconfirmed on the next start (not resent)', async () => {
    const h = setup()
    let hang!: (o: SendOutcome) => void
    h.send.mockImplementationOnce(async (_e, ctx) => {
      await ctx.markPosting()
      return new Promise<SendOutcome>((res) => (hang = res))
    })
    await h.queue.load()
    const e = await h.queue.enqueue(input, queuedState)
    void h.queue.attempt(e.id, { manual: true })
    await vi.waitFor(() => expect(h.persisted()[0]?.postStartedAt).toBeTypeOf('number'))
    const startedAt = h.persisted()[0].postStartedAt
    // ...the process dies here; a new process reads the storage:
    const restarted = setup({}, Object.fromEntries(h.data))
    await restarted.queue.load()
    expect(restarted.entries()[0]).toMatchObject({ status: 'unconfirmed', sentAt: startedAt, postStartedAt: undefined })
    expect(await restarted.queue.tick({ ignoreBackoff: true })).toEqual([])
    expect(restarted.send).not.toHaveBeenCalled()
    expect(restarted.persisted()[0].status).toBe('unconfirmed')
    hang({ kind: 'not-sent', error: 'x' }) // let the first process's promise finish
  })

  it('"Send again" is the only way to resend it, and it is a deliberate user action', async () => {
    const h = setup()
    await h.queue.load()
    const e = await h.queue.enqueue(input, {
      status: 'unconfirmed',
      error: 'timed out',
      sentAt: h.now(),
      claimId: 'srv-1',
    })
    h.send.mockResolvedValueOnce({ kind: 'sent', result: sentResult('claim-2') })
    expect(await h.queue.sendAgain(e.id)).toBe('sent')
    expect(h.send).toHaveBeenCalledTimes(1)
    expect(h.entries()).toEqual([])
    expect(await h.queue.sendAgain('nope')).toBe('missing')
  })

  it('"Send again" refuses entries that are not unconfirmed', async () => {
    const h = setup()
    await h.queue.load()
    const e = await h.queue.enqueue(input, queuedState)
    expect(await h.queue.sendAgain(e.id)).toBe('blocked')
    expect(h.send).not.toHaveBeenCalled()
  })

  it('"Check Activity" that finds the claim closes the entry without sending anything', async () => {
    const h = setup()
    await h.queue.load()
    const e = await h.queue.enqueue(input, { status: 'unconfirmed', error: 'timed out', sentAt: h.now() })
    const claim = { id: 'claim-77', amountMinor: input.amountMinor, categoryId: 2 } as ClaimView
    await h.queue.resolveFound(e.id, claim)
    expect(h.entries()).toEqual([])
    expect(h.queue.getSnapshot().notices).toMatchObject([{ how: 'found', claimId: 'claim-77' }])
    expect(h.deleted).toEqual([e.photoUri])
    expect(h.send).not.toHaveBeenCalled()
  })

  it('"Check Activity" that finds nothing only records the check', async () => {
    const h = setup()
    await h.queue.load()
    const e = await h.queue.enqueue(input, { status: 'unconfirmed', error: 'timed out', sentAt: h.now() })
    h.advance(1000)
    await h.queue.markChecked(e.id)
    expect(h.entries()[0]).toMatchObject({ status: 'unconfirmed', checkedAt: h.now() })
  })
})

describe('findMatchingClaim ("Check Activity")', () => {
  const sentAt = Date.parse('2026-05-01T10:00:00Z')
  const entry = { amountMinor: 6_800_000, categoryId: 2, wallet: 'WalletA', sentAt, createdAt: sentAt - 5000 }
  const claim = (over: Partial<ClaimView>): ClaimView => ({
    id: 'c1',
    onchainClaimId: null,
    memberWallet: 'WalletA',
    hasFile: true,
    amountMinor: 6_800_000,
    categoryId: 2,
    status: 'AgentApproved',
    approvedBy: [],
    simulated: false,
    createdAt: '2026-05-01T10:00:03Z',
    ...over,
  })

  it('matches same amount + category created after the attempt', () => {
    expect(findMatchingClaim(entry, [claim({})])?.id).toBe('c1')
  })

  it('does not match another amount, another category, or another member', () => {
    expect(findMatchingClaim(entry, [claim({ amountMinor: 6_900_000 })])).toBeUndefined()
    expect(findMatchingClaim(entry, [claim({ categoryId: 3 })])).toBeUndefined()
    expect(findMatchingClaim(entry, [claim({ memberWallet: 'WalletB' })])).toBeUndefined()
  })

  it('accepts a claim whose member is hidden (signed out view)', () => {
    expect(findMatchingClaim(entry, [claim({ memberWallet: '' })])?.id).toBe('c1')
  })

  it('does not match a claim created before the attempt (beyond a little clock skew)', () => {
    const old = new Date(sentAt - MATCH_SKEW_MS - 1000).toISOString()
    expect(findMatchingClaim(entry, [claim({ createdAt: old })])).toBeUndefined()
    const justBefore = new Date(sentAt - 5000).toISOString()
    expect(findMatchingClaim(entry, [claim({ createdAt: justBefore })])?.id).toBe('c1')
  })

  it('does not match a claim without a usable creation time', () => {
    expect(findMatchingClaim(entry, [claim({ createdAt: undefined })])).toBeUndefined()
    expect(findMatchingClaim(entry, [claim({ createdAt: 'garbage' })])).toBeUndefined()
  })

  it('prefers the server id when it announced one, and the earliest claim otherwise', () => {
    const early = claim({ id: 'early', createdAt: '2026-05-01T10:00:02Z' })
    const late = claim({ id: 'late', createdAt: '2026-05-01T10:05:00Z' })
    expect(findMatchingClaim(entry, [late, early])?.id).toBe('early')
    expect(findMatchingClaim({ ...entry, serverClaimId: 'late' }, [early, late])?.id).toBe('late')
  })

  it('can skip claims that another entry already matched', () => {
    const a = claim({ id: 'a', createdAt: '2026-05-01T10:00:02Z' })
    const b = claim({ id: 'b', createdAt: '2026-05-01T10:00:04Z' })
    expect(findMatchingClaim(entry, [a, b], { excludeIds: ['a'] })?.id).toBe('b')
  })
})

describe('classifyFailure: did the claim request reach the server?', () => {
  it('sign-in problems are never queued', () => {
    expect(classifyFailure(new Error('declined in the wallet'), 'auth')).toBe('rejected')
  })

  it('upload failures that are network problems are queued (nothing reached the claim endpoint)', () => {
    expect(classifyFailure(new Error('Could not read the receipt photo from the phone (ENOENT)'), 'upload')).toBe(
      'not-sent',
    )
    expect(
      classifyFailure(new Error('Cannot upload the receipt: the phone cannot reach http://localhost:3000'), 'upload'),
    ).toBe('not-sent')
    expect(
      classifyFailure(new Error('Cannot reach the Kitty API at http://localhost:3000 (Failed to connect)'), 'upload'),
    ).toBe('not-sent')
    expect(classifyFailure(new Error('API request timed out (http://localhost:3000)'), 'upload')).toBe('not-sent')
  })

  it('upload answers: transient ones are queued, definite ones show the error card', () => {
    expect(classifyFailure(new ApiError('Server error', 503), 'upload')).toBe('not-sent')
    expect(classifyFailure(new ApiError('Slow down', 429), 'upload')).toBe('not-sent')
    expect(classifyFailure(new ApiError('Timeout', 408), 'upload')).toBe('not-sent')
    expect(classifyFailure(new ApiError('Not a member of this club', 403), 'upload')).toBe('rejected')
    expect(classifyFailure(new ApiError('Session expired', 401), 'upload')).toBe('rejected')
    expect(classifyFailure(new ApiError('Bad request', 400), 'upload')).toBe('rejected')
  })

  it('claim POST: connect-phase failure = not sent, request went out without an answer = unconfirmed', () => {
    expect(classifyFailure(new ClaimSendError('Cannot reach the Kitty API', 'not-sent'), 'claim')).toBe('not-sent')
    expect(classifyFailure(new ClaimSendError('The AI check timed out', 'sent'), 'claim')).toBe('unconfirmed')
    expect(
      classifyFailure(new ClaimSendError('closed the stream without a verdict', 'sent', { claimId: 'x' }), 'claim'),
    ).toBe('unconfirmed')
  })

  it('claim POST: an HTTP error answer or a server "claim failed" line keeps the retry card', () => {
    expect(classifyFailure(new ApiError('Amount exceeds the budget', 400), 'claim')).toBe('rejected')
    expect(classifyFailure(new ApiError('Boom', 500), 'claim')).toBe('rejected')
    expect(classifyFailure(new Error('Claim failed'), 'claim')).toBe('rejected')
  })

  it('keeps the claim id the server announced on the error', () => {
    const e = new ClaimSendError('stream cut', 'sent', { claimId: 'srv-5' })
    expect(e.claimId).toBe('srv-5')
    expect(e).toBeInstanceOf(Error)
  })
})
