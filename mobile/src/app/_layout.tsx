import '../global.css'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import {
  AppIdentity,
  createSolanaDevnet,
  createSolanaLocalnet,
  MobileWalletProvider,
} from '@wallet-ui/react-native-kit'
import { ClaimQueueProvider } from '../features/claims/claim-queue-provider'
import { ClubProvider } from '../features/club/club-provider'
import { ConfigProvider } from '../features/config/config-provider'
import { NetworkProvider } from '../features/network/network-provider'
import { NotificationLinks } from '../features/notifications/notification-links'
import { configureNotifications } from '../features/notifications/notifications'
import { SessionProvider } from '../features/session/session-provider'
import { APP_ICON, APP_URI, CLUSTER_IS_DEVNET, SOLANA_RPC_URL } from '../kitty/config'

// Cluster selection comes from EXPO_PUBLIC_SOLANA_RPC_URL:
//   - a URL that mentions "devnet" -> Devnet (using that URL), Localnet falls back to http://localhost:8899
//   - anything else (default http://localhost:8899) -> Localnet
// Both stay switchable in the UI like in the template. `localhost` reaches the PC's validator on an
// emulator and on a USB phone once `adb reverse` is set up (scripts/phone-setup.sh).
const networks = [
  CLUSTER_IS_DEVNET ? createSolanaDevnet({ url: SOLANA_RPC_URL }) : createSolanaDevnet(),
  createSolanaLocalnet({ url: CLUSTER_IS_DEVNET ? 'http://localhost:8899' : SOLANA_RPC_URL }),
]
// What the wallet shows on its authorize / sign screens (uri must be absolute, icon relative to it).
export const identity: AppIdentity = { name: 'Kitty', uri: APP_URI, icon: APP_ICON }
const queryClient = new QueryClient()

configureNotifications()

export default function Layout() {
  return (
    <QueryClientProvider client={queryClient}>
      <ConfigProvider>
        <NetworkProvider
          networks={networks}
          initialNetworkId={CLUSTER_IS_DEVNET ? 'solana:devnet' : 'solana:localnet'}
          render={({ selectedNetwork }) => (
            <MobileWalletProvider cluster={selectedNetwork} identity={identity}>
              <SessionProvider>
                <ClubProvider>
                  <ClaimQueueProvider>
                    <Stack screenOptions={{ headerShown: false }} />
                    <NotificationLinks />
                    <StatusBar style="auto" />
                  </ClaimQueueProvider>
                </ClubProvider>
              </SessionProvider>
            </MobileWalletProvider>
          )}
        />
      </ConfigProvider>
    </QueryClientProvider>
  )
}
