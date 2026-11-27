import { authenticate } from "@/server/auth";
import { chainLive } from "@/server/env";
import { HttpError, int, json, readJson, route, str } from "@/server/http";
import { invalidateChainCache, readClubChain, txSucceeded } from "@/server/solana";
import { getStore } from "@/server/store";

export const runtime = "nodejs";
export const maxDuration = 60;

interface Body {
  action?: string;
  txSig?: string;
  amountMinor?: number;
}

/**
 * Record club-level actions the browser wallet already performed on-chain (pause / unpause / deposit).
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
    case "deposit": {
      const amount = int(body.amountMinor, "amountMinor", { min: 1, max: 1_000_000_000_000_000 });
      if (live && (!txSig || !(await txSucceeded(txSig)))) throw new HttpError(409, "Deposit transaction not confirmed");
      await store.addEvent({ club_id: club.id, kind: "deposit", data: { amount_minor: amount, from: caller.wallet, simulated: !live }, tx_sig: txSig });
      return json({ ok: true, simulated: !live });
    }
    default:
      throw new HttpError(400, "action must be pause, unpause or deposit");
  }
});
