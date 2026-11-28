/**
 * The public sponsor view of a club: recorded deposits (with their sponsor tags), paid claims, and the attribution
 * computed by the pure rule in lib/sponsors.ts. Only public data goes in (no notes, no member identity, no receipt files).
 */
import {
  ACCOUNTING_NOTE,
  ATTRIBUTION_RULE,
  UNATTRIBUTED_NAME,
  attributeSpend,
  sponsorSlug,
  type SponsorClaimInfo,
  type SponsorDeposit,
  type SponsorView,
} from "@/lib/sponsors";
import type { ClubRow, EventRow } from "@/lib/types";
import { readClubChain } from "./solana";
import type { Store } from "./store";

/** A recorded deposit event -> public deposit. Events written before sponsor tags existed are "Unattributed". */
export function depositFromEvent(e: EventRow): SponsorDeposit | null {
  const d = e.data as Record<string, unknown>;
  const amount = typeof d.amount_minor === "number" ? d.amount_minor : 0;
  if (!Number.isSafeInteger(amount) || amount <= 0) return null;
  const sponsor = typeof d.sponsor === "string" && d.sponsor.trim() ? d.sponsor.trim() : UNATTRIBUTED_NAME;
  const earmark = Array.isArray(d.earmark) ? (d.earmark.filter((n) => typeof n === "number" && Number.isInteger(n)) as number[]) : [];
  return {
    id: String(e.id),
    at: e.created_at,
    sponsor,
    slug: sponsorSlug(sponsor),
    amountMinor: amount,
    earmark,
    txSig: e.tx_sig,
    memo: typeof d.memo === "string" ? d.memo : null,
    simulated: d.simulated === true,
  };
}

export async function buildSponsorView(store: Store, club: ClubRow): Promise<SponsorView> {
  const [depositEvents, paidEvents, claims, chain] = await Promise.all([
    store.listEvents(club.id, 1000, ["deposit"]),
    store.listEvents(club.id, 1000, ["paid"]),
    store.listClaims(club.id),
    readClubChain(club, []),
  ]);

  const deposits = depositEvents
    .map(depositFromEvent)
    .filter((d): d is SponsorDeposit => d !== null)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || Number(a.id) - Number(b.id));

  // when a claim was paid = its latest "paid" event; claims from before that event existed fall back to their last update
  const paidAt = new Map<string, string>();
  for (const e of paidEvents) {
    if (!e.claim_id) continue;
    const prev = paidAt.get(e.claim_id);
    if (!prev || Date.parse(e.created_at) > Date.parse(prev)) paidAt.set(e.claim_id, e.created_at);
  }
  const claimEventSimulated = new Set(paidEvents.filter((e) => e.data.simulated === true && e.claim_id).map((e) => e.claim_id as string));

  const paid = claims.filter((c) => c.status === "paid");
  const claimInfo: Record<string, SponsorClaimInfo> = {};
  for (const c of paid) {
    claimInfo[c.id] = {
      id: c.id,
      vendor: (c.extracted?.vendor as string | undefined) ?? c.verdict?.extracted?.vendor ?? null,
      receiptDate: (c.extracted?.date as string | undefined) ?? c.verdict?.extracted?.date ?? null,
      categoryId: c.category_id,
      amountMinor: c.amount_minor,
      status: c.status,
      paidAt: paidAt.get(c.id) ?? c.updated_at,
      txPay: c.tx_pay,
      verdictHash: c.verdict_hash,
      simulated: !c.tx_pay && (claimEventSimulated.has(c.id) || !chain),
    };
  }

  const attribution = attributeSpend(
    deposits.map((d) => ({ id: d.id, at: d.at, sponsor: d.sponsor, amountMinor: d.amountMinor, earmark: d.earmark })),
    paid.map((c) => ({ id: c.id, at: claimInfo[c.id].paidAt, categoryId: c.category_id, amountMinor: c.amount_minor })),
  );

  const recorded = deposits.reduce((a, d) => a + d.amountMinor, 0);
  return {
    club: { id: club.id, name: club.name, pda: club.pda, mint: club.mint },
    categories: (club.policy_json.categories ?? []).map((c) => ({ id: c.id, name: c.name })),
    note: ACCOUNTING_NOTE,
    rule: ATTRIBUTION_RULE,
    attribution,
    deposits,
    claims: claimInfo,
    chain: chain ? { depositedMinor: chain.club.totalDeposited, paidMinor: chain.club.totalPaid, vaultMinor: chain.vaultAmount } : null,
    unrecordedDepositMinor: chain ? Math.max(0, chain.club.totalDeposited - recorded) : 0,
    generatedAt: new Date().toISOString(),
  };
}

/** Public sponsor view of a club by id, or null when there is no such club. */
export async function loadSponsorView(store: Store, clubId: string): Promise<SponsorView | null> {
  const club = await store.getClub(clubId);
  return club ? buildSponsorView(store, club) : null;
}
