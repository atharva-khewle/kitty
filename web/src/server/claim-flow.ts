/**
 * The heart of the app: file a claim.
 *   ingest -> extract -> checks -> decide (@kitty/agent, deterministic) -> persist verdict
 *   -> relayer sends ONE tx [submit_claim, agent_attest] signed by the agent key (live chain)
 *      or the same rules are applied off-chain and every chain step is marked "simulated".
 * Every step is persisted as an `events` row so the dashboard (Supabase realtime / polling) updates live,
 * and streamed back to the caller as NDJSON when asked.
 */
import type { ClaimRow, ClubRow, PublicClaim, SourceType, Verdict } from "@/lib/types";
import { budgetViews, derivedSpent, isPaused, toPublicClaim } from "./club-view";
import { buildClaimHistory } from "./claim-history";
import { chainLive } from "./env";
import { HttpError } from "./http";
import { runClaimPipeline, type ClubPolicy, type PipelineStep, type SourceInput } from "./pipeline";
import { DuplicateReceiptError, readClubChain, relayClaim } from "./solana";
import type { Store } from "./store";

export interface ClaimRequest {
  club: ClubRow;
  wallet: string;
  amountMinor: number;
  categoryId: number;
  note: string | null;
  source: { type: "photo" | "pdf"; path: string; filename?: string; mimeType?: string } | { type: "url"; url: string };
}

export type StreamLine =
  | { type: "claim"; claimId: string }
  | { type: "step"; key: string; status: "running" | "done" | "failed"; detail?: string }
  | { type: "chain"; status: "running" | "done" | "failed"; simulated: boolean; phase?: string; detail?: string }
  | { type: "result"; result: ClaimResult }
  | { type: "error"; message: string };

export interface ClaimResult {
  claimId: string;
  claim: PublicClaim;
  status: ClaimRow["status"];
  outcome: "paid" | "awaiting_approvals" | "rejected_duplicate";
  decision: "approve" | "flag";
  riskScore: number;
  reasons: Verdict["reasons"];
  summary: string;
  verdictHash: string;
  receiptHash: string;
  txSignature: string | null;
  simulated: boolean;
  approvals: number;
  threshold: number;
  extractorMock: boolean;
}

export function buildClubPolicy(club: ClubRow, spentByCat: Map<number, number>): ClubPolicy {
  const p = club.policy_json;
  return {
    clubName: club.name,
    categories: (p.categories ?? []).map((c) => ({
      id: c.id,
      name: c.name,
      capMinor: c.capMinor,
      spentMinor: spentByCat.get(c.id) ?? 0,
    })),
    autoPayLimitMinor: p.autoPayLimitMinor,
    dateWindowDays: p.dateWindowDays ?? 60,
    ...(p.blockedKeywords?.length ? { blockedKeywords: p.blockedKeywords } : {}),
    ...(p.homeCurrency ? { homeCurrency: p.homeCurrency } : {}),
  };
}

function isDuplicateReason(code: string) {
  return code === "DUPLICATE_RECEIPT_HASH" || code === "DUPLICATE_FINGERPRINT";
}

export async function runClaimFlow(store: Store, req: ClaimRequest, emit: (l: StreamLine) => void): Promise<ClaimResult> {
  const { club, wallet } = req;
  const policy = club.policy_json;
  const live = chainLive();

  // 0. refuse before anything is persisted: a paused club takes no claims, and a refusal should not leave a
  //    "failed" row with no vendor in the public feed
  const [claims, chain] = await Promise.all([store.listClaims(club.id), readClubChain(club, (policy.categories ?? []).map((c) => c.id))]);
  if (isPaused(club, chain)) throw new HttpError(409, "This club is paused. Claims can't be filed right now.");

  // 1. persist the claim shell first so the feed shows "processing" immediately
  const row = await store.createClaim({
    club_id: club.id,
    member_wallet: wallet,
    amount_minor: req.amountMinor,
    category_id: req.categoryId,
    note: req.note,
    source_type: req.source.type as SourceType,
    source_url: req.source.type === "url" ? req.source.url : null,
    file_path: req.source.type === "url" ? null : req.source.path,
  });
  emit({ type: "claim", claimId: row.id });
  await store.addEvent({ club_id: club.id, claim_id: row.id, kind: "claim_created", data: { amount_minor: req.amountMinor, category_id: req.categoryId } });

  // serialise event writes so the feed keeps pipeline order, without blocking the pipeline
  let chainQ: Promise<unknown> = Promise.resolve();
  const queueEvent = (kind: string, data: Record<string, unknown>, tx?: string | null) => {
    chainQ = chainQ.then(() => store.addEvent({ club_id: club.id, claim_id: row.id, kind, data, tx_sig: tx ?? null }).catch(() => undefined));
  };

  // where a failure happened, so the feed can say "failed on-chain" (with the error) instead of a bare "failed"
  let stage: "pipeline" | "chain" = "pipeline";

  try {
    // 2. source
    let source: SourceInput;
    if (req.source.type === "url") {
      source = { kind: "url", url: req.source.url };
    } else {
      const file = await store.getReceipt(req.source.path);
      if (!file) throw new HttpError(400, "Receipt upload not found. Upload the file again.");
      const publicUrl = store.kind === "supabase" ? (await store.signedReceiptUrl(req.source.path, 600)) ?? undefined : undefined;
      source = {
        kind: req.source.type,
        bytes: file.bytes,
        mimeType: req.source.mimeType || file.mimeType,
        filename: req.source.filename || req.source.path.split("/").pop() || "receipt",
        ...(publicUrl ? { publicUrl } : {}),
      };
    }

    // 3. policy snapshot (budgets from chain when readable, else derived from the store)
    const budgets = budgetViews(club, claims, chain);
    const spent = new Map(budgets.map((b) => [b.categoryId, b.spentMinor]));

    // 4. pipeline (deterministic checks; LLM only extracts)
    const result = await runClaimPipeline({
      source,
      claim: { amountMinor: req.amountMinor, categoryId: req.categoryId, ...(req.note ? { note: req.note } : {}), memberWallet: wallet, submittedAt: new Date().toISOString() },
      policy: buildClubPolicy(club, spent),
      store: store.duplicateStore(),
      history: buildClaimHistory(claims, wallet), // history-aware anomaly signals (agent/src/checks/anomaly.ts)
      onStep: (s: PipelineStep) => {
        emit({ type: "step", key: s.key, status: s.status, ...(s.detail ? { detail: s.detail } : {}) });
        queueEvent("step", { key: s.key, status: s.status, ...(s.detail ? { detail: s.detail.slice(0, 200) } : {}) });
      },
    });
    const verdict = result.verdict as unknown as Verdict;
    const reasons = verdict.reasons ?? [];
    const extractorMock = verdict.extractor === "mock" || /mock/i.test(String(verdict.model ?? ""));

    await store.updateClaim(row.id, {
      receipt_hash: result.receiptHash,
      fingerprint: result.fingerprint,
      phash: result.phash ?? null,
      extracted: (verdict.extracted ?? null) as Record<string, unknown> | null,
      verdict,
      verdict_hash: result.verdictHash,
      risk_score: verdict.risk_score,
      decision: verdict.decision,
    });
    queueEvent("verdict", { decision: verdict.decision, risk_score: verdict.risk_score, verdict_hash: result.verdictHash, mock_extractor: extractorMock });

    // 5. chain: relay for real, or apply the same rules off-chain (simulated)
    emit({ type: "chain", status: "running", simulated: !live });
    const duplicate = reasons.some((r) => isDuplicateReason(r.code));
    let status: ClaimRow["status"];
    let txSig: string | null = null;
    let outcome: ClaimResult["outcome"] = "awaiting_approvals";
    let simulated = !live;

    if (live) {
      try {
        stage = "chain";
        const relayed = await relayClaim({
          club,
          memberWallet: wallet,
          amountMinor: req.amountMinor,
          categoryId: req.categoryId,
          receiptHashHex: result.receiptHash,
          fingerprintHex: result.fingerprint,
          decision: verdict.decision,
          riskScore: verdict.risk_score,
          verdictHashHex: result.verdictHash,
          onPhase: (phase) => emit({ type: "chain", status: "running", simulated: false, phase }),
        });
        stage = "pipeline"; // the chain accepted it; anything failing from here on is bookkeeping
        txSig = relayed.signature;
        const onchain = relayed.claim?.status ?? "Submitted";
        status = onchain === "Paid" ? "paid" : verdict.decision === "approve" ? "agent_approved" : "agent_flagged";
        await store.updateClaim(row.id, {
          onchain_claim_id: relayed.onchainClaimId,
          claim_pda: relayed.claimPda,
          tx_submit: txSig,
          tx_attest: txSig,
          tx_pay: status === "paid" ? txSig : null,
          status,
        });
        queueEvent("claim_submitted", { onchain_claim_id: relayed.onchainClaimId }, txSig);
        queueEvent("attested", { decision: verdict.decision, risk_score: verdict.risk_score, verdict_hash: result.verdictHash, ...(relayed.capBlocked ? { cap_blocked: true } : {}) }, txSig);
        if (status === "paid") queueEvent("paid", { amount_minor: req.amountMinor, via: "auto" }, txSig);
        outcome = status === "paid" ? "paid" : "awaiting_approvals";
        simulated = false;
      } catch (e) {
        if (e instanceof DuplicateReceiptError) {
          status = "rejected";
          outcome = "rejected_duplicate";
          await store.updateClaim(row.id, { status });
          queueEvent("rejected", { by: "agent", reason: "DUPLICATE_RECEIPT_ONCHAIN" });
        } else {
          throw e;
        }
      }
    } else {
      // Off-chain mirror of the program's auto-pay rule: approve AND amount <= limit AND not paused AND budget room.
      const cat = (policy.categories ?? []).find((c) => c.id === req.categoryId);
      const room = cat ? derivedSpent(club, claims, cat.id, cat.periodSecs) + req.amountMinor <= cat.capMinor : false;
      const dailyCap = policy.dailyAutoCapMinor ?? 0;
      let capOk = true;
      if (dailyCap > 0) {
        const today = new Date().toISOString().slice(0, 10);
        const spentToday = (await store.listEvents(club.id, 500))
          .filter((e) => e.kind === "paid" && e.data.via === "auto" && String(e.created_at).slice(0, 10) === today)
          .reduce((a, e) => a + (typeof e.data.amount_minor === "number" ? e.data.amount_minor : 0), 0);
        capOk = spentToday + req.amountMinor <= dailyCap;
      }
      const base = verdict.decision === "approve" && req.amountMinor <= policy.autoPayLimitMinor && room && !duplicate;
      const capBlocked = base && !capOk;
      const auto = base && capOk;
      if (duplicate) {
        status = "rejected";
        outcome = "rejected_duplicate";
        queueEvent("rejected", { by: "agent", reason: "DUPLICATE_RECEIPT", simulated: true });
      } else {
        status = auto ? "paid" : verdict.decision === "approve" ? "agent_approved" : "agent_flagged";
        queueEvent("attested", { decision: verdict.decision, risk_score: verdict.risk_score, verdict_hash: result.verdictHash, simulated: true, ...(capBlocked ? { cap_blocked: true } : {}) });
        if (auto) queueEvent("paid", { amount_minor: req.amountMinor, via: "auto", simulated: true });
        outcome = auto ? "paid" : "awaiting_approvals";
      }
      await store.updateClaim(row.id, { status });
    }
    emit({ type: "chain", status: "done", simulated });
    await chainQ;

    const finalRow = (await store.getClaim(row.id))!;
    const events = await store.listEvents(club.id, 200);
    const viewer = { wallet, role: "member" as const };
    return {
      claimId: row.id,
      claim: toPublicClaim(finalRow, events, viewer, new Map()),
      status: finalRow.status,
      outcome,
      decision: verdict.decision,
      riskScore: verdict.risk_score,
      reasons,
      summary: result.summary,
      verdictHash: result.verdictHash,
      receiptHash: result.receiptHash,
      txSignature: txSig,
      simulated,
      approvals: 0,
      threshold: policy.threshold,
      extractorMock,
    };
  } catch (e) {
    await chainQ;
    const message = e instanceof Error ? e.message : String(e);
    await store.updateClaim(row.id, { status: "failed" }).catch(() => undefined);
    await store.addEvent({ club_id: club.id, claim_id: row.id, kind: "error", data: { stage, message: message.slice(0, 300) } }).catch(() => undefined);
    throw e;
  }
}
