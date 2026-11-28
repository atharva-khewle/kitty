import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useSyncExternalStore } from 'react'
import { useKittyConfig } from '../config/config-provider'

// Optional Supabase realtime. When the web app advertises Supabase credentials (GET /api/config, or the
// EXPO_PUBLIC_SUPABASE_URL / EXPO_PUBLIC_SUPABASE_ANON_KEY overrides) we subscribe to INSERTs on the public
// "events" table for this club (RLS allows anon SELECT on events, see docs/CONTRACT.md section 4). Each insert
// triggers an immediate refetch of the club view, so the UI reflects the agent / approvers within a moment
// instead of waiting for the next 5 s poll. Without credentials (the local, no-Supabase setup) or if the
// socket fails, the 5 s polling in useClubQuery keeps everything fresh.

let status: 'off' | 'connecting' | 'live' = 'off'
const listeners = new Set<() => void>()
function setStatus(next: typeof status) {
  if (status === next) return
  status = next
  listeners.forEach((l) => l())
}

export function useRealtimeStatus() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => status,
    () => status,
  )
}

/** Mount once (tabs layout). `clubUuid` is the club's id in Supabase (clubs.id). */
export function useClubRealtime(clubUuid: string | undefined) {
  const queryClient = useQueryClient()
  const { supabase } = useKittyConfig()
  useEffect(() => {
    if (!supabase || !clubUuid) {
      setStatus('off')
      return
    }
    let cancelled = false
    let teardown: (() => void) | undefined
    setStatus('connecting')
    // A phone that cannot reach the Supabase host (e.g. no adb reverse for 54321) would stay "connecting" forever:
    // give up after a while and let the 5 s polling carry the feed.
    const giveUp = setTimeout(() => {
      if (status === 'connecting') setStatus('off')
    }, 10_000)
    // Lazy import: supabase-js is only loaded when realtime is configured.
    import('@supabase/supabase-js')
      .then(({ createClient }) => {
        if (cancelled) return
        const client = createClient(supabase.url, supabase.anonKey, {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        })
        const channel = client
          .channel(`kitty-events-${clubUuid}`)
          .on(
            'postgres_changes',
            { event: 'INSERT', schema: 'public', table: 'events', filter: `club_id=eq.${clubUuid}` },
            () => void queryClient.invalidateQueries({ queryKey: ['club'] }),
          )
          .subscribe((s) =>
            setStatus(s === 'SUBSCRIBED' ? 'live' : s === 'CLOSED' || s === 'CHANNEL_ERROR' ? 'off' : 'connecting'),
          )
        teardown = () => void client.removeChannel(channel)
      })
      .catch(() => setStatus('off'))
    return () => {
      cancelled = true
      clearTimeout(giveUp)
      teardown?.()
      setStatus('off')
    }
  }, [clubUuid, queryClient, supabase])
}
