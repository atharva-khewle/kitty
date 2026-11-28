// Persistence rules for the API session (the 1 h x-kitty-session bearer). Pure logic over a tiny
// key-value interface so it is unit-testable; the app plugs in expo-secure-store (Android Keystore).
// A stored session is only reused for the wallet that signed it and only while it has time left.

export interface StoredSession {
  wallet: string
  token: string
  /** Epoch ms when the server stops accepting the token. */
  exp: number
}

export interface KeyValueStore {
  getItem(key: string): Promise<string | null>
  setItem(key: string, value: string): Promise<void>
  deleteItem(key: string): Promise<void>
}

export const SESSION_STORAGE_KEY = 'kitty.session.v1'

/** Parse what we stored earlier. Anything malformed, or about to expire, is dropped. */
export function parseStoredSession(raw: string | null, now: number, minRemainingMs: number): StoredSession | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Partial<StoredSession> | null
    if (!v || typeof v.wallet !== 'string' || typeof v.token !== 'string' || typeof v.exp !== 'number') return null
    if (!v.wallet || !v.token || !Number.isFinite(v.exp)) return null
    if (v.exp - now <= minRemainingMs) return null
    return { wallet: v.wallet, token: v.token, exp: v.exp }
  } catch {
    return null
  }
}

/** Storage can fail (locked keystore, restored backup): treat every failure as "no stored session". */
export async function loadSession(
  store: KeyValueStore,
  now: number,
  minRemainingMs: number,
): Promise<StoredSession | null> {
  try {
    const s = parseStoredSession(await store.getItem(SESSION_STORAGE_KEY), now, minRemainingMs)
    if (!s) await store.deleteItem(SESSION_STORAGE_KEY).catch(() => undefined)
    return s
  } catch {
    return null
  }
}

export async function saveSession(store: KeyValueStore, session: StoredSession): Promise<void> {
  try {
    await store.setItem(SESSION_STORAGE_KEY, JSON.stringify(session))
  } catch {
    // Memory-only session still works; the next cold start just asks for a signature again.
  }
}

export async function clearSession(store: KeyValueStore): Promise<void> {
  try {
    await store.deleteItem(SESSION_STORAGE_KEY)
  } catch {
    // nothing to clean up
  }
}
