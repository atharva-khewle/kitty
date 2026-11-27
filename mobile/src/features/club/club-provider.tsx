import AsyncStorage from '@react-native-async-storage/async-storage'
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react'

const STORAGE_KEY = 'kitty.clubRef.v1'

interface ClubContextValue {
  /** What the web API accepts in /api/clubs/[id]: uuid, on-chain id or invite code. `undefined` = still loading. */
  clubRef: string | null | undefined
  setClubRef: (ref: string | null) => void
}

const ClubContext = createContext<ClubContextValue>({ clubRef: undefined, setClubRef: () => {} })

/** Remembers the selected club across launches (AsyncStorage; falls back to memory if storage fails). */
export function ClubProvider({ children }: { children: ReactNode }) {
  const [clubRef, setRef] = useState<string | null | undefined>(undefined)

  useEffect(() => {
    let alive = true
    AsyncStorage.getItem(STORAGE_KEY)
      .then((v) => alive && setRef(v || null))
      .catch(() => alive && setRef(null))
    return () => {
      alive = false
    }
  }, [])

  const setClubRef = useCallback((ref: string | null) => {
    setRef(ref)
    const op = ref ? AsyncStorage.setItem(STORAGE_KEY, ref) : AsyncStorage.removeItem(STORAGE_KEY)
    op.catch(() => {})
  }, [])

  const value = useMemo(() => ({ clubRef, setClubRef }), [clubRef, setClubRef])
  return <ClubContext.Provider value={value}>{children}</ClubContext.Provider>
}

export function useClub() {
  return useContext(ClubContext)
}
