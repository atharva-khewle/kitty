import { useMutation } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { Text, View } from 'react-native'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { Button, Card, ErrorText, Field, Muted } from '../../components/ui'
import { fetchClubView, joinClub, lookupInvite } from '../../kitty/api'
import { formatUsdc } from '../../kitty/format'
import { describeKittyError } from '../../kitty/program'
import type { InviteSummary } from '../../kitty/types'
import { useSession } from '../session/session-provider'
import { useClub } from './club-provider'

type Resolved = { kind: 'invite'; code: string; invite: InviteSummary } | { kind: 'club'; id: string }

/** Accepts a pasted kitty://join/CODE link, a bare invite code, or a club id. */
async function resolve(raw: string): Promise<Resolved> {
  const ref = raw
    .trim()
    .replace(/^kitty:\/\/join\//i, '')
    .replace(/\/+$/, '')
  if (!ref) throw new Error('Enter a club id or invite code')
  try {
    return { kind: 'invite', code: ref, invite: await lookupInvite(ref) }
  } catch {
    // not an invite code: maybe a club id
  }
  const club = await fetchClubView(ref)
  return { kind: 'club', id: club.id }
}

/**
 * Join / open a club. Invite code or kitty://join link -> show the club's rules -> "Request to join"
 * (needs the wallet: POST /api/join, the admin then activates you). A plain club id just opens the club.
 */
export function JoinClub({ initialCode }: { initialCode?: string }) {
  const router = useRouter()
  const { account, connect } = useMobileWallet()
  const { getAuth } = useSession()
  const { setClubRef } = useClub()
  const [input, setInput] = useState(initialCode ?? '')
  const [name, setName] = useState('')
  const [resolved, setResolved] = useState<Resolved | null>(null)

  const lookup = useMutation({
    mutationFn: resolve,
    onSuccess: (r) => {
      if (r.kind === 'club') {
        setClubRef(r.id)
        router.replace('/')
      } else setResolved(r)
    },
  })

  // Deep link: look the code up right away.
  const autoLooked = useRef(false)
  useEffect(() => {
    if (initialCode && !autoLooked.current) {
      autoLooked.current = true
      lookup.mutate(initialCode)
    }
  }, [initialCode, lookup])

  const connectMutation = useMutation({ mutationFn: () => connect() })
  const join = useMutation({
    mutationFn: async () => {
      if (resolved?.kind !== 'invite') throw new Error('Look up an invite first')
      const auth = await getAuth()
      return joinClub(auth, { code: resolved.code, displayName: name.trim() })
    },
    onSuccess: (r) => {
      setClubRef(r.clubId)
      router.replace('/')
    },
  })

  if (resolved?.kind === 'invite') {
    const i = resolved.invite
    return (
      <Card>
        <Text className="text-xl font-extrabold text-gray-900 dark:text-white">{i.name}</Text>
        <View className="mt-2">
          {i.categories.length ? <Muted>Budgets: {i.categories.join(', ')}</Muted> : null}
          {i.autoPayLimitMinor !== undefined ? (
            <Muted>Auto-pay up to {formatUsdc(i.autoPayLimitMinor)} USDC when the AI approves</Muted>
          ) : null}
          {i.approvers !== undefined ? (
            <Muted>
              {i.threshold ?? 1} of {i.approvers} approvers sign larger claims
            </Muted>
          ) : null}
        </View>
        <View className="mt-4">
          {!account ? (
            <>
              <Muted>Connect your wallet to request membership.</Muted>
              <View className="mt-2">
                <Button
                  label="Connect wallet"
                  loading={connectMutation.isPending}
                  onPress={() => connectMutation.mutate()}
                />
              </View>
              {connectMutation.error ? <ErrorText>{describeKittyError(connectMutation.error)}</ErrorText> : null}
            </>
          ) : (
            <>
              <Field
                label="Your name (shown to the admin)"
                value={name}
                onChangeText={setName}
                placeholder="Optional"
              />
              <Button label="Request to join" loading={join.isPending} onPress={() => join.mutate()} />
              {join.error ? <ErrorText>{describeKittyError(join.error)}</ErrorText> : null}
              <View className="mt-2">
                <Muted>
                  The admin approves new members. Your payouts go to your own wallet address unless they set another.
                </Muted>
              </View>
            </>
          )}
        </View>
      </Card>
    )
  }

  return (
    <Card>
      <Field
        label="Club id or invite code"
        value={input}
        onChangeText={setInput}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="e.g. a1b2c3d4"
        returnKeyType="go"
        onSubmitEditing={() => lookup.mutate(input)}
      />
      <Button
        label="Find club"
        loading={lookup.isPending}
        disabled={!input.trim()}
        onPress={() => lookup.mutate(input)}
      />
      {lookup.error ? <ErrorText>{(lookup.error as Error).message}</ErrorText> : null}
    </Card>
  )
}
