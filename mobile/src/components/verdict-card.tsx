import { openURL } from 'expo-linking'
import { Pressable, Text, View } from 'react-native'
import { useNetwork } from '../features/network/use-network'
import { formatUsdc } from '../kitty/format'
import type { ClaimStatus, ClaimView } from '../kitty/types'
import { Badge, Card } from './ui'

export function statusTone(status: ClaimStatus): 'green' | 'amber' | 'red' | 'blue' | 'gray' {
  switch (status) {
    case 'Paid':
      return 'green'
    case 'Rejected':
    case 'Failed':
      return 'red'
    case 'AgentFlagged':
      return 'amber'
    case 'AgentApproved':
      return 'blue'
    default:
      return 'gray'
  }
}

export function statusLabel(status: ClaimStatus): string {
  switch (status) {
    case 'Submitted':
      return 'Submitted - AI checking'
    case 'AgentApproved':
      return 'AI approved - awaiting approver'
    case 'AgentFlagged':
      return 'AI flagged - awaiting approver'
    case 'Paid':
      return 'Paid'
    case 'Rejected':
      return 'Rejected'
    case 'Failed':
      return 'The AI check failed. Try filing again.'
    default:
      return 'Unknown'
  }
}

export function TxLink({ label, signature }: { label: string; signature?: string | null }) {
  const { getExplorerUrl } = useNetwork()
  if (!signature) return null
  return (
    <Pressable onPress={() => void openURL(getExplorerUrl(`tx/${signature}`))} hitSlop={6} className="mr-4 mt-2">
      <Text className="text-sm font-semibold text-sky-600 underline dark:text-sky-400">{label} tx</Text>
    </Pressable>
  )
}

function RiskBar({ score }: { score: number }) {
  const pct = Math.max(0, Math.min(100, score))
  const color = pct < 30 ? 'bg-emerald-500' : pct < 60 ? 'bg-amber-500' : 'bg-red-500'
  return (
    <View className="mt-1">
      <View className="h-2.5 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-800">
        <View className={`h-2.5 rounded-full ${color}`} style={{ width: `${pct}%` }} />
      </View>
      <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">Risk {pct}/100</Text>
    </View>
  )
}

function txLabel(claim: ClaimView): string {
  const parts = ['Submit']
  if (claim.txAttest && claim.txAttest === claim.txSubmit) parts.push('attest')
  if (claim.txPay && claim.txPay === claim.txSubmit) parts.push('payout')
  return parts.join(' + ')
}

const SEVERITY_ICON: Record<string, string> = { info: 'i', warn: '!', block: 'x' }

export function ReasonList({ claim, max }: { claim: ClaimView; max?: number }) {
  const reasons = claim.verdict?.reasons ?? []
  if (reasons.length === 0) return null
  return (
    <View className="mt-2">
      {reasons.slice(0, max ?? reasons.length).map((r, i) => (
        <View key={`${r.code}-${i}`} className="mb-1 flex-row">
          <Text
            className={`mr-2 w-4 text-center font-extrabold ${
              r.severity === 'block' ? 'text-red-600' : r.severity === 'warn' ? 'text-amber-600' : 'text-sky-600'
            }`}
          >
            {SEVERITY_ICON[r.severity] ?? 'i'}
          </Text>
          <Text className="flex-1 text-sm text-gray-800 dark:text-gray-200">
            <Text className="font-bold">{r.code.replace(/_/g, ' ').toLowerCase()}</Text>
            {r.detail ? `: ${r.detail}` : ''}
          </Text>
        </View>
      ))}
    </View>
  )
}

/** The live verdict the member sees after filing: decision, risk, reasons, status and tx links. */
export function VerdictCard({
  claim,
  categoryName,
  extractorMock,
}: {
  claim: ClaimView
  categoryName?: string
  /** The web agent ran with the mock extractor (no real vision model). */
  extractorMock?: boolean
}) {
  const v = claim.verdict
  const tone =
    claim.status === 'Paid' ? 'good' : claim.status === 'Rejected' ? 'bad' : v?.decision === 'flag' ? 'warn' : 'default'
  return (
    <Card tone={tone}>
      <View className="flex-row items-center justify-between">
        <Text className="text-lg font-extrabold text-gray-900 dark:text-white">
          {formatUsdc(claim.amountMinor)} USDC{categoryName ? ` - ${categoryName}` : ''}
        </Text>
        <Badge
          tone={statusTone(claim.status)}
          label={
            claim.status === 'AgentApproved' ? 'Approved' : claim.status === 'AgentFlagged' ? 'Flagged' : claim.status
          }
        />
      </View>
      <Text className="mt-1 text-sm text-gray-600 dark:text-gray-400">{statusLabel(claim.status)}</Text>

      {v ? (
        <View className="mt-3">
          <View className="flex-row items-center">
            <Text className="mr-2 text-sm font-bold text-gray-700 dark:text-gray-300">AI decision</Text>
            <Badge
              tone={v.decision === 'approve' ? 'green' : 'amber'}
              label={v.decision === 'approve' ? 'Approve' : 'Flag for review'}
            />
          </View>
          {v.riskScore !== null ? <RiskBar score={v.riskScore} /> : null}
          {v.summary ? <Text className="mt-2 text-sm italic text-gray-700 dark:text-gray-300">{v.summary}</Text> : null}
          {v.vendor ? (
            <Text className="mt-2 text-sm text-gray-600 dark:text-gray-400">
              Read from receipt: {v.vendor}
              {v.total !== undefined ? ` - ${v.total} ${v.currency ?? ''}` : ''}
            </Text>
          ) : null}
          <ReasonList claim={claim} />
        </View>
      ) : null}

      <View className="flex-row flex-wrap">
        {/* The relayer sends submit_claim + agent_attest (+ the auto-payout) in ONE transaction. */}
        <TxLink label={txLabel(claim)} signature={claim.txSubmit} />
        {claim.txAttest && claim.txAttest !== claim.txSubmit ? (
          <TxLink label="Attest" signature={claim.txAttest} />
        ) : null}
        {claim.txPay && claim.txPay !== claim.txSubmit ? <TxLink label="Payout" signature={claim.txPay} /> : null}
      </View>
      {claim.simulated ? (
        <Text className="mt-3 text-xs text-amber-700 dark:text-amber-400">
          Simulated: the server mirrored the on-chain steps off-chain, so there is no transaction to link.
        </Text>
      ) : null}
      {extractorMock ? (
        <Text className="mt-1 text-xs text-amber-700 dark:text-amber-400">
          Mock AI: the receipt was not read by a real vision model in this run.
        </Text>
      ) : null}
    </Card>
  )
}
