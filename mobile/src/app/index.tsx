import { useMutation } from '@tanstack/react-query'
import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Text, View } from 'react-native'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { Badge, Button, Card, ErrorText, Muted, Screen } from '../components/ui'
import { useClub } from '../features/club/club-provider'
import { useKittyConfig } from '../features/config/config-provider'
import { NetworkUiSelect } from '../features/network/network-ui-select'
import { useNetwork } from '../features/network/use-network'
import { useSession } from '../features/session/session-provider'
import { API_URL, AUTH_MODE, SOLANA_RPC_URL } from '../kitty/config'
import { hasPendingApproval } from '../kitty/pending-approval'
import { describeKittyError, isProgramConfigured } from '../kitty/program'

// Step 1: connect a wallet with Mobile Wallet Adapter (MWA), then sign in.
//   connect()  opens the installed wallet (Seed Vault / Phantom / Solflare / the MWA fake wallet); the user
//              authorizes Kitty for the chosen cluster and we get the wallet address back.
//   signIn()   one signMessages request ("Sign in to Kitty", no funds move) that the API accepts as a
//              1 h session (kept in the secure store, so a cold start with the same wallet skips it).
//              Declining it is fine: the app asks again the first time it needs it.
export default function ConnectScreen() {
  const router = useRouter()
  const { account, connect } = useMobileWallet()
  const { clubRef } = useClub()
  const { chain, endpoint } = useNetwork()
  const { config, chainLive, error: configError } = useKittyConfig()
  const { ready, sessionToken, signIn } = useSession()
  const connectMutation = useMutation({ mutationFn: () => connect() })
  const signInMutation = useMutation({ mutationFn: signIn })
  const [settledFor, setSettledFor] = useState<string | null>(null)

  // Right after a wallet is connected, ask for the sign-in signature once.
  const triedSignIn = useRef<string | null>(null)
  const wallet = account?.address.toString() ?? null
  const signInSettled = !!wallet && settledFor === wallet
  useEffect(() => {
    if (!wallet) {
      triedSignIn.current = null
      return
    }
    // Wait until the stored session (secure store) has been read: a still-valid one means no new signature.
    if (!ready) return
    // Already signed in (stored session, or coming back here after joining a club): do not ask again.
    if (triedSignIn.current === wallet || sessionToken) return
    triedSignIn.current = wallet
    // The authorize screen is still closing: a second wallet session opened in the same instant gets cancelled
    // by Android ("Scenario closed while connecting"). Give it a moment, and try once more if that still happens.
    let cancelled = false
    const timer = setTimeout(async () => {
      for (let attempt = 0; attempt < 2 && !cancelled; attempt++) {
        try {
          await signInMutation.mutateAsync()
          break
        } catch (e) {
          if (!/scenario closed|association|websocket|econnrefused/i.test(describeKittyError(e)) || attempt === 1) break
          await new Promise((resolve) => setTimeout(resolve, 1200))
        }
      }
      if (!cancelled) setSettledFor(wallet)
    }, 900)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wallet, ready])

  // Wallet connected + sign-in answered + club known -> go in. A focus effect, not a plain effect: Android Back from
  // the tabs can land here again with nothing changed, and this screen must not sit on "Connected" then.
  useFocusEffect(
    useCallback(() => {
      if (wallet && (signInSettled || sessionToken) && clubRef !== undefined) {
        // A tapped notification / kitty://approve link that arrived before the wallet was ready still wins.
        router.replace(clubRef ? (hasPendingApproval() ? '/(tabs)/approvals' : '/(tabs)/claim') : '/club')
      }
    }, [wallet, signInSettled, sessionToken, clubRef, router]),
  )

  const busy = connectMutation.isPending || signInMutation.isPending || (!!wallet && !ready)
  const apiCluster = config?.cluster
  const phoneCluster = chain.replace('solana:', '')
  const clusterMismatch = !!apiCluster && apiCluster !== phoneCluster

  return (
    <Screen>
      <View className="items-center pb-6 pt-10">
        <Text className="text-6xl">🐱</Text>
        <Text className="mt-3 text-5xl font-extrabold tracking-tight text-gray-900 dark:text-white">Kitty</Text>
        <Text className="mt-2 max-w-xs text-center text-base text-gray-600 dark:text-gray-400">
          Snap a receipt, get reimbursed. Approvers sign once. The AI checks every claim.
        </Text>
      </View>

      <Card>
        <Text className="mb-3 text-base font-bold text-gray-900 dark:text-white">Connect your wallet</Text>
        <Button
          label={account ? (signInMutation.isPending ? 'Waiting for sign-in...' : 'Connected') : 'Connect wallet (MWA)'}
          loading={busy}
          disabled={!!account}
          onPress={() => connectMutation.mutate()}
        />
        {connectMutation.error ? <ErrorText>{describeKittyError(connectMutation.error)}</ErrorText> : null}
        {signInMutation.error ? (
          <ErrorText>Sign-in skipped ({describeKittyError(signInMutation.error)}). You can sign in later.</ErrorText>
        ) : null}
        <View className="mt-4 items-center">
          <NetworkUiSelect />
        </View>
        <View className="mt-3">
          <Muted>
            Cluster: {phoneCluster} ({endpoint})
          </Muted>
        </View>
        {clusterMismatch ? (
          <View className="mt-2">
            <Badge tone="amber" label={`API is on ${apiCluster}: switch the cluster above`} />
          </View>
        ) : null}
      </Card>

      <Card tone={configError ? 'warn' : 'default'}>
        <Text className="mb-1 text-sm font-bold text-gray-900 dark:text-white">Environment</Text>
        <Muted>API: {API_URL}</Muted>
        <Muted>RPC: {SOLANA_RPC_URL}</Muted>
        <Muted>
          Chain:{' '}
          {configError
            ? 'API unreachable'
            : chainLive
              ? 'live (real on-chain transactions)'
              : 'simulated by the server'}
        </Muted>
        <Muted>
          Program: {isProgramConfigured() ? 'known' : 'unknown (on-chain approvals disabled)'} - sign-in: {AUTH_MODE}
        </Muted>
        {configError ? <ErrorText>{configError.message}</ErrorText> : null}
      </Card>
    </Screen>
  )
}
