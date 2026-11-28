// View models for what the web API returns. Aligned with web/src/lib/types.ts (ClubDetail, PublicClaim,
// ClaimResult, AppConfig) and still tolerant (snake_case or camelCase, missing fields) so a small API
// change does not crash the app.

export type ClaimStatus = 'Submitted' | 'AgentApproved' | 'AgentFlagged' | 'Paid' | 'Rejected' | 'Failed' | 'Unknown'

/** Claims still open: listed in Approvals. */
export const PENDING_STATUSES: ClaimStatus[] = ['Submitted', 'AgentApproved', 'AgentFlagged']
/** Claims a human can decide on now (the server rejects decisions before the agent attested). */
export const ACTIONABLE_STATUSES: ClaimStatus[] = ['AgentApproved', 'AgentFlagged']

export type ViewerRole = 'admin' | 'approver' | 'member' | 'none'

export interface VerdictReason {
  code: string
  severity: string
  detail: string
}

export interface VerdictView {
  decision: 'approve' | 'flag' | string
  riskScore: number | null
  reasons: VerdictReason[]
  summary?: string
  vendor?: string
  currency?: string
  total?: number
  verdictHash?: string
  checks?: Record<string, string>
}

export interface BudgetView {
  categoryId: number
  name: string
  capMinor: number
  spentMinor: number
}

export interface ClaimView {
  id: string
  onchainClaimId: bigint | null
  claimPda?: string
  /** Only present when the viewer is signed in as the member, the admin or an approver. */
  memberWallet: string
  memberName?: string
  note?: string
  hasFile: boolean
  amountMinor: number
  categoryId: number
  status: ClaimStatus
  verdict?: VerdictView
  vendor?: string
  approvedBy: string[]
  /** true when no on-chain transaction backs the chain steps (web is in simulated mode). */
  simulated: boolean
  txSubmit?: string
  txAttest?: string
  txPay?: string
  createdAt?: string
  /** The member's one appeal against the AI flag (only for the member, the admin and approvers). */
  appeal?: { note: string; at: string }
}

export interface EventView {
  id: string
  kind: string
  claimId?: string | null
  data?: Record<string, unknown>
  txSig?: string | null
  createdAt: string
}

export interface ClubView {
  id: string
  onchainId: bigint | null
  pda?: string
  name: string
  mint?: string
  adminWallet?: string
  agentWallet?: string
  inviteCode?: string
  approvers: string[]
  threshold?: number
  autoPayLimitMinor?: number
  paused: boolean
  viewerRole: ViewerRole
  budgets: BudgetView[]
  claims: ClaimView[]
  events: EventView[]
}

export interface AppConfig {
  store?: string
  /** "live": the web relayer sends real transactions. "simulated": chain steps are mirrored off-chain. */
  chain: 'live' | 'simulated' | string
  agent?: 'real' | 'mock' | string
  rpcUrl?: string
  cluster?: string
  programId: string | null
  usdcMint: string | null
  agentWallet?: string | null
  supabase: { url: string; anonKey: string } | null
}

export interface InviteSummary {
  id: string
  name: string
  autoPayLimitMinor?: number
  categories: string[]
  approvers?: number
  threshold?: number
}

// ---------------------------------------------------------------------------------------------
// Normalizers
// ---------------------------------------------------------------------------------------------

type Json = Record<string, any>

const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

function pick(o: Json | undefined, ...keys: string[]): any {
  if (!o) return undefined
  for (const k of keys) {
    const v = o[k]
    if (v !== undefined && v !== null) return v
  }
  return undefined
}

function toBig(v: unknown): bigint | null {
  if (v === null || v === undefined || v === '') return null
  try {
    if (typeof v === 'bigint') return v
    if (typeof v === 'number') return Number.isFinite(v) ? BigInt(Math.trunc(v)) : null
    if (typeof v === 'string' && /^-?\d+$/.test(v.trim())) return BigInt(v.trim())
  } catch {
    /* fall through */
  }
  return null
}

function toNum(v: unknown, fallback = 0): number {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN
  return Number.isFinite(n) ? n : fallback
}

export function normalizeStatus(s: unknown): ClaimStatus {
  const k = String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z]/g, '')
  switch (k) {
    case 'submitted':
    case 'pending':
    case 'processing':
      return 'Submitted'
    case 'agentapproved':
    case 'approved':
      return 'AgentApproved'
    case 'agentflagged':
    case 'flagged':
      return 'AgentFlagged'
    case 'paid':
      return 'Paid'
    case 'rejected':
      return 'Rejected'
    case 'failed':
    case 'error':
      return 'Failed'
    default:
      return 'Unknown'
  }
}

export function normalizeVerdict(
  raw: unknown,
  fallback?: { decision?: unknown; riskScore?: unknown; summary?: unknown; reasons?: unknown },
): VerdictView | undefined {
  const v = isObj(raw) ? raw : undefined
  const decision = pick(v, 'decision') ?? fallback?.decision
  const risk = pick(v, 'risk_score', 'riskScore', 'risk') ?? fallback?.riskScore
  if (!v && decision === undefined && risk === undefined) return undefined
  const reasonsRaw = pick(v, 'reasons') ?? fallback?.reasons
  const reasons: VerdictReason[] = Array.isArray(reasonsRaw)
    ? reasonsRaw.map((r: unknown) =>
        isObj(r)
          ? {
              code: String(r.code ?? 'NOTE'),
              severity: String(r.severity ?? 'info'),
              detail: String(r.detail ?? r.message ?? ''),
            }
          : { code: 'NOTE', severity: 'info', detail: String(r) },
      )
    : []
  const ex = pick(v, 'extracted')
  const summary = pick(v, 'summary') ?? fallback?.summary
  return {
    decision: String(decision ?? 'flag'),
    riskScore: risk === undefined ? null : toNum(risk),
    reasons,
    summary: summary ? String(summary) : undefined,
    vendor: isObj(ex) && ex.vendor ? String(ex.vendor) : undefined,
    currency: isObj(ex) && ex.currency ? String(ex.currency) : undefined,
    total: isObj(ex) && ex.total !== undefined ? toNum(ex.total) : undefined,
    verdictHash: pick(v, 'verdict_hash', 'verdictHash'),
    checks: isObj(pick(v, 'checks')) ? (pick(v, 'checks') as Record<string, string>) : undefined,
  }
}

export function normalizeClaim(raw: unknown, extra?: { summary?: unknown; reasons?: unknown }): ClaimView | undefined {
  if (!isObj(raw)) return undefined
  const onchain = toBig(pick(raw, 'onchain_claim_id', 'onchainClaimId'))
  const id = String(pick(raw, 'id', 'claim_id', 'claimId', 'uuid') ?? '')
  if (!id) return undefined
  const staff = isObj(raw.staff) ? raw.staff : undefined
  const verdict = normalizeVerdict(pick(raw, 'verdict'), {
    decision: pick(raw, 'decision'),
    riskScore: pick(raw, 'risk_score', 'riskScore'),
    summary: extra?.summary,
    reasons: extra?.reasons,
  })
  return {
    id,
    onchainClaimId: onchain,
    claimPda: pick(raw, 'claim_pda', 'claimPda'),
    memberWallet: String(pick(staff, 'member_wallet') ?? pick(raw, 'member_wallet', 'memberWallet') ?? ''),
    memberName: pick(staff, 'member_name') ?? pick(raw, 'member_name', 'memberName'),
    note: pick(staff, 'note') ?? pick(raw, 'note'),
    hasFile: Boolean(pick(staff, 'has_file') ?? pick(raw, 'has_file')),
    amountMinor: toNum(pick(raw, 'amount_minor', 'amountMinor', 'amount')),
    categoryId: toNum(pick(raw, 'category_id', 'categoryId')),
    status: normalizeStatus(pick(raw, 'status')),
    verdict,
    vendor: pick(raw, 'vendor') ?? verdict?.vendor,
    approvedBy: Array.isArray(raw.approved_by) ? raw.approved_by.map(String) : [],
    simulated: Boolean(pick(raw, 'simulated')),
    txSubmit: pick(raw, 'tx_submit', 'txSubmit'),
    txAttest: pick(raw, 'tx_attest', 'txAttest'),
    txPay: pick(raw, 'tx_pay', 'txPay'),
    createdAt: pick(raw, 'created_at', 'createdAt'),
    appeal: normalizeAppeal(pick(raw, 'appeal')),
  }
}

function normalizeAppeal(raw: unknown): ClaimView['appeal'] {
  return isObj(raw) && typeof raw.note === 'string' && raw.note
    ? { note: raw.note, at: String(raw.at ?? '') }
    : undefined
}

export function normalizeBudget(raw: unknown): BudgetView | undefined {
  if (!isObj(raw)) return undefined
  const id = pick(raw, 'categoryId', 'category_id', 'id')
  if (id === undefined) return undefined
  return {
    categoryId: toNum(id),
    name: String(pick(raw, 'name', 'category') ?? `Category ${id}`),
    capMinor: toNum(pick(raw, 'capMinor', 'cap_minor', 'cap')),
    spentMinor: toNum(pick(raw, 'spentMinor', 'spent_minor', 'spent')),
  }
}

export function normalizeEvent(raw: unknown): EventView | undefined {
  if (!isObj(raw)) return undefined
  const created = String(pick(raw, 'created_at', 'createdAt') ?? new Date().toISOString())
  return {
    id: String(pick(raw, 'id') ?? `${pick(raw, 'kind')}-${created}`),
    kind: String(pick(raw, 'kind', 'type') ?? 'event'),
    claimId: pick(raw, 'claim_id', 'claimId') ?? null,
    data: isObj(pick(raw, 'data')) ? pick(raw, 'data') : undefined,
    txSig: pick(raw, 'tx_sig', 'txSig') ?? null,
    createdAt: created,
  }
}

/** Accepts the web's ClubDetail `{club, budgets, claims, events, viewer}` (or a flat club object). */
export function normalizeClubResponse(resp: unknown): ClubView {
  const root = isObj(resp) ? resp : {}
  const club = isObj(root.club) ? root.club : root
  const list = (v: unknown) => (Array.isArray(v) ? v : [])
  const policy = isObj(pick(club, 'policy', 'policy_json')) ? pick(club, 'policy', 'policy_json') : undefined
  const approversRaw = pick(policy, 'approvers') ?? pick(club, 'approvers')
  const role = String(pick(isObj(root.viewer) ? root.viewer : undefined, 'role') ?? 'none') as ViewerRole
  const budgetSrc = list(pick(root, 'budgets') ?? pick(club, 'budgets'))
  const budgets = budgetSrc.length
    ? budgetSrc.map(normalizeBudget)
    : list(pick(policy, 'categories')).map((c) => normalizeBudget(isObj(c) ? { ...c, spentMinor: 0 } : undefined))
  return {
    id: String(pick(club, 'id', 'club_id', 'uuid') ?? ''),
    onchainId: toBig(pick(club, 'onchain_id', 'onchainId', 'onchain_club_id')),
    pda: pick(club, 'pda') ?? undefined,
    name: String(pick(club, 'name') ?? 'Club'),
    mint: pick(club, 'mint') ?? undefined,
    adminWallet: pick(club, 'admin_wallet', 'adminWallet', 'admin'),
    agentWallet: pick(club, 'agent_wallet', 'agentWallet', 'agent'),
    inviteCode: pick(club, 'invite_code', 'inviteCode'),
    approvers: Array.isArray(approversRaw) ? approversRaw.map(String) : [],
    threshold: pick(policy, 'threshold') !== undefined ? toNum(pick(policy, 'threshold')) : undefined,
    autoPayLimitMinor:
      pick(policy, 'autoPayLimitMinor') !== undefined ? toNum(pick(policy, 'autoPayLimitMinor')) : undefined,
    paused: Boolean(pick(club, 'paused')),
    viewerRole: ['admin', 'approver', 'member', 'none'].includes(role) ? role : 'none',
    budgets: budgets.filter((b): b is BudgetView => !!b),
    claims: list(pick(root, 'claims') ?? pick(club, 'claims'))
      .map((c) => normalizeClaim(c))
      .filter((c): c is ClaimView => !!c),
    events: list(pick(root, 'events') ?? pick(club, 'events'))
      .map(normalizeEvent)
      .filter((e): e is EventView => !!e),
  }
}

export function normalizeConfig(raw: unknown): AppConfig {
  const r = isObj(raw) ? raw : {}
  const sb = isObj(r.supabase) ? r.supabase : undefined
  return {
    store: r.store,
    chain: String(r.chain ?? 'simulated'),
    agent: r.agent,
    rpcUrl: r.rpcUrl,
    cluster: r.cluster,
    programId: typeof r.programId === 'string' && r.programId ? r.programId : null,
    usdcMint: typeof r.usdcMint === 'string' && r.usdcMint ? r.usdcMint : null,
    agentWallet: r.agentWallet ?? null,
    supabase: sb && sb.url && sb.anonKey ? { url: String(sb.url), anonKey: String(sb.anonKey) } : null,
  }
}

export function normalizeInvite(raw: unknown): InviteSummary | undefined {
  const c = isObj(raw) && isObj(raw.club) ? raw.club : undefined
  if (!c || !c.id) return undefined
  return {
    id: String(c.id),
    name: String(c.name ?? 'Club'),
    autoPayLimitMinor: c.autoPayLimitMinor !== undefined ? toNum(c.autoPayLimitMinor) : undefined,
    categories: Array.isArray(c.categories) ? c.categories.map(String) : [],
    approvers: c.approvers !== undefined ? toNum(c.approvers) : undefined,
    threshold: c.threshold !== undefined ? toNum(c.threshold) : undefined,
  }
}
