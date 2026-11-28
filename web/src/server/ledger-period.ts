/**
 * The ledger of a period, read from the database (the app's mirror of the chain), and the stored records of closed
 * periods (`period_closed` events). Public data only: nothing here carries a note, an email or a receipt file.
 */
import { sponsorSlug, UNATTRIBUTED_NAME } from "@/lib/sponsors";
import { buildLeaves, merkleRoot, periodBounds, type ClaimLeafData, type DepositLeafData, type Leaf, type LeafData } from "@/lib/ledger-close";
import type { ClubRow, EventRow } from "@/lib/types";
import type { Store } from "./store";

export interface OpenClaim {
  id: string;
  status: string;
  amount_minor: number;
}

export interface PeriodLedger {
  from: string;
  to: string;
  leaves: Leaf[];
  root: string;
  claims: number;
  deposits: number;
  /** minor units, decimal strings (the memo's format) */
  paid: string;
  deposited: string;
  /** claims filed before the end of the period and not yet decided: not leaves */
  openAtClose: OpenClaim[];
}


/** Compute the ledger of [from, to] (inclusive UTC days) for a club from the database. */
export async function computePeriod(store: Store, club: ClubRow, from: string, to: string): Promise<PeriodLedger> {
  const { startMs, endMs } = periodBounds(from, to);
  const [claims, deposits, paidEvents, rejectedEvents] = await Promise.all([
    store.listClaims(club.id),
    store.listEvents(club.id, 1000, ["deposit"]),
    store.listEvents(club.id, 1000, ["paid"]),
    store.listEvents(club.id, 1000, ["rejected"]),
  ]);
  const currency = club.mint ?? "simulated";

  // when a claim was settled / decided = its latest paid / rejected event; claims from before those events existed fall back to their last update
  const latest = (events: EventRow[]) => {
    const m = new Map<string, number>();
    for (const e of events) {
      if (!e.claim_id) continue;
      const t = Date.parse(e.created_at);
      if (t > (m.get(e.claim_id) ?? -Infinity)) m.set(e.claim_id, t);
    }
    return m;
  };
  const paidAt = latest(paidEvents);
  const rejectedAt = latest(rejectedEvents);

  const items: LeafData[] = [];
  const open: OpenClaim[] = [];
  let paid = 0n;
  let nClaims = 0;
  for (const c of claims) {
    if (c.status === "paid" || c.status === "rejected") {
      const at = (c.status === "paid" ? paidAt : rejectedAt).get(c.id) ?? Date.parse(c.updated_at);
      if (at < startMs || at >= endMs) continue;
      const leaf: ClaimLeafData = {
        type: "claim",
        id: c.id,
        amount_minor: c.amount_minor,
        currency,
        category_id: c.category_id,
        status: c.status,
        verdict_hash: c.verdict_hash,
        claim_pda: c.claim_pda,
        tx_pay: c.tx_pay,
        tx_attest: c.tx_attest,
        tx_submit: c.tx_submit,
        decided_at: new Date(at).toISOString(),
      };
      items.push(leaf);
      nClaims++;
      if (c.status === "paid") paid += BigInt(c.amount_minor);
    } else if (c.status !== "failed" && Date.parse(c.created_at) < endMs) {
      open.push({ id: c.id, status: c.status, amount_minor: c.amount_minor });
    }
  }

  let deposited = 0n;
  let nDeposits = 0;
  for (const e of deposits) {
    const d = e.data as Record<string, unknown>;
    const amount = typeof d.amount_minor === "number" ? d.amount_minor : 0;
    if (!Number.isSafeInteger(amount) || amount <= 0) continue;
    const at = Date.parse(e.created_at);
    if (at < startMs || at >= endMs) continue;
    const sponsor = typeof d.sponsor === "string" && d.sponsor.trim() ? d.sponsor.trim() : UNATTRIBUTED_NAME;
    const earmark = Array.isArray(d.earmark) ? (d.earmark.filter((n) => typeof n === "number" && Number.isInteger(n)) as number[]) : [];
    const leaf: DepositLeafData = {
      type: "deposit",
      id: e.tx_sig ?? `event-${e.id}`,
      tx_sig: e.tx_sig,
      sponsor_slug: typeof d.sponsor_slug === "string" && d.sponsor_slug ? d.sponsor_slug : sponsorSlug(sponsor),
      amount_minor: amount,
      earmark: [...new Set(earmark)].sort((a, b) => a - b),
      currency,
    };
    items.push(leaf);
    nDeposits++;
    deposited += BigInt(amount);
  }

  const leaves = await buildLeaves(items);
  open.sort((a, b) => (a.id < b.id ? -1 : 1));
  return { from, to, leaves, root: await merkleRoot(leaves), claims: nClaims, deposits: nDeposits, paid: paid.toString(), deposited: deposited.toString(), openAtClose: open };
}

// ───────────────────────────── stored closes ─────────────────────────────

/** A closed period as stored (public). */
export interface CloseRecord {
  /** the event id; the id used in /api/clubs/:id/closes/:closeId */
  id: number;
  clubId: string;
  clubPda: string;
  admin: string;
  from: string;
  to: string;
  root: string;
  claims: number;
  deposits: number;
  paid: string;
  deposited: string;
  /** the memo text exactly as it is on chain */
  memo: string;
  txSig: string;
  closedAt: string;
  openAtClose: OpenClaim[];
  /** the ledger as it was when it was closed */
  leaves: Leaf[];
}

/** What a `period_closed` event stores in `data`. */
export function closeEventData(a: { club: ClubRow; by: string; ledger: PeriodLedger; memo: string }): Record<string, unknown> {
  const l = a.ledger;
  return {
    by: a.by,
    club_pda: a.club.pda,
    from: l.from,
    to: l.to,
    root: l.root,
    claims: l.claims,
    deposits: l.deposits,
    paid: l.paid,
    deposited: l.deposited,
    memo: a.memo,
    open_at_close: l.openAtClose,
    leaves: l.leaves,
  };
}

export function closeFromEvent(e: EventRow): CloseRecord | null {
  const d = e.data as Record<string, unknown>;
  if (e.kind !== "period_closed" || !e.tx_sig || typeof d.root !== "string" || typeof d.from !== "string" || typeof d.to !== "string" || !Array.isArray(d.leaves)) return null;
  return {
    id: e.id,
    clubId: e.club_id,
    clubPda: String(d.club_pda ?? ""),
    admin: String(d.by ?? ""),
    from: d.from,
    to: d.to,
    root: d.root,
    claims: Number(d.claims ?? 0),
    deposits: Number(d.deposits ?? 0),
    paid: String(d.paid ?? "0"),
    deposited: String(d.deposited ?? "0"),
    memo: String(d.memo ?? ""),
    txSig: e.tx_sig,
    closedAt: e.created_at,
    openAtClose: Array.isArray(d.open_at_close) ? (d.open_at_close as OpenClaim[]) : [],
    leaves: d.leaves as Leaf[],
  };
}

/** Every close of a club, oldest period first. */
export async function listCloses(store: Store, clubId: string): Promise<CloseRecord[]> {
  const events = await store.listEvents(clubId, 1000, ["period_closed"]);
  return events
    .map(closeFromEvent)
    .filter((c): c is CloseRecord => c !== null)
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.id - b.id));
}

/** The close summary without the leaf snapshot (for lists). */
export function closeSummary(c: CloseRecord) {
  const { leaves, ...rest } = c;
  return { ...rest, leafCount: leaves.length };
}

export const clubAdminInfo = (club: ClubRow) => ({ id: club.id, name: club.name, pda: club.pda, mint: club.mint, admin: club.admin_wallet });
