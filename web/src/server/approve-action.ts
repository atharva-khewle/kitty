/**
 * Approve / reject a pending claim from ANY Solana wallet, as a Solana Action ("blink").
 *
 *   GET  /api/actions/approve/[claimId]            -> ActionGetResponse (what a wallet / unfurler renders)
 *   POST /api/actions/approve/[claimId]            -> { account } in, an UNSIGNED transaction out (fee payer = account)
 *   POST /api/actions/approve/[claimId]/done       -> { account, signature } in; verify the confirmed tx, then record
 *                                                     the decision through applyDecision (the same code path as
 *                                                     POST /api/claims/[id]/decision), and answer "completed"
 *
 * The chain is the authority. Before a transaction is handed out we check the same rules the program enforces (pending,
 * approver, not the claimant, not already approved, club not paused) so a wallet gets a readable 4xx instead of a
 * failed transaction, and we simulate it once as a last guard. The transaction carries exactly one Kitty instruction
 * (approve_claim, or reject_claim with reason code 1) and nothing else, so what the wallet shows is what is signed.
 *
 * The GET is public: the claim id (a random uuid) is the capability. It shows vendor, the member's display name, the
 * agent verdict and the approval count, never the receipt file, the note or e-mail.
 */
import {
  address,
  appendTransactionMessageInstruction,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  getBase58Encoder,
  getBase64EncodedWireTransaction,
  isAddress,
  isSignature,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Signature,
} from "@solana/kit";
import { APPROVE_CLAIM_DISCRIMINATOR, REJECT_CLAIM_DISCRIMINATOR } from "@/generated/kitty/src/generated";
import { kittyErrorMessage } from "@/lib/kitty-errors";
import {
  fetchMaybeClaim,
  fetchMaybeClub,
  getApproveClaimInstructionAsync,
  getRejectClaimInstructionAsync,
  popcount,
  type ClaimAccount,
  type ClubAccount,
} from "@/lib/kitty-program";
import type { ClaimRow, ClubRow } from "@/lib/types";
import { formatUsdc } from "@/lib/usdc";
import { originOf } from "./actions";
import { applyDecision } from "./decision-flow";
import { chainLive, programId } from "./env";
import { HttpError, json, readJson } from "./http";
import { clubAddressOf, serverRpc } from "./solana";
import { getStore } from "./store";

type Decision = "approve" | "reject";

/** reason_code recorded on chain by a rejection made through a blink (the dashboard uses 0) */
const BLINK_REJECT_REASON = 1;
const PENDING_DB = new Set<ClaimRow["status"]>(["agent_approved", "agent_flagged"]);
const PENDING_CHAIN = new Set<ClaimAccount["status"]>(["Submitted", "AgentApproved", "AgentFlagged"]);

// ───────────────────────────── context ─────────────────────────────

interface ChainView {
  clubAddress: Address;
  claimAddress: Address;
  club: ClubAccount;
  claim: ClaimAccount;
}

interface Ctx {
  claim: ClaimRow;
  club: ClubRow;
  /** null when the chain is not live, the claim has no account, or the RPC could not be read */
  chain: ChainView | null;
}

/** Fresh read (no cache: the point of a blink is to act on what the chain says right now). */
async function loadCtx(claimId: string): Promise<Ctx> {
  const store = getStore();
  const claim = await store.getClaim(claimId);
  if (!claim) throw new HttpError(404, "Claim not found.");
  const club = await store.getClub(claim.club_id);
  if (!club) throw new HttpError(404, "Club not found.");
  let chain: ChainView | null = null;
  if (chainLive() && claim.claim_pda) {
    try {
      const rpc = serverRpc();
      const clubAddress = await clubAddressOf(club);
      const claimAddress = address(claim.claim_pda);
      if (clubAddress) {
        const [c, cl] = await Promise.all([fetchMaybeClub(rpc, clubAddress), fetchMaybeClaim(rpc, claimAddress)]);
        if (c && cl && cl.club === clubAddress) chain = { clubAddress, claimAddress, club: c, claim: cl };
      }
    } catch {
      chain = null;
    }
  }
  return { claim, club, chain };
}

/** approvals that count: the bitmap is void once the approver set changed (approval_epoch != approver_epoch) */
function validApprovals(chain: ChainView): number {
  return chain.claim.approvalEpoch === chain.club.approverEpoch ? chain.claim.approvals : 0;
}

function isPaused(ctx: Ctx): boolean {
  return ctx.chain ? ctx.chain.club.paused : Boolean(ctx.club.policy_json.paused);
}

/** Why this claim cannot be approved right now, or null when it can. Chain wins over the mirror when both are known. */
function blockedReason(ctx: Ctx): string | null {
  const { claim, chain } = ctx;
  if (chain && !PENDING_CHAIN.has(chain.claim.status)) {
    return chain.claim.status === "Paid" ? "This claim is already paid." : chain.claim.status === "Rejected" ? "This claim was rejected." : "This claim can't be decided any more.";
  }
  if (!PENDING_DB.has(claim.status)) {
    switch (claim.status) {
      case "paid":
        return "This claim is already paid.";
      case "rejected":
        return "This claim was rejected.";
      case "failed":
        return "This claim failed and was never filed on-chain. Nothing to approve.";
      default:
        return "The agent is still checking this claim. Try again in a moment.";
    }
  }
  if (!chainLive() || !claim.claim_pda) return "This club runs in simulated mode: claims have no on-chain account to approve. Use the dashboard.";
  if (!chain) return "Could not read the claim from the chain right now. Try again in a moment.";
  if (isPaused(ctx)) return "This club is paused. Claims can't be approved or rejected until it is resumed.";
  return null;
}

// ───────────────────────────── text ─────────────────────────────

const clean = (s: string, max: number) => s.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const short = (w: string) => `${w.slice(0, 4)}…${w.slice(-4)}`;

function vendorOf(claim: ClaimRow): string | null {
  const v = (claim.extracted?.vendor as string | undefined) ?? claim.verdict?.extracted?.vendor ?? null;
  return v ? clean(v, 60) : null;
}

function categoryName(ctx: Ctx): string {
  return clean((ctx.club.policy_json.categories ?? []).find((c) => c.id === ctx.claim.category_id)?.name ?? `Category ${ctx.claim.category_id}`, 40);
}

async function memberName(ctx: Ctx): Promise<string> {
  const m = await getStore().getMember(ctx.club.id, ctx.claim.member_wallet);
  return m?.display_name ? clean(m.display_name, 60) : short(ctx.claim.member_wallet);
}

function thresholdOf(ctx: Ctx): number {
  return ctx.chain ? ctx.chain.club.threshold : ctx.club.policy_json.threshold;
}

function headline(ctx: Ctx): string {
  return `${formatUsdc(ctx.claim.amount_minor)} USDC — ${vendorOf(ctx.claim) ?? categoryName(ctx)}`;
}

function verdictLine(claim: ClaimRow): string {
  if (!claim.decision) return "AI decision: none recorded.";
  const risk = claim.risk_score === null ? "" : ` (risk ${claim.risk_score}/100)`;
  const why = (claim.verdict?.reasons ?? [])
    .filter((r) => r.severity !== "info")
    .slice(0, 2)
    .map((r) => clean(r.code, 40))
    .join(", ");
  return `AI decision: ${claim.decision}${risk}${why ? `: ${why}` : ""}.`;
}

// ───────────────────────────── GET ─────────────────────────────

export async function getApproveAction(req: Request, claimId: string): Promise<Response> {
  const origin = originOf(req);
  const ctx = await loadCtx(claimId);
  const blocked = blockedReason(ctx);
  const approvals = ctx.chain ? popcount(validApprovals(ctx.chain)) : 0;
  const threshold = thresholdOf(ctx);
  const name = await memberName(ctx);

  const description = [
    `Vendor: ${vendorOf(ctx.claim) ?? "unknown"}. Category: ${categoryName(ctx)}. Filed by ${name}.`,
    verdictLine(ctx.claim),
    `Approvals: ${approvals} of ${threshold}.`,
    `Verify the receipt hash and the agent's verdict on the proof page before you sign: ${origin}/c/${ctx.club.id}/proof`,
  ].join(" ");

  const base = {
    type: "action" as const,
    icon: `${origin}/kitty-icon.png`,
    title: `${blocked ? "" : "Approve "}${headline(ctx)}`,
    description,
    label: blocked ? "Not available" : "Approve",
  };
  if (blocked) return json({ ...base, disabled: true, error: { message: blocked } });

  const href = `/api/actions/approve/${ctx.claim.id}`;
  return json({
    ...base,
    links: {
      actions: [
        { type: "transaction", label: "Approve and pay", href },
        { type: "transaction", label: "Reject", href: `${href}?decision=reject` },
      ],
    },
  });
}

// ───────────────────────────── POST: build the unsigned transaction ─────────────────────────────

function parseAccount(v: unknown): Address {
  if (typeof v !== "string" || !v) throw new HttpError(400, "`account` is required: the base58 address of the wallet that will sign.");
  if (!isAddress(v)) throw new HttpError(400, "`account` is not a valid Solana address.");
  return v;
}

/** Turn a failed simulation into a sentence. Kitty custom errors map to their program messages. */
function explainSimulation(err: unknown, logs: readonly string[] | null): string {
  const text = JSON.stringify(err, (_k, v) => (typeof v === "bigint" ? v.toString() : v)) ?? String(err);
  const custom = /"Custom":"?(\d+)/.exec(text); // bigints are stringified above, so the code may be quoted
  if (custom) {
    const m = kittyErrorMessage(Number(custom[1]));
    if (m) return m;
  }
  if (/AccountNotFound/.test(text)) return "This wallet has no SOL on this cluster. Add a little SOL for the network fee, then try again.";
  if (/InsufficientFunds/.test(text)) return "This wallet does not have enough SOL for the network fee (and the payee's token account, if it has to be created).";
  const logHit = logs?.find((l) => /Error Message:/i.test(l));
  if (logHit) return clean(logHit.replace(/.*Error Message:\s*/i, ""), 200);
  return `The transaction would fail on-chain (${clean(text, 120)}).`;
}

export async function postApproveAction(req: Request, claimId: string): Promise<Response> {
  const q = new URL(req.url).searchParams.get("decision");
  if (q !== null && q !== "approve" && q !== "reject") throw new HttpError(400, "`decision` must be approve or reject.");
  const decision: Decision = q === "reject" ? "reject" : "approve";

  const { body } = await readJson<{ account?: unknown }>(req);
  const account = parseAccount(body.account);

  const ctx = await loadCtx(claimId);
  const blocked = blockedReason(ctx);
  if (blocked) throw new HttpError(409, blocked);
  const chain = ctx.chain!; // blockedReason() returned null, so the chain was read

  const approvers = chain.club.approvers;
  const index = approvers.indexOf(account);
  if (decision === "approve") {
    if (index < 0) throw new HttpError(403, "This wallet is not one of the club's approvers, so it can't approve claims.");
    if (account === chain.claim.member || account === chain.claim.payee) throw new HttpError(403, "You can't approve your own claim. Another approver has to.");
    if ((validApprovals(chain) >> index) & 1) throw new HttpError(409, "You already approved this claim.");
  } else if (index < 0 && account !== chain.club.admin) {
    throw new HttpError(403, "Only the club's approvers or its admin can reject a claim.");
  }

  const noop = createNoopSigner(account); // the wallet signs later: we only need the address in the instruction
  const pid = programId() ?? undefined;
  const instruction =
    decision === "approve"
      ? await getApproveClaimInstructionAsync({
          approver: noop,
          club: chain.clubAddress,
          claim: chain.claimAddress,
          categoryId: chain.claim.categoryId,
          mint: chain.club.mint,
          payee: chain.claim.payee,
          programId: pid,
        })
      : await getRejectClaimInstructionAsync({ signer: noop, club: chain.clubAddress, claim: chain.claimAddress, reasonCode: BLINK_REJECT_REASON, programId: pid });

  const rpc = serverRpc();
  const { value: latest } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(account, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(latest, m),
    (m) => appendTransactionMessageInstruction(instruction, m),
  );
  const wire = getBase64EncodedWireTransaction(compileTransaction(message));

  // Last guard: would the program accept it right now? (no signatures needed for a simulation)
  try {
    const sim = await rpc.simulateTransaction(wire, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" }).send();
    if (sim.value.err) throw new HttpError(422, explainSimulation(sim.value.err, sim.value.logs));
  } catch (e) {
    if (e instanceof HttpError) throw e;
    /* simulation unavailable: the wallet's own simulation / the program will still refuse a bad transaction */
  }

  const approvalsAfter = popcount(validApprovals(chain)) + 1;
  const text =
    decision === "approve"
      ? `Approve ${headline(ctx)}. That is approval ${approvalsAfter} of ${chain.club.threshold}${approvalsAfter >= chain.club.threshold ? ": the claim is paid out when this lands." : "."}`
      : `Reject ${headline(ctx)}. Nothing is paid and the receipt stays burned.`;
  return json({
    type: "transaction",
    transaction: wire,
    message: text,
    links: { next: { type: "post", href: `/api/actions/approve/${ctx.claim.id}/done` } },
  });
}

// ───────────────────────────── POST /done: verify + record ─────────────────────────────

interface ParsedIx {
  programId: string;
  accounts?: string[];
  data?: string;
}
interface ParsedTx {
  meta: { err: unknown } | null;
  transaction: { message: { accountKeys: { pubkey: string; signer: boolean }[]; instructions: ParsedIx[] } };
}

async function fetchConfirmedTx(signature: Signature): Promise<ParsedTx> {
  const rpc = serverRpc();
  // the wallet calls us right after sending; give the cluster a few seconds to confirm
  for (let i = 0; i < 12; i++) {
    const tx = await rpc.getTransaction(signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }).send();
    if (tx) return tx as unknown as ParsedTx;
    await new Promise((r) => setTimeout(r, 700));
  }
  throw new HttpError(404, "That transaction was not found on this cluster (yet). Wait for your wallet to confirm it, then try again.");
}

const startsWith = (data: Uint8Array, prefix: ArrayLike<number>) => prefix.length <= data.length && Array.from({ length: prefix.length }).every((_, i) => data[i] === prefix[i]);

// One decision per claim at a time, so a double-posted /done cannot record twice.
const locks = new Map<string, Promise<unknown>>();
async function withClaimLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(id) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  locks.set(id, run);
  try {
    return await run;
  } finally {
    if (locks.get(id) === run) locks.delete(id);
  }
}

export async function postApproveDone(req: Request, claimId: string): Promise<Response> {
  const { body } = await readJson<{ account?: unknown; signature?: unknown }>(req);
  const account = parseAccount(body.account);
  if (typeof body.signature !== "string" || !isSignature(body.signature)) throw new HttpError(400, "`signature` is required: the base58 signature of the transaction you sent.");
  const signature: Signature = body.signature;

  const first = await loadCtx(claimId);
  if (!first.chain) throw new HttpError(409, "This claim has no readable on-chain account, so there is nothing to confirm.");
  const pid = programId();
  if (!pid) throw new HttpError(409, "The Kitty program is not configured on this server.");

  // 1. the transaction: confirmed, succeeded, signed (and paid for) by `account`, and it is OUR instruction for THIS claim
  const tx = await fetchConfirmedTx(signature);
  if (tx.meta?.err) throw new HttpError(409, "That transaction failed on-chain, so nothing was approved or rejected.");
  const payer = tx.transaction.message.accountKeys[0];
  if (!payer || payer.pubkey !== account || !payer.signer) throw new HttpError(403, "That transaction was not signed by this account.");
  const kitty = tx.transaction.message.instructions.filter((i) => i.programId === pid);
  if (kitty.length !== 1) throw new HttpError(400, "That transaction does not contain exactly one Kitty instruction.");
  const ix = kitty[0];
  const data = new Uint8Array(getBase58Encoder().encode(ix.data ?? ""));
  const decision: Decision | null = startsWith(data, APPROVE_CLAIM_DISCRIMINATOR) ? "approve" : startsWith(data, REJECT_CLAIM_DISCRIMINATOR) ? "reject" : null;
  if (!decision) throw new HttpError(400, "That transaction is not an approve_claim or reject_claim instruction.");
  const accts = ix.accounts ?? [];
  if (accts[0] !== account || !accts.includes(first.chain.claimAddress) || !accts.includes(first.chain.clubAddress)) {
    throw new HttpError(400, "That transaction is not for this claim.");
  }

  // 2. record it once, through the same path as POST /api/claims/[id]/decision
  const store = getStore();
  await withClaimLock(first.claim.id, async () => {
    const fresh = await store.getClaim(first.claim.id);
    if (!fresh) throw new HttpError(404, "Claim not found.");
    const events = await store.listEvents(first.club.id, 1000);
    const recorded = events.some((e) => e.claim_id === fresh.id && e.tx_sig === signature && (e.kind === "approved" || e.kind === "rejected"));
    // already recorded (this very call twice) or settled by another route: nothing more to write
    if (recorded || !PENDING_DB.has(fresh.status)) return;
    await applyDecision(store, first.club, fresh, account, decision, signature);
  });

  // 3. answer from the chain, whoever recorded it
  const ctx = await loadCtx(claimId);
  const icon = `${originOf(req)}/kitty-icon.png`;
  if (decision === "reject") {
    return json({
      type: "completed",
      icon,
      title: `You rejected ${headline(ctx)}`,
      description: "Claim rejected. Nothing was paid.",
      label: "Rejected",
    });
  }
  const approvals = ctx.chain ? popcount(validApprovals(ctx.chain)) : 0;
  const threshold = thresholdOf(ctx);
  const paid = ctx.chain?.claim.status === "Paid" || ctx.claim.status === "paid";
  const missing = Math.max(threshold - approvals, 0);
  return json({
    type: "completed",
    icon,
    title: `You approved ${headline(ctx)}`,
    description: paid ? `Approvals ${approvals} of ${threshold} — paid` : `Approvals ${approvals} of ${threshold} — waiting for ${missing === 1 ? "one more approver" : `${missing} more approvers`}`,
    label: paid ? "Paid" : "Approved",
  });
}
