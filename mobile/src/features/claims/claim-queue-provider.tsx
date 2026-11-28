import AsyncStorage from '@react-native-async-storage/async-storage'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { Directory, File, Paths } from 'expo-file-system'
import { createContext, ReactNode, useContext, useEffect, useMemo, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { requestUploadUrl, submitClaim, uploadReceipt } from '../../kitty/api'
import {
  createClaimQueue,
  RETRY_INTERVAL_MS,
  type ClaimQueue,
  type QueuedClaim,
  type QueueSnapshot,
  type SendContext,
  type SendOutcome,
} from '../../kitty/claim-queue'
import { AUTH_MODE } from '../../kitty/config'
import { describeKittyError } from '../../kitty/program'
import { classifyFailure, type FilingStage } from '../../kitty/send-errors'
import type { KeyValueStore } from '../../kitty/session-store'
import { useKittyConfig } from '../config/config-provider'
import { useSession } from '../session/session-provider'

// Wires the offline claim queue (src/kitty/claim-queue.ts) to the phone: AsyncStorage for the entries, the app's
// document directory for the receipt photos, the Kitty API for sending. It retries when the app returns to the
// foreground and every RETRY_INTERVAL_MS (30 s) while it is open, with per-claim backoff, and never sends an entry
// twice at once (the queue enforces that), nor one that is "sent, not confirmed".

const asyncStore: KeyValueStore = {
  getItem: (k) => AsyncStorage.getItem(k),
  setItem: (k, v) => AsyncStorage.setItem(k, v),
  deleteItem: (k) => AsyncStorage.removeItem(k),
}

const QUEUE_DIR = 'kitty-queue'

function queueDir() {
  const dir = new Directory(Paths.document, QUEUE_DIR)
  dir.create({ intermediates: true, idempotent: true })
  return dir
}

/** Copies the photo (camera cache file or picker result) into the document directory, which the OS never purges. */
async function copyPhoto(sourceUri: string, id: string, mimeType: string): Promise<string> {
  const dest = new File(queueDir(), `${id}.${mimeType === 'image/png' ? 'png' : 'jpg'}`)
  try {
    await new File(sourceUri).copy(dest, { overwrite: true })
  } catch {
    // e.g. a content:// uri the file API cannot copy: read it through fetch instead.
    const bytes = await (await fetch(sourceUri)).arrayBuffer()
    if (!dest.exists) dest.create({ overwrite: true })
    await dest.write(new Uint8Array(bytes))
  }
  if (!dest.exists) throw new Error('Could not save the receipt photo on the phone')
  return dest.uri
}

async function deletePhoto(uri: string): Promise<void> {
  const f = new File(uri)
  if (f.exists) f.delete()
}

/** Photos left behind by an entry that no longer exists (e.g. the app died between the two steps). */
function removeOrphans(entries: QueuedClaim[]) {
  try {
    const dir = new Directory(Paths.document, QUEUE_DIR)
    if (!dir.exists) return
    const keep = new Set(entries.map((e) => e.photoUri))
    for (const item of dir.list()) if (item instanceof File && !keep.has(item.uri)) item.delete()
  } catch {
    // harmless
  }
}

function newId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  return c?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

interface ClaimQueueValue {
  queue: ClaimQueue
  snapshot: QueueSnapshot
  /** The connected wallet: entries filed by another wallet are kept but not shown or sent. */
  wallet: string | undefined
}

const ClaimQueueContext = createContext<ClaimQueueValue | null>(null)

/** What a send attempt needs from React (the wallet session). Kept current by ClaimQueueProvider. */
interface SendEnv {
  wallet: string | undefined
  getAuth: ReturnType<typeof useSession>['getAuth']
  hasSession: boolean
  anonKey?: string
}
let env: SendEnv = {
  wallet: undefined,
  getAuth: async () => {
    throw new Error('Wallet not connected')
  },
  hasSession: false,
}

/** The one queue of this app (a singleton: its state lives in storage anyway). */
const claimQueue: ClaimQueue = createClaimQueue({
  store: asyncStore,
  now: Date.now,
  newId,
  copyPhoto,
  deletePhoto,
  send: (entry, ctx) => sendQueued(entry, ctx, env),
})

export function ClaimQueueProvider({ children }: { children: ReactNode }) {
  const { account } = useMobileWallet()
  const wallet = account?.address.toString()
  const { getAuth, sessionToken } = useSession()
  const { supabase } = useKittyConfig()
  const queue = claimQueue
  const snapshot = useSyncExternalStore(queue.subscribe, queue.getSnapshot, queue.getSnapshot)
  const hasSession = !!sessionToken
  const anonKey = supabase?.anonKey

  // Declared first: effects run in order, so the env is current before the first retry below.
  useEffect(() => {
    env = { wallet, getAuth, hasSession, anonKey }
  }, [wallet, getAuth, hasSession, anonKey])

  useEffect(() => {
    const retry = (ignoreBackoff: boolean) =>
      void queue.tick({ ignoreBackoff, filter: (e) => !!env.wallet && e.wallet === env.wallet })

    let cancelled = false
    void queue.load().then(() => {
      if (cancelled) return
      removeOrphans(queue.getSnapshot().entries)
      retry(true)
    })
    // Back in the foreground: try now, whatever the backoff says.
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') retry(true)
    })
    // While the app is open: every 30 s, entries whose backoff has run out.
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') retry(false)
    }, RETRY_INTERVAL_MS)
    return () => {
      cancelled = true
      sub.remove()
      clearInterval(timer)
    }
  }, [queue])

  // The wallet (re)connected or the session came back: a waiting claim may be sendable now.
  useEffect(() => {
    if (wallet && snapshot.loaded) void queue.tick({ ignoreBackoff: true, filter: (e) => e.wallet === wallet })
  }, [queue, wallet, hasSession, snapshot.loaded])

  const value = useMemo(() => ({ queue, snapshot, wallet }), [queue, snapshot, wallet])
  return <ClaimQueueContext.Provider value={value}>{children}</ClaimQueueContext.Provider>
}

export function useClaimQueue(): ClaimQueueValue {
  const v = useContext(ClaimQueueContext)
  if (!v) throw new Error('ClaimQueueProvider missing')
  return v
}

/** One filing attempt for a queued claim: sign in, upload the photo, POST the claim, and say how it went. */
async function sendQueued(entry: QueuedClaim, ctx: SendContext, env: SendEnv): Promise<SendOutcome> {
  if (env.wallet !== entry.wallet) {
    return { kind: 'skipped', reason: 'This claim was filed with another wallet.' }
  }
  // The timer must never pop a wallet prompt: without a live session (or in per-request signing mode) only the
  // user's "Send now" may go on.
  if (!ctx.manual && (!env.hasSession || AUTH_MODE === 'request')) {
    return { kind: 'skipped', reason: 'Sign in with your wallet to send.' }
  }
  let stage: FilingStage = 'auth'
  try {
    const auth = await env.getAuth()
    stage = 'upload'
    const target = await requestUploadUrl(auth, { clubId: entry.clubId, contentType: entry.mimeType })
    await uploadReceipt(target, entry.photoUri, entry.mimeType, env.anonKey)
    stage = 'claim'
    const result = await submitClaim(
      auth,
      {
        clubId: entry.clubId,
        amountMinor: entry.amountMinor,
        categoryId: entry.categoryId,
        note: entry.note,
        filePath: target.path,
        filename: entry.filename,
        mimeType: entry.mimeType,
      },
      { onBeforePost: ctx.markPosting },
    )
    return { kind: 'sent', result }
  } catch (e) {
    const error = describeKittyError(e)
    const kind = classifyFailure(e, stage)
    if (kind === 'unconfirmed') return { kind, error, claimId: (e as { claimId?: string }).claimId }
    return { kind, error }
  }
}
