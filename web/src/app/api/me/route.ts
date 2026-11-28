import { appealOf } from "@/lib/appeal";
import { authenticate } from "@/server/auth";
import { failureOf } from "@/server/club-view";
import { chainLive } from "@/server/env";
import { HttpError, json, route } from "@/server/http";
import { getStore } from "@/server/store";
import type { MeMembership } from "@/lib/types";

export const runtime = "nodejs";

/**
 * The signed-in member's own view: which clubs they belong to, their payout address (and whether it is a Pollar
 * wallet), their claims and payouts. Payouts come from OUR claims/events, never from Pollar's history APIs.
 */
export const GET = route(async (req: Request) => {
  const caller = await authenticate(req, "");
  if (!caller) throw new HttpError(401, "Sign in first");
  const store = getStore();
  const memberships = await store.listMemberships(caller.wallet);
  const live = chainLive();

  const out: MeMembership[] = [];
  for (const { member, club } of memberships) {
    const [claims, events] = await Promise.all([store.listClaims(club.id), store.listEvents(club.id, 1000)]);
    const mine = claims.filter((c) => c.member_wallet === caller.wallet);
    const pollar = events.some((e) => e.kind === "member_requested" && e.data.wallet === caller.wallet && e.data.payout_kind === "pollar");
    out.push({
      club: { id: club.id, name: club.name, mint: club.mint, onchainChain: live && club.onchain_id !== null },
      member: { wallet: member.wallet, payout: member.payout, status: member.status, payoutKind: pollar ? "pollar" : "wallet" },
      claims: mine.map((c) => ({
        id: c.id,
        vendor: (c.extracted?.vendor as string | undefined) ?? c.verdict?.extracted?.vendor ?? null,
        amountMinor: c.amount_minor,
        status: c.status,
        createdAt: c.created_at,
        txPay: c.tx_pay,
        appeal: appealOf(c.extracted),
        failure: failureOf(c, events),
        simulated: c.status === "paid" && !c.tx_pay,
      })),
      simulatedReceivedMinor: mine.filter((c) => c.status === "paid" && !c.tx_pay).reduce((a, c) => a + c.amount_minor, 0),
    });
  }
  return json({ memberships: out });
});
