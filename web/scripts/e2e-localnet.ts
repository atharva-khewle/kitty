/**
 * End-to-end test on the REAL local chain, driving the REAL app API the way a user (or the mobile app) does:
 * signed-header auth with each person's keypair, receipt uploads to local Supabase storage, claims through
 * POST /api/claims (agent pipeline + relayer), approvals signed by the approvers and sent to the validator.
 *
 *   bash scripts/localnet.sh up      # once (fresh chain), then: cd web && npm run seed:local
 *   npm run dev                      # in another terminal (port 3000)
 *   npm run e2e:local                # this script; exits 1 if anything fails
 *
 * Each run creates its OWN club ("E2E <run id>") so the seeded demo club stays untouched, and gives every
 * receipt a unique file name token (`~<run id><letter>`, mock extractor only) plus a few trailing bytes so
 * fingerprints and file hashes never collide with earlier runs. Previous E2E clubs are purged first, and after a fully
 * green run this one is removed too (E2E_KEEP=1 keeps it). E2E clubs never feature on the landing page. It is safe to run
 * right after `npm run demo:reset`: receipt images are mirrored, so they do not look like duplicates of the demo claims.
 * Nothing leaves this machine.
 */
import { createHash, randomBytes } from "node:crypto";
import { address, generateKeyPairSigner, type Address } from "@solana/kit";
import { canonicalJson as agentCanonical } from "@kitty/agent/canonical";
import { explorerTx } from "@/lib/explorer";
import { describeTxError } from "@/lib/kitty-errors";
import { verdictHashHex, toHex } from "@/lib/canonical";
import {
  fetchMaybeClaim,
  fetchMaybeClub,
  findClaimPda,
  findClubPda,
  findVaultPda,
  getAddMemberInstructionAsync,
  getAgentAttestInstructionAsync,
  getApproveClaimInstructionAsync,
  getDepositInstructionAsync,
  getInitClubInstructionAsync,
  getRejectClaimInstructionAsync,
  getSetBudgetInstructionAsync,
  getSetDailyAutoCapInstructionAsync,
  getSetMemberActiveInstructionAsync,
  getSetPausedInstructionAsync,
  getSetPolicyInstructionAsync,
  getSubmitClaimInstructionAsync,
  fetchMaybeMember,
  findMemberPda,
  popcount,
  autoSpentToday,
  findAta,
  TOKEN_PROGRAM,
} from "@/lib/kitty-program";
import type { PublicClaim } from "@/lib/types";
import { BASE, clubDetail, fixtureBytes, http, loadActors, mirrored, pubs, sha256, signers, submitClaim, withNoise } from "./lib/api";
import {
  assertLocalRpc,
  createAtaIdempotentInstruction,
  createRpc,
  fmtUsdc,
  loadEnvLocal,
  mintToInstruction,
  programIdFromIdl,
  rpcUrl,
  sendInstructions,
  signerFor,
  sleep,
  tokenAccountBalance,
  tokenBalance,
  usdc,
  waitForRpc,
  type Role,
} from "./lib/local";

loadEnvLocal();
const runId = randomBytes(3).toString("hex"); // 6 hex chars, used in file names and the club name

// ───────────────────────────── tiny test harness ─────────────────────────────

interface Row {
  id: string;
  name: string;
  ok: boolean;
  detail: string;
}
const rows: Row[] = [];
let cleanup: (() => Promise<void>) | null = null;
const state: Record<string, unknown> = {};

async function check(id: string, name: string, fn: () => Promise<string | void>): Promise<boolean> {
  try {
    const detail = (await fn()) ?? "";
    rows.push({ id, name, ok: true, detail });
    console.log(`  PASS ${id} ${name}${detail ? `  (${detail})` : ""}`);
    return true;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    rows.push({ id, name, ok: false, detail: msg });
    console.log(`  FAIL ${id} ${name}\n       ${msg}`);
    return false;
  }
}
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}
function eq<T>(actual: T, expected: T, what: string) {
  assert(actual === expected, `${what}: expected ${String(expected)}, got ${String(actual)}`);
}
function need<T>(key: string): T {
  const v = state[key] as T | undefined;
  if (v === undefined) throw new Error(`skipped: needs "${key}" from an earlier step that failed`);
  return v;
}

// ───────────────────────────── receipts (per run) ─────────────────────────────

type Who = Role;

interface Receipt {
  bytes: Uint8Array;
  filename: string;
}
/**
 * A fixture made unique for this run: `~<run id><letter>` in the file name (new invoice number => new fingerprint),
 * trailing bytes (new file hash) and, by default, a mirrored picture (new perceptual hash, so the seeded demo
 * club's claims of the same fixtures never make a clean e2e receipt look like a re-photographed duplicate).
 * The AI-forgery fixtures keep their original pixels and markers (re-encoding would strip the C2PA data).
 */
const receipt = async (base: string, fixtureFile: string, letter: string, opts: { noise?: boolean; mirror?: boolean } = {}): Promise<Receipt> => {
  let bytes: Uint8Array = fixtureBytes(fixtureFile);
  if (opts.mirror !== false) bytes = await mirrored(bytes);
  return { bytes: opts.noise === false ? bytes : withNoise(bytes), filename: `${base}~${runId}${letter}.jpg` };
};

const fileClaim = (clubDbId: string, who: Who, r: Receipt, amountUsdc: number, categoryId: number, note: string, stream = false) =>
  submitClaim({ clubDbId, who, bytes: r.bytes, filename: r.filename, amountUsdc, categoryId, note: `e2e:${runId} ${note}`, stream });

async function claimRow(clubDbId: string, claimId: string): Promise<PublicClaim> {
  const d = await clubDetail(clubDbId);
  const c = d.claims.find((x) => x.id === claimId);
  assert(c, `claim ${claimId} not in club detail`);
  return c;
}

// ───────────────────────────── main ─────────────────────────────

async function main() {
  assertLocalRpc();
  const programId = programIdFromIdl();
  const rpc = createRpc(rpcUrl());
  await waitForRpc(rpc);
  await loadActors();
  console.log(`Kitty e2e on localnet   run ${runId}   app ${BASE}   rpc ${rpcUrl()}\n`);

  // ── 0. preflight ─────────────────────────────────────────────────────────
  let mint = "" as Address;
  let cfg: Record<string, any> = {}; // eslint-disable-line @typescript-eslint/no-explicit-any
  await check("0", "app is live: chain live, Supabase store, agent key = seeded agent", async () => {
    const r = await http("GET", "/api/config", null);
    assert(r.status === 200 && r.json, `GET /api/config -> ${r.status}; is \`npm run dev\` running on ${BASE}?`);
    cfg = r.json;
    eq(cfg.chain, "live", "chain");
    eq(cfg.store, "supabase", "store");
    eq(cfg.programId, programId, "program id");
    eq(cfg.agentWallet, pubs.agent, "agent wallet");
    assert(cfg.supabase?.url && cfg.supabase?.anonKey, "no Supabase config");
    assert(cfg.agent === "mock", "the e2e relies on the labelled MOCK extractor (fixture file names drive the extraction). Restart `npm run dev` without ANTHROPIC_API_KEY / FIRECRAWL_API_KEY for this run.");
    mint = address(cfg.usdcMint);
    return `extractor: ${cfg.agent}, mint ${mint.slice(0, 6)}…`;
  });
  if (!mint) return finish(); // nothing else can run

  const db = (await import("@/server/supabase")).getServiceClient();
  // after a fully green run the E2E club is removed from Supabase again (the chain keeps its accounts), so a demo
  // that follows is not cluttered by it. E2E_KEEP=1 keeps it for inspection; a failing run always keeps it.
  cleanup = async () => {
    await db.from("clubs").delete().like("name", "E2E %");
    await db.from("claims").update({ phash: null }).like("note", "e2e:%");
  };

  // purge earlier E2E clubs (cascade deletes their claims/members/events) so duplicate / split-purchase checks start clean
  const purged = await db.from("clubs").delete().like("name", "E2E %").select("id");
  await db.from("claims").update({ phash: null }).not("phash", "is", null).like("note", "e2e:%");

  // ── 1. setup: a fresh club through the real onboarding routes ────────────
  const clubId = Math.floor(Date.now() / 1000) * 1000 + Math.floor(Math.random() * 1000);
  const clubName = `E2E ${runId}`;
  const AUTO_LIMIT = usdc(25);
  const categories = [
    { id: 0, name: "Food", capMinor: Number(usdc(300)), periodSecs: 7 * 86_400 },
    { id: 1, name: "Venue", capMinor: Number(usdc(800)), periodSecs: 30 * 86_400 },
    { id: 2, name: "Printing", capMinor: Number(usdc(60)), periodSecs: 0 },
    { id: 3, name: "Travel", capMinor: Number(usdc(200)), periodSecs: 0 },
  ];
  const ok1 = await check("1", `setup: init_club + 4 budgets + 2 members + 400 USDC deposit, mirrored via /api/clubs + /api/members`, async () => {
    const clubPda = await findClubPda(clubId, programId);
    const init = await getInitClubInstructionAsync({
      admin: signers.admin,
      mint,
      clubId,
      name: clubName,
      approvers: [pubs.approver1, pubs.approver2],
      threshold: 2,
      autoPayLimit: AUTO_LIMIT,
      agent: pubs.agent,
      programId,
    });
    const sInit = (await sendInstructions({ rpc, payer: signers.admin, instructions: [init] })).signature;
    const budgets = await Promise.all(categories.map((c) => getSetBudgetInstructionAsync({ admin: signers.admin, club: clubPda, categoryId: c.id, name: c.name, cap: c.capMinor, periodSecs: c.periodSecs, programId })));
    const sBud = (await sendInstructions({ rpc, payer: signers.admin, instructions: budgets })).signature;
    // approver1 is ALSO a club member here so the self-approval check has something to bite on
    const memberWallets = [pubs.member1, pubs.approver1] as const;
    const mems = await Promise.all(memberWallets.map((w) => getAddMemberInstructionAsync({ admin: signers.admin, club: clubPda, wallet: w, payout: w, programId })));
    const sMem = (await sendInstructions({ rpc, payer: signers.admin, instructions: mems })).signature;
    // each run deposits 400 test USDC from the sponsor; top the sponsor up (mint authority key is local) when it runs low
    if ((await tokenBalance(rpc, pubs.sponsor, mint)) < usdc(400)) {
      const authority = await signerFor("mint-authority");
      const topUp = [await createAtaIdempotentInstruction(authority, pubs.sponsor, mint), await mintToInstruction(mint, pubs.sponsor, authority, usdc(5_000))];
      await sendInstructions({ rpc, payer: authority, instructions: topUp });
    }
    const dep = await getDepositInstructionAsync({ depositor: signers.sponsor, club: clubPda, mint, amount: usdc(400), programId });
    const sDep = (await sendInstructions({ rpc, payer: signers.sponsor, instructions: [dep] })).signature;

    const policy = { approvers: [pubs.approver1, pubs.approver2], threshold: 2, autoPayLimitMinor: Number(AUTO_LIMIT), categories, blockedKeywords: ["alcohol", "beer", "wine"], dateWindowDays: 60, homeCurrency: "INR" };
    const created = await http("POST", "/api/clubs", "admin", { name: clubName, adminWallet: pubs.admin, agentWallet: pubs.agent, mint, onchainId: clubId, policyText: "e2e club", policy, txs: { init: sInit, budgets: [sBud], deposit: sDep }, depositMinor: Number(usdc(400)) });
    assert(created.status === 201 && created.json?.club?.id, `POST /api/clubs -> ${created.status} ${created.text.slice(0, 300)}`);
    const dbId = created.json.club.id as string;
    for (const w of memberWallets) {
      const m = await http("POST", "/api/members", "admin", { clubId: dbId, wallet: w, payout: w, displayName: w === pubs.member1 ? "E2E member1" : "E2E approver1 (member)", txSig: sMem });
      assert(m.status === 200 && m.json?.member?.status === "active", `POST /api/members -> ${m.status} ${m.text.slice(0, 200)}`);
    }
    state.dbId = dbId;
    state.clubPda = clubPda;
    state.vault = await findVaultPda(clubPda, programId);
    const detail = await clubDetail(dbId);
    eq(detail.totals.source, "onchain", "totals source");
    eq(detail.totals.vaultMinor, Number(usdc(400)), "vault balance via API");
    eq(detail.budgets.every((b) => b.source === "onchain"), true, "budgets read from chain");
    return `club ${String(clubPda).slice(0, 6)}… db ${dbId.slice(0, 8)}…${purged.data?.length ? `, purged ${purged.data.length} old e2e club(s)` : ""}`;
  });
  if (!ok1) return finish();
  const dbId = need<string>("dbId");
  const clubPda = need<Address>("clubPda");
  const vault = need<Address>("vault");
  const bal = (who: Who) => tokenBalance(rpc, pubs[who], mint);
  const chainClaim = async (pda: string) => (await fetchMaybeClaim(rpc, address(pda)))!;
  const approveTx = async (approver: Who, claimPda: string) => {
    const c = await chainClaim(claimPda);
    const ix = await getApproveClaimInstructionAsync({ approver: signers[approver], club: clubPda, claim: address(claimPda), categoryId: c.categoryId, mint, payee: c.payee, programId });
    return (await sendInstructions({ rpc, payer: signers[approver], instructions: [ix] })).signature;
  };
  const decision = (who: Who, claimId: string, action: "approve" | "reject", txSig?: string) => http("POST", `/api/claims/${claimId}/decision`, who, { action, txSig });
  const setPaused = async (paused: boolean) => {
    const ix = await getSetPausedInstructionAsync({ signer: signers.admin, club: clubPda, paused, programId });
    const sig = (await sendInstructions({ rpc, payer: signers.admin, instructions: [ix] })).signature;
    const r = await http("POST", `/api/clubs/${dbId}/action`, "admin", { action: paused ? "pause" : "unpause", txSig: sig });
    assert(r.status === 200, `/action ${paused ? "pause" : "unpause"} -> ${r.status} ${r.text.slice(0, 200)}`);
    return sig;
  };

  const verified: { label: string; claimId: string; pda: string; bytes?: Uint8Array }[] = [];

  try {
    // ── (a) small clean receipt: one tx [submit_claim + agent_attest], auto-paid ────────────────
    const A = await receipt("cafe-bill", "cafe-bill.jpg", "a");
    await check("a", "small valid receipt (4.00 USDC) -> ONE tx [submit_claim + agent_attest] -> Paid, member1 USDC up", async () => {
      const before = await bal("member1");
      const r = await fileClaim(dbId, "member1", A, 4, 0, "team chai run", true);
      assert(r.result, `claim failed: HTTP ${r.status} ${r.error ?? ""}`);
      const res = r.result;
      eq(res.status, "paid", `status (reasons: ${(res.reasons ?? []).map((x: any) => x.code).join(",")})`); // eslint-disable-line @typescript-eslint/no-explicit-any
      eq(res.outcome, "paid", "outcome");
      eq(res.simulated, false, "simulated flag");
      assert(typeof res.txSignature === "string" && res.txSignature.length > 40, "no tx signature");
      assert(r.lines?.some((l) => l.type === "chain" && l.simulated === false), "stream has no live chain event");
      const after = await bal("member1");
      eq(after - before, usdc(4), "member1 USDC delta");
      const sig = res.txSignature as string;
      // exactly two kitty instructions in that one transaction
      const tx = await rpc.getTransaction(sig as never, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }).send();
      const top = (tx?.transaction.message.instructions ?? []) as unknown as { programId: string }[];
      eq(top.filter((i) => i.programId === programId).length, 2, "kitty instructions in the transaction");
      // chain agrees
      const row = await claimRow(dbId, res.claimId);
      assert(row.claim_pda, "no claim_pda stored");
      const acct = await chainClaim(row.claim_pda!);
      eq(acct.status, "Paid", "on-chain status");
      eq(acct.payee, pubs.member1, "on-chain payee");
      eq(acct.submitter, pubs.agent, "gasless: submitter is the agent");
      eq(row.tx_pay, sig, "tx_pay");
      eq(row.tx_submit, row.tx_attest, "submit+attest share one tx");
      const link = explorerTx(sig);
      assert(link.startsWith(`https://explorer.solana.com/tx/${sig}?cluster=custom&customUrl=`) && link.includes(encodeURIComponent(rpcUrl())), `explorer link format: ${link}`);
      state.a = { claimId: res.claimId, pda: row.claim_pda, fingerprint: acct.fingerprint, sig };
      verified.push({ label: "a", claimId: res.claimId, pda: row.claim_pda!, bytes: A.bytes });
      return `+${fmtUsdc(after - before)} USDC, tx ${sig.slice(0, 8)}…, ${link.slice(0, 52)}…`;
    });

    // ── (b) larger claim: pending -> approver1 -> approver2 -> Paid ───────────────────────────
    const B = await receipt("pizza-order", "pizza-order.jpg", "b");
    await check("b", "120 USDC Venue claim -> pending; approver1 then approver2 sign approve_claim -> Paid on the 2nd", async () => {
      const before = await bal("member1");
      const vaultBefore = await tokenAccountBalance(rpc, vault);
      const r = await fileClaim(dbId, "member1", B, 120, 1, "venue booking");
      assert(r.result, `claim failed: HTTP ${r.status} ${r.error ?? ""}`);
      const res = r.result;
      assert(res.status === "agent_approved" || res.status === "agent_flagged", `expected a pending claim, got ${res.status}`);
      eq(res.outcome, "awaiting_approvals", "outcome");
      eq(await bal("member1"), before, "no payout yet");
      const row = await claimRow(dbId, res.claimId);
      const pda = row.claim_pda!;
      eq((await chainClaim(pda)).status, res.decision === "approve" ? "AgentApproved" : "AgentFlagged", "on-chain status after attest");
      // approver1
      const s1 = await approveTx("approver1", pda);
      let c = await chainClaim(pda);
      eq(popcount(c.approvals), 1, "approvals after approver1");
      assert(c.status !== "Paid", "paid after one approval");
      const d1 = await decision("approver1", res.claimId, "approve", s1);
      assert(d1.status === 200, `decision #1 -> ${d1.status} ${d1.text.slice(0, 200)}`);
      eq(d1.json?.claim?.status === "paid", false, "API status after 1st approval is not paid");
      eq(await bal("member1"), before, "still no payout after 1 approval");
      // approver2
      const s2 = await approveTx("approver2", pda);
      c = await chainClaim(pda);
      eq(c.status, "Paid", "on-chain status after 2nd approval");
      const d2 = await decision("approver2", res.claimId, "approve", s2);
      assert(d2.status === 200, `decision #2 -> ${d2.status} ${d2.text.slice(0, 200)}`);
      eq(d2.json?.claim?.status, "paid", "API status after 2nd approval");
      eq(d2.json?.claim?.tx_pay, s2, "tx_pay is the 2nd approval tx");
      const after = await bal("member1");
      eq(after - before, usdc(120), "member1 USDC delta");
      eq(vaultBefore - (await tokenAccountBalance(rpc, vault)), usdc(120), "vault delta");
      verified.push({ label: "b", claimId: res.claimId, pda, bytes: B.bytes });
      return `+${fmtUsdc(after - before)} USDC after 2/2 approvals (agent said ${res.decision})`;
    });

    // ── (c) self-approval ────────────────────────────────────────────────────────────────────
    const C = await receipt("bar-bill", "bar-bill.jpg", "c");
    await check("c", "an approver approving their OWN claim -> SelfApproval (program error 6016) and the API refuses too", async () => {
      const r = await fileClaim(dbId, "approver1", C, 18, 0, "approver1 files for themselves");
      assert(r.result, `claim failed: HTTP ${r.status} ${r.error ?? ""}`);
      const res = r.result;
      assert(res.status === "agent_approved" || res.status === "agent_flagged", `expected pending, got ${res.status}`);
      const row = await claimRow(dbId, res.claimId);
      const pda = row.claim_pda!;
      let failure = "";
      try {
        await approveTx("approver1", pda);
      } catch (e) {
        failure = `${describeTxError(e)} | ${String(e)}`;
      }
      assert(failure, "approve_claim by the claim's own member SUCCEEDED");
      assert(/SelfApproval|cannot approve a claim filed for themselves|0x1780|6016/i.test(failure), `unexpected failure: ${failure.slice(0, 200)}`);
      const acct = await chainClaim(pda);
      eq(acct.approvals, 0, "no approval bit was recorded");
      const api = await decision("approver1", res.claimId, "approve", "x".repeat(64));
      eq(api.status, 403, "API refuses a self-approval");
      verified.push({ label: "c", claimId: res.claimId, pda, bytes: C.bytes });
      return describeTxError({ message: failure });
    });

    // ── (d) duplicates ───────────────────────────────────────────────────────────────────────
    await check("d", "same receipt again -> rejected (off-chain duplicate + on-chain ReceiptSeen), NOT paid", async () => {
      const a = need<{ fingerprint: Uint8Array }>("a");
      const before = await bal("member1");
      const club0 = (await fetchMaybeClub(rpc, clubPda))!;
      const r = await fileClaim(dbId, "member1", A, 4, 0, "same receipt again");
      assert(r.result, `unexpected failure: HTTP ${r.status} ${r.error ?? ""}`);
      const res = r.result;
      eq(res.status, "rejected", "status");
      eq(res.outcome, "rejected_duplicate", "outcome");
      assert(res.txSignature === null, "a transaction was sent for a duplicate");
      const codes = (res.reasons ?? []).map((x: any) => x.code as string); // eslint-disable-line @typescript-eslint/no-explicit-any
      assert(codes.some((c: string) => c.startsWith("DUPLICATE_")), `no DUPLICATE_* reason in ${codes.join(",")}`);
      eq(await bal("member1"), before, "member1 balance unchanged");
      // and the chain refuses it independently: replay submit_claim for the known fingerprint with the agent as relayer
      const club1 = (await fetchMaybeClub(rpc, clubPda))!;
      const claimPda = await findClaimPda(clubPda, club1.claimCount, programId);
      const ix = await getSubmitClaimInstructionAsync({ submitter: signers.agent, club: clubPda, memberWallet: pubs.member1, claim: claimPda, amount: usdc(1), categoryId: 0, receiptHash: randomBytes(32), fingerprint: a.fingerprint, programId });
      let failure = "";
      try {
        await sendInstructions({ rpc, payer: signers.agent, instructions: [ix] });
      } catch (e) {
        failure = `${describeTxError(e)} | ${String(e)}`;
      }
      assert(failure, "on-chain submit_claim with a seen fingerprint SUCCEEDED");
      assert(/already in use|0x0\b|custom program error: 0x0/i.test(failure), `unexpected on-chain failure: ${failure.slice(0, 200)}`);
      eq((await fetchMaybeClub(rpc, clubPda))!.claimCount, club1.claimCount, "claim_count unchanged by the replay");
      void club0;
      return `reasons ${codes.filter((c: string) => c.startsWith("DUPLICATE_")).join("+")}; on-chain replay: account already in use`;
    });

    // ── (e) AI-forged receipts ───────────────────────────────────────────────────────────────
    const E1 = await receipt("cafe-bill-synthetic-c2pa-ai", "cafe-bill-synthetic-c2pa-ai.jpg", "e", { mirror: false });
    const E2 = await receipt("cafe-bill-c2pa-signed-synthetic", "cafe-bill-c2pa-signed-synthetic.jpg", "f", { noise: false, mirror: false });
    for (const [id, label, rec] of [["e1", "unsigned C2PA-like AI marker", E1], ["e2", "validly signed C2PA 'AI generated' manifest", E2]] as const) {
      await check(id, `AI-forged receipt (${label}) -> flagged AI_GENERATED_IMAGE, not auto-paid`, async () => {
        const before = await bal("member1");
        const r = await fileClaim(dbId, "member1", rec, 4, 0, `forged receipt ${id}`);
        assert(r.result, `claim failed: HTTP ${r.status} ${r.error ?? ""}`);
        const res = r.result;
        const codes = (res.reasons ?? []).map((x: any) => x.code as string); // eslint-disable-line @typescript-eslint/no-explicit-any
        assert(codes.includes("AI_GENERATED_IMAGE"), `reasons: ${codes.join(",")}`);
        eq(res.decision, "flag", "agent decision");
        eq(res.status, "agent_flagged", "status");
        eq(res.outcome, "awaiting_approvals", "outcome");
        eq(await bal("member1"), before, "member1 balance unchanged");
        const row = await claimRow(dbId, res.claimId);
        eq((await chainClaim(row.claim_pda!)).status, "AgentFlagged", "on-chain status");
        verified.push({ label: id, claimId: res.claimId, pda: row.claim_pda!, bytes: rec.bytes });
        return `risk ${res.riskScore}, reasons ${codes.filter((c: string) => c !== "MOCK_EXTRACTOR").join(",")}`;
      });
    }

    // ── (f) pause ────────────────────────────────────────────────────────────────────────────
    await check("f1", "paused club: the app refuses new claims (HTTP 409) and nothing is paid", async () => {
      await setPaused(true);
      try {
        const d = await clubDetail(dbId);
        eq(d.club.paused, true, "club.paused via API");
        const before = await bal("member1");
        const r = await fileClaim(dbId, "member1", await receipt("cafe-bill", "cafe-bill.jpg", "g"), 4, 0, "while paused");
        eq(r.status, 409, `HTTP status (${r.error ?? ""})`);
        assert(/paused/i.test(r.error ?? ""), `error text: ${r.error}`);
        eq(await bal("member1"), before, "member1 balance unchanged");
        return r.error?.slice(0, 60);
      } finally {
        await setPaused(false);
      }
    });
    await check("f2", "pause BETWEEN submit and attest: approved small claim does NOT auto-pay; 2nd approval blocked while paused; pays after unpause", async () => {
      const fp = randomBytes(32);
      const club0 = (await fetchMaybeClub(rpc, clubPda))!;
      const claimPda = await findClaimPda(clubPda, club0.claimCount, programId);
      const sub = await getSubmitClaimInstructionAsync({ submitter: signers.agent, club: clubPda, memberWallet: pubs.member1, claim: claimPda, amount: usdc(5), categoryId: 0, receiptHash: randomBytes(32), fingerprint: fp, programId });
      await sendInstructions({ rpc, payer: signers.agent, instructions: [sub] });
      eq((await chainClaim(claimPda)).status, "Submitted", "status after submit");
      await setPaused(true);
      let paidEarly = false;
      try {
        const before = await bal("member1");
        const att = await getAgentAttestInstructionAsync({ agent: signers.agent, club: clubPda, claim: claimPda, categoryId: 0, mint, payee: pubs.member1, decision: 0, riskScore: 3, verdictHash: randomBytes(32), programId });
        await sendInstructions({ rpc, payer: signers.agent, instructions: [att] });
        const c = await chainClaim(claimPda);
        paidEarly = c.status === "Paid";
        eq(c.status, "AgentApproved", "status after attest while paused");
        eq(c.paidAt, 0, "paid_at");
        eq(await bal("member1"), before, "member1 balance unchanged by attest");
        await approveTx("approver1", claimPda); // 1 of 2 is fine while paused
        let failure = "";
        try {
          await approveTx("approver2", claimPda); // reaching the threshold needs !paused
        } catch (e) {
          failure = `${describeTxError(e)} | ${String(e)}`;
        }
        assert(/ClubPaused|Club is paused|0x1776|6006/i.test(failure), `2nd approval while paused should fail with ClubPaused, got: ${failure.slice(0, 160) || "success"}`);
        eq(await bal("member1"), before, "member1 balance unchanged while paused");
      } finally {
        await setPaused(false);
      }
      assert(!paidEarly, "claim was auto-paid while the club was paused");
      const before = await bal("member1");
      await approveTx("approver2", claimPda);
      eq((await chainClaim(claimPda)).status, "Paid", "status after unpause + 2nd approval");
      eq((await bal("member1")) - before, usdc(5), "payout after unpause");
      return "attest stayed pending, 2nd approval -> ClubPaused, paid 5.00 after unpause";
    });

    // ── (h) rejection ────────────────────────────────────────────────────────────────────────
    const H = await receipt("bar-bill", "bar-bill.jpg", "h");
    await check("h", "approver rejects a flagged claim (reject_claim) -> Rejected, no payout, the receipt stays burned (re-filing is a duplicate)", async () => {
      const before = await bal("member1");
      const r = await fileClaim(dbId, "member1", H, 18, 0, "alcohol receipt");
      assert(r.result, `claim failed: HTTP ${r.status} ${r.error ?? ""}`);
      const res = r.result;
      eq(res.status, "agent_flagged", "status");
      const row = await claimRow(dbId, res.claimId);
      const pda = row.claim_pda!;
      const ix = await getRejectClaimInstructionAsync({ signer: signers.approver2, club: clubPda, claim: address(pda), reasonCode: 1, programId });
      const sig = (await sendInstructions({ rpc, payer: signers.approver2, instructions: [ix] })).signature;
      eq((await chainClaim(pda)).status, "Rejected", "on-chain status");
      const d = await decision("approver2", res.claimId, "reject", sig);
      assert(d.status === 200, `decision reject -> ${d.status} ${d.text.slice(0, 200)}`);
      eq(d.json?.claim?.status, "rejected", "API status");
      eq(await bal("member1"), before, "member1 balance unchanged");
      const again = await fileClaim(dbId, "member1", H, 18, 0, "alcohol receipt again");
      assert(again.result, `re-file failed: HTTP ${again.status} ${again.error ?? ""}`);
      eq(again.result.outcome, "rejected_duplicate", "re-filing a rejected receipt");
      verified.push({ label: "h", claimId: res.claimId, pda, bytes: H.bytes });
      return `reasons ${(res.reasons ?? []).map((x: any) => x.code).filter((c: string) => c !== "MOCK_EXTRACTOR").join(",")}`; // eslint-disable-line @typescript-eslint/no-explicit-any
    });

    // ── (k) a claim whose on-chain step fails is "failed on-chain" with the error, never "simulated" ──────
    await check("k", "on-chain step fails (member exists in the app but not on chain) -> status failed, failure.stage=chain with the error, NOT simulated; refusals leave no row", async () => {
      // member2 is active in Supabase but was never added on chain, so submit_claim cannot be built for them
      const ins = await db.from("members").upsert({ club_id: dbId, wallet: pubs.member2, payout: pubs.member2, display_name: "E2E ghost member", status: "active" }, { onConflict: "club_id,wallet" });
      assert(!ins.error, `could not insert the ghost member: ${ins.error?.message}`);
      const before = await bal("member2");
      const r = await fileClaim(dbId, "member2", await receipt("cafe-bill", "cafe-bill.jpg", "k"), 4, 0, "ghost member");
      assert(r.status >= 400 && /not registered/i.test(r.error ?? ""), `expected an on-chain failure message, got HTTP ${r.status} ${r.error ?? JSON.stringify(r.result)}`);
      eq(await bal("member2"), before, "member2 balance unchanged");
      const d = await clubDetail(dbId);
      const failed = d.claims.filter((c) => c.status === "failed");
      eq(failed.length, 1, "failed claims visible in the public feed (the paused refusal in f1 must not have left a row)");
      const c = failed[0];
      eq(c.failure?.stage, "chain", "failure.stage");
      assert(/not registered/i.test(c.failure?.message ?? ""), `failure.message: ${c.failure?.message}`);
      eq(c.simulated, false, "simulated flag on a failed on-chain claim");
      assert(c.verdict && c.verdict_hash, "the verdict is kept for the record");
      assert(!c.tx_attest && !c.tx_pay, "no transaction is recorded");
      const stats = (await http("GET", "/api/stats", null)).json as { claims: number } | null;
      assert(stats !== null, "/api/stats");
      await db.from("members").delete().eq("club_id", dbId).eq("wallet", pubs.member2); // back to the e2e club's two real members
      return `failure: ${(c.failure?.message ?? "").slice(0, 70)}`;
    });

    // ── (j) admin builders that the claim flow does not touch ────────────────────────────────
    await check("j", "builders set_member_active + set_policy encode correctly on chain", async () => {
      const memberPda = await findMemberPda(clubPda, pubs.member1, programId);
      const off = await getSetMemberActiveInstructionAsync({ admin: signers.admin, club: clubPda, wallet: pubs.member1, active: false, programId });
      await sendInstructions({ rpc, payer: signers.admin, instructions: [off] });
      eq((await fetchMaybeMember(rpc, memberPda))!.active, false, "member.active after deactivate");
      const on = await getSetMemberActiveInstructionAsync({ admin: signers.admin, club: clubPda, wallet: pubs.member1, active: true, programId });
      await sendInstructions({ rpc, payer: signers.admin, instructions: [on] });
      eq((await fetchMaybeMember(rpc, memberPda))!.active, true, "member.active after reactivate");
      const club0 = (await fetchMaybeClub(rpc, clubPda))!;
      const pol = await getSetPolicyInstructionAsync({ admin: signers.admin, club: clubPda, autoPayLimit: usdc(30), threshold: null, approvers: null, agent: null, programId });
      await sendInstructions({ rpc, payer: signers.admin, instructions: [pol] });
      const club1 = (await fetchMaybeClub(rpc, clubPda))!;
      eq(club1.autoPayLimit, Number(usdc(30)), "auto_pay_limit after set_policy");
      eq(club1.threshold, club0.threshold, "threshold untouched (None option)");
      eq(club1.approverEpoch, club0.approverEpoch, "approver epoch untouched when approvers is None");
      eq(club1.agent, club0.agent, "agent untouched (None option)");
      const back = await getSetPolicyInstructionAsync({ admin: signers.admin, club: clubPda, autoPayLimit: AUTO_LIMIT, programId });
      await sendInstructions({ rpc, payer: signers.admin, instructions: [back] });
      eq((await fetchMaybeClub(rpc, clubPda))!.autoPayLimit, Number(AUTO_LIMIT), "auto_pay_limit restored");
      return "member toggled off/on, auto-pay limit 25 -> 30 -> 25, other policy fields untouched";
    });

    // ── (i) member view, stats, dev wallets ──────────────────────────────────────────────────
    await check("i", "member1's /api/me shows the on-chain payouts (not simulated); /api/stats and /api/dev-wallets respond", async () => {
      const me = await http("GET", "/api/me", "member1");
      assert(me.status === 200 && me.json, `/api/me -> ${me.status}`);
      const m = (me.json.memberships as { club: { id: string; onchainChain: boolean }; claims: { status: string; txPay: string | null; simulated: boolean }[] }[]).find((x) => x.club.id === dbId);
      assert(m, "e2e club missing from /api/me");
      eq(m.club.onchainChain, true, "onchainChain flag");
      const paid = m.claims.filter((c) => c.status === "paid");
      assert(paid.length >= 2 && paid.every((c) => c.txPay && !c.simulated), `paid claims: ${JSON.stringify(paid)}`);
      const stats = await http("GET", "/api/stats", null);
      assert(stats.status === 200 && stats.json && typeof stats.json.paidMinor === "number", `/api/stats -> ${stats.status} ${stats.text.slice(0, 120)}`);
      const dw = await http("GET", "/api/dev-wallets", null);
      assert(dw.status === 200 && Array.isArray(dw.json?.wallets) && dw.json.wallets.length >= 7, `/api/dev-wallets -> ${dw.status}`);
      return `${paid.length} paid claims with tx links, ${dw.json!.wallets.length} dev wallets`;
    });

    // ── (m) phone upload path: bytes go through the API, links are single-purpose and write-once ─
    await check("m", "phone path (via=api): upload through the API to private storage; read/write links not interchangeable; write-once", async () => {
      const put = (url: string, body: Uint8Array, type = "image/jpeg") =>
        fetch(`${BASE}${url}`, { method: "PUT", headers: { "content-type": type }, body: body as BodyInit });
      const t = await http("POST", "/api/upload-url", "member1", { clubId: dbId, contentType: "image/jpeg", via: "api" });
      assert(t.status === 200 && t.json?.mode === "api", `upload-url via=api -> ${t.status} ${t.text.slice(0, 120)}`);
      const { url, path: p } = t.json as { url: string; path: string };
      const bytes = randomBytes(256);
      eq((await put(url, bytes, "image/png")).status, 400, "PUT with a different content-type");
      eq((await put(url, bytes)).status, 200, "first PUT");
      eq((await put(url, bytes)).status, 200, "identical re-PUT (idempotent)");
      eq((await put(url, randomBytes(256))).status, 409, "PUT of different bytes (write-once)");
      eq((await fetch(`${BASE}${url.replace("/api/upload-url", "/api/receipt-file")}`)).status, 403, "upload link used to READ");
      // A read link (what an approver's phone gets) can never be replayed to overwrite evidence.
      const a = need<{ claimId: string }>("a");
      const view = await http("GET", `/api/claims/${a.claimId}?via=api`, "member1");
      const recUrl = (view.json as { receiptUrl?: string } | null)?.receiptUrl;
      assert(view.status === 200 && typeof recUrl === "string" && recUrl.startsWith("/api/receipt-file?"), `claim via=api receiptUrl: ${recUrl}`);
      const got = await fetch(`${BASE}${recUrl}`);
      eq(got.status, 200, "read link GET");
      assert(Buffer.from(await got.arrayBuffer()).equals(Buffer.from(A.bytes)), "receipt bytes served through the API differ from the filed file");
      eq((await put(recUrl.replace("/api/receipt-file", "/api/upload-url"), randomBytes(64))).status, 403, "read link used to WRITE");
      return `stored ${p.split("/").pop()} via the API; read<->write swaps refused (403), overwrite refused (409)`;
    });

    // ── (g) verdict hash == sha256(canonicalJson(stored verdict)) == on-chain verdict_hash ───────
    await check("g", `verdict_hash on chain == sha256(canonicalJson(stored verdict)) for each app claim (${verified.map((v) => v.label).join(",")})`, async () => {
      assert(verified.length >= 5, `only ${verified.length} claims to verify (earlier steps failed)`);
      const d = await clubDetail(dbId);
      for (const v of verified) {
        const c = d.claims.find((x) => x.id === v.claimId);
        assert(c?.verdict && c.verdict_hash, `claim ${v.label}: no stored verdict`);
        const local = await verdictHashHex(c.verdict); // what the proof page's Verify computes in the browser
        const viaAgent = createHash("sha256").update(agentCanonical(c.verdict)).digest("hex"); // @kitty/agent's own canonicalJson
        const onchain = await chainClaim(v.pda);
        const chainHex = toHex(onchain.verdictHash);
        eq(local, c.verdict_hash!, `${v.label}: web canonical hash vs stored verdict_hash`);
        eq(viaAgent, local, `${v.label}: @kitty/agent canonicalJson vs web canonical`);
        eq(chainHex, local, `${v.label}: on-chain verdict_hash vs recomputed`);
        if (v.bytes) eq(toHex(onchain.receiptHash), sha256(v.bytes), `${v.label}: on-chain receipt_hash vs sha256(uploaded bytes)`);
        eq(c.claim_pda, v.pda, `${v.label}: claim_pda`);
      }
      const club = (await fetchMaybeClub(rpc, clubPda))!;
      const paidByClaims = d.claims.filter((c) => c.status === "paid").reduce((s, c) => s + c.amount_minor, 0);
      eq(d.totals.paidMinor, club.totalPaid, "API totals.paid == chain club.total_paid");
      assert(club.totalPaid >= paidByClaims, "chain total_paid is below the paid app claims");
      return `${verified.length} claims verified; club paid ${fmtUsdc(club.totalPaid)}, vault ${fmtUsdc(d.totals.vaultMinor)}`;
    });
    // ── (n) club-wide daily auto-pay cap ─────────────────────────────────────────────────────
    // The UTC-day rollover (counter resets the next day) cannot be exercised here: the validator clock is the wall clock.
    // It is covered by the LiteSVM tests (a_stolen_agent_key_moves_at_most_the_daily_cap_per_day).
    // The clean fixtures are small receipts (each claim must be <= its receipt total), so the cap is "what is already
    // counted today + 29.50 USDC" and the claims are 4.00 + 10.50 + 15.00 (all auto-paid, exactly using the cap) + 5.00 (waits).
    await db.from("claims").update({ phash: null }).like("note", "e2e:%");
    await check("n", "daily auto-pay cap: 3 clean claims auto-pay and use up the cap (read-out X/X); the 4th waits with the cap reason; approver1+approver2 pay it (humans are not capped)", async () => {
      const spent0 = autoSpentToday((await fetchMaybeClub(rpc, clubPda))!);
      const cap = spent0 + Number(usdc(29.5));
      const setIx = await getSetDailyAutoCapInstructionAsync({ admin: signers.admin, club: clubPda, cap, programId });
      const setSig = (await sendInstructions({ rpc, payer: signers.admin, instructions: [setIx] })).signature;
      const rec = await http("POST", `/api/clubs/${dbId}/action`, "admin", { action: "set_daily_cap", capMinor: cap, txSig: setSig });
      assert(rec.status === 200, `/action set_daily_cap -> ${rec.status} ${rec.text.slice(0, 200)}`);
      const forbidden = await http("POST", `/api/clubs/${dbId}/action`, "approver1", { action: "set_daily_cap", capMinor: 0, txSig: setSig });
      eq(forbidden.status, 403, "a non-admin cannot record a cap change");
      const d0 = await clubDetail(dbId);
      eq(d0.club.policy.dailyAutoCapMinor, cap, "policy.dailyAutoCapMinor via API");

      // a member of their own (member2, no token account yet): the agent's history signals (claim burst, split purchase)
      // look at one member's earlier claims, and member1 has filed plenty in this club already
      const addIx = await getAddMemberInstructionAsync({ admin: signers.admin, club: clubPda, wallet: pubs.member2, payout: pubs.member2, programId });
      const sAdd = (await sendInstructions({ rpc, payer: signers.admin, instructions: [addIx] })).signature;
      const addRes = await http("POST", "/api/members", "admin", { clubId: dbId, wallet: pubs.member2, payout: pubs.member2, displayName: "E2E member2", txSig: sAdd });
      assert(addRes.status === 200 && addRes.json?.member?.status === "active", `POST /api/members -> ${addRes.status} ${addRes.text.slice(0, 200)}`);
      const plan: [string, string, string, number, number][] = [
        ["cafe-bill", "cafe-bill.jpg", "n1", 4, 0],
        ["print-shop", "print-shop.jpg", "n2", 10.5, 2],
        ["cab-ride", "cab-ride.jpg", "n3", 15, 3],
      ];
      for (const [base, file, letter, amount, cat] of plan) {
        const r = await fileClaim(dbId, "member2", await receipt(base, file, letter), amount, cat, `cap claim ${letter}`);
        assert(r.result, `claim ${letter} failed: HTTP ${r.status} ${r.error ?? ""}`);
        eq(r.result.status, "paid", `claim ${letter} status (reasons: ${(r.result.reasons ?? []).map((x: any) => x.code).join(",")})`); // eslint-disable-line @typescript-eslint/no-explicit-any
      }
      const d1 = await clubDetail(dbId);
      eq(d1.club.policy.autoSpentTodayMinor, cap, "read-out: auto-paid today == cap");
      eq(d1.club.policy.dailyAutoCapMinor, cap, "read-out: cap");

      const before = await bal("member2");
      const r4 = await fileClaim(dbId, "member2", await receipt("snack-box", "snack-box.jpg", "n4"), 5, 0, "cap claim n4");
      assert(r4.result, `claim n4 failed: HTTP ${r4.status} ${r4.error ?? ""}`);
      eq(r4.result.status, "agent_approved", "4th claim status (waits)");
      eq(r4.result.outcome, "awaiting_approvals", "4th claim outcome");
      const row = await claimRow(dbId, r4.result.claimId);
      eq(row.cap_blocked, true, "claim.cap_blocked (shown as: Waiting: daily auto-pay cap reached)");
      eq((await chainClaim(row.claim_pda!)).status, "AgentApproved", "on-chain status of the 4th");
      eq(await bal("member2"), before, "no payout without a human");

      const s1 = await approveTx("approver1", row.claim_pda!);
      const d1x = await decision("approver1", r4.result.claimId, "approve", s1);
      assert(d1x.status === 200, `decision 1 -> ${d1x.status} ${d1x.text.slice(0, 200)}`);
      const s2 = await approveTx("approver2", row.claim_pda!);
      eq((await chainClaim(row.claim_pda!)).status, "Paid", "paid by 2 humans although the cap is used up");
      const d2x = await decision("approver2", r4.result.claimId, "approve", s2);
      assert(d2x.status === 200, `decision 2 -> ${d2x.status} ${d2x.text.slice(0, 200)}`);
      eq((await bal("member2")) - before, usdc(5), "member2 USDC delta");
      eq(autoSpentToday((await fetchMaybeClub(rpc, clubPda))!), cap, "human payout did not count toward the cap");
      return `cap ${fmtUsdc(cap)} USDC used 3 times, 4th waited, humans paid it`;
    });

    // ── (o) a flagged claim does not create the payee's token account ────────────────────────
    await check("o", "flagged attest for a member without a USDC token account: the account is NOT created and the agent pays only the fee", async () => {
      const kp = await generateKeyPairSigner();
      const memberIx = await getAddMemberInstructionAsync({ admin: signers.admin, club: clubPda, wallet: kp.address, payout: kp.address, programId });
      await sendInstructions({ rpc, payer: signers.admin, instructions: [memberIx] });
      const club0 = (await fetchMaybeClub(rpc, clubPda))!;
      const claimPda = await findClaimPda(clubPda, club0.claimCount, programId);
      const sub = await getSubmitClaimInstructionAsync({ submitter: signers.agent, club: clubPda, memberWallet: kp.address, claim: claimPda, amount: usdc(5), categoryId: 0, receiptHash: randomBytes(32), fingerprint: randomBytes(32), programId });
      await sendInstructions({ rpc, payer: signers.agent, instructions: [sub] });
      const ata = await findAta(kp.address, mint, TOKEN_PROGRAM);
      const lamports = async () => Number((await rpc.getBalance(pubs.agent, { commitment: "confirmed" }).send()).value);
      const before = await lamports();
      const att = await getAgentAttestInstructionAsync({ agent: signers.agent, club: clubPda, claim: claimPda, categoryId: 0, mint, payee: kp.address, decision: 1, riskScore: 90, verdictHash: randomBytes(32), programId });
      await sendInstructions({ rpc, payer: signers.agent, instructions: [att] });
      const after = await lamports();
      eq((await chainClaim(claimPda)).status, "AgentFlagged", "on-chain status");
      const info = await rpc.getAccountInfo(ata, { encoding: "base64" }).send();
      eq(info.value, null, "the payee's token account must not exist");
      eq(before - after, 5000, "agent SOL spent on the flagged attest (the 1-signature fee only)");
      return `ATA absent, agent paid ${before - after} lamports`;
    });

  } finally {
    // never leave the e2e club paused, and drop perceptual hashes so the fixtures can be filed again in the demo
    try {
      const club = await fetchMaybeClub(rpc, clubPda);
      if (club?.paused) await setPaused(false);
    } catch {
      /* best effort */
    }
    await db.from("claims").update({ phash: null }).like("note", "e2e:%");
  }

  // ── read-only: the seeded demo club ──────────────────────────────────────
  await check("x", "seeded demo club is readable and consistent, and is the FEATURED club (the E2E club is excluded from /api/stats)", async () => {
    const { data } = await db.from("clubs").select("id,onchain_id,pda").like("name", "Dev3pack%").limit(1);
    const row = data?.[0] as { id: string; onchain_id: number; pda: string } | undefined;
    assert(row, "demo club not found in Supabase: run `npm run seed:local`");
    const d = await clubDetail(row.id, "admin");
    const chain = (await fetchMaybeClub(rpc, address(row.pda)))!;
    eq(d.totals.source, "onchain", "totals source");
    eq(d.totals.depositedMinor, chain.totalDeposited, "deposited");
    eq(d.club.policy.threshold, 2, "threshold");
    eq(d.budgets.length, 4, "budgets");
    // The seed makes member1 and member2 active; `demo:phone` may add phone wallets on top, which is expected.
    const active = ((await db.from("members").select("wallet").eq("club_id", row.id).eq("status", "active")).data ?? []).map((m) => m.wallet as string);
    assert(active.includes(pubs.member1) && active.includes(pubs.member2), `seeded members not both active: ${active.join(", ")}`);
    eq(d.members.active, active.length, "active members (API vs database)");
    const extra = active.length - 2;
    const stats = (await http("GET", "/api/stats", null)).json as { featuredClubId: string | null; clubs: number } | null;
    eq(stats?.featuredClubId, row.id, "featured club id (must be the demo club, not E2E)");
    const total = (await db.from("clubs").select("id", { count: "exact", head: true })).count ?? 0;
    assert((stats?.clubs ?? 0) < total || !(await db.from("clubs").select("id").like("name", "E2E %").limit(1)).data?.length, "stats.clubs still counts the E2E club");
    return `vault ${fmtUsdc(d.totals.vaultMinor)} USDC, ${d.budgets.map((b) => b.name).join("/")}${extra ? `, ${extra} extra member(s) from demo:phone` : ""}`;
  });

  await sleep(0);
  await finish();
}

async function finish() {
  const w = Math.max(...rows.map((r) => r.name.length), 10);
  console.log("\n" + "ID".padEnd(4) + "Result  " + "Check");
  console.log("-".repeat(Math.min(w + 14, 130)));
  for (const r of rows) console.log(`${r.id.padEnd(4)}${(r.ok ? "PASS" : "FAIL").padEnd(8)}${r.name}${r.ok ? "" : `\n${" ".repeat(12)}-> ${r.detail}`}`);
  const failed = rows.filter((r) => !r.ok).length;
  console.log(`\n${rows.length - failed}/${rows.length} passed${failed ? `, ${failed} FAILED` : ""}`);
  if (cleanup && !failed && !process.env.E2E_KEEP) {
    await cleanup().catch(() => undefined);
    console.log("E2E club removed from Supabase (E2E_KEEP=1 keeps it).");
  }
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(`e2e crashed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
  rows.push({ id: "!", name: "e2e harness", ok: false, detail: e instanceof Error ? e.message : String(e) });
  void finish();
});
