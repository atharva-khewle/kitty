/**
 * Builds the API view of a club: budgets, claims, approvals, totals. Chain state wins when the program is live
 * and readable; otherwise values are derived from the store (and the UI says "derived" / "simulated").
 */
import { popcount } from "@/lib/kitty-program";
import type {
  BudgetView,
  ClaimRow,
  ClubDetail,
  ClubRow,
  ClubTotals,
  EventRow,
  MemberRow,
  PublicClaim,
  PublicClub,
  Role,
} from "@/lib/types";
import type { Store } from "./store";
import { readClaimChain, readClubChain, type ChainClubState } from "./solana";

export function roleOf(club: ClubRow, wallet: string | null, member?: MemberRow | null): Role {
  if (!wallet) return "none";
  if (wallet === club.admin_wallet) return "admin";
  if (club.policy_json.approvers?.includes(wallet)) return "approver";
  if (member && member.status === "active") return "member";
  return "none";
}

function windowStartMs(club: ClubRow, periodSecs: number, nowMs: number): number {
  if (periodSecs <= 0) return 0;
  const created = Date.parse(club.created_at);
  return nowMs - ((nowMs - created) % (periodSecs * 1000));
}

export function derivedSpent(club: ClubRow, claims: ClaimRow[], categoryId: number, periodSecs: number, nowMs = Date.now()): number {
  const from = windowStartMs(club, periodSecs, nowMs);
  return claims
    .filter((c) => c.status === "paid" && c.category_id === categoryId && Date.parse(c.created_at) >= from)
    .reduce((a, c) => a + c.amount_minor, 0);
}

export function budgetViews(club: ClubRow, claims: ClaimRow[], chain: ChainClubState | null): BudgetView[] {
  const nowSec = Math.floor(Date.now() / 1000);
  return (club.policy_json.categories ?? []).map((cat) => {
    const b = chain?.budgets.get(cat.id);
    if (b) {
      const rolled = b.periodSecs > 0 && nowSec >= b.periodStart + b.periodSecs;
      return {
        categoryId: cat.id,
        name: b.name || cat.name,
        capMinor: b.cap,
        spentMinor: rolled ? 0 : b.spent,
        periodSecs: b.periodSecs,
        source: "onchain" as const,
      };
    }
    return {
      categoryId: cat.id,
      name: cat.name,
      capMinor: cat.capMinor,
      spentMinor: derivedSpent(club, claims, cat.id, cat.periodSecs),
      periodSecs: cat.periodSecs,
      source: "derived" as const,
    };
  });
}

export function isPaused(club: ClubRow, chain: ChainClubState | null): boolean {
  return chain ? chain.club.paused : Boolean(club.policy_json.paused);
}

/** Strip anything that could be personal from event payloads before they leave the server. */
export function publicEvent(e: EventRow): EventRow {
  const { note: _n, email: _e, file_path: _f, ...data } = e.data as Record<string, unknown>;
  void _n;
  void _e;
  void _f;
  return { ...e, data };
}

function approvalsFromEvents(claimId: string, events: EventRow[]): string[] {
  const set = new Set<string>();
  for (const e of events) {
    if (e.claim_id === claimId && e.kind === "approved" && typeof e.data.approver === "string") set.add(e.data.approver);
  }
  return [...set];
}

export interface ViewerCtx {
  wallet: string | null;
  role: Role;
}

export function toPublicClaim(
  row: ClaimRow,
  events: EventRow[],
  viewer: ViewerCtx,
  memberNames: Map<string, string | null>,
  approvedBy?: string[],
): PublicClaim {
  const vendor = (row.extracted?.vendor as string | undefined) ?? row.verdict?.extracted?.vendor ?? null;
  const receiptDate = (row.extracted?.date as string | undefined) ?? row.verdict?.extracted?.date ?? null;
  const settled = row.status !== "processing" && row.status !== "failed";
  const out: PublicClaim = {
    id: row.id,
    club_id: row.club_id,
    onchain_claim_id: row.onchain_claim_id,
    claim_pda: row.claim_pda,
    amount_minor: row.amount_minor,
    category_id: row.category_id,
    vendor,
    receipt_date: receiptDate,
    status: row.status,
    decision: row.decision,
    risk_score: row.risk_score,
    verdict: row.verdict,
    verdict_hash: row.verdict_hash,
    receipt_hash: row.receipt_hash,
    tx_submit: row.tx_submit,
    tx_attest: row.tx_attest,
    tx_pay: row.tx_pay,
    created_at: row.created_at,
    approved_by: approvedBy ?? approvalsFromEvents(row.id, events),
    simulated: settled && !row.tx_attest && !row.tx_pay,
  };
  const staff = viewer.role === "admin" || viewer.role === "approver" || (viewer.wallet && viewer.wallet === row.member_wallet);
  if (staff) {
    out.staff = {
      member_wallet: row.member_wallet,
      member_name: memberNames.get(row.member_wallet) ?? null,
      note: row.note,
      has_file: Boolean(row.file_path),
      source_type: row.source_type,
      source_url: row.source_url,
    };
  }
  return out;
}

export function publicClub(club: ClubRow, chain: ChainClubState | null, isAdmin: boolean): PublicClub {
  return {
    id: club.id,
    name: club.name,
    onchain_id: club.onchain_id,
    pda: club.pda,
    mint: club.mint,
    admin_wallet: club.admin_wallet,
    agent_wallet: club.agent_wallet,
    policy: chain
      ? {
          ...club.policy_json,
          approvers: chain.club.approvers,
          threshold: chain.club.threshold,
          autoPayLimitMinor: chain.club.autoPayLimit,
        }
      : club.policy_json,
    paused: isPaused(club, chain),
    created_at: club.created_at,
    ...(isAdmin ? { invite_code: club.invite_code } : {}),
  };
}

export function totalsOf(claims: ClaimRow[], events: EventRow[], chain: ChainClubState | null): ClubTotals {
  const pendingCount = claims.filter((c) => c.status === "agent_approved" || c.status === "agent_flagged").length;
  if (chain) {
    return {
      depositedMinor: chain.club.totalDeposited,
      paidMinor: chain.club.totalPaid,
      vaultMinor: chain.vaultAmount,
      pendingCount,
      claimCount: claims.length,
      source: "onchain",
    };
  }
  const deposited = events
    .filter((e) => e.kind === "deposit")
    .reduce((a, e) => a + (typeof e.data.amount_minor === "number" ? e.data.amount_minor : 0), 0);
  const paid = claims.filter((c) => c.status === "paid").reduce((a, c) => a + c.amount_minor, 0);
  return {
    depositedMinor: deposited,
    paidMinor: paid,
    vaultMinor: Math.max(0, deposited - paid),
    pendingCount,
    claimCount: claims.length,
    source: "derived",
  };
}

export async function buildClubDetail(store: Store, club: ClubRow, viewerWallet: string | null): Promise<ClubDetail> {
  const [claims, events, members] = await Promise.all([store.listClaims(club.id), store.listEvents(club.id, 300), store.listMembers(club.id)]);
  const chain = await readClubChain(club, (club.policy_json.categories ?? []).map((c) => c.id));
  const me = viewerWallet ? members.find((m) => m.wallet === viewerWallet) ?? null : null;
  const role = roleOf(club, viewerWallet, me);
  const names = new Map(members.map((m) => [m.wallet, m.display_name]));

  // approvals for open claims come from the chain bitmap when we can read it
  const chainApprovals = new Map<string, string[]>();
  if (chain) {
    await Promise.all(
      claims
        .filter((c) => c.claim_pda && (c.status === "agent_approved" || c.status === "agent_flagged"))
        .map(async (c) => {
          const acct = await readClaimChain(c.claim_pda!);
          if (acct && acct.approvalEpoch === chain.club.approverEpoch) {
            chainApprovals.set(
              c.id,
              chain.club.approvers.filter((_, i) => (acct.approvals >> i) & 1),
            );
          } else if (acct) {
            chainApprovals.set(c.id, []);
          }
        }),
    );
  }

  const viewer = { wallet: viewerWallet, role, member: me?.status === "active" };
  const detail: ClubDetail = {
    club: publicClub(club, chain, role === "admin"),
    budgets: budgetViews(club, claims, chain),
    claims: claims.map((c) => toPublicClaim(c, events, viewer, names, chainApprovals.get(c.id))),
    events: events.map(publicEvent).slice(0, 80),
    members: {
      total: members.filter((m) => m.status !== "removed").length,
      active: members.filter((m) => m.status === "active").length,
      pending: members.filter((m) => m.status === "pending").length,
    },
    totals: totalsOf(claims, events, chain),
    viewer,
  };
  if (role === "admin") {
    detail.staffMembers = members
      .filter((m) => m.status !== "removed")
      .map((m) => ({ wallet: m.wallet, payout: m.payout, display_name: m.display_name, status: m.status, member_pda: m.member_pda }));
  }
  return detail;
}

export { popcount };
