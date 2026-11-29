// Shared DTO / row types (snake_case rows mirror supabase/migrations/0001_init.sql; amounts are USDC base units).

export type ClaimStatus = "processing" | "agent_approved" | "agent_flagged" | "paid" | "rejected" | "failed";
export type SourceType = "photo" | "pdf" | "url";
export type MemberStatus = "pending" | "active" | "removed";

export interface PolicyCategory {
  id: number;
  name: string;
  capMinor: number;
  periodSecs: number;
}

export interface PolicyJson {
  approvers: string[];
  threshold: number;
  autoPayLimitMinor: number;
  categories: PolicyCategory[];
  blockedKeywords?: string[];
  dateWindowDays?: number;
  homeCurrency?: string;
  /** mirror of the on-chain pause flag; authoritative only in simulated mode */
  paused?: boolean;
  /** Club-wide ceiling (USDC base units) on what the agent can auto-pay per UTC day; 0/undefined = no cap. Mirrors Club.daily_auto_cap. */
  dailyAutoCapMinor?: number;
  /** Auto-paid so far on the current UTC day (on-chain value, rolled to today); only set when the chain is live. */
  autoSpentTodayMinor?: number;
}

/** Event page headline numbers (agent extractEventStats). source "mock" = simulated numbers, no Firecrawl key. */
export interface EventStatsDTO {
  eventName: string;
  date: string | null;
  attendees: number;
  registered?: number;
  city?: string;
  host?: string;
  source: "firecrawl-scrape" | "mock";
}

export interface ClubRow {
  id: string;
  onchain_id: number | null;
  pda: string | null;
  name: string;
  mint: string | null;
  admin_wallet: string;
  agent_wallet: string | null;
  policy_text: string | null;
  policy_json: PolicyJson;
  invite_code: string;
  event_url: string | null;
  event_stats: EventStatsDTO | null;
  event_stats_at: string | null;
  created_at: string;
}

export interface MemberRow {
  id: string;
  club_id: string;
  wallet: string;
  payout: string | null;
  display_name: string | null;
  email: string | null;
  status: MemberStatus;
  member_pda: string | null;
  created_at: string;
}

export interface ClaimRow {
  id: string;
  club_id: string;
  member_wallet: string;
  onchain_claim_id: number | null;
  claim_pda: string | null;
  amount_minor: number;
  category_id: number;
  note: string | null;
  source_type: SourceType;
  source_url: string | null;
  file_path: string | null;
  receipt_hash: string | null;
  fingerprint: string | null;
  phash: string | null;
  extracted: Record<string, unknown> | null;
  verdict: Verdict | null;
  verdict_hash: string | null;
  risk_score: number | null;
  decision: "approve" | "flag" | null;
  status: ClaimStatus;
  tx_submit: string | null;
  tx_attest: string | null;
  tx_pay: string | null;
  created_at: string;
  updated_at: string;
}

export interface EventRow {
  id: number;
  club_id: string;
  claim_id: string | null;
  kind: string;
  data: Record<string, unknown>;
  tx_sig: string | null;
  created_at: string;
}

export interface VerdictReason {
  code: string;
  severity: "info" | "warn" | "block";
  detail: string;
}

/** Agent verdict JSON (CONTRACT section 3). Loosely typed on the web side: the agent package owns the schema. */
export interface Verdict {
  version: number;
  decision: "approve" | "flag";
  risk_score: number;
  reasons: VerdictReason[];
  extracted?: {
    vendor?: string;
    date?: string;
    currency?: string;
    total?: number;
    tax?: number;
    invoice_no?: string;
    line_items?: { description: string; qty?: number; amount: number }[];
    gstin?: string | null;
  };
  fx?: { rate: number; source: string; total_usd: number };
  checks?: Record<string, string>;
  model?: string;
  extractor?: string;
  receipt_hash?: string;
  fingerprint?: string;
  created_at?: string;
  [k: string]: unknown;
}

/** What anyone may see about a claim (mirrors the `public_claims` view + derived fields). */
export interface PublicClaim {
  id: string;
  club_id: string;
  onchain_claim_id: number | null;
  claim_pda: string | null;
  amount_minor: number;
  category_id: number;
  vendor: string | null;
  receipt_date: string | null;
  status: ClaimStatus;
  decision: "approve" | "flag" | null;
  risk_score: number | null;
  verdict: Verdict | null;
  verdict_hash: string | null;
  receipt_hash: string | null;
  tx_submit: string | null;
  tx_attest: string | null;
  tx_pay: string | null;
  created_at: string;
  /** approver wallets that approved (from the chain bitmap when live, otherwise from events) */
  approved_by: string[];
  /** true when the agent approved but the club-wide daily auto-pay cap kept it from paying: it waits for approvers */
  cap_blocked?: boolean;
  /** true when no on-chain transaction backs this claim (chain steps were simulated) */
  simulated: boolean;
  /** set when status is "failed": where it failed ("chain" = the relayer's on-chain transaction) and why */
  failure: { stage: "pipeline" | "chain"; message: string } | null;
  /** only present for the claim's member, the club admin and approvers (authenticated) */
  staff?: {
    member_wallet: string;
    member_name: string | null;
    note: string | null;
    has_file: boolean;
    source_type: SourceType;
    source_url: string | null;
  };
  /** the member's appeal against the AI flag; only present for the member, the admin and approvers (null = none) */
  appeal?: { note: string; at: string } | null;
}

export interface PublicClub {
  id: string;
  name: string;
  onchain_id: number | null;
  pda: string | null;
  mint: string | null;
  admin_wallet: string;
  agent_wallet: string | null;
  policy: PolicyJson;
  paused: boolean;
  created_at: string;
  /** linked event page + its scraped headline numbers (public) */
  event: { url: string; stats: EventStatsDTO | null; fetchedAt: string | null } | null;
  /** only for the club admin */
  invite_code?: string;
}

export interface BudgetView {
  categoryId: number;
  name: string;
  capMinor: number;
  spentMinor: number;
  periodSecs: number;
  source: "onchain" | "derived";
  /** burn-down for the current period */
  periodStartMs: number;
  periodEndMs: number | null;
  spendPerDayMinor: number;
  projectedExhaustionMs: number | null;
  pace: "no_spend" | "on_track" | "at_risk" | "exhausted";
}

export interface ClubTotals {
  depositedMinor: number;
  paidMinor: number;
  vaultMinor: number;
  pendingCount: number;
  claimCount: number;
  source: "onchain" | "derived";
}

export interface TrustOverride {
  claimId: string;
  vendor: string | null;
  amountMinor: number;
  agent: "approve" | "flag";
  human: "paid" | "rejected";
  topReason: string | null;
  at: string;
}

/** How often humans agree with the agent (derived from claims + events, no schema). */
export interface TrustSummary {
  /** claims a human decided: paid via approvals, or rejected by a person */
  decided: number;
  /** of those, agent approve -> Paid and agent flag -> Rejected */
  agreed: number;
  agreementPct: number | null;
  /** paid automatically by the agent attest, no human involved */
  autoPaid: number;
  overrides: TrustOverride[];
}

export type Role = "admin" | "approver" | "member" | "none";

export interface ClubDetail {
  club: PublicClub;
  budgets: BudgetView[];
  claims: PublicClaim[];
  events: EventRow[];
  members: { total: number; active: number; pending: number };
  /** only for the club admin */
  staffMembers?: (Pick<MemberRow, "wallet" | "payout" | "display_name" | "status" | "member_pda"> & { payoutKind: "pollar" | "wallet" })[];
  totals: ClubTotals;
  trust: TrustSummary;
  viewer: { wallet: string | null; role: Role; /** active member (can file claims) */ member: boolean };
}

export interface AppConfig {
  store: "memory" | "supabase";
  /** program id + mint + agent key reachable: real transactions are built and sent */
  chain: "live" | "simulated";
  agent: "real" | "mock";
  rpcUrl: string;
  cluster: string;
  programId: string | null;
  usdcMint: string | null;
  agentWallet: string | null;
  supabase: { url: string; anonKey: string } | null;
  devWalletsAvailable: boolean;
  demoIdentitiesAvailable: boolean;
  demoIdentities: { role: "admin" | "approver" | "member"; label: string; wallet: string }[];
  demoClubId: string | null;
  pollar: boolean;
}

export interface Stats {
  clubs: number;
  claims: number;
  paidMinor: number;
  paidCount: number;
  flaggedCount: number;
  featuredClubId: string | null;
}

/** Response of /api/policy/compile (the agent package's CompiledPolicy, as the wizard consumes it). */
export interface CompiledPolicyDTO {
  autoPayLimitMinor: number;
  threshold: number;
  categories: { name: string; capMinor: number; periodSecs: number; maxPerClaimMinor?: number; rules?: string }[];
  blockedKeywords: string[];
  dateWindowDays: number;
  explanation: string;
  warnings: string[];
  source: "claude" | "gemini" | "mock-heuristic";
  model: string;
}

/** POST /api/clubs/[id]/ask */
export interface AskResponse {
  answer: string;
  citedClaimIds: string[];
  /** "mock" = deterministic local rules, not Claude */
  model: string;
  mock: boolean;
}

/** GET /api/me: a member's own view across clubs (auth required). */
export interface MeMembership {
  club: { id: string; name: string; mint: string | null; onchainChain: boolean };
  member: { wallet: string; payout: string | null; status: MemberStatus; payoutKind: "pollar" | "wallet" };
  claims: {
    id: string;
    vendor: string | null;
    amountMinor: number;
    status: ClaimStatus;
    createdAt: string;
    txPay: string | null;
    appeal: { note: string; at: string } | null;
    simulated: boolean;
    failure: PublicClaim["failure"];
  }[];
  /** sum of simulated payouts to this payout address (only meaningful when the chain is not live) */
  simulatedReceivedMinor: number;
}
