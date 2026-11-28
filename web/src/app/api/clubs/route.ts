import { address, isAddress } from "@solana/kit";
import { fetchMaybeClub, findClubPda } from "@/lib/kitty-program";
import { UNATTRIBUTED_NAME, UNATTRIBUTED_SLUG } from "@/lib/sponsors";
import { authenticate } from "@/server/auth";
import { chainLive, programId } from "@/server/env";
import { HttpError, int, json, readJson, route, str } from "@/server/http";
import { validatePolicy } from "@/server/policy";
import { serverRpc } from "@/server/solana";
import { getStore } from "@/server/store";

export const runtime = "nodejs";
export const maxDuration = 60;

interface Body {
  name?: string;
  adminWallet?: string;
  agentWallet?: string;
  mint?: string;
  onchainId?: number;
  policyText?: string;
  policy?: unknown;
  txs?: { init?: string; budgets?: string[]; deposit?: string };
  depositMinor?: number;
}

/**
 * Record a club AFTER the admin's browser wallet signed init_club / set_budget (and optionally deposit).
 * In live mode the Club account is read back from the chain and must match; otherwise the club is stored as simulated.
 */
export const POST = route(async (req: Request) => {
  const { raw, body } = await readJson<Body>(req);
  const caller = await authenticate(req, raw);
  if (!caller) throw new HttpError(401, "Connect your wallet and sign in first");
  const adminWallet = str(body.adminWallet, "adminWallet");
  if (!isAddress(adminWallet) || adminWallet !== caller.wallet) throw new HttpError(403, "adminWallet must be the signed-in wallet");

  const name = str(body.name, "name", { max: 64 }).trim();
  if (new TextEncoder().encode(name).length > 32) throw new HttpError(400, "Club name can be at most 32 characters");
  const policy = validatePolicy(body.policy);

  let pda: string | null = null;
  let onchainId: number | null = null;
  const live = chainLive();
  if (body.onchainId !== undefined && body.onchainId !== null) {
    onchainId = int(body.onchainId, "onchainId", { min: 0, max: Number.MAX_SAFE_INTEGER });
    if (programId()) {
      pda = await findClubPda(onchainId);
      if (live) {
        const acct = await fetchMaybeClub(serverRpc(), address(pda));
        if (!acct) throw new HttpError(400, "The club account was not found on-chain. Did the init_club transaction fail?");
        if (acct.admin !== adminWallet) throw new HttpError(403, "On-chain club admin does not match the signed-in wallet");
        if (acct.name !== name) throw new HttpError(400, "On-chain club name does not match");
      }
    }
  }

  const store = getStore();
  const club = await store.createClub({
    onchain_id: onchainId,
    pda,
    name,
    mint: body.mint && isAddress(body.mint) ? body.mint : null,
    admin_wallet: adminWallet,
    agent_wallet: body.agentWallet && isAddress(body.agentWallet) ? body.agentWallet : null,
    policy_text: body.policyText ? String(body.policyText).slice(0, 4000) : null,
    policy_json: policy,
  });

  const sim = !live || !onchainId;
  await store.addEvent({ club_id: club.id, kind: "club_created", data: { name, simulated: sim }, tx_sig: body.txs?.init ?? null });
  for (const [i, c] of policy.categories.entries()) {
    await store.addEvent({
      club_id: club.id,
      kind: "budget_set",
      data: { category_id: c.id, name: c.name, cap_minor: c.capMinor, period_secs: c.periodSecs, simulated: sim },
      tx_sig: body.txs?.budgets?.[i] ?? null,
    });
  }
  const dep = body.depositMinor ? int(body.depositMinor, "depositMinor", { min: 1 }) : 0;
  if (dep > 0) {
    // the setup deposit carries no sponsor tag: it is recorded as "Unattributed" (sponsors tag later deposits from the dashboard)
    await store.addEvent({
      club_id: club.id,
      kind: "deposit",
      data: { amount_minor: dep, from: adminWallet, simulated: sim, sponsor: UNATTRIBUTED_NAME, sponsor_slug: UNATTRIBUTED_SLUG, earmark: [], memo: null },
      tx_sig: body.txs?.deposit ?? null,
    });
  }
  return json({ club: { id: club.id, name: club.name, invite_code: club.invite_code, simulated: sim } }, { status: 201 });
});
