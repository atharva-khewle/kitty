import * as Notifications from 'expo-notifications'
import { useRootNavigationState, useRouter } from 'expo-router'
import { useEffect } from 'react'
import { claimIdFromNotificationData } from '../../kitty/links'
import { requestApproval } from '../../kitty/pending-approval'

// Tapping a local "Claim needs your approval" notification opens the Approvals tab on that claim (the same thing the
// kitty://approve/<claimId> link does). The hook also reports a tap that started the app from a closed state.
// Module-level on purpose: the same tap must never be handled twice, even if this component remounts.
let lastHandled: string | null = null

export function NotificationLinks() {
  const router = useRouter()
  const navReady = !!useRootNavigationState()?.key
  const response = Notifications.useLastNotificationResponse()

  useEffect(() => {
    if (!response || !navReady) return
    if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return
    const id = response.notification.request.identifier
    if (lastHandled === id) return
    lastHandled = id
    const claimId = claimIdFromNotificationData(response.notification.request.content.data)
    if (!claimId) return
    requestApproval(claimId)
    // Without a connected wallet / club the tabs layout sends the user through the connect screen first;
    // the request stays pending and the Approvals screen consumes it once it shows.
    router.navigate('/(tabs)/approvals')
    try {
      Notifications.clearLastNotificationResponse()
    } catch {
      // not available on this platform build: lastHandled already guards against a second run
    }
  }, [response, navReady, router])

  return null
}
