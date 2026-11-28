/**
 * Chain reconciler: the chain is the source of truth, and the database heals itself towards it.
 *
 * The database only learns about an on-chain decision when a client reports it (the web Approve button, the phone after
 * its MWA signature, the blink's /done callback). If that report never arrives, the app shows a stale state. This module
 * reads what the chain really holds for a club (every Claim account, the Club account, budgets, vault balance), compares
 * it with the database, and for each repairable drift finds the transactions that caused it (getSignaturesForAddress on
 * the claim account), identifies the Kitty instruction and its signer, and records it through the SAME code path the app
 * uses (applyDecision). Every repair is an event carrying the real transaction signature and data.source = "chain-sync".
 * Nothing is ever marked simulated. A second run changes nothing (idempotent).
 *
 * Drift kinds handled (repairable):
 *   approval_missing   an approve_claim transaction on chain has no "approved" event
 *   payout_missing     the transaction that paid the claim is not recorded (status / tx_pay / "paid" event)
 *   rejection_missing  a reject_claim transaction on chain has no "rejected" event
 *   status_drift       the claim's status differs from the chain (e.g. DB pending, chain Paid; or the DB was edited)
 * Reported, not repairable (needs a human or data the chain does not hold):
 *   orphan_on_chain    a Claim account of this club has no database row
 *   missing_on_chain   a database claim points at an account that does not exist
 *   unreadable         the transactions could not be found / parsed (e.g. pruned history) or the replay was refused
 *   vault_mismatch     vault balance != recorded deposits - recorded payouts
 */
import { getBase58Decoder, getBase58Encoder, getBase64Encoder, type Address } from "@solana/kit";
import {
  AGENT_ATTEST_DISCRIMINATOR,
  APPROVE_CLAIM_DISCRIMINATOR,
  REJECT_CLAIM_DISCRIMINATOR,
} from "@/generated/kitty/src/generated";
import { CLAIM_DISCRIMINATOR } from "@/generated/kitty/src/generated/accounts/claim";
import { decodeClaim, popcount, programAddress, type ClaimAccount } from "@/lib/kitty-program";
import type { ClaimRow, ClubRow, EventRow } from "@/lib/types";
import { applyDecision } from "./decision-flow";
import { chainLive, programId } from "./env";
import { invalidateChainCache, readClubChain, serverRpc } from "./solana";
import { getStore, type Store } from "./store";

// ───────────────────────────── report shape ─────────────────────────────

export type DriftKind = "approval_missing" | "payout_missing" | "rejection_missing" | "status_drift";
export type UnrepairableKind = "orphan_on_chain" | "missing_on_chain" | "unreadable" | "vault_mismatch";

export interface DriftItem {
  claimId: string | null;
  claimPda: string | null;
  kind: DriftKind;
  detail: string;
  /** the real transaction behind the drift (the one that was, or would be, recorded) */
  txSig: string | null;
  /** who signed that transaction */
  signer: string | null;
}

export interface UnrepairableItem {
  claimId: string | null;
  claimPda: string | null;
  kind: UnrepairableKind;
  detail: string;
}

export interface ReconcileReport {
  clubId: string;
  checkedAt: string;
  mode: "dry-run" | "repair";
  /** false: no chain to compare with (simulated club, or the chain is not configured) */
  live: boolean;
  note?: string;
  claimsChecked: number;
  /** nothing differed when the check ran (no drift, nothing unrepairable) */
  inSync: boolean;
  /** drift found by this run: in a dry run what a repair would do, in a repair run what it did or tried */
  drift: DriftItem[];
  /** the drift this run actually repaired (always empty for a dry run) */
  repaired: DriftItem[];
  unrepairable: UnrepairableItem[];
  vault: { chain: number; expected: number; diff: number } | null;
  /** on-chain budget spend next to what the database derives from paid claims (informational, never drift) */
  budgets: { categoryId: number; chainSpentMinor: number; recordedPaidMinor: number }[];
  /** a repair was asked for but one ran less than 10 s ago: this is that run's report (not a new one) */
  throttled?: boolean;
}

export interface ReconcileOpts {
  repair: boolean;
  /** leave decisions younger than this alone: their client may still be about to report them (auto-heal uses 30 s) */
  graceMs?: number;
}

// ───────────────────────────── shared state (survives hot reloads / per-route bundles) ─────────────────────────────

interface Shared {
  inflight: Map<string, Promise<ReconcileReport>>;
  lastRepair: Map<string, { at: number; report: ReconcileReport }>;
  lastDry: Map<string, { at: number; report: ReconcileReport }>;
  lastAuto: Map<string, number>;
}
const g = globalThis as unknown as { __kittyReconcile?: Shared };
const shared: Shared = (g.__kittyReconcile ??= { inflight: new Map(), lastRepair: new Map(), lastDry: new Map(), lastAuto: new Map() });

export const REPAIR_THROTTLE_MS = 10_000;
const DRY_CACHE_MS = 3_000;
const AUTO_EVERY_MS = 60_000;
export const AUTO_GRACE_MS = 30_000;
/** a claim account younger than this with no database row is probably the relayer mid-flight, not an orphan */
const ORPHAN_GRACE_SECS = 60;

// ───────────────────────────── chain reads ─────────────────────────────

const PENDING_DB = new Set<ClaimRow["status"]>(["agent_approved", "agent_flagged"]);

/** chain status -> the database status it should have (null: nothing to compare yet, the agent has not attested) */
function expectedStatus(s: ClaimAccount["status"]): ClaimRow["status"] | null {
  switch (s) {
    case "Paid":
      return "paid";
    case "Rejected":
      return "rejected";
    case "AgentApproved":
      return "agent_approved";
    case "AgentFlagged":
      return "agent_flagged";
    default:
      return null;
  }
}

async function readClubClaims(clubAddress: Address): Promise<Map<string, ClaimAccount>> {
  const rpc = serverRpc();
  const b58 = getBase58Decoder();
  const res = (await rpc
    .getProgramAccounts(programAddress(programId()!), {
      encoding: "base64",
      filters: [
        // the Claim discriminator (offset 0) and this club's pubkey (offset 8, right after it)
        { memcmp: { offset: 0n, bytes: b58.decode(CLAIM_DISCRIMINATOR), encoding: "base58" } },
        { memcmp: { offset: 8n, bytes: clubAddress, encoding: "base58" } },
      ],
    } as never)
    .send()) as unknown as { pubkey: string; account: { data: [string, string] } }[];
  const b64 = getBase64Encoder();
  const out = new Map<string, ClaimAccount>();
  for (const r of res) {
    try {
      out.set(r.pubkey, await decodeClaim(new Uint8Array(b64.encode(r.account.data[0]))));
    } catch {
      /* not a decodable Claim: ignore */
    }
  }
  return out;
}

type TxKind = "approve" | "reject" | "attest";
interface ClaimTx {
  sig: string;
  kind: TxKind;
  signer: string;
  blockTimeMs: number | null;
}

const startsWith = (data: Uint8Array, prefix: ArrayLike<number>) => prefix.length <= data.length && Array.from({ length: prefix.length }).every((_, i) => data[i] === prefix[i]);

interface ParsedIx {
  programId: string;
  accounts?: string[];
  data?: string;
}
interface ParsedTx {
  blockTime: bigint | number | null;
  meta: { err: unknown } | null;
  transaction: { message: { instructions: ParsedIx[] } };
}

/** The Kitty decision / attest transactions that touched a claim account, oldest first (failed transactions are skipped). */
async function claimTransactions(claimPda: string): Promise<ClaimTx[]> {
  const rpc = serverRpc();
  const pid = programId()!;
  const sigs = await rpc.getSignaturesForAddress(claimPda as Address, { limit: 100, commitment: "confirmed" }).send();
  const enc = getBase58Encoder();
  const out: ClaimTx[] = [];
  for (const s of [...sigs].reverse()) {
    if (s.err) continue;
    const tx = (await rpc.getTransaction(s.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }).send()) as unknown as ParsedTx | null;
    if (!tx || tx.meta?.err) continue;
    for (const ix of tx.transaction.message.instructions) {
      if (ix.programId !== pid || typeof ix.data !== "string" || !ix.accounts?.includes(claimPda)) continue;
      let data: Uint8Array;
      try {
        data = new Uint8Array(enc.encode(ix.data));
      } catch {
        continue;
      }
      const kind: TxKind | null = startsWith(data, APPROVE_CLAIM_DISCRIMINATOR) ? "approve" : startsWith(data, REJECT_CLAIM_DISCRIMINATOR) ? "reject" : startsWith(data, AGENT_ATTEST_DISCRIMINATOR) ? "attest" : null;
      const signer = ix.accounts[0];
      if (kind && signer) {
        const bt = tx.blockTime === null || tx.blockTime === undefined ? (s.blockTime === null ? null : Number(s.blockTime)) : Number(tx.blockTime);
        out.push({ sig: s.signature, kind, signer, blockTimeMs: bt === null ? null : bt * 1000 });
      }
    }
  }
  return out;
}

// ───────────────────────────── the reconciler ─────────────────────────────

interface Ctx {
  store: Store;
  club: ClubRow;
  opts: ReconcileOpts;
  drift: DriftItem[];
  repaired: DriftItem[];
  unrepairable: UnrepairableItem[];
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** One claim: compare with its chain account and (when they differ) find, replay or fix. */
async function reconcileClaim(ctx: Ctx, row: ClaimRow, acct: ClaimAccount, approverEpoch: number, events: EventRow[]): Promise<void> {
  const { store, club, opts } = ctx;
  const want = expectedStatus(acct.status);
  if (!want) return; // Submitted: the agent has not attested yet, nothing to compare
  const mine = events.filter((e) => e.claim_id === row.id);
  const recordedSigs = new Set(mine.map((e) => e.tx_sig).filter((s): s is string => Boolean(s)));
  const recordedApprovers = new Set(mine.filter((e) => e.kind === "approved" && typeof e.data.approver === "string").map((e) => String(e.data.approver)));
  const chainApprovals = acct.approvalEpoch === approverEpoch ? popcount(acct.approvals) : 0;

  const statusDrift = row.status !== want;
  const approvalsBehind = recordedApprovers.size < chainApprovals;
  const payoutUnrecorded = want === "paid" && !row.tx_pay;
  if (!statusDrift && !approvalsBehind && !payoutUnrecorded) return;

  const item = (kind: DriftKind, detail: string, tx: ClaimTx | null | undefined): DriftItem => ({ claimId: row.id, claimPda: row.claim_pda, kind, detail, txSig: tx?.sig ?? null, signer: tx?.signer ?? null });
  const note = (d: DriftItem): void => void ctx.drift.push(d);
  const done = (d: DriftItem): void => void ctx.repaired.push(d);
  const cantRead = (detail: string): void => void ctx.unrepairable.push({ claimId: row.id, claimPda: row.claim_pda, kind: "unreadable", detail });

  let txs: ClaimTx[];
  try {
    txs = await claimTransactions(row.claim_pda!);
  } catch (e) {
    return cantRead(`could not read the claim's transactions (${errMsg(e)})`);
  }
  const grace = opts.graceMs ?? 0;
  const old = (t: ClaimTx) => grace <= 0 || t.blockTimeMs === null || Date.now() - t.blockTimeMs >= grace;
  const decisions = txs.filter((t) => t.kind === "approve" || t.kind === "reject");
  const lastApprove = [...decisions].reverse().find((t) => t.kind === "approve");
  const rejectTx = decisions.find((t) => t.kind === "reject");
  const payoutTx = want === "paid" ? (lastApprove ?? [...txs].reverse().find((t) => t.kind === "attest")) : undefined;

  // 1. decisions the chain holds and the database never heard of: replay them, in order, through applyDecision
  let current = row;
  let settled = false; // a replay (real, or planned in a dry run) settles the claim: nothing left for step 2
  const approvers = new Set(recordedApprovers);
  for (const t of decisions) {
    if (t.kind === "approve") approvers.add(t.signer);
    if (recordedSigs.has(t.sig)) continue;
    if (!old(t)) continue; // its client may still be reporting it
    if (t.kind === "reject" && acct.status !== "Rejected") continue;
    // the row is not pending any more (settled differently or edited): step 2 fixes it from the chain
    if (!PENDING_DB.has(current.status)) continue;
    const isPayout = t.kind === "approve" && want === "paid" && t === lastApprove;
    const d = item(
      t.kind === "reject" ? "rejection_missing" : "approval_missing",
      t.kind === "reject" ? "rejected on chain, not recorded" : `approved on chain (approval ${approvers.size}${isPayout ? ", released the payout" : ""}), not recorded`,
      t,
    );
    const p = isPayout ? item("payout_missing", "claim paid on chain, not recorded", t) : null;
    note(d);
    if (p) note(p);
    if (!opts.repair) {
      settled ||= isPayout || t.kind === "reject";
      continue;
    }
    try {
      current = await applyDecision(store, club, current, t.signer, t.kind === "reject" ? "reject" : "approve", t.sig, { approvals: approvers.size, paid: isPayout });
      done(d);
      if (p) done(p);
    } catch (e) {
      ctx.unrepairable.push({ claimId: row.id, claimPda: row.claim_pda, kind: "unreadable", detail: `replaying ${t.kind} ${t.sig.slice(0, 8)}… was refused: ${errMsg(e)}` });
    }
  }

  // 2. what is still different (status, or the payout transaction not recorded): fix from the chain, with an event
  if (opts.repair) current = (await store.getClaim(row.id)) ?? current;
  const stillWrong = opts.repair ? current.status !== want : statusDrift && !settled;
  const payoutStillUnrecorded = want === "paid" && !current.tx_pay && !settled;
  if (!stillWrong && !payoutStillUnrecorded) return;

  const proof = want === "paid" ? payoutTx : want === "rejected" ? rejectTx : undefined;
  if (want === "paid" && !payoutTx) return cantRead("the claim is Paid on chain but the payout transaction could not be found");
  if (want === "rejected" && !rejectTx) return cantRead("the claim is Rejected on chain but the rejecting transaction could not be found");
  if (proof && !old(proof)) return;
  const d = item(want === "paid" && !stillWrong ? "payout_missing" : "status_drift", `database says ${current.status}${current.status === "paid" && !current.tx_pay ? " (no payout tx)" : ""}, chain says ${acct.status}`, proof);
  note(d);
  if (!opts.repair) return;
  try {
    const patch: Partial<ClaimRow> = { status: want };
    if (want === "paid") patch.tx_pay = payoutTx!.sig;
    else if (current.tx_pay) patch.tx_pay = null;
    await store.updateClaim(row.id, patch);
    const hasPaidEvent = mine.some((e) => e.kind === "paid" && e.tx_sig === proof?.sig);
    const hasRejectedEvent = mine.some((e) => e.kind === "rejected" && e.tx_sig === proof?.sig);
    const base = { source: "chain-sync", from: current.status, to: want, signer: proof?.signer ?? null };
    if (want === "paid" && !hasPaidEvent) {
      await store.addEvent({ club_id: club.id, claim_id: row.id, kind: "paid", data: { amount_minor: row.amount_minor, via: lastApprove ? "approvals" : "auto", ...base }, tx_sig: proof!.sig });
    } else if (want === "rejected" && !hasRejectedEvent && proof) {
      await store.addEvent({ club_id: club.id, claim_id: row.id, kind: "rejected", data: { by: proof.signer, ...base }, tx_sig: proof.sig });
    } else {
      await store.addEvent({ club_id: club.id, claim_id: row.id, kind: "reconciled", data: { field: "status", ...base }, tx_sig: proof?.sig ?? null });
    }
    done(d);
  } catch (e) {
    ctx.unrepairable.push({ claimId: row.id, claimPda: row.claim_pda, kind: "unreadable", detail: `status fix failed: ${errMsg(e)}` });
  }
}

async function run(clubId: string, opts: ReconcileOpts): Promise<ReconcileReport> {
  const store = getStore();
  const club = await store.getClub(clubId);
  const base: ReconcileReport = {
    clubId,
    checkedAt: new Date().toISOString(),
    mode: opts.repair ? "repair" : "dry-run",
    live: false,
    claimsChecked: 0,
    inSync: true,
    drift: [],
    repaired: [],
    unrepairable: [],
    vault: null,
    budgets: [],
  };
  if (!club) throw new Error("Club not found");
  if (!chainLive() || !programId() || (!club.pda && club.onchain_id === null)) {
    return { ...base, note: "This club has no on-chain account to compare with (simulated)." };
  }

  invalidateChainCache();
  const chain = await readClubChain(club, (club.policy_json.categories ?? []).map((c) => c.id));
  if (!chain) return { ...base, live: true, inSync: false, unrepairable: [{ claimId: null, claimPda: null, kind: "unreadable", detail: "The club account could not be read from the chain." }] };

  const [claims, chainClaims, events] = await Promise.all([store.listClaims(club.id), readClubClaims(chain.clubAddress), store.listEvents(club.id, 1000)]);
  const ctx: Ctx = { store, club, opts, drift: [], repaired: [], unrepairable: [] };

  const byPda = new Map(claims.filter((c) => c.claim_pda).map((c) => [c.claim_pda!, c]));
  let checked = 0;
  for (const [pda, acct] of chainClaims) {
    const row = byPda.get(pda);
    if (!row) {
      if (Date.now() / 1000 - acct.createdAt >= ORPHAN_GRACE_SECS) {
        ctx.unrepairable.push({ claimId: null, claimPda: pda, kind: "orphan_on_chain", detail: `claim #${acct.claimId} (${acct.status}, ${acct.amount} base units) exists on chain with no database row` });
      }
      continue;
    }
    checked++;
    await reconcileClaim(ctx, row, acct, chain.club.approverEpoch, events);
  }
  for (const row of claims) {
    if (row.claim_pda && !chainClaims.has(row.claim_pda)) {
      ctx.unrepairable.push({ claimId: row.id, claimPda: row.claim_pda, kind: "missing_on_chain", detail: "the database points at a claim account that does not exist on chain" });
    }
  }

  // vault: recorded deposits - recorded payouts vs the balance the chain holds. A claim whose payout is drift that a repair
  // would fix (dry run) counts as the chain says, so the same root cause is not reported twice.
  const fresh = opts.repair && ctx.repaired.length ? await store.listClaims(club.id) : claims;
  const deposits = await store.listEvents(club.id, 1000, ["deposit"]);
  const deposited = deposits.reduce((a, e) => a + (typeof e.data.amount_minor === "number" ? e.data.amount_minor : 0), 0);
  const planned = new Set(opts.repair ? [] : ctx.drift.map((d) => d.claimId));
  const isPaid = (c: ClaimRow) => (planned.has(c.id) && c.claim_pda && chainClaims.has(c.claim_pda) ? chainClaims.get(c.claim_pda)!.status === "Paid" : c.status === "paid");
  const paid = fresh.filter(isPaid).reduce((a, c) => a + c.amount_minor, 0);
  const vault = { chain: chain.vaultAmount, expected: deposited - paid, diff: chain.vaultAmount - (deposited - paid) };
  if (vault.diff !== 0) {
    ctx.unrepairable.push({ claimId: null, claimPda: null, kind: "vault_mismatch", detail: `vault holds ${vault.chain} but recorded deposits (${deposited}) minus recorded payouts (${paid}) = ${vault.expected} (difference ${vault.diff})` });
  }

  const budgets = [...chain.budgets.values()].map((b) => ({
    categoryId: b.categoryId,
    chainSpentMinor: b.spent,
    recordedPaidMinor: fresh.filter((c) => c.status === "paid" && c.category_id === b.categoryId).reduce((a, c) => a + c.amount_minor, 0),
  }));

  if (opts.repair && ctx.repaired.length) invalidateChainCache();
  return {
    ...base,
    live: true,
    claimsChecked: checked,
    inSync: ctx.drift.length === 0 && ctx.unrepairable.length === 0,
    drift: ctx.drift,
    repaired: ctx.repaired,
    unrepairable: ctx.unrepairable,
    vault,
    budgets,
  };
}

/**
 * Compare a club with the chain; with `repair`, fix the drift. Concurrent calls for the same club share one run;
 * a repair within 10 s of the previous one returns that run's report (`throttled: true`) instead of hitting the RPC again.
 */
export function reconcileClub(clubId: string, opts: ReconcileOpts): Promise<ReconcileReport> {
  const key = `${clubId}:${opts.repair ? "repair" : "dry"}`;
  const now = Date.now();
  if (opts.repair) {
    const last = shared.lastRepair.get(clubId);
    if (last && now - last.at < REPAIR_THROTTLE_MS && !shared.inflight.has(key)) return Promise.resolve({ ...last.report, throttled: true });
  } else {
    const last = shared.lastDry.get(clubId);
    if (last && now - last.at < DRY_CACHE_MS && !shared.inflight.has(key)) return Promise.resolve(last.report);
  }
  const running = shared.inflight.get(key);
  if (running) return running;
  const p = run(clubId, opts)
    .then((report) => {
      if (opts.repair) {
        shared.lastRepair.set(clubId, { at: Date.now(), report });
        shared.lastDry.delete(clubId);
      } else shared.lastDry.set(clubId, { at: Date.now(), report });
      return report;
    })
    .finally(() => shared.inflight.delete(key));
  shared.inflight.set(key, p);
  return p;
}

/**
 * Light auto-heal, called when a club's dashboard data is loaded: start a background repair when the last one for this club
 * is older than 60 s. Non-blocking, never throws, at most one in flight per club. Decisions younger than 30 s are left to
 * the client that signed them (it is probably about to report them).
 */
export function autoHeal(club: Pick<ClubRow, "id" | "pda" | "onchain_id">): void {
  try {
    if (!chainLive() || (!club.pda && club.onchain_id === null)) return;
    const now = Date.now();
    if (shared.inflight.has(`${club.id}:repair`)) return;
    if (now - (shared.lastAuto.get(club.id) ?? 0) < AUTO_EVERY_MS) return;
    shared.lastAuto.set(club.id, now);
    reconcileClub(club.id, { repair: true, graceMs: AUTO_GRACE_MS }).catch((e) => console.warn("[auto-heal]", errMsg(e)));
  } catch {
    /* never fail the request */
  }
}
