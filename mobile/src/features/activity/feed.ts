import { formatUsdc, shortAddress } from '../../kitty/format'
import type { ClubView, EventView } from '../../kitty/types'

export interface FeedItem {
  id: string
  ts: string
  glyph: string
  title: string
  detail?: string
  tx?: string | null
}

const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN)

/** Maps the web app's `events` rows (kinds written by the server) to feed lines. `step` rows are pipeline noise. */
function describeEvent(e: EventView): Omit<FeedItem, 'id' | 'ts' | 'tx'> | null {
  const d = e.data ?? {}
  const sim = d.simulated ? ' (simulated)' : ''
  const amount = Number.isFinite(num(d.amount_minor)) ? `${formatUsdc(num(d.amount_minor))} USDC` : undefined
  switch (e.kind) {
    case 'step':
      return null
    case 'claim_created':
      return { glyph: '🧾', title: 'Claim filed', detail: amount }
    case 'verdict':
      return {
        glyph: '🤖',
        title: `AI verdict: ${d.decision === 'approve' ? 'approve' : 'flag for review'}`,
        detail:
          d.risk_score !== undefined
            ? `risk ${String(d.risk_score)}/100${d.mock_extractor ? ' (mock AI)' : ''}`
            : undefined,
      }
    case 'claim_submitted':
      return { glyph: '⛓️', title: 'Recorded on-chain' }
    case 'attested':
      return { glyph: '✅', title: `AI attestation${sim}`, detail: d.decision ? String(d.decision) : undefined }
    case 'approved':
      return {
        glyph: '✍️',
        title: `Approval signed${sim}`,
        detail: `${d.approver ? shortAddress(String(d.approver)) : 'an approver'}${d.approvals !== undefined ? ` (${String(d.approvals)}/${String(d.threshold ?? '?')})` : ''}`,
      }
    case 'paid':
      return {
        glyph: '💸',
        title: `Paid${sim}`,
        detail: [amount, d.via ? `via ${String(d.via)}` : ''].filter(Boolean).join(' '),
      }
    case 'rejected':
      return {
        glyph: '⛔',
        title: `Claim rejected${sim}`,
        detail: d.by ? `by ${shortAddress(String(d.by))}` : undefined,
      }
    case 'appealed':
      return { glyph: '🗣️', title: 'Member appealed the AI flag', detail: 'Approvers decide' }
    case 'member_requested':
      return { glyph: '👋', title: 'Join request', detail: d.wallet ? shortAddress(String(d.wallet)) : undefined }
    case 'member_added':
      return { glyph: '👤', title: 'Member added', detail: d.wallet ? shortAddress(String(d.wallet)) : undefined }
    case 'deposit':
      return { glyph: '🏦', title: `Funds deposited${sim}`, detail: amount }
    case 'club_created':
      return { glyph: '🐱', title: 'Club created' }
    case 'budget_set':
      return {
        glyph: '📐',
        title: 'Budget set',
        detail: d.name ? `${String(d.name)}${amount ? '' : ''}` : undefined,
      }
    case 'error':
      return { glyph: '⚠️', title: 'Check failed', detail: typeof d.message === 'string' ? d.message : undefined }
    default:
      return { glyph: '•', title: e.kind.replace(/[_.]/g, ' ') }
  }
}

/** Uses the API's `events` when present, otherwise derives a feed from claim state. Newest first. */
export function buildFeed(club: ClubView | undefined): FeedItem[] {
  if (!club) return []
  const items: FeedItem[] = []

  if (club.events.length > 0) {
    for (const e of club.events) {
      const line = describeEvent(e)
      if (!line) continue
      items.push({ id: `e-${e.id}`, ts: e.createdAt, tx: e.txSig, ...line, detail: line.detail || undefined })
    }
  } else {
    for (const c of club.claims) {
      const who = c.memberName ?? (c.memberWallet ? shortAddress(c.memberWallet) : 'A member')
      const amt = `${formatUsdc(c.amountMinor)} USDC`
      const created = c.createdAt ?? new Date(0).toISOString()
      items.push({
        id: `c-${c.id}-sub`,
        ts: created,
        glyph: '🧾',
        title: 'Claim filed',
        detail: `${who}: ${amt}`,
        tx: c.txSubmit,
      })
      if (c.verdict) {
        items.push({
          id: `c-${c.id}-ai`,
          ts: created,
          glyph: '🤖',
          title: `AI ${c.verdict.decision === 'approve' ? 'approved' : 'flagged'} ${amt}`,
          detail: c.verdict.riskScore !== null ? `risk ${c.verdict.riskScore}/100` : undefined,
          tx: c.txAttest,
        })
      }
      if (c.status === 'Paid')
        items.push({ id: `c-${c.id}-paid`, ts: created, glyph: '💸', title: `Paid ${amt}`, detail: who, tx: c.txPay })
      if (c.status === 'Rejected')
        items.push({ id: `c-${c.id}-rej`, ts: created, glyph: '⛔', title: `Rejected ${amt}`, detail: who })
    }
  }
  return items.sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts)).slice(0, 60)
}
