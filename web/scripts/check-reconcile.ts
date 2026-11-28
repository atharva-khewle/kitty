/**
 * Check of the chain reconciler ("the chain is the source of truth and the app heals itself"), on the REAL local chain.
 *
 *   npm run reconcile:check        # needs: validator on :8899, local Supabase, `npm run dev` on :3000, `npm run seed:local` done
 *
 * It creates its OWN club ("E2E-reconcile <run id>", excluded from the landing page and public stats), files two claims
 * above the auto-pay limit through the real API so they are pending, then goes BEHIND the app's back:
 *   claim A: approved by BOTH approvers directly on chain (approve_claim x2: paid), the API is never told
 *   claim B: rejected on chain (reject_claim), the API is never told
 * and checks that the database still shows both as pending, that the dry-run (GET) names exactly the drift and writes
 * nothing, that a non-staff caller cannot repair, that the repair (POST) records A as paid with the real payout signature
 * and two approvals with the real signatures and B as rejected with its signature (every event tagged chain-sync, nothing
 * simulated), that a second run is in sync and changes nothing, and that a corrupted row (a paid claim set back to
 * pending in the database) is restored from the chain.
 * The club is removed from Supabase after a fully green run (RECONCILE_KEEP=1 keeps it). Exits 1 if anything fails.
 * Nothing leaves this machine.
 */
import { randomBytes } from "node:crypto";
import { address, type Address } from "@solana/kit";
import {
  fetchMaybeClaim,
  findClubPda,
  getAddMemberInstructionAsync,
  getApproveClaimInstructionAsync,
  getDepositInstructionAsync,
  getInitClubInstructionAsync,
  getRejectClaimInstructionAsync,
  getSetBudgetInstructionAsync,
  popcount,
} from "@/lib/kitty-program";
import type { ReconcileReport } from "@/server/reconcile";
import { BASE, fixtureBytes, http, loadActors, mirrored, pubs, signers, submitClaim, withNoise, type Json } from "./lib/api";
import {
  assertLocalRpc,
  createAtaIdempotentInstruction,
  createRpc,
  ensureSol,
  loadEnvLocal,
  mintToInstruction,
  programIdFromIdl,
  rpcUrl,
  sendInstructions,
  signerFor,
  sleep,
  tokenBalance,
  usdc,
  waitForRpc,
  type Role,
} from "./lib/local";

loadEnvLocal();
const runId = randomBytes(3).toString("hex");
const CLUB_PREFIX = "E2E-reconcile ";
/** the member who files this check's claims: a wallet of its own (keys/local/reconcile-check.json, created on first use) */
const FILER = "reconcile-check" as Role;

// ───────────────────────────── tiny harness ─────────────────────────────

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
  assert(JSON.stringify(actual) === JSON.stringify(expected), `${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function need<T>(key: string): T {
  const v = state[key] as T | undefined;
  if (v === undefined) throw new Error(`skipped: needs "${key}" from an earlier step that failed`);
  return v;
}

// ───────────────────────────── main ─────────────────────────────

async function main() {
  assertLocalRpc();
  const programId = address(programIdFromIdl());
  const rpc = createRpc(rpcUrl());
  await waitForRpc(rpc);
  await loadActors();
  signers[FILER] = await signerFor(FILER);
  pubs[FILER] = signers[FILER].address;
  console.log(`Kitty chain-sync check on localnet   run ${runId}   app ${BASE}   rpc ${rpcUrl()}\n`);

  // ── 0. preflight ─────────────────────────────────────────────────────────
  let mint = "" as Address;
  await check("0", "app is live (chain live, Supabase, mock extractor)", async () => {
    const r = await http("GET", "/api/config", null);
    assert(r.status === 200 && r.json, `GET /api/config -> ${r.status}; is \`npm run dev\` running on ${BASE}?`);
    eq(r.json.chain, "live", "chain");
    eq(r.json.store, "supabase", "store");
    eq(r.json.programId, programId, "program id");
    assert(r.json.agent === "mock", "this check relies on the labelled MOCK extractor (fixture file names drive the extraction). Restart `npm run dev` without ANTHROPIC_API_KEY / FIRECRAWL_API_KEY.");
    mint = address(r.json.usdcMint);
    return `mint ${mint.slice(0, 6)}…`;
  });
  if (!mint) return finish();

  const db = (await import("@/server/supabase")).getServiceClient();
  cleanup = async () => {
    await db.from("clubs").delete().like("name", `${CLUB_PREFIX}%`);
  };
  // earlier runs of THIS check only; claims, members and events cascade
  const purged = await db.from("clubs").delete().like("name", `${CLUB_PREFIX}%`).select("id");

  for (const who of ["approver1", "approver2", "admin", "sponsor"] as const) await ensureSol(rpc, pubs[who], 1);

  // ── 1. setup ─────────────────────────────────────────────────────────────
  const clubId = Math.floor(Date.now() / 1000) * 1000 + Math.floor(Math.random() * 1000);
  const clubName = `${CLUB_PREFIX}${runId}`;
  const DEPOSIT = usdc(300);
  const AUTO_LIMIT = usdc(25);
  const categories = [
    { id: 0, name: "Food", capMinor: Number(usdc(300)), periodSecs: 7 * 86_400 },
    { id: 1, name: "Venue", capMinor: Number(usdc(800)), periodSecs: 30 * 86_400 },
  ];
  const ok1 = await check("1", "setup: init_club + budgets + member + deposit, mirrored via /api/clubs + /api/members", async () => {
    const clubPda = await findClubPda(clubId, programId);
    const init = await getInitClubInstructionAsync({ admin: signers.admin, mint, clubId, name: clubName, approvers: [pubs.approver1, pubs.approver2], threshold: 2, autoPayLimit: AUTO_LIMIT, agent: pubs.agent, programId });
    const sInit = (await sendInstructions({ rpc, payer: signers.admin, instructions: [init] })).signature;
    const budgets = await Promise.all(categories.map((c) => getSetBudgetInstructionAsync({ admin: signers.admin, club: clubPda, categoryId: c.id, name: c.name, cap: c.capMinor, periodSecs: c.periodSecs, programId })));
    const sBud = (await sendInstructions({ rpc, payer: signers.admin, instructions: budgets })).signature;
    const addMember = await getAddMemberInstructionAsync({ admin: signers.admin, club: clubPda, wallet: pubs[FILER], payout: pubs[FILER], programId });
    const sMem = (await sendInstructions({ rpc, payer: signers.admin, instructions: [addMember] })).signature;
    // the payout token account must exist before a claim can be paid out, and the sponsor needs test USDC (the mint authority key is local)
    const authority = await signerFor("mint-authority");
    await sendInstructions({ rpc, payer: authority, instructions: [await createAtaIdempotentInstruction(authority, pubs[FILER], mint)] });
    if ((await tokenBalance(rpc, pubs.sponsor, mint)) < DEPOSIT) {
      await sendInstructions({ rpc, payer: authority, instructions: [await createAtaIdempotentInstruction(authority, pubs.sponsor, mint), await mintToInstruction(mint, pubs.sponsor, authority, usdc(5_000))] });
    }
    const dep = await getDepositInstructionAsync({ depositor: signers.sponsor, club: clubPda, mint, amount: DEPOSIT, programId });
    const sDep = (await sendInstructions({ rpc, payer: signers.sponsor, instructions: [dep] })).signature;

    const policy = { approvers: [pubs.approver1, pubs.approver2], threshold: 2, autoPayLimitMinor: Number(AUTO_LIMIT), categories, blockedKeywords: ["alcohol", "beer", "wine"], dateWindowDays: 60, homeCurrency: "INR" };
    const created = await http("POST", "/api/clubs", "admin", { name: clubName, adminWallet: pubs.admin, agentWallet: pubs.agent, mint, onchainId: clubId, policyText: "reconcile check club", policy, txs: { init: sInit, budgets: [sBud], deposit: sDep }, depositMinor: Number(DEPOSIT) });
    assert(created.status === 201 && created.json?.club?.id, `POST /api/clubs -> ${created.status} ${created.text.slice(0, 300)}`);
    const dbId = created.json.club.id as string;
    const m = await http("POST", "/api/members", "admin", { clubId: dbId, wallet: pubs[FILER], payout: pubs[FILER], displayName: "Reconcile check member", txSig: sMem });
    assert(m.status === 200 && m.json?.member?.status === "active", `POST /api/members -> ${m.status} ${m.text.slice(0, 200)}`);
    state.dbId = dbId;
    state.clubPda = clubPda;
    return `club ${String(clubPda).slice(0, 6)}… db ${dbId.slice(0, 8)}…${purged.data?.length ? `, purged ${purged.data.length} old club(s)` : ""}`;
  });
  if (!ok1) return finish();
  const dbId = need<string>("dbId");
  const clubPda = need<Address>("clubPda");

  // helpers that read the database directly (never through GET /api/clubs/:id, which triggers the background auto-heal)
  const claimRow = async (id: string) => {
    const r = await db.from("claims").select("*").eq("id", id).single();
    assert(!r.error, `claims query: ${r.error?.message}`);
    return r.data as Json;
  };
  const claimEvents = async (id: string) => {
    const r = await db.from("events").select("*").eq("claim_id", id).order("id");
    assert(!r.error, `events query: ${r.error?.message}`);
    return (r.data ?? []) as Json[];
  };
  const snapshot = async () => {
    const c = await db.from("claims").select("id,status,tx_pay,updated_at").eq("club_id", dbId).order("id");
    const e = await db.from("events").select("id").eq("club_id", dbId);
    assert(!c.error && !e.error, "snapshot query");
    return JSON.stringify({ claims: c.data, events: e.data?.length });
  };

  // ── 2. two pending claims above the auto-pay limit ───────────────────────
  interface Pending {
    claimId: string;
    pda: Address;
  }
  const receipt = async (base: string, fixture: string, letter: string) => ({ bytes: withNoise(await mirrored(fixtureBytes(fixture))), filename: `${base}~${runId}${letter}.jpg` });
  const fileClaim = async (r: Awaited<ReturnType<typeof receipt>>, amountUsdc: number, categoryId: number, note: string): Promise<Pending> => {
    const res = await submitClaim({ clubDbId: dbId, who: FILER, bytes: r.bytes, filename: r.filename, amountUsdc, categoryId, note: `e2e:reconcile-${runId} ${note}` });
    assert(res.result, `claim failed: HTTP ${res.status} ${res.error ?? ""}`);
    assert(res.result.status === "agent_approved" || res.result.status === "agent_flagged", `expected a pending claim, got ${res.result.status}`);
    // other checks file the same fixtures: clear the perceptual hash so mine is never a "duplicate" of theirs (and vice versa)
    await db.from("claims").update({ phash: null }).eq("id", res.result.claimId as string);
    const row = await claimRow(res.result.claimId as string);
    assert(row.claim_pda, "no claim_pda for the new claim");
    return { claimId: res.result.claimId as string, pda: address(row.claim_pda as string) };
  };
  const ok2 = await check("2", "two claims above the 25 USDC auto-pay limit are pending (A 120 USDC, B 30 USDC)", async () => {
    state.A = await fileClaim(await receipt("pizza-order", "pizza-order.jpg", "a"), 120, 1, "reconcile A");
    state.B = await fileClaim(await receipt("bar-bill", "bar-bill.jpg", "b"), 30, 0, "reconcile B");
    return "A and B pending on chain and in the database";
  });
  if (!ok2) return finish();
  const A = need<Pending>("A");
  const B = need<Pending>("B");

  // ── 3. behind the app's back: decisions straight on chain ────────────────
  const sigs: Record<string, string> = {};
  await check("3", "approve A with BOTH approvers and reject B directly on chain (the API is not told): A Paid, B Rejected on chain", async () => {
    const c0 = (await fetchMaybeClaim(rpc, A.pda))!;
    const approve = async (who: "approver1" | "approver2") =>
      (await sendInstructions({ rpc, payer: signers[who], instructions: [await getApproveClaimInstructionAsync({ approver: signers[who], club: clubPda, claim: A.pda, categoryId: c0.categoryId, mint, payee: c0.payee, programId })] })).signature;
    const before = await tokenBalance(rpc, pubs[FILER], mint);
    sigs.a1 = await approve("approver1");
    sigs.a2 = await approve("approver2");
    sigs.b = (await sendInstructions({ rpc, payer: signers.approver2, instructions: [await getRejectClaimInstructionAsync({ signer: signers.approver2, club: clubPda, claim: B.pda, reasonCode: 1, programId })] })).signature;
    const a = (await fetchMaybeClaim(rpc, A.pda))!;
    const b = (await fetchMaybeClaim(rpc, B.pda))!;
    eq(a.status, "Paid", "A on chain");
    eq(popcount(a.approvals), 2, "A approvals on chain");
    eq(b.status, "Rejected", "B on chain");
    eq(String((await tokenBalance(rpc, pubs[FILER], mint)) - before), String(usdc(120)), "member USDC delta");
    return `A: ${sigs.a1.slice(0, 8)}… ${sigs.a2.slice(0, 8)}…  B: ${sigs.b.slice(0, 8)}…`;
  });

  await check("4", "the database is stale: A and B still pending, no approval / payout / rejection recorded", async () => {
    const ra = await claimRow(A.claimId);
    const rb = await claimRow(B.claimId);
    assert(ra.status === "agent_approved" || ra.status === "agent_flagged", `A in the database: ${ra.status}`);
    assert(rb.status === "agent_approved" || rb.status === "agent_flagged", `B in the database: ${rb.status}`);
    eq(ra.tx_pay, null, "A tx_pay");
    for (const id of [A.claimId, B.claimId]) {
      const kinds = (await claimEvents(id)).map((e) => e.kind);
      assert(!kinds.some((k) => ["approved", "paid", "rejected"].includes(k as string)), `events already recorded: ${kinds.join(",")}`);
    }
  });

  // ── 5. the dry run ───────────────────────────────────────────────────────
  const claimLabel = (id: string | null) => (id === A.claimId ? "A" : id === B.claimId ? "B" : String(id));
  const shapeOf = (items: { claimId: string | null; kind: string; txSig: string | null }[]) => items.map((d) => `${claimLabel(d.claimId)}:${d.kind}:${d.txSig}`).sort();
  const expectedShape = () => [`A:approval_missing:${sigs.a1}`, `A:approval_missing:${sigs.a2}`, `A:payout_missing:${sigs.a2}`, `B:rejection_missing:${sigs.b}`].sort();

  await check("5", "GET dry-run (anonymous) lists exactly the drift, repairs nothing and writes nothing", async () => {
    const before = await snapshot();
    const r = await http("GET", `/api/clubs/${dbId}/reconcile`, null);
    assert(r.status === 200 && r.json, `GET reconcile -> ${r.status} ${r.text.slice(0, 200)}`);
    const rep = r.json as unknown as ReconcileReport;
    eq(rep.mode, "dry-run", "mode");
    eq(rep.live, true, "live");
    eq(rep.inSync, false, "inSync");
    eq(rep.claimsChecked, 2, "claimsChecked");
    eq(rep.repaired.length, 0, "repaired");
    eq(shapeOf(rep.drift), expectedShape(), "drift");
    eq(rep.drift.find((d) => d.kind === "approval_missing" && d.txSig === sigs.a1)?.signer, pubs.approver1, "signer of A's first approval");
    eq(rep.drift.find((d) => d.kind === "rejection_missing")?.signer, pubs.approver2, "signer of B's rejection");
    eq(rep.unrepairable, [], "unrepairable");
    assert(Date.parse(rep.checkedAt) > Date.now() - 60_000, `checkedAt ${rep.checkedAt}`);
    eq(rep.vault, { chain: Number(DEPOSIT - usdc(120)), expected: Number(DEPOSIT - usdc(120)), diff: 0 }, "vault (the stale payout is counted as the chain says)");
    // a repeat dry run is the same, and still writes nothing
    const again = (await http("GET", `/api/clubs/${dbId}/reconcile`, null)).json as unknown as ReconcileReport;
    eq(shapeOf(again.drift), expectedShape(), "second dry-run drift");
    eq(await snapshot(), before, "database after two dry runs");
    return `${rep.drift.length} drifts, vault in line`;
  });

  // ── 6. who may repair ────────────────────────────────────────────────────
  await check("6", "a non-staff POST is refused (member 403, sponsor 403, anonymous 401) and writes nothing", async () => {
    const before = await snapshot();
    const out: string[] = [];
    for (const who of [FILER, "sponsor"] as Role[]) {
      const r = await http("POST", `/api/clubs/${dbId}/reconcile`, who, {});
      eq(r.status, 403, `${who} POST status`);
      out.push(String(r.json?.error ?? "").slice(0, 50));
    }
    const anon = await http("POST", `/api/clubs/${dbId}/reconcile`, null, {});
    eq(anon.status, 401, "anonymous POST status");
    const nf = await http("GET", `/api/clubs/00000000-0000-4000-8000-000000000000/reconcile`, null);
    eq(nf.status, 404, "unknown club");
    eq(await snapshot(), before, "database after refused POSTs");
    return out[0];
  });

  // ── 7. the repair ────────────────────────────────────────────────────────
  let firstRepairAt = 0;
  await check("7", "POST as an approver repairs: A paid with the real payout tx + two approvals with real signatures, B rejected; all chain-sync, none simulated", async () => {
    const r = await http("POST", `/api/clubs/${dbId}/reconcile`, "approver1", {});
    firstRepairAt = Date.now();
    assert(r.status === 200 && r.json, `POST reconcile -> ${r.status} ${r.text.slice(0, 300)}`);
    const rep = r.json as unknown as ReconcileReport;
    eq(rep.mode, "repair", "mode");
    eq(rep.inSync, false, "inSync (this run found drift)");
    eq(shapeOf(rep.repaired), expectedShape(), "repaired");
    eq(shapeOf(rep.drift), expectedShape(), "drift");
    eq(rep.unrepairable, [], "unrepairable");
    eq(rep.vault, { chain: Number(DEPOSIT - usdc(120)), expected: Number(DEPOSIT - usdc(120)), diff: 0 }, "vault after repair");

    const ra = await claimRow(A.claimId);
    eq(ra.status, "paid", "A status");
    eq(ra.tx_pay, sigs.a2, "A tx_pay is the second approval (the payout)");
    const ea = await claimEvents(A.claimId);
    const approved = ea.filter((e) => e.kind === "approved");
    eq(approved.map((e) => e.tx_sig), [sigs.a1, sigs.a2], "A approval signatures, in order");
    eq(approved.map((e) => e.data.approver), [pubs.approver1, pubs.approver2], "A approvers");
    eq(approved.map((e) => e.data.approvals), [1, 2], "A approval counts");
    const paid = ea.filter((e) => e.kind === "paid");
    eq(paid.map((e) => e.tx_sig), [sigs.a2], "A paid event signature");
    const rb = await claimRow(B.claimId);
    eq(rb.status, "rejected", "B status");
    const eb = (await claimEvents(B.claimId)).filter((e) => e.kind === "rejected");
    eq(eb.map((e) => e.tx_sig), [sigs.b], "B rejected event signature");
    eq(eb[0].data.by, pubs.approver2, "B rejected by");
    for (const e of [...approved, ...paid, ...eb]) {
      eq(e.data.source, "chain-sync", `event ${e.kind} data.source`);
      assert(e.data.simulated === undefined, `event ${e.kind} must not be marked simulated`);
    }
    // the public view agrees (approved_by from the chain bitmap / events, not simulated)
    const pc = (await http("GET", `/api/claims/${A.claimId}`, "admin")).json?.claim as Json | undefined;
    assert(pc && pc.status === "paid" && pc.simulated !== true, `GET /api/claims/A: ${JSON.stringify(pc && { status: pc.status, simulated: pc.simulated })}`);
    return `${rep.repaired.length} repairs`;
  });

  // ── 8. idempotent ────────────────────────────────────────────────────────
  await check("8", "a repeat POST right away is throttled (shared result, no second repair); after 10 s a second run is in sync with zero repairs and changes nothing", async () => {
    const [x, y] = await Promise.all([1, 2].map(() => http("POST", `/api/clubs/${dbId}/reconcile`, "admin", {})));
    for (const r of [x, y]) {
      assert(r.status === 200, `throttled POST -> ${r.status}`);
      eq((r.json as unknown as ReconcileReport).throttled, true, "throttled flag");
    }
    await sleep(Math.max(0, firstRepairAt + 10_500 - Date.now()));
    const before = await snapshot();
    const r = await http("POST", `/api/clubs/${dbId}/reconcile`, "admin", {});
    assert(r.status === 200 && r.json, `POST reconcile -> ${r.status} ${r.text.slice(0, 300)}`);
    firstRepairAt = Date.now();
    const rep = r.json as unknown as ReconcileReport;
    assert(!rep.throttled, "the second run was served from the throttle cache");
    eq(rep.inSync, true, "inSync");
    eq(rep.repaired.length, 0, "repaired");
    eq(rep.drift.length, 0, "drift");
    eq(rep.unrepairable.length, 0, "unrepairable");
    eq(await snapshot(), before, "database after the second run");
    const g = (await http("GET", `/api/clubs/${dbId}/reconcile`, null)).json as unknown as ReconcileReport;
    eq(g.inSync, true, "dry-run inSync");
    return "in sync, 0 repairs, nothing changed";
  });

  // ── 9. a corrupted row heals ─────────────────────────────────────────────
  await check("9", "corrupt the database (A set back to pending): the dry run sees it, the repair restores paid + the payout tx from the chain with a chain-sync event", async () => {
    const upd = await db.from("claims").update({ status: "agent_approved", tx_pay: null }).eq("id", A.claimId);
    assert(!upd.error, `corrupting update: ${upd.error?.message}`);
    eq((await claimRow(A.claimId)).status, "agent_approved", "corrupted A");
    await sleep(3_300); // the dry-run report is cached for 3 s
    const dry = (await http("GET", `/api/clubs/${dbId}/reconcile`, null)).json as unknown as ReconcileReport;
    eq(dry.inSync, false, "dry-run inSync after corruption");
    assert(dry.drift.some((d) => d.claimId === A.claimId && d.kind === "status_drift" && d.txSig === sigs.a2), `dry-run drift: ${JSON.stringify(dry.drift)}`);
    await sleep(Math.max(0, firstRepairAt + 10_500 - Date.now()));
    const r = await http("POST", `/api/clubs/${dbId}/reconcile`, "admin", {});
    assert(r.status === 200 && r.json, `POST reconcile -> ${r.status} ${r.text.slice(0, 300)}`);
    const rep = r.json as unknown as ReconcileReport;
    assert(!rep.throttled, "served from the throttle cache");
    assert(rep.repaired.some((d) => d.claimId === A.claimId && d.kind === "status_drift"), `repaired: ${JSON.stringify(rep.repaired)}`);
    eq(rep.unrepairable.length, 0, "unrepairable");
    const ra = await claimRow(A.claimId);
    eq(ra.status, "paid", "A restored");
    eq(ra.tx_pay, sigs.a2, "A tx_pay restored");
    const ev = (await claimEvents(A.claimId)).filter((e) => e.data.source === "chain-sync" && e.kind === "reconciled");
    eq(ev.length, 1, "reconciled events");
    eq(ev[0].tx_sig, sigs.a2, "reconciled event signature");
    eq(ev[0].data.to, "paid", "reconciled event target");
    const again = (await http("GET", `/api/clubs/${dbId}/reconcile`, null)).json as unknown as ReconcileReport;
    eq(again.inSync, true, "in sync after the repair");
    return "A restored to paid";
  });

  await finish();
}

async function finish() {
  const w = Math.max(...rows.map((r) => r.name.length), 10);
  console.log("\n" + "ID".padEnd(4) + "Result  " + "Check");
  console.log("-".repeat(Math.min(w + 14, 150)));
  for (const r of rows) console.log(`${r.id.padEnd(4)}${(r.ok ? "PASS" : "FAIL").padEnd(8)}${r.name}${r.ok ? "" : `\n${" ".repeat(12)}-> ${r.detail}`}`);
  const failed = rows.filter((r) => !r.ok).length;
  console.log(`\n${rows.length - failed}/${rows.length} passed${failed ? `, ${failed} FAILED` : ""}`);
  if (cleanup && !failed && !process.env.RECONCILE_KEEP) {
    await cleanup().catch(() => undefined);
    console.log("Reconcile-check club removed from Supabase (RECONCILE_KEEP=1 keeps it).");
  }
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(`reconcile check crashed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
  rows.push({ id: "!", name: "check harness", ok: false, detail: e instanceof Error ? e.message : String(e) });
  void finish();
});
