import { useMutation } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { Text, View } from 'react-native'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { AppAddressLink } from '../../components/app-address-link'
import { Badge, Button, Card, ErrorText, Muted } from '../../components/ui'
import { useClub } from '../club/club-provider'
import { useClubRole } from '../club/use-club-query'
import { useKittyConfig } from '../config/config-provider'
import { NetworkUiSelect } from '../network/network-ui-select'
import { useNetwork } from '../network/use-network'
import { SeekerBadge } from '../seeker/use-seeker'
import { useSession } from '../session/session-provider'
import { API_URL, AUTH_MODE, SOLANA_RPC_URL } from '../../kitty/config'
import { currentProgramId, describeKittyError } from '../../kitty/program'
import { shortAddress } from '../../kitty/format'

/** Wallet, cluster and club settings. Lives at the bottom of the Activity tab. */
export function AccountCard() {
  const router = useRouter()
  const { account, disconnect } = useMobileWallet()
  const { chain, endpoint } = useNetwork()
  const { setClubRef } = useClub()
  const { config, chainLive } = useKittyConfig()
  const { sessionToken, signIn, signOut } = useSession()
  const { club, isApprover, isAdmin, wallet } = useClubRole()
  const disconnectMutation = useMutation({
    mutationFn: async () => {
      signOut()
      await disconnect()
    },
  })
  const signInMutation = useMutation({ mutationFn: signIn })
  const phoneCluster = chain.replace('solana:', '')

  return (
    <Card>
      <Text className="mb-2 text-base font-bold text-gray-900 dark:text-white">Wallet and club</Text>
      <View className="mb-2 flex-row flex-wrap items-center gap-2">
        <SeekerBadge wallet={wallet} isApprover={isApprover} />
        <Badge tone="gray" label={phoneCluster} />
        <Badge tone={chainLive ? 'blue' : 'amber'} label={chainLive ? 'on-chain' : 'simulated chain'} />
        {config?.agent === 'mock' ? <Badge tone="amber" label="mock AI" /> : null}
        <Badge tone="gray" label={isAdmin ? 'admin' : isApprover ? 'approver' : (club?.viewerRole ?? 'viewer')} />
      </View>
      {account ? <AppAddressLink address={account.address.toString()} label="Wallet" /> : null}
      {club?.pda ? <AppAddressLink address={club.pda} label="Club" /> : null}
      <View className="mt-2">
        <Muted>Cluster RPC: {endpoint}</Muted>
        <Muted>Configured RPC: {SOLANA_RPC_URL}</Muted>
        <Muted>API: {API_URL}</Muted>
        <Muted>Program: {shortAddress(currentProgramId())}</Muted>
        {config?.cluster && config.cluster !== phoneCluster ? (
          <Text className="mt-1 text-sm font-semibold text-amber-700 dark:text-amber-400">
            The API is on {config.cluster} but this phone is on {phoneCluster}. Switch below.
          </Text>
        ) : null}
        <Muted>
          Session: {sessionToken ? 'signed in (about 1 h)' : 'not signed in'} - mode {AUTH_MODE}
        </Muted>
      </View>
      {!sessionToken ? (
        <View className="mt-2">
          <Button
            label="Sign in with wallet"
            variant="secondary"
            small
            loading={signInMutation.isPending}
            onPress={() => signInMutation.mutate()}
          />
          {signInMutation.error ? <ErrorText>{describeKittyError(signInMutation.error)}</ErrorText> : null}
        </View>
      ) : null}
      <View className="mt-3 items-center">
        <NetworkUiSelect />
      </View>
      <View className="mt-4 flex-row gap-3">
        <View className="flex-1">
          <Button
            label="Switch club"
            variant="secondary"
            small
            onPress={() => {
              setClubRef(null)
              router.replace('/club')
            }}
          />
        </View>
        <View className="flex-1">
          <Button
            label="Disconnect"
            variant="danger"
            small
            loading={disconnectMutation.isPending}
            onPress={() => disconnectMutation.mutate()}
          />
        </View>
      </View>
      {disconnectMutation.error ? <ErrorText>{describeKittyError(disconnectMutation.error)}</ErrorText> : null}
    </Card>
  )
}
