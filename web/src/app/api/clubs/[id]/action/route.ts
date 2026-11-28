import { encodeSponsorMemo, SponsorTagError, type SponsorTag } from "@/lib/sponsor-memo";
import { UNATTRIBUTED_NAME, sameEarmark, sponsorSlug } from "@/lib/sponsors";
import { authenticate } from "@/server/auth";
import { verifyDepositTx } from "@/server/deposit-verify";
import { chainLive, programId } from "@/server/env";
import { HttpError, int, json, readJson, route, str } from "@/server/http";
import { clubAddressOf, invalidateChainCache, readClubChain, txSucceeded } from "@/server/solana";
import { depositFromEvent } from "@/server/sponsor-view";
import { getStore } from "@/server/store";

export const runtime = "nodejs";
export const maxDuration = 60;

interface Body {
  action?: string;
  txSig?: string;
  amountMinor?: number;
  /** set_daily_cap only: the new club-wide daily auto-pay ceiling in USDC base units (0 = off) */
  capMinor?: number;
  /** deposit only: the sponsor tag the client put in the transaction's memo (the server re-reads it from the chain) */
  sponsor?: { name?: unknown; earmark?: unknown } | null;
}

/** deposit transactions being recorded right now, so a double click cannot record one transaction twice */
const recording = new Set<string>();

/** The public payload of a deposit event: amount, who deposited, and the sponsor tag (name, slug, earmark, memo as recorded on chain). */
function depositData(amountMinor: number, from: string, simulated: boolean, tag: SponsorTag | null, memo: string | null) {
  const name = tag?.name ?? UNATTRIBUTED_NAME;
  return { amount_minor: amountMinor, from, simulated, sponsor: name, sponsor_slug: sponsorSlug(name), earmark: tag?.earmark ?? [], memo };
}

/**
 * Record club-level actions the browser wallet already performed on-chain (pause / unpause / deposit / set_daily_cap).
 * Live: verified against the chain (tx confirmed + Club account state). Simulated: applied to the store and labelled.
 */
export const POST = route(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const { raw, body } = await readJson<Body>(req);
  const caller = await authenticate(req, raw);
  if (!caller) throw new HttpError(401, "Sign in with your wallet first");
  const store = getStore();
  const club = await store.getClub(id);
  if (!club) throw new HttpError(404, "Club not found");
  const live = chainLive() && club.onchain_id !== null;
  const txSig = body.txSig ? str(body.txSig, "txSig", { max: 120 }) : null;
  const isAdmin = caller.wallet === club.admin_wallet;
  const isApprover = Boolean(club.policy_json.approvers?.includes(caller.wallet));

  switch (body.action) {
    case "pause":
    case "unpause": {
      const pausing = body.action === "pause";
      if (!(isAdmin || (pausing && isApprover))) {
        throw new HttpError(403, pausing ? "Only the admin or an approver can pause" : "Only the admin can resume");
      }
      if (live) {
        if (!txSig || !(await txSucceeded(txSig))) throw new HttpError(409, "Transaction not confirmed");
        invalidateChainCache();
        const chain = await readClubChain(club, []);
        if (!chain || chain.club.paused !== pausing) throw new HttpError(409, "The chain does not show the expected pause state");
      } else {
        await store.updateClubPolicy(club.id, { ...club.policy_json, paused: pausing });
      }
      await store.addEvent({ club_id: club.id, kind: pausing ? "paused" : "unpaused", data: { by: caller.wallet, simulated: !live }, tx_sig: txSig });
      return json({ paused: pausing, simulated: !live });
    }
    case "set_daily_cap": {
      if (!isAdmin) throw new HttpError(403, "Only the admin can change the daily auto-pay cap");
      const cap = int(body.capMinor, "capMinor", { min: 0, max: 1_000_000_000_000_000 });
      if (live) {
        if (!txSig || !(await txSucceeded(txSig))) throw new HttpError(409, "Transaction not confirmed");
        invalidateChainCache();
        const chain = await readClubChain(club, []);
        if (!chain || chain.club.dailyAutoCap !== cap) throw new HttpError(409, "The chain does not show the expected daily cap");
      } else {
        await store.updateClubPolicy(club.id, { ...club.policy_json, dailyAutoCapMinor: cap });
      }
      await store.addEvent({ club_id: club.id, kind: "daily_cap_set", data: { by: caller.wallet, cap_minor: cap, simulated: !live }, tx_sig: txSig });
      return json({ dailyAutoCapMinor: cap, simulated: !live });
    }
    case "deposit": {
      const amount = int(body.amountMinor, "amountMinor", { min: 1, max: 1_000_000_000_000_000 });
      const categoryIds = (club.policy_json.categories ?? []).map((c) => c.id);
      // the tag the client says it used (optional: no tag = the deposit is recorded as "Unattributed")
      let claimed: SponsorTag | null = null;
      if (body.sponsor !== undefined && body.sponsor !== null) {
        try {
          claimed = encodeSponsorMemo(body.sponsor, categoryIds).tag;
        } catch (e) {
          if (e instanceof SponsorTagError) throw new HttpError(400, e.message);
          throw e;
        }
      }
      if (live && (!txSig || !(await txSucceeded(txSig)))) throw new HttpError(409, "Deposit transaction not confirmed");

      let tag: SponsorTag | null = claimed;
      let memo: string | null = null;
      let from = caller.wallet;
      let recorded = amount;
      if (live) {
        // idempotent: a transaction is recorded once, so a retry (or a replay) can never double a sponsor's total
        const known = (await store.listEvents(club.id, 1000, ["deposit"])).find((e) => e.tx_sig === txSig);
        if (known) return json({ ok: true, simulated: false, duplicate: true, deposit: depositFromEvent(known) });
        if (recording.has(txSig!)) throw new HttpError(409, "This deposit is already being recorded.");
        recording.add(txSig!);
        try {
          const clubAddress = await clubAddressOf(club);
          const pid = programId();
          if (!clubAddress || !pid) throw new HttpError(409, "The club has no on-chain account to deposit into.");
          // what the CHAIN says: depositor, amount and the sponsor memo of that very transaction
          const chain = await verifyDepositTx({ sig: txSig!, clubAddress, programId: pid, knownCategoryIds: categoryIds });
          if (chain.amountMinor !== amount) throw new HttpError(409, `The transaction deposited ${chain.amountMinor} base units, not the ${amount} the request claims.`);
          if (claimed && !chain.tag) {
            throw new HttpError(409, `The request tags this deposit as "${claimed.name}", but the transaction has no sponsor memo, so it can only be recorded as ${UNATTRIBUTED_NAME}.`);
          }
          if (claimed && chain.tag && (sponsorSlug(claimed.name) !== sponsorSlug(chain.tag.name) || !sameEarmark(claimed.earmark, chain.tag.earmark))) {
            const where = chain.tag.earmark.length ? `earmarked to categories ${chain.tag.earmark.join(", ")}` : "for any category";
            throw new HttpError(409, `Sponsor tag mismatch: the on-chain memo says "${chain.tag.name}" (${where}), which differs from what the request claims ("${claimed.name}"). The chain wins, so nothing was recorded.`);
          }
          tag = chain.tag;
          memo = chain.memo;
          from = chain.depositor;
          recorded = chain.amountMinor;
          await store.addEvent({
            club_id: club.id,
            kind: "deposit",
            data: depositData(recorded, from, false, tag, memo),
            tx_sig: txSig,
          });
        } finally {
          recording.delete(txSig!);
        }
      } else {
        await store.addEvent({ club_id: club.id, kind: "deposit", data: depositData(recorded, from, true, tag, null), tx_sig: txSig });
      }
      invalidateChainCache();
      return json({ ok: true, simulated: !live, sponsor: tag?.name ?? UNATTRIBUTED_NAME, earmark: tag?.earmark ?? [], memo });
    }
    default:
      throw new HttpError(400, "action must be pause, unpause or deposit");
  }
});
