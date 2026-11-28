import { useMutation } from '@tanstack/react-query'
import { openURL } from 'expo-linking'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  ActivityIndicator,
  Image,
  Pressable,
  RefreshControl,
  type ScrollViewInstance,
  Text,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  Badge,
  Button,
  Card,
  Chip,
  ErrorText,
  Muted,
  Screen,
  SectionLabel,
  Title,
  useManualRefresh,
} from '../../components/ui'
import { ReasonList, statusLabel, statusTone, TxLink } from '../../components/verdict-card'
import { isLiveClaim, useDecision } from '../../features/approvals/use-decision'
import { useKittyConfig } from '../../features/config/config-provider'
import { useClubRole } from '../../features/club/use-club-query'
import { useNetwork } from '../../features/network/use-network'
import { SeekerBadge } from '../../features/seeker/use-seeker'
import { useSession } from '../../features/session/session-provider'
import { fetchReceiptUrl } from '../../kitty/api'
import { formatUsdc, shortAddress, timeAgo } from '../../kitty/format'
import {
  clearHandledApproval,
  clearPendingApproval,
  getPendingApproval,
  resolveApproval,
  subscribePendingApproval,
} from '../../kitty/pending-approval'
import { approvalCount, describeKittyError, hasApproved, REJECT_REASONS, useOnchainClaims } from '../../kitty/program'
import { ACTIONABLE_STATUSES, type ClaimView } from '../../kitty/types'

export default function ApprovalsScreen() {
  const { wallet, club, clubQuery, onchain, approvers, threshold, paused, isApprover, isAdmin } = useClubRole()
  const { chainLive } = useKittyConfig()
  const { sessionToken, signIn } = useSession()
  const { getExplorerUrl } = useNetwork()
  const decision = useDecision()
  const topInset = useSafeAreaInsets().top
  // Below ~340 dp the two buttons stack (the long label would not fit next to Reject on one line).
  const narrow = useWindowDimensions().width < 340
  const [rejectingId, setRejectingId] = useState<string | null>(null)
  const [reasonCode, setReasonCode] = useState<number>(REJECT_REASONS[0].code)

  const claims = club?.claims ?? []
  const actionable = claims.filter((c) => ACTIONABLE_STATUSES.includes(c.status))
  const checking = claims.filter((c) => c.status === 'Submitted')
  const decided = claims.filter((c) => c.status === 'Paid' || c.status === 'Rejected').slice(0, 5)
  const ids = actionable.flatMap((c) => (c.onchainClaimId !== null && !c.simulated ? [c.onchainClaimId] : []))
  const onchainClaims = useOnchainClaims(club?.onchainId, ids)
  const onchainClub = onchain.data?.club

  const busyClaimId = decision.isPending ? decision.variables?.claim.id : undefined
  const result = decision.data

  const signInMutation = useMutation({ mutationFn: signIn })
  const { refreshing, onRefresh } = useManualRefresh(() => Promise.all([clubQuery.refetch(), onchain.refetch()]))

  // "Open this claim": a tapped notification or a kitty://approve/<claimId> link asks for a claim (pending-approval.ts).
  // Once its card is laid out we scroll to it and pulse a ring around it; if it is not listed we say so.
  const scrollRef = useRef<ScrollViewInstance>(null)
  const cardY = useRef(new Map<string, number>())
  const [layoutVersion, setLayoutVersion] = useState(0)
  const target = useSyncExternalStore(subscribePendingApproval, getPendingApproval, getPendingApproval)
  const onCardLayout = useCallback((claimId: string, e: LayoutChangeEvent) => {
    const y = e.nativeEvent.layout.y
    if (cardY.current.get(claimId) !== y) {
      cardY.current.set(claimId, y)
      setLayoutVersion((v) => v + 1)
    }
  }, [])
  const renderedIds = [...actionable, ...checking, ...decided].map((c) => c.id).join(',')
  const highlight = target?.state === 'shown' ? target : null
  const missing = target?.state === 'missing'
  const clearHighlight = useCallback(() => clearPendingApproval(highlight?.nonce), [highlight?.nonce])

  useEffect(() => {
    if (!target || target.state !== 'pending') return
    const y = cardY.current.get(target.claimId)
    if (y !== undefined) {
      // leave the status bar and a little air above the card
      scrollRef.current?.scrollTo({ y: Math.max(0, y - topInset - 12), animated: true })
      resolveApproval(target.nonce, 'shown')
      return
    }
    // The card is not on screen (yet). Wait while the club is loading or the card is about to be laid out.
    if (!club || renderedIds.split(',').includes(target.claimId)) return
    resolveApproval(target.nonce, 'missing')
  }, [target, club, renderedIds, layoutVersion, topInset])
  // Leaving the screen ends a running highlight, so coming back later does not replay it.
  useEffect(() => () => clearHandledApproval(), [])

  if (clubQuery.isLoading && !club) {
    return (
      <Screen>
        <ActivityIndicator color="#d4af37" />
      </Screen>
    )
  }

  return (
    <Screen
      scrollRef={scrollRef}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#d4af37" colors={['#d4af37']} />
      }
    >
      <Title
        sub={
          threshold
            ? `${threshold} of ${approvers.length} approver${approvers.length === 1 ? '' : 's'} must sign to pay`
            : (club?.name ?? '')
        }
      >
        Approvals
      </Title>
      <View className="mb-3 flex-row flex-wrap items-center gap-2">
        <Badge
          tone={isApprover ? 'green' : 'gray'}
          label={isApprover ? 'You are an approver' : isAdmin ? 'You are the admin' : 'View only'}
        />
        <SeekerBadge wallet={wallet} isApprover={isApprover} />
        {paused ? <Badge tone="red" label="Club paused" /> : null}
        <Badge tone={chainLive ? 'blue' : 'amber'} label={chainLive ? 'On-chain' : 'Simulated chain'} />
      </View>

      {!sessionToken ? (
        <Card tone="warn">
          <Text className="font-semibold text-gray-900 dark:text-white">Sign in to see member names and receipts</Text>
          <Muted>One wallet signature, valid for an hour. It does not move funds.</Muted>
          <View className="mt-3">
            <Button
              label="Sign in with wallet"
              small
              loading={signInMutation.isPending}
              onPress={() => signInMutation.mutate()}
            />
          </View>
          {signInMutation.error ? <ErrorText>{describeKittyError(signInMutation.error)}</ErrorText> : null}
        </Card>
      ) : null}
      {sessionToken && !isApprover && !isAdmin ? (
        <Card>
          <Muted>
            This wallet ({shortAddress(wallet)}) is not an approver of {club?.name}. You can follow claims here but not
            sign them.
          </Muted>
        </Card>
      ) : null}

      {result ? (
        <Card tone={result.synced ? 'good' : 'warn'}>
          <Text className="font-semibold text-gray-900 dark:text-white">
            {result.live ? 'Signed in your wallet and confirmed on-chain' : 'Recorded (simulated mode, no transaction)'}
          </Text>
          {!result.synced ? (
            <Muted>The dashboard sync did not go through; it will catch up from the chain.</Muted>
          ) : null}
          {result.authNote === 'no_lock' ? (
            <Muted>
              This phone has no screen lock, so there was no fingerprint check. Set a PIN or fingerprint in the phone
              settings to protect approvals.
            </Muted>
          ) : null}
          <TxLink label="View" signature={result.txSig} />
        </Card>
      ) : null}

      {missing ? (
        <Card tone="warn">
          <Text className="font-semibold text-gray-900 dark:text-white">That claim is not in the list any more</Text>
          <Muted>
            It may have been decided already, or it is older than the claims shown here. Check the Activity tab for its
            history.
          </Muted>
          <View className="mt-3">
            <Button label="Dismiss" variant="secondary" small onPress={() => clearPendingApproval()} />
          </View>
        </Card>
      ) : null}

      <SectionLabel>Needs a decision ({actionable.length})</SectionLabel>
      {actionable.length === 0 ? <Muted>Nothing waiting. New claims appear here within a few seconds.</Muted> : null}
      {actionable.map((claim) => {
        const oc =
          claim.onchainClaimId !== null ? onchainClaims.data?.get(claim.onchainClaimId.toString())?.claim : undefined
        const have = onchainClub && oc ? approvalCount(onchainClub, oc) : claim.approvedBy.length
        const mine =
          !!wallet &&
          (claim.approvedBy.includes(wallet) || !!(onchainClub && oc && hasApproved(onchainClub, oc, wallet)))
        const own = !!wallet && claim.memberWallet === wallet
        const live = isLiveClaim(chainLive, claim, club?.onchainId)
        const canAct = (isApprover || isAdmin) && !!club
        const canApprove = isApprover && canAct && !mine && !own && !paused
        const category = club?.budgets.find((b) => b.categoryId === claim.categoryId)?.name
        const thisBusy = busyClaimId === claim.id
        const failedHere = decision.isError && decision.variables?.claim.id === claim.id
        const failure = failedHere ? (
          <View className="mt-3 rounded-xl border border-red-300 bg-red-50 p-3 dark:border-red-800 dark:bg-red-950">
            <Text className="text-sm font-bold text-red-700 dark:text-red-300">
              {decision.variables?.action === 'reject' ? 'Reject' : 'Approval'} did not go through
            </Text>
            <Text className="mt-1 text-sm text-red-700 dark:text-red-300">
              {decision.error?.message || describeKittyError(decision.error)}
            </Text>
            <View className="mt-3 flex-row gap-3">
              <View style={{ flex: 2 }}>
                <Button
                  label="Try again"
                  small
                  disabled={decision.isPending}
                  onPress={() => decision.variables && decision.mutate(decision.variables)}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Button label="Dismiss" variant="secondary" small onPress={() => decision.reset()} />
              </View>
            </View>
          </View>
        ) : null
        return (
          <ClaimCard
            key={claim.id}
            claim={claim}
            category={category}
            approvals={have}
            threshold={threshold}
            mine={mine}
            canViewReceipt={claim.hasFile}
            onLayout={(e) => onCardLayout(claim.id, e)}
            highlight={highlight?.claimId === claim.id ? { nonce: highlight.nonce, onDone: clearHighlight } : null}
          >
            {canAct ? (
              rejectingId === claim.id ? (
                <View>
                  <Text className="mb-2 text-sm font-semibold text-gray-700 dark:text-gray-300">Reason</Text>
                  <View className="flex-row flex-wrap">
                    {REJECT_REASONS.map((r) => (
                      <Chip
                        key={r.code}
                        label={r.label}
                        selected={reasonCode === r.code}
                        onPress={() => setReasonCode(r.code)}
                      />
                    ))}
                  </View>
                  {failure}
                  <View className="mt-1 flex-row gap-3">
                    <View className="flex-1">
                      <Button label="Cancel" variant="secondary" small onPress={() => setRejectingId(null)} />
                    </View>
                    <View className="flex-1">
                      <Button
                        label={live ? 'Reject and sign' : 'Reject'}
                        variant="danger"
                        small
                        loading={thisBusy && decision.variables?.action === 'reject'}
                        disabled={decision.isPending}
                        onPress={() =>
                          decision.mutate(
                            { claim, clubOnchainId: club?.onchainId ?? null, action: 'reject', reasonCode },
                            { onSuccess: () => setRejectingId(null) },
                          )
                        }
                      />
                    </View>
                  </View>
                </View>
              ) : (
                <View>
                  <View className={narrow ? 'gap-2' : 'flex-row gap-3'}>
                    <View style={narrow ? undefined : { flex: 2 }}>
                      <Button
                        label={mine ? 'You approved' : live && !narrow ? 'Approve and sign' : 'Approve'}
                        loading={thisBusy && decision.variables?.action === 'approve'}
                        disabled={!canApprove || decision.isPending}
                        onPress={() =>
                          decision.mutate({ claim, clubOnchainId: club?.onchainId ?? null, action: 'approve' })
                        }
                      />
                    </View>
                    <View style={narrow ? undefined : { flex: 1 }}>
                      <Button
                        label="Reject"
                        variant="secondary"
                        disabled={decision.isPending}
                        onPress={() => setRejectingId(claim.id)}
                      />
                    </View>
                  </View>
                  {failure}
                  {own ? <Muted>This is your own claim: another approver has to decide.</Muted> : null}
                  {paused ? <Muted>Club is paused: payouts are blocked until it is resumed.</Muted> : null}
                  <Text className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                    {live
                      ? 'One tap, one wallet signature (Mobile Wallet Adapter). The vault pays when enough approvers sign.'
                      : 'Simulated mode: the server records the decision, no transaction is sent.'}
                  </Text>
                </View>
              )
            ) : null}
          </ClaimCard>
        )
      })}

      {checking.length > 0 ? (
        <>
          <SectionLabel>AI is checking ({checking.length})</SectionLabel>
          {checking.map((c) => (
            <Card
              key={c.id}
              onLayout={(e) => onCardLayout(c.id, e)}
              highlight={highlight?.claimId === c.id ? { nonce: highlight.nonce, onDone: clearHighlight } : null}
            >
              <View className="flex-row items-center justify-between">
                <Text className="font-semibold text-gray-900 dark:text-white">
                  {formatUsdc(c.amountMinor)} USDC {c.memberName ? `- ${c.memberName}` : ''}
                </Text>
                <Badge tone="gray" label="Checking" />
              </View>
              <Muted>Appears above once the AI has a verdict.</Muted>
            </Card>
          ))}
        </>
      ) : null}

      {decided.length > 0 ? (
        <>
          <SectionLabel>Recently decided</SectionLabel>
          {decided.map((c) => (
            <Card
              key={c.id}
              onLayout={(e) => onCardLayout(c.id, e)}
              highlight={highlight?.claimId === c.id ? { nonce: highlight.nonce, onDone: clearHighlight } : null}
            >
              <View className="flex-row items-center justify-between">
                <Text className="font-semibold text-gray-900 dark:text-white">
                  {formatUsdc(c.amountMinor)} USDC {c.memberName ? `- ${c.memberName}` : ''}
                </Text>
                <Badge tone={statusTone(c.status)} label={c.status} />
              </View>
              <View className="flex-row">
                <TxLink label="Payout" signature={c.txPay} />
              </View>
            </Card>
          ))}
        </>
      ) : null}
      {club?.pda ? (
        <Pressable onPress={() => void openURL(getExplorerUrl(`address/${club.pda}`))} className="mt-4">
          <Text className="text-center text-xs text-gray-500 underline dark:text-gray-400">
            Club account on Explorer
          </Text>
        </Pressable>
      ) : null}
    </Screen>
  )
}

function ClaimCard({
  claim,
  category,
  approvals,
  threshold,
  mine,
  canViewReceipt,
  onLayout,
  highlight,
  children,
}: {
  claim: ClaimView
  category?: string
  approvals: number
  threshold?: number
  mine: boolean
  canViewReceipt: boolean
  onLayout?: (e: LayoutChangeEvent) => void
  highlight?: { nonce: number; onDone: () => void } | null
  children?: React.ReactNode
}) {
  const { getAuth } = useSession()
  const v = claim.verdict
  const receipt = useMutation({
    mutationFn: async () => {
      const url = await fetchReceiptUrl(await getAuth(), claim.id)
      if (!url) throw new Error('No receipt file for this claim')
      return url
    },
  })

  return (
    <Card tone={claim.status === 'AgentFlagged' ? 'warn' : 'default'} onLayout={onLayout} highlight={highlight}>
      <View className="flex-row items-start justify-between">
        <View className="flex-1 pr-2">
          <Text className="text-xl font-extrabold text-gray-900 dark:text-white">
            {formatUsdc(claim.amountMinor)} USDC
          </Text>
          <Text className="text-sm text-gray-600 dark:text-gray-400">
            {claim.memberName ?? (claim.memberWallet ? shortAddress(claim.memberWallet) : 'A member')}
            {category ? ` - ${category}` : ''} {claim.createdAt ? `- ${timeAgo(claim.createdAt)}` : ''}
          </Text>
          {claim.vendor ? (
            <Text className="text-sm text-gray-600 dark:text-gray-400">Vendor: {claim.vendor}</Text>
          ) : null}
        </View>
        <Badge tone={statusTone(claim.status)} label={claim.status === 'AgentFlagged' ? 'AI flagged' : 'AI approved'} />
      </View>

      {claim.note ? <Text className="mt-2 text-sm text-gray-800 dark:text-gray-200">{`"${claim.note}"`}</Text> : null}
      {claim.appeal ? (
        <View className="mt-3 rounded-xl bg-amber-50 p-3 dark:bg-amber-950">
          <Text className="text-xs font-bold uppercase tracking-widest text-amber-700 dark:text-amber-400">
            Member&apos;s appeal
          </Text>
          <Text className="mt-1 text-sm text-gray-900 dark:text-white">{claim.appeal.note}</Text>
        </View>
      ) : null}

      {canViewReceipt ? (
        receipt.data ? (
          <Pressable onPress={() => void openURL(receipt.data)} className="mt-3">
            <Image
              source={{ uri: receipt.data }}
              style={{ width: '100%', height: 200, borderRadius: 12 }}
              resizeMode="cover"
            />
            <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">Tap to open the full receipt</Text>
          </Pressable>
        ) : (
          <View className="mt-3">
            <Button
              label="Show receipt photo"
              variant="secondary"
              small
              loading={receipt.isPending}
              onPress={() => receipt.mutate()}
            />
            {receipt.error ? <ErrorText>{(receipt.error as Error).message}</ErrorText> : null}
          </View>
        )
      ) : null}

      <View className="mt-3">
        <Text className="text-xs font-bold uppercase tracking-widest text-gray-500 dark:text-gray-400">AI check</Text>
        {v ? (
          <>
            <Text className="mt-1 text-sm text-gray-900 dark:text-white">
              {v.decision === 'approve' ? 'Approve' : 'Flag for review'}
              {v.riskScore !== null ? ` - risk ${v.riskScore}/100` : ''}
            </Text>
            {v.summary ? (
              <Text className="mt-1 text-sm italic text-gray-700 dark:text-gray-300">{v.summary}</Text>
            ) : null}
            <ReasonList claim={claim} max={4} />
          </>
        ) : (
          <Text className="mt-1 text-sm text-gray-500 dark:text-gray-400">{statusLabel(claim.status)}</Text>
        )}
      </View>

      <Text className="mt-3 text-sm font-semibold text-gray-700 dark:text-gray-300">
        Approvals: {approvals}
        {threshold ? ` of ${threshold}` : ''}
        {mine ? ' (including you)' : ''}
      </Text>
      {claim.simulated ? (
        <Text className="mt-1 text-xs text-amber-700 dark:text-amber-400">
          Simulated: no on-chain claim behind this one.
        </Text>
      ) : null}
      <View className="mt-3">{children}</View>
    </Card>
  )
}
