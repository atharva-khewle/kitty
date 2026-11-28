import { checkPeriod, parseCloseMemo, periodsOverlap } from "@/lib/ledger-close";
import { authenticate } from "@/server/auth";
import { readCloseTransaction } from "@/server/close-verify";
import { chainLive } from "@/server/env";
import { HttpError, json, readJson, route, str } from "@/server/http";
import { closeEventData, closeSummary, computePeriod, listCloses } from "@/server/ledger-period";
import { invalidateChainCache } from "@/server/solana";
import { getStore } from "@/server/store";

export const runtime = "nodejs";
export const maxDuration = 60;

/** close transactions being recorded right now, so a double click cannot record one twice */
const recording = new Set<string>();

function period(from: unknown, to: unknown) {
  const err = checkPeriod(from, to);
  if (err) throw new HttpError(400, err);
  return { from: from as string, to: to as string };
}

/**
 * Preview of closing a period: counts, totals and the Merkle root the memo must carry, plus what is still open.
 * Public data only (it is what the proof page shows), so no sign-in is needed.
 */
export const GET = route(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const store = getStore();
  const club = await store.getClub(id);
  if (!club) throw new HttpError(404, "Club not found");
  const u = new URL(req.url);
  const { from, to } = period(u.searchParams.get("from"), u.searchParams.get("to"));
  const [ledger, closes] = await Promise.all([computePeriod(store, club, from, to), listCloses(store, club.id)]);
  const overlapping = closes
    .filter((c) => periodsOverlap(c, { from, to }))
    .map((c) => ({ id: c.id, from: c.from, to: c.to, root: c.root, identical: c.from === from && c.to === to && c.root === ledger.root }));
  return json({
    club: { id: club.id, pda: club.pda, admin: club.admin_wallet },
    from,
    to,
    root: ledger.root,
    claims: ledger.claims,
    deposits: ledger.deposits,
    paid: ledger.paid,
    deposited: ledger.deposited,
    openAtClose: ledger.openAtClose,
    overlapping,
  });
});

interface Body {
  txSig?: string;
  from?: string;
  to?: string;
}

/**
 * Record a period close the admin's wallet already anchored on chain. The server re-reads the confirmed transaction,
 * checks the admin signed it, parses the memo, RECOMPUTES the root from the database and rejects any difference.
 * Idempotent per transaction; an overlapping close of the same club is refused unless it is the identical close.
 */
export const POST = route(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const { raw, body } = await readJson<Body>(req);
  const caller = await authenticate(req, raw);
  if (!caller) throw new HttpError(401, "Sign in with your wallet first");
  const store = getStore();
  const club = await store.getClub(id);
  if (!club) throw new HttpError(404, "Club not found");
  if (caller.wallet !== club.admin_wallet) throw new HttpError(403, "Only the club admin can close a period");
  if (!chainLive() || club.onchain_id === null || !club.pda) throw new HttpError(409, "Closing a period anchors its root on chain, so it needs a live on-chain club.");
  const txSig = str(body.txSig, "txSig", { max: 120 });
  const { from, to } = period(body.from, body.to);

  const existing = await listCloses(store, club.id);
  const same = existing.find((c) => c.txSig === txSig);
  if (same) return json({ ok: true, duplicate: true, close: closeSummary(same) });
  if (recording.has(txSig)) throw new HttpError(409, "This close is already being recorded.");
  recording.add(txSig);
  try {
    // 1. what the chain says
    const tx = await readCloseTransaction(txSig);
    if (tx.failed) throw new HttpError(409, "The close transaction failed on-chain.");
    if (tx.closeMemos.length !== 1) throw new HttpError(409, tx.closeMemos.length === 0 ? "That transaction has no close memo." : "That transaction carries more than one close memo.");
    if (!tx.signers.includes(club.admin_wallet)) throw new HttpError(409, "The close transaction was not signed by the club admin.");
    const parsed = parseCloseMemo(tx.closeMemos[0]);
    if (parsed.kind !== "ok") throw new HttpError(409, parsed.kind === "invalid" ? parsed.error : "That transaction has no close memo.");
    const memo = parsed.memo;
    if (memo.club !== club.pda) throw new HttpError(409, "The close memo is for a different club.");
    if (memo.from !== from || memo.to !== to) throw new HttpError(409, `The close memo covers ${memo.from} to ${memo.to}, not ${from} to ${to}.`);

    // 2. what the database says: recompute, never trust the memo or the client
    const ledger = await computePeriod(store, club, from, to);
    const diffs: string[] = [];
    if (memo.root !== ledger.root) diffs.push(`root (memo ${memo.root.slice(0, 12)}..., database ${ledger.root.slice(0, 12)}...)`);
    if (memo.claims !== ledger.claims) diffs.push(`claims (memo ${memo.claims}, database ${ledger.claims})`);
    if (memo.deposits !== ledger.deposits) diffs.push(`deposits (memo ${memo.deposits}, database ${ledger.deposits})`);
    if (memo.paid !== ledger.paid) diffs.push(`paid (memo ${memo.paid}, database ${ledger.paid})`);
    if (memo.deposited !== ledger.deposited) diffs.push(`deposited (memo ${memo.deposited}, database ${ledger.deposited})`);
    if (diffs.length) {
      throw new HttpError(409, `The memo does not match the ledger as the database has it now: ${diffs.join("; ")}. Nothing was recorded. Preview the period again and sign a fresh close.`);
    }

    // 3. no overlapping closes (the identical close is returned, not recorded twice)
    for (const c of existing) {
      if (!periodsOverlap(c, { from, to })) continue;
      if (c.from === from && c.to === to && c.root === ledger.root) return json({ ok: true, duplicate: true, close: closeSummary(c) });
      throw new HttpError(409, `This period overlaps the period already closed for ${c.from} to ${c.to}. Closed periods cannot overlap.`);
    }

    const ev = await store.addEvent({ club_id: club.id, kind: "period_closed", data: closeEventData({ club, by: caller.wallet, ledger, memo: tx.closeMemos[0] }), tx_sig: txSig });
    invalidateChainCache();
    const rec = (await listCloses(store, club.id)).find((c) => c.id === ev.id);
    return json({ ok: true, duplicate: false, close: rec ? closeSummary(rec) : { id: ev.id } });
  } finally {
    recording.delete(txSig);
  }
});
