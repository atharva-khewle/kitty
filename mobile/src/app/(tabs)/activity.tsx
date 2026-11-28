import { openURL } from 'expo-linking'
import { useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, RefreshControl, Switch, Text, View } from 'react-native'
import * as Notifications from 'expo-notifications'
import { Badge, Button, Card, Muted, Screen, SectionLabel, Title, useManualRefresh } from '../../components/ui'
import { AccountCard } from '../../features/account/account-card'
import { buildFeed } from '../../features/activity/feed'
import { useRealtimeStatus } from '../../features/activity/realtime'
import { AppealBox } from '../../features/claims/appeal-box'
import { useAskFingerprint } from '../../features/security/approval-auth'
import { useKittyConfig } from '../../features/config/config-provider'
import { useClubRole } from '../../features/club/use-club-query'
import { useNetwork } from '../../features/network/use-network'
import { ensureNotificationPermission, postLocalNotification } from '../../features/notifications/notifications'
import { POLL_INTERVAL_MS } from '../../kitty/config'
import { canAppeal } from '../../kitty/appeal'
import { formatUsdc, timeAgo } from '../../kitty/format'
import { approvalNotificationData } from '../../kitty/links'
import { ACTIONABLE_STATUSES } from '../../kitty/types'

export default function ActivityScreen() {
  const { club, clubQuery, isApprover, wallet } = useClubRole()
  const fingerprint = useAskFingerprint()
  const { getExplorerUrl } = useNetwork()
  const realtime = useRealtimeStatus()
  const { supabase } = useKittyConfig()
  const feed = buildFeed(club)
  const [alertsOn, setAlertsOn] = useState<boolean | null>(null)
  const { refreshing, onRefresh } = useManualRefresh(() => clubQuery.refetch())
  // The test alert points at the first claim that is waiting for a decision, so tapping it exercises the same path
  // as the real "Claim needs your approval" alert: it opens the Approvals tab on that claim.
  // The member's own claims the AI flagged and that still wait for approvers: the place to appeal (or read the appeal).
  const myFlagged = (club?.claims ?? []).filter(
    (c) => !!wallet && c.memberWallet === wallet && (canAppeal(c, wallet) || (c.status === 'AgentFlagged' && c.appeal)),
  )
  const waitingClaim = club?.claims.find((c) => ACTIONABLE_STATUSES.includes(c.status))

  useEffect(() => {
    Notifications.getPermissionsAsync()
      .then((p) => setAlertsOn(p.granted))
      .catch(() => setAlertsOn(false))
  }, [])

  // Re-render the "x ago" labels.
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 15000)
    return () => clearInterval(t)
  }, [])

  return (
    <Screen
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#f59e0b" colors={['#f59e0b']} />
      }
    >
      <Title sub={club?.name}>Activity</Title>
      <View className="mb-1 flex-row flex-wrap items-center gap-2">
        <Badge
          tone={realtime === 'live' ? 'green' : 'gray'}
          label={realtime === 'live' ? 'Live (Supabase realtime)' : `Updating every ${POLL_INTERVAL_MS / 1000} s`}
        />
        {supabase && realtime === 'connecting' ? <Muted>realtime connecting...</Muted> : null}
        {supabase && realtime === 'off' ? <Muted>realtime not reachable, polling only</Muted> : null}
      </View>

      {myFlagged.length > 0 ? (
        <>
          <SectionLabel>Your flagged claims</SectionLabel>
          {myFlagged.map((c) => (
            <Card key={c.id} tone="warn">
              <Text className="font-semibold text-gray-900 dark:text-white">
                {formatUsdc(c.amountMinor)} USDC{c.vendor ? ` - ${c.vendor}` : ''}
              </Text>
              <Muted>Flagged by the AI, waiting for approvers.</Muted>
              <AppealBox claim={c} wallet={wallet} />
            </Card>
          ))}
        </>
      ) : null}

      <SectionLabel>Feed</SectionLabel>
      {clubQuery.isLoading ? <ActivityIndicator color="#f59e0b" /> : null}
      {!clubQuery.isLoading && feed.length === 0 ? (
        <Muted>No activity yet. File a claim from the Claim tab.</Muted>
      ) : null}
      {feed.map((item) => (
        <View
          key={item.id}
          className="mb-2 flex-row rounded-xl border border-gray-200 bg-white p-3 dark:border-gray-800 dark:bg-gray-900"
        >
          <Text className="mr-3 text-xl">{item.glyph}</Text>
          <View className="flex-1">
            <Text className="text-sm font-semibold text-gray-900 dark:text-white">{item.title}</Text>
            {item.detail ? <Text className="text-sm text-gray-600 dark:text-gray-400">{item.detail}</Text> : null}
            <View className="flex-row items-center">
              <Text className="text-xs text-gray-500 dark:text-gray-400">{timeAgo(item.ts)}</Text>
              {item.tx ? (
                <Pressable onPress={() => void openURL(getExplorerUrl(`tx/${item.tx}`))} hitSlop={6}>
                  <Text className="ml-3 text-xs font-semibold text-sky-600 underline dark:text-sky-400">tx</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        </View>
      ))}

      <SectionLabel>In-app alerts (local notifications)</SectionLabel>
      <Card>
        <Muted>
          {isApprover
            ? 'While Kitty is open it notifies you when a claim needs your approval. These are local notifications on this phone; remote push (FCM) is not set up in this build.'
            : 'Approvers get a notification when a claim needs their signature. This wallet is not an approver of this club.'}
        </Muted>
        <View className="mt-3 flex-row gap-3">
          <View className="flex-1">
            <Button
              label={alertsOn ? 'Alerts enabled' : 'Enable alerts'}
              variant="secondary"
              small
              disabled={!!alertsOn}
              onPress={() => void ensureNotificationPermission().then(setAlertsOn)}
            />
          </View>
          <View className="flex-1">
            <Button
              label="Send test alert"
              variant="secondary"
              small
              onPress={() =>
                void postLocalNotification(
                  'Kitty test alert',
                  waitingClaim
                    ? 'A claim needs your approval (test). Tap to open it.'
                    : 'A claim needs your approval (test).',
                  waitingClaim && club ? approvalNotificationData(waitingClaim.id, club.id) : undefined,
                ).then((ok) => setAlertsOn(ok || alertsOn))
              }
            />
          </View>
        </View>
      </Card>

      <SectionLabel>Security</SectionLabel>
      <Card>
        <View className="flex-row items-center justify-between">
          <View className="flex-1 pr-3">
            <Text className="text-base font-semibold text-gray-900 dark:text-white">
              Ask for fingerprint before approving
            </Text>
            <Muted>
              {fingerprint.hasLock === false
                ? 'This phone has no screen lock or fingerprint set up, so there is nothing to ask. Approvals go straight to the wallet.'
                : 'Your phone asks for your fingerprint (or screen lock) before Kitty opens the wallet to approve or reject a claim.'}
            </Muted>
          </View>
          <Switch
            accessibilityLabel="Ask for fingerprint before approving"
            value={fingerprint.on ?? true}
            disabled={fingerprint.on === null}
            onValueChange={fingerprint.set}
            trackColor={{ true: '#f59e0b' }}
          />
        </View>
      </Card>

      <SectionLabel>Account</SectionLabel>
      <AccountCard />
    </Screen>
  )
}
