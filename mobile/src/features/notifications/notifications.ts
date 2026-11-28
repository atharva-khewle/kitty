import AsyncStorage from '@react-native-async-storage/async-storage'
import * as Notifications from 'expo-notifications'
import { AndroidImportance } from 'expo-notifications'
import { useEffect, useRef } from 'react'
import { Platform } from 'react-native'
import { freshAppeals } from '../../kitty/appeal'
import { formatUsdc } from '../../kitty/format'
import { approvalNotificationData } from '../../kitty/links'
import { hasApproved, useOnchainClaims } from '../../kitty/program'
import { ACTIONABLE_STATUSES, type ClaimView } from '../../kitty/types'
import { useClubRole } from '../club/use-club-query'

// In-app alerts (LOCAL notifications). The app polls the club every 5 s while it is alive; when a new
// claim that needs this wallet's approval shows up, it posts a local notification. Remote push (FCM)
// is intentionally out of scope: it needs a Firebase project + google-services.json.

const CHANNEL_ID = 'approvals'

let configured = false
export function configureNotifications() {
  if (configured) return
  configured = true
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  })
  if (Platform.OS === 'android') {
    Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: 'Claims awaiting your approval',
      importance: AndroidImportance.HIGH,
    }).catch(() => {})
  }
}

export async function ensureNotificationPermission(): Promise<boolean> {
  try {
    const current = await Notifications.getPermissionsAsync()
    if (current.granted) return true
    if (!current.canAskAgain) return false
    const next = await Notifications.requestPermissionsAsync()
    return next.granted
  } catch {
    return false
  }
}

export async function postLocalNotification(title: string, body: string, data?: Record<string, unknown>) {
  if (!(await ensureNotificationPermission())) return false
  try {
    await Notifications.scheduleNotificationAsync({
      content: { title, body, data },
      trigger: Platform.OS === 'android' ? { channelId: CHANNEL_ID } : null,
    })
    return true
  } catch {
    return false
  }
}

const seenKey = (clubId: string) => `kitty.alerted.${clubId}`

/**
 * Mount once inside the tabs layout. Fires a local notification for each claim that:
 *  - is still pending (Submitted / AgentApproved / AgentFlagged),
 *  - needs THIS wallet (it is an approver and has not approved yet),
 *  - has not been alerted before (ids persisted per club, so restarts don't repeat).
 * The very first load for a club only records a baseline, so old claims never flood the user.
 */
export function useApprovalAlerts() {
  useAppealAlerts()
  const { wallet, club, onchain, isApprover } = useClubRole()
  const pending: ClaimView[] = (club?.claims ?? []).filter((c) => ACTIONABLE_STATUSES.includes(c.status))
  const ids = pending.flatMap((c) => (c.onchainClaimId !== null && !c.simulated ? [c.onchainClaimId] : []))
  const claims = useOnchainClaims(club?.onchainId, ids)
  const alerted = useRef<Set<string> | null>(null)
  const clubId = club?.id

  useEffect(() => {
    if (!clubId || !wallet || !isApprover) return
    let cancelled = false
    ;(async () => {
      if (alerted.current === null) {
        const stored = await AsyncStorage.getItem(seenKey(clubId)).catch(() => null)
        alerted.current = new Set<string>(stored ? (JSON.parse(stored) as string[]) : [])
        // First time we see this club on this device: baseline only.
        if (stored === null) {
          pending.forEach((c) => alerted.current?.add(c.id))
          await AsyncStorage.setItem(seenKey(clubId), JSON.stringify([...alerted.current])).catch(() => {})
          return
        }
      }
      if (cancelled) return
      const onchainClub = onchain.data?.club
      const fresh = pending.filter((c) => {
        if (alerted.current?.has(c.id)) return false
        const oc = c.onchainClaimId !== null ? claims.data?.get(c.onchainClaimId.toString())?.claim : undefined
        return !(c.approvedBy.includes(wallet) || (onchainClub && oc && hasApproved(onchainClub, oc, wallet)))
      })
      if (fresh.length === 0) return
      fresh.forEach((c) => alerted.current?.add(c.id))
      await AsyncStorage.setItem(seenKey(clubId), JSON.stringify([...(alerted.current ?? [])])).catch(() => {})
      for (const c of fresh.slice(0, 3)) {
        const ai = c.verdict
          ? c.verdict.decision === 'approve'
            ? 'AI: looks good'
            : 'AI: flagged'
          : 'AI check pending'
        await postLocalNotification(
          'Claim needs your approval',
          `${c.memberName ?? 'A member'} filed ${formatUsdc(c.amountMinor)} USDC (${ai})`,
          approvalNotificationData(c.id, clubId),
        )
      }
    })()
    return () => {
      cancelled = true
    }
    // pending is derived from club each render; key on a stable signature instead.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clubId, wallet, isApprover, pending.map((c) => c.id + c.status).join(','), claims.data, onchain.data])
}

const seenAppealsKey = (clubId: string) => `kitty.alerted.appeals.${clubId}`

/**
 * Approvers also get a local notification when a member appeals an AI flag (an `appealed` event on a claim that is still
 * open). Same rules as the approval alerts: event ids are remembered per club, the first load only records a baseline,
 * and tapping the notification opens the claim (kitty://approve/<id>).
 */
function useAppealAlerts() {
  const { wallet, club, isApprover } = useClubRole()
  const seen = useRef<Set<string> | null>(null)
  const clubId = club?.id
  const appealedIds = (club?.events ?? [])
    .filter((e) => e.kind === 'appealed')
    .map((e) => e.id)
    .join(',')

  useEffect(() => {
    if (!clubId || !wallet || !isApprover || !club) return
    let cancelled = false
    ;(async () => {
      if (seen.current === null) {
        const stored = await AsyncStorage.getItem(seenAppealsKey(clubId)).catch(() => null)
        seen.current = new Set<string>(stored ? (JSON.parse(stored) as string[]) : [])
        if (stored === null) {
          appealedIds.split(',').forEach((id) => id && seen.current?.add(id))
          await AsyncStorage.setItem(seenAppealsKey(clubId), JSON.stringify([...seen.current])).catch(() => {})
          return
        }
      }
      if (cancelled) return
      const fresh = freshAppeals(club.events, club.claims, seen.current, wallet)
      if (fresh.length === 0) return
      fresh.forEach((f) => seen.current?.add(f.eventId))
      await AsyncStorage.setItem(seenAppealsKey(clubId), JSON.stringify([...seen.current])).catch(() => {})
      for (const { claim: c } of fresh.slice(0, 3)) {
        await postLocalNotification(
          'A member appealed an AI flag',
          `${c.memberName ?? 'A member'} appealed ${formatUsdc(c.amountMinor)} USDC. Tap to review.`,
          approvalNotificationData(c.id, clubId),
        )
      }
    })()
    return () => {
      cancelled = true
    }
    // club is re-created each poll; key on the appealed event ids and the claim statuses instead.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clubId, wallet, isApprover, appealedIds, club?.claims.map((c) => c.id + c.status).join(',')])
}
