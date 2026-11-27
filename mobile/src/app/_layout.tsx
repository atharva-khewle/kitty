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
import { ClubProvider } from '../features/club/club-provider'
import { ConfigProvider } from '../features/config/config-provider'
import { NetworkProvider } from '../features/network/network-provider'
import { configureNotifications } from '../features/notifications/notifications'
import { SessionProvider } from '../features/session/session-provider'
import { CLUSTER_IS_DEVNET, SOLANA_RPC_URL } from '../kitty/config'

// Cluster selection comes from EXPO_PUBLIC_SOLANA_RPC_URL:
//   - a URL that mentions "devnet" -> Devnet (using that URL), Localnet falls back to the emulator host
//   - anything else (default http://10.0.2.2:8899, the emulator's alias for the host) -> Localnet
// Both stay switchable in the UI like in the template. For a local validator on a USB-connected
// phone use `adb reverse tcp:8899 tcp:8899` and EXPO_PUBLIC_SOLANA_RPC_URL=http://localhost:8899.
const networks = [
  CLUSTER_IS_DEVNET ? createSolanaDevnet({ url: SOLANA_RPC_URL }) : createSolanaDevnet(),
  createSolanaLocalnet({ url: CLUSTER_IS_DEVNET ? 'http://10.0.2.2:8899' : SOLANA_RPC_URL }),
]
export const identity: AppIdentity = { name: 'Kitty' }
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
                  <Stack screenOptions={{ headerShown: false }} />
                  <StatusBar style="auto" />
                </ClubProvider>
              </SessionProvider>
            </MobileWalletProvider>
          )}
        />
      </ConfigProvider>
    </QueryClientProvider>
  )
}
