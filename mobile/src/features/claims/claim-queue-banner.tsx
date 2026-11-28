import { useRouter } from 'expo-router'
import { useState } from 'react'
import { ActivityIndicator, Alert, Text, View } from 'react-native'
import { Button, Card, Muted } from '../../components/ui'
import { statusLabel } from '../../components/verdict-card'
import { findMatchingClaim, type QueuedClaim, type SentNotice } from '../../kitty/claim-queue'
import { formatUsdc, timeAgo } from '../../kitty/format'
import { useClubRole } from '../club/use-club-query'
import { useClaimQueue } from './claim-queue-provider'

// The Claim tab's view of the offline queue: claims waiting to send ("Send now" / "Discard"), claims that were sent
// but never confirmed ("Check Activity"), and a note when a queued claim went through.

const plural = (n: number) => `${n} claim${n === 1 ? '' : 's'}`

function outcomeText(outcome: string | undefined): string {
  switch (outcome) {
    case 'paid':
      return 'It was paid automatically.'
    case 'rejected_duplicate':
      return 'It was rejected: this receipt was already filed.'
    case 'awaiting_approvals':
      return 'It is waiting for the approvers.'
    default:
      return 'The AI check is done.'
  }
}

export function ClaimQueueBanner() {
  const { queue, snapshot, wallet } = useClaimQueue()
  const { club, clubQuery } = useClubRole()
  const [checking, setChecking] = useState<string | null>(null)
  const [checkError, setCheckError] = useState<string | null>(null)

  const mine = snapshot.entries.filter((e) => e.wallet === wallet)
  const waiting = mine.filter((e) => e.status !== 'unconfirmed')
  const unconfirmed = mine.filter((e) => e.status === 'unconfirmed')
  const sending = (e: QueuedClaim) => snapshot.sendingIds.includes(e.id)
  const anySending = waiting.some(sending)
  const categoryName = (id: number) => club?.budgets.find((b) => b.categoryId === id)?.name

  function confirmDiscard(entries: QueuedClaim[], what: string) {
    Alert.alert(
      entries.length === 1 ? 'Discard this claim?' : `Discard ${entries.length} claims?`,
      `${what} The saved receipt photo and details are deleted from this phone and nothing is sent.`,
      [
        { text: 'Keep', style: 'cancel' },
        {
          text: 'Discard',
          style: 'destructive',
          onPress: () => entries.forEach((e) => void queue.discard(e.id)),
        },
      ],
    )
  }

  async function checkActivity(entry: QueuedClaim) {
    setCheckError(null)
    setChecking(entry.id)
    try {
      const res = await clubQuery.refetch()
      if (res.isError || !res.data) throw res.error ?? new Error('The club could not be loaded')
      // Claims another unconfirmed entry already accounts for are not ours.
      const taken = new Set(snapshot.notices.map((n) => n.claimId))
      const match = findMatchingClaim(entry, res.data.claims, { excludeIds: taken })
      if (match) await queue.resolveFound(entry.id, match)
      else await queue.markChecked(entry.id)
    } catch (e) {
      setCheckError(`Could not check: ${(e as Error)?.message ?? 'the Kitty API is not reachable'}`)
    } finally {
      setChecking(null)
    }
  }

  const rows: React.ReactNode[] = []

  for (const n of snapshot.notices)
    rows.push(<NoticeCard key={n.id} notice={n} categoryName={categoryName(n.categoryId)} />)

  if (waiting.length > 0) {
    const failed = waiting.filter((e) => e.status === 'failed')
    const lastError = [...waiting].reverse().find((e) => e.lastError)?.lastError
    rows.push(
      <Card key="waiting" tone="warn">
        <Text className="text-base font-bold text-gray-900 dark:text-white">
          {plural(waiting.length)} waiting to send
        </Text>
        {waiting.map((e) => (
          <Text key={e.id} className="mt-1 text-sm text-gray-800 dark:text-gray-200">
            {formatUsdc(e.amountMinor)} USDC
            {categoryName(e.categoryId) ? ` - ${categoryName(e.categoryId)}` : ''} - saved{' '}
            {timeAgo(new Date(e.createdAt).toISOString())}
            {e.status === 'failed' ? ' - not accepted' : ''}
          </Text>
        ))}
        {anySending ? (
          <View className="mt-2 flex-row items-center">
            <ActivityIndicator color="#b8912c" />
            <Text className="ml-2 text-sm font-semibold text-gray-900 dark:text-white">Sending...</Text>
          </View>
        ) : (
          <View className="mt-2">
            {lastError ? <Text className="text-sm text-red-700 dark:text-red-300">{lastError}</Text> : null}
            <Muted>
              {failed.length > 0
                ? 'The server did not accept it. Check the message above, then try again or discard it.'
                : 'Your photo and details are saved on this phone. Kitty sends it by itself when the app is open and the connection is back.'}
            </Muted>
          </View>
        )}
        <View className="mt-3 flex-row gap-3">
          <View className="flex-1">
            <Button
              label="Send now"
              small
              disabled={anySending}
              onPress={() => {
                // one after the other: they share the wallet session
                void (async () => {
                  for (const e of waiting) await queue.sendNow(e.id)
                })()
              }}
            />
          </View>
          <View className="flex-1">
            <Button
              label="Discard"
              variant="secondary"
              small
              disabled={anySending}
              onPress={() =>
                confirmDiscard(
                  waiting,
                  waiting.length === 1 ? 'This claim was not sent yet.' : 'These claims were not sent yet.',
                )
              }
            />
          </View>
        </View>
      </Card>,
    )
  }

  for (const e of unconfirmed) {
    const busy = checking === e.id
    const sendingAgain = sending(e)
    rows.push(
      <Card key={e.id} tone="warn">
        <Text className="text-base font-bold text-gray-900 dark:text-white">Sent — not confirmed</Text>
        <Text className="mt-1 text-sm text-gray-800 dark:text-gray-200">
          {formatUsdc(e.amountMinor)} USDC{categoryName(e.categoryId) ? ` - ${categoryName(e.categoryId)}` : ''}
        </Text>
        <View className="mt-1">
          <Muted>
            The request went out but no answer came back, so it may already be filed. Kitty will not send it again on
            its own, to avoid filing the same receipt twice.
          </Muted>
        </View>
        {e.checkedAt && checking !== e.id ? (
          <Text className="mt-2 text-sm font-semibold text-gray-900 dark:text-white">
            No matching claim in Activity yet (checked {timeAgo(new Date(e.checkedAt).toISOString())}). It may still be
            processing.
          </Text>
        ) : null}
        {checkError && checking === null ? (
          <Text className="mt-2 text-sm text-red-700 dark:text-red-300">{checkError}</Text>
        ) : null}
        <View className="mt-3 flex-row gap-3">
          <View style={{ flex: 3 }}>
            <Button
              label="Check Activity"
              small
              loading={busy}
              disabled={busy || sendingAgain}
              onPress={() => void checkActivity(e)}
            />
          </View>
          <View style={{ flex: 2 }}>
            <Button
              label="Discard"
              variant="secondary"
              small
              disabled={busy || sendingAgain}
              onPress={() => confirmDiscard([e], 'This claim may already be filed on the server.')}
            />
          </View>
        </View>
        {e.checkedAt ? (
          <View className="mt-2">
            <Button
              label="Send again anyway"
              variant="ghost"
              small
              loading={sendingAgain}
              disabled={busy || sendingAgain}
              onPress={() =>
                Alert.alert(
                  'Send it again?',
                  'If the first request did reach the server, the same receipt is filed twice and the second one is flagged as a duplicate.',
                  [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Send again', onPress: () => void queue.sendAgain(e.id) },
                  ],
                )
              }
            />
          </View>
        ) : null}
        {e.lastError ? (
          <View className="mt-1">
            <Muted>{e.lastError}</Muted>
          </View>
        ) : null}
      </Card>,
    )
  }

  if (rows.length === 0) return null
  return <>{rows}</>
}

function NoticeCard({ notice, categoryName }: { notice: SentNotice; categoryName?: string }) {
  const { queue } = useClaimQueue()
  const router = useRouter()
  const amount = `${formatUsdc(notice.amountMinor)} USDC${categoryName ? ` - ${categoryName}` : ''}`
  return (
    <Card tone="good">
      {notice.how === 'sent' ? (
        <>
          <Text className="text-base font-bold text-gray-900 dark:text-white">Queued claim sent</Text>
          <Text className="mt-1 text-sm text-gray-800 dark:text-gray-200">{amount}</Text>
          <Muted>{outcomeText(notice.result?.outcome)} Watch the Activity tab for the rest.</Muted>
        </>
      ) : (
        <>
          <Text className="text-base font-bold text-gray-900 dark:text-white">Found it: the claim was filed</Text>
          <Text className="mt-1 text-sm text-gray-800 dark:text-gray-200">{amount}</Text>
          <Muted>{notice.claim ? statusLabel(notice.claim.status) : 'It is in the club activity.'}</Muted>
        </>
      )}
      <View className="mt-3 flex-row gap-3">
        {notice.how === 'found' ? (
          <View className="flex-1">
            <Button label="Open Activity" small onPress={() => router.navigate('/(tabs)/activity')} />
          </View>
        ) : null}
        <View className="flex-1">
          <Button label="Dismiss" variant="secondary" small onPress={() => queue.dismissNotice(notice.id)} />
        </View>
      </View>
    </Card>
  )
}
