import { Redirect } from 'expo-router'
import { Tabs } from 'expo-router/js-tabs'
import { Text, useColorScheme } from 'react-native'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { useClub } from '../../features/club/club-provider'
import { useClubRealtime } from '../../features/activity/realtime'
import { useClubRole } from '../../features/club/use-club-query'
import { useApprovalAlerts } from '../../features/notifications/notifications'
import { ACTIONABLE_STATUSES } from '../../kitty/types'

const icon = (glyph: string) =>
  function TabIcon() {
    return <Text style={{ fontSize: 20 }}>{glyph}</Text>
  }

export default function TabsLayout() {
  const dark = useColorScheme() === 'dark'
  const { account } = useMobileWallet()
  const { clubRef } = useClub()

  if (!account) return <Redirect href="/" />
  if (clubRef === null) return <Redirect href="/club" />
  return <TabsInner dark={dark} />
}

function TabsInner({ dark }: { dark: boolean }) {
  // Watches the club and posts a local notification when a claim needs this wallet's approval.
  useApprovalAlerts()
  const { club, isApprover } = useClubRole()
  useClubRealtime(club?.id) // optional Supabase realtime; no-op unless EXPO_PUBLIC_SUPABASE_* are set
  const pending = isApprover ? (club?.claims ?? []).filter((c) => ACTIONABLE_STATUSES.includes(c.status)).length : 0

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: '#f59e0b',
        tabBarInactiveTintColor: dark ? '#9ca3af' : '#6b7280',
        tabBarStyle: { backgroundColor: dark ? '#0a0a0a' : '#ffffff', borderTopColor: dark ? '#1f2937' : '#e5e7eb' },
        tabBarLabelStyle: { fontSize: 12, fontWeight: '600' },
      }}
    >
      <Tabs.Screen name="claim" options={{ title: 'Claim', tabBarIcon: icon('📷') }} />
      <Tabs.Screen
        name="approvals"
        options={{ title: 'Approvals', tabBarIcon: icon('✅'), tabBarBadge: pending > 0 ? pending : undefined }}
      />
      <Tabs.Screen name="activity" options={{ title: 'Activity', tabBarIcon: icon('🔔') }} />
    </Tabs>
  )
}
