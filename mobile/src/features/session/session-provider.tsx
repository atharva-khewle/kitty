import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { createSession, extractSignature, type AuthContext, type MessageSigner, type Session } from '../../kitty/api'
import { AUTH_MODE } from '../../kitty/config'

// Wallet sign-in for the Kitty API.
//
// One MWA `signMessages` produces a session (valid ~1 h) that authenticates every API call without
// another wallet prompt: reads get the private claim fields (member, note, receipt), writes (join,
// upload, claim, decision) just work. In AUTH_MODE=request the writes are signed one by one instead.
// The session lives in memory only: a restart asks for one signature again.

interface SessionValue {
  /** Non-null while a session is valid. Never triggers a wallet prompt. */
  sessionToken: string | null
  /** Asks the wallet for the session signature (one MWA prompt). */
  signIn: () => Promise<void>
  signOut: () => void
  /** Auth for a write request. Prompts the wallet only if there is no valid session. */
  getAuth: () => Promise<AuthContext>
}

const SessionContext = createContext<SessionValue>({
  sessionToken: null,
  signIn: async () => {},
  signOut: () => {},
  getAuth: async () => {
    throw new Error('Session provider missing')
  },
})

/** Treat a session as expired this long before the server would. */
const MIN_REMAINING_MS = 60_000

interface Held {
  wallet: string
  session: Session
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const { account, signMessages } = useMobileWallet()
  const wallet = account?.address.toString()
  const [held, setHeld] = useState<Held | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const inflight = useRef<Promise<Session> | null>(null)

  // A session only counts for the wallet that signed it, and only until shortly before it expires.
  const session = held && held.wallet === wallet && held.session.exp - now > MIN_REMAINING_MS ? held.session : null

  // Tick when the session is about to expire so `session` flips to null without any user action.
  useEffect(() => {
    if (!held) return
    const t = setTimeout(
      () => setNow(Date.now()),
      Math.max(held.session.exp - MIN_REMAINING_MS - Date.now() + 1000, 1000),
    )
    return () => clearTimeout(t)
  }, [held])

  const sign: MessageSigner = useCallback(async (msg) => extractSignature(await signMessages(msg), msg), [signMessages])

  const signIn = useCallback(async (): Promise<Session> => {
    if (!wallet) throw new Error('Wallet not connected')
    // One prompt at a time, even if two actions ask at once.
    if (!inflight.current) {
      inflight.current = createSession(wallet, sign)
        .then((s) => {
          setNow(Date.now())
          setHeld({ wallet, session: s })
          return s
        })
        .finally(() => {
          inflight.current = null
        })
    }
    return inflight.current
  }, [wallet, sign])

  const getAuth = useCallback(async (): Promise<AuthContext> => {
    if (!wallet) throw new Error('Wallet not connected')
    if (AUTH_MODE === 'request') return { wallet, sign }
    const s = session && session.exp - Date.now() > MIN_REMAINING_MS ? session : await signIn()
    return { wallet, session: s.token, sign }
  }, [wallet, sign, session, signIn])

  const value = useMemo<SessionValue>(
    () => ({
      sessionToken: session ? session.token : null,
      signIn: async () => void (await signIn()),
      signOut: () => setHeld(null),
      getAuth,
    }),
    [session, signIn, getAuth],
  )
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}

export function useSession() {
  return useContext(SessionContext)
}
