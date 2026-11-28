/**
 * Builds the API view of a club: budgets, claims, approvals, totals. Chain state wins when the program is live
 * and readable; otherwise values are derived from the store (and the UI says "derived" / "simulated").
 */
import { appealOf } from "@/lib/appeal";
import { autoSpentToday, popcount } from "@/lib/kitty-program";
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
  TrustSummary,
} from "@/lib/types";
import { chainLive } from "./env";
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

const DAY_MS = 86_400_000;

/** Spend per day over the current period and the date the budget would run dry at that pace. */
function burnDown(cap: number, spent: number, startMs: number, periodSecs: number, nowMs: number) {
  const endMs = periodSecs > 0 ? startMs + periodSecs * 1000 : null;
  const elapsedDays = Math.max((nowMs - startMs) / DAY_MS, 1);
  const rate = spent / elapsedDays;
  const remaining = cap - spent;
  let projected: number | null = null;
  let pace: BudgetView["pace"];
  if (remaining <= 0) pace = "exhausted";
  else if (spent <= 0) pace = "no_spend";
  else {
    projected = nowMs + (remaining / rate) * DAY_MS;
    // a budget that resets is on track if it outlasts the period; one that never resets if it lasts 90+ days
    pace = projected >= (endMs ?? nowMs + 90 * DAY_MS) ? "on_track" : "at_risk";
  }
  return { periodStartMs: startMs, periodEndMs: endMs, spendPerDayMinor: Math.round(rate), projectedExhaustionMs: projected ? Math.round(projected) : null, pace };
}

export function budgetViews(club: ClubRow, claims: ClaimRow[], chain: ChainClubState | null): BudgetView[] {
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  return (club.policy_json.categories ?? []).map((cat): BudgetView => {
    const b = chain?.budgets.get(cat.id);
    if (b) {
      const rolled = b.periodSecs > 0 && nowSec >= b.periodStart + b.periodSecs;
      const spent = rolled ? 0 : b.spent;
      // after a lazy roll the new period started at the last period boundary
      const startSec = rolled ? nowSec - ((nowSec - b.periodStart) % b.periodSecs) : b.periodStart;
      return {
        categoryId: cat.id,
        name: b.name || cat.name,
        capMinor: b.cap,
        spentMinor: spent,
        periodSecs: b.periodSecs,
        source: "onchain",
        ...burnDown(b.cap, spent, startSec * 1000, b.periodSecs, nowMs),
      };
    }
    const spent = derivedSpent(club, claims, cat.id, cat.periodSecs);
    return {
      categoryId: cat.id,
      name: cat.name,
      capMinor: cat.capMinor,
      spentMinor: spent,
      periodSecs: cat.periodSecs,
      source: "derived",
      ...burnDown(cat.capMinor, spent, windowStartMs(club, cat.periodSecs, nowMs) || Date.parse(club.created_at), cat.periodSecs, nowMs),
    };
  });
}

/**
 * Agent trust: how often humans end up agreeing with the agent. Only claims a PERSON decided count (paid after
 * approvals, or rejected by an approver/admin); claims the agent auto-paid and agent-side duplicate rejections do not.
 * Agreement = agent approve -> Paid, or agent flag -> Rejected.
 */
export function trustSummary(claims: ClaimRow[], events: EventRow[]): TrustSummary {
  const byClaim = new Map<string, EventRow[]>();
  for (const e of events) {
    if (!e.claim_id) continue;
    const l = byClaim.get(e.claim_id) ?? [];
    l.push(e);
    byClaim.set(e.claim_id, l);
  }
  let decided = 0;
  let agreed = 0;
  let autoPaid = 0;
  const overrides: TrustSummary["overrides"] = [];
  for (const c of claims) {
    if (!c.decision) continue;
    const evs = byClaim.get(c.id) ?? [];
    let human: "paid" | "rejected" | null = null;
    let at = c.updated_at;
    if (c.status === "paid") {
      if (evs.some((e) => e.kind === "approved")) {
        human = "paid";
        at = evs.filter((e) => e.kind === "paid").at(-1)?.created_at ?? at;
      } else autoPaid++;
    } else if (c.status === "rejected") {
      const rej = evs.find((e) => e.kind === "rejected" && e.data.by && e.data.by !== "agent");
      if (rej) {
        human = "rejected";
        at = rej.created_at;
      }
    }
    if (!human) continue;
    decided++;
    if ((c.decision === "approve" && human === "paid") || (c.decision === "flag" && human === "rejected")) agreed++;
    else {
      const reasons = c.verdict?.reasons ?? [];
      // only warn/block reasons explain a disagreement; info notes (e.g. above auto-pay limit) would mislead
      const top = [...reasons].filter((r) => r.severity !== "info").sort((x, y) => ({ block: 0, warn: 1, info: 2 })[x.severity] - ({ block: 0, warn: 1, info: 2 })[y.severity])[0];
      overrides.push({
        claimId: c.id,
        vendor: (c.extracted?.vendor as string | undefined) ?? c.verdict?.extracted?.vendor ?? null,
        amountMinor: c.amount_minor,
        agent: c.decision,
        human,
        topReason: top ? top.code : null,
        at,
      });
    }
  }
  return { decided, agreed, agreementPct: decided ? Math.round((agreed / decided) * 100) : null, autoPaid, overrides: overrides.sort((x, y) => y.at.localeCompare(x.at)).slice(0, 10) };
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

/** Why a claim has status "failed": the stage (the relayer's on-chain transaction or everything before it) and the error. */
export function failureOf(row: ClaimRow, events: EventRow[]): PublicClaim["failure"] {
  if (row.status !== "failed") return null;
  const err = events.filter((e) => e.claim_id === row.id && e.kind === "error").sort((x, y) => y.id - x.id)[0];
  const chain = err?.data.stage === "chain" || (!err && Boolean(row.verdict) && chainLive());
  return { stage: chain ? "chain" : "pipeline", message: typeof err?.data.message === "string" ? err.data.message : "" };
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
  const mine = events.filter((e) => e.claim_id === row.id);
  // "simulated" only when the chain steps really were simulated: the chain is not configured, or the claim's own
  // events say so. A claim the agent rejected as a duplicate before sending anything, or one whose transaction
  // failed, is NOT simulated.
  const simulated = settled && !row.tx_attest && !row.tx_pay && (!chainLive() || mine.some((e) => e.data.simulated === true));
  const failure = failureOf(row, mine);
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
    cap_blocked: row.status === "agent_approved" && mine.some((e) => e.kind === "attested" && e.data.cap_blocked === true),
    simulated,
    failure,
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
    out.appeal = appealOf(row.extracted);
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
          dailyAutoCapMinor: chain.club.dailyAutoCap,
          autoSpentTodayMinor: autoSpentToday(chain.club),
        }
      : club.policy_json,
    paused: isPaused(club, chain),
    created_at: club.created_at,
    event: club.event_url ? { url: club.event_url, stats: club.event_stats, fetchedAt: club.event_stats_at } : null,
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
  const [allClaims, events, members] = await Promise.all([store.listClaims(club.id), store.listEvents(club.id, 1000), store.listMembers(club.id)]);
  // A claim that failed before the agent produced a verdict (upload missing, unreadable file, ...) never became part
  // of the club's record; only the member who filed it still sees it. Failures AFTER a verdict (e.g. on-chain) stay visible.
  const claims = allClaims.filter((c) => !(c.status === "failed" && !c.verdict) || (viewerWallet !== null && c.member_wallet === viewerWallet));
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
    trust: trustSummary(claims, events),
    viewer,
  };
  if (role === "admin") {
    detail.staffMembers = members
      .filter((m) => m.status !== "removed")
      .map((m) => ({
        wallet: m.wallet,
        payout: m.payout,
        display_name: m.display_name,
        status: m.status,
        member_pda: m.member_pda,
        payoutKind: events.some((e) => e.kind === "member_requested" && e.data.wallet === m.wallet && e.data.payout === m.payout && e.data.payout_kind === "pollar") ? ("pollar" as const) : ("wallet" as const),
      }));
  }
  return detail;
}

export { popcount };
