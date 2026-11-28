/**
 * Local check for the policy what-if simulator and the history-aware anomaly signals, on the REAL local chain through
 * the REAL app API.
 *
 *   npm run dev                      # the app on :3000 (store Supabase, chain live, mock extractor)
 *   npm run whatif:local             # this script; prints PASS/FAIL per check and exits 1 on any failure
 *
 * It creates its OWN club ("E2E-whatif <run id>"), funds it, files four claims through the API (three auto-paid, one
 * above the auto-pay limit), then calls POST /api/clubs/<id>/policy/simulate with a lower auto-pay limit and with a new
 * blocked keyword and asserts the before/after lists and totals. It also asserts the anomaly signals stay silent in this
 * young club and runs the anomaly check over synthetic history. The club is purged after a fully green run
 * (WHATIF_KEEP=1 keeps it). Nothing leaves this machine.
 */
import { randomBytes } from "node:crypto";
import { address, type Address } from "@solana/kit";
import { checks } from "@kitty/agent";
import { fetchMaybeClub, findClubPda, getAddMemberInstructionAsync, getInitClubInstructionAsync, getSetBudgetInstructionAsync } from "@/lib/kitty-program";
import { BASE, fixtureBytes, http, loadActors, mirrored, pubs, signers, submitClaim, withNoise } from "./lib/api";
import { assertLocalRpc, createAtaIdempotentInstruction, createRpc, loadEnvLocal, mintToInstruction, programIdFromIdl, rpcUrl, sendInstructions, signerFor, tokenBalance, usdc, waitForRpc, type Role } from "./lib/local";
import { sendDepositTx, recordDeposit } from "./lib/sponsors";

loadEnvLocal();
const runId = randomBytes(3).toString("hex");
const CLUB_PREFIX = "E2E-whatif";
/** own wallet: the agent flags split purchases per member + vendor + day across clubs, so do not reuse member1/2 */
const FILER = "whatif-check" as Role;

interface Row {
  id: string;
  name: string;
  ok: boolean;
  detail: string;
}
const rows: Row[] = [];
let cleanup: (() => Promise<void>) | null = null;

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

interface SimClaim {
  id: string;
  amountMinor: number;
  changed: boolean;
  transition: string;
  before: { route: string };
  after: { route: string; reasonCodes: string[] };
}
interface Bucket {
  count: number;
  minor: number;
}
interface Sim {
  claims: SimClaim[];
  totals: { claims: number; changed: Bucket; autoPaidBefore: Bucket; autoPaidAfter: Bucket; autoPaidDeltaMinor: number; flaggedAfter: Bucket; byTransition: Record<string, Bucket> };
  approximations: string[];
  note: string;
}

async function main() {
  assertLocalRpc();
  const programId = programIdFromIdl();
  const rpc = createRpc(rpcUrl());
  await waitForRpc(rpc);
  await loadActors();
  signers[FILER] = await signerFor("whatif-check");
  pubs[FILER] = signers[FILER].address;
  console.log(`Kitty what-if check on localnet   run ${runId}   app ${BASE}   rpc ${rpcUrl()}\n`);

  let mint = "" as Address;
  await check("0", "app is live: chain live, Supabase store, mock extractor", async () => {
    const r = await http("GET", "/api/config", null);
    assert(r.status === 200 && r.json, `GET /api/config -> ${r.status}; is \`npm run dev\` running on ${BASE}?`);
    eq(r.json.chain, "live", "chain");
    eq(r.json.store, "supabase", "store");
    eq(r.json.programId, programId, "program id");
    assert(r.json.agent === "mock", "this check relies on the labelled MOCK extractor. Restart `npm run dev` without ANTHROPIC_API_KEY / FIRECRAWL_API_KEY.");
    mint = address(r.json.usdcMint);
  });
  if (!mint) return finish();

  const db = (await import("@/server/supabase")).getServiceClient();
  cleanup = async () => {
    await db.from("clubs").delete().like("name", `${CLUB_PREFIX} %`);
    await db.from("claims").update({ phash: null }).like("note", "whatif:%");
  };
  await db.from("clubs").delete().like("name", `${CLUB_PREFIX} %`);
  await db.from("claims").update({ phash: null }).not("phash", "is", null).like("note", "whatif:%");

  const clubId = Math.floor(Date.now() / 1000) * 1000 + Math.floor(Math.random() * 1000);
  const clubName = `${CLUB_PREFIX} ${runId}`;
  const categories = [
    { id: 0, name: "Food", capMinor: Number(usdc(300)), periodSecs: 7 * 86_400 },
    { id: 1, name: "Venue", capMinor: Number(usdc(800)), periodSecs: 30 * 86_400 },
    { id: 2, name: "Printing", capMinor: Number(usdc(60)), periodSecs: 0 },
    { id: 3, name: "Travel", capMinor: Number(usdc(200)), periodSecs: 0 },
  ];
  const [FOOD, VENUE, PRINTING, TRAVEL] = [0, 1, 2, 3];
  const state: { dbId?: string; clubPda?: Address } = {};
  const ok1 = await check("1", "setup: init_club + 4 budgets + member + funded vault, mirrored via /api/clubs + /api/members", async () => {
    const clubPda = await findClubPda(clubId, programId);
    const init = await getInitClubInstructionAsync({ admin: signers.admin, mint, clubId, name: clubName, approvers: [pubs.approver1, pubs.approver2], threshold: 2, autoPayLimit: usdc(25), agent: pubs.agent, programId });
    const sInit = (await sendInstructions({ rpc, payer: signers.admin, instructions: [init] })).signature;
    const budgets = await Promise.all(categories.map((c) => getSetBudgetInstructionAsync({ admin: signers.admin, club: clubPda, categoryId: c.id, name: c.name, cap: c.capMinor, periodSecs: c.periodSecs, programId })));
    const sBud = (await sendInstructions({ rpc, payer: signers.admin, instructions: budgets })).signature;
    const addMember = await getAddMemberInstructionAsync({ admin: signers.admin, club: clubPda, wallet: pubs[FILER], payout: pubs[FILER], programId });
    const sMem = (await sendInstructions({ rpc, payer: signers.admin, instructions: [addMember] })).signature;
    if ((await tokenBalance(rpc, pubs.sponsor, mint)) < usdc(300)) {
      const authority = await signerFor("mint-authority");
      await sendInstructions({ rpc, payer: authority, instructions: [await createAtaIdempotentInstruction(authority, pubs.sponsor, mint), await mintToInstruction(mint, pubs.sponsor, authority, usdc(5_000))] });
    }
    const policy = { approvers: [pubs.approver1, pubs.approver2], threshold: 2, autoPayLimitMinor: Number(usdc(25)), categories, blockedKeywords: ["alcohol", "beer", "wine"], dateWindowDays: 60, homeCurrency: "INR" };
    const created = await http("POST", "/api/clubs", "admin", { name: clubName, adminWallet: pubs.admin, agentWallet: pubs.agent, mint, onchainId: clubId, policyText: "whatif check club", policy, txs: { init: sInit, budgets: [sBud] } });
    assert(created.status === 201 && created.json?.club?.id, `POST /api/clubs -> ${created.status} ${created.text.slice(0, 300)}`);
    const dbId = created.json.club.id as string;
    const m = await http("POST", "/api/members", "admin", { clubId: dbId, wallet: pubs[FILER], payout: pubs[FILER], displayName: "Whatif check member", txSig: sMem });
    assert(m.status === 200 && m.json?.member?.status === "active", `POST /api/members -> ${m.status} ${m.text.slice(0, 200)}`);
    const sig = await sendDepositTx({ rpc, programId, clubPda, mint, who: "sponsor", amountMinor: usdc(200) });
    const dep = await recordDeposit({ clubDbId: dbId, who: "sponsor", amountMinor: usdc(200), txSig: sig });
    assert(dep.status === 200 && dep.json?.ok === true, `deposit -> ${dep.status} ${dep.text.slice(0, 200)}`);
    assert((await fetchMaybeClub(rpc, clubPda)) !== null, "club account missing");
    state.dbId = dbId;
    state.clubPda = clubPda;
    return `db ${dbId.slice(0, 8)}…`;
  });
  if (!ok1) return finish();
  const dbId = state.dbId!;

  // ── 2. four claims ──────────────────────────────────────────────────────
  const plan = [
    { key: "cafe", label: "cafe 4.90 Food", base: "cafe-bill", fixture: "cafe-bill.jpg", letter: "a", amount: 4.9, category: FOOD, status: "paid" },
    { key: "print", label: "printing 10.00", base: "print-shop", fixture: "print-shop.jpg", letter: "b", amount: 10, category: PRINTING, status: "paid" },
    { key: "cab", label: "cab 15.00 Travel", base: "cab-ride", fixture: "cab-ride.jpg", letter: "c", amount: 15, category: TRAVEL, status: "paid" },
    { key: "venue", label: "venue 120.00 (above the limit)", base: "venue-invoice", fixture: "venue-invoice.jpg", letter: "d", amount: 120, category: VENUE, status: "agent_approved" },
  ];
  const filed = new Map<string, string>(); // plan key -> claim id
  let allReasons: string[] = [];
  await check("2", "file 4 claims through the real API: 3 auto-paid, 1 above the auto-pay limit", async () => {
    for (const p of plan) {
      const bytes = withNoise(await mirrored(fixtureBytes(p.fixture)));
      const res = await submitClaim({ clubDbId: dbId, who: FILER, bytes, filename: `${p.base}~${runId}${p.letter}.jpg`, amountUsdc: p.amount, categoryId: p.category, note: `whatif:${runId} ${p.label}` });
      assert(res.result, `${p.label}: HTTP ${res.status} ${res.error ?? ""}`);
      const codes = ((res.result.reasons ?? []) as { code: string }[]).map((x) => x.code);
      eq(res.result.status, p.status, `${p.label}: status (reasons: ${codes.join(",")})`);
      filed.set(p.key, res.result.claimId as string);
      allReasons = allReasons.concat(codes);
    }
    return plan.map((p) => p.status).join(", ");
  });

  // ── 3. anomaly signals are silent in a young club ───────────────────────
  await check("3", "anomaly signals stay silent in this young club (fewer than 5 samples, fewer than 5 claims in 24h)", async () => {
    assert(filed.size === plan.length, "claims were not all filed (check 2 failed)");
    const fired = allReasons.filter((c) => ["AMOUNT_OUTLIER", "NEW_VENDOR_HIGH_AMOUNT", "CLAIM_BURST"].includes(c));
    eq(fired, [], "anomaly reasons on real claims");
    const d = await http("GET", `/api/clubs/${dbId}`, "admin");
    const stored = ((d.json?.claims ?? []) as { id: string }[]).length;
    eq(stored, plan.length, "claims in the club");
  });

  const simulate = async (body: unknown) => {
    const r = await http("POST", `/api/clubs/${dbId}/policy/simulate`, "admin", body);
    assert(r.status === 200 && r.json, `simulate -> ${r.status} ${r.text.slice(0, 300)}`);
    return r.json as unknown as Sim;
  };
  const byAmount = (s: Sim, amount: number) => s.claims.find((c) => c.amountMinor === Number(usdc(amount)))!;

  // ── 4. identical policy: nothing changes ────────────────────────────────
  await check("4", "simulating today's policy changes nothing; the baseline has 3 auto-paid and 1 awaiting approval", async () => {
    const s = await simulate({ autoPayLimitMinor: Number(usdc(25)) });
    eq(s.totals.claims, 4, "claims replayed");
    eq(s.totals.changed, { count: 0, minor: 0 }, "changed");
    eq(s.totals.autoPaidBefore, { count: 3, minor: Number(usdc(4.9 + 10 + 15)) }, "auto-paid baseline");
    eq(s.claims.map((c) => c.before.route).sort(), ["auto_pay", "auto_pay", "auto_pay", "needs_approval"], "baseline routes");
    assert(/AI extraction is not re-run/.test(s.note) && s.approximations.length > 0, "the response must carry the honest note and the approximations");
  });

  // ── 5. lower auto-pay limit ─────────────────────────────────────────────
  await check("5", "a lower auto-pay limit (8 USDC) moves the 10 and 15 USDC claims from auto-pay to needs approval; totals add up", async () => {
    const s = await simulate({ autoPayLimitMinor: Number(usdc(8)) });
    eq(s.claims.filter((c) => c.changed).map((c) => [c.amountMinor, c.transition]).sort(), [[Number(usdc(10)), "auto_pay -> needs_approval"], [Number(usdc(15)), "auto_pay -> needs_approval"]], "changed claims");
    assert(!byAmount(s, 4.9).changed && !byAmount(s, 120).changed, "the 4.90 and 120 claims must not change");
    eq(s.totals.changed, { count: 2, minor: Number(usdc(25)) }, "changed totals");
    eq(s.totals.autoPaidAfter, { count: 1, minor: Number(usdc(4.9)) }, "auto-paid after");
    eq(s.totals.autoPaidDeltaMinor, -Number(usdc(25)), "auto-paid delta");
    eq(s.totals.byTransition["auto_pay -> needs_approval"], { count: 2, minor: Number(usdc(25)) }, "by transition");
    eq(byAmount(s, 10).after.reasonCodes.includes("ABOVE_AUTO_PAY_LIMIT"), true, "ABOVE_AUTO_PAY_LIMIT replayed");
  });

  // ── 6. new blocked keyword ──────────────────────────────────────────────
  await check("6", 'a new blocked keyword ("chai") flags only the cafe claim (auto-pay -> flagged)', async () => {
    const s = await simulate({ blockedKeywords: ["alcohol", "beer", "wine", "chai"] });
    const moved = s.claims.filter((c) => c.changed);
    eq(moved.map((c) => [c.amountMinor, c.transition]), [[Number(usdc(4.9)), "auto_pay -> flagged"]], "changed claims");
    eq(moved[0]!.after.reasonCodes.includes("BLOCKED_KEYWORD"), true, "BLOCKED_KEYWORD replayed");
    eq(s.totals.changed, { count: 1, minor: Number(usdc(4.9)) }, "changed totals");
    eq(s.totals.autoPaidAfter.count, 2, "auto-paid after");
    eq(s.totals.autoPaidDeltaMinor, -Number(usdc(4.9)), "auto-paid delta");
  });

  // ── 7. access control and validation ────────────────────────────────────
  await check("7", "the simulator is staff-only and validates its input (401 anonymous, 403 member, 400 junk); nothing was changed", async () => {
    eq((await http("POST", `/api/clubs/${dbId}/policy/simulate`, null, { autoPayLimitMinor: 1 })).status, 401, "anonymous");
    eq((await http("POST", `/api/clubs/${dbId}/policy/simulate`, FILER, { autoPayLimitMinor: 1 })).status, 403, "member");
    eq((await http("POST", `/api/clubs/${dbId}/policy/simulate`, "approver1", { autoPayLimitMinor: 1 })).status, 200, "approver");
    eq((await http("POST", `/api/clubs/${dbId}/policy/simulate`, "admin", { autoPayLimitMinor: -5 })).status, 400, "negative limit");
    eq((await http("POST", `/api/clubs/${dbId}/policy/simulate`, "admin", { categories: [{ id: 99, capMinor: 1 }] })).status, 400, "unknown category");
    const d = await http("GET", `/api/clubs/${dbId}`, "admin");
    eq((d.json?.club?.policy ?? d.json?.policy)?.autoPayLimitMinor, Number(usdc(25)), "stored auto-pay limit untouched");
  });

  // ── 8. the anomaly check over synthetic history (pure) ──────────────────
  await check("8", "anomaly signals over synthetic history: fire with enough history, silent without", async () => {
    const policy = { clubName: "x", categories: [{ id: 0, name: "Food", capMinor: 1e9, spentMinor: 0 }], autoPayLimitMinor: 25_000_000, dateWindowDays: 60 };
    const food = [12, 13, 14, 15, 15, 16, 16, 17, 17, 18, 19, 20].map((amountUsd) => ({ categoryId: 0, amountUsd, vendor: "Old Cafe" }));
    const ctx = (amount: number, vendor: string, history: checks.CheckContext["history"]): checks.CheckContext => ({
      receipt: { vendor, date: "2026-11-26", currency: "INR", total: 4800, tax: 0, invoice_no: "x", line_items: [], gstin: null },
      claim: { amountMinor: Math.round(amount * 1e6), categoryId: 0, memberWallet: "m", submittedAt: new Date().toISOString() },
      policy,
      fx: { rate: 0.0113, source: "ecb", total_usd: amount },
      now: new Date(),
      submittedAt: new Date(),
      receiptHash: "",
      fingerprint: "",
      history,
    });
    const codes = (c: checks.CheckContext) => checks.anomalyCheck(c).reasons.map((r) => r.code);
    eq(codes(ctx(54, "New Place", { paid: food, memberClaimsLast24h: 4 })).sort(), ["AMOUNT_OUTLIER", "CLAIM_BURST", "NEW_VENDOR_HIGH_AMOUNT"], "all three fire");
    eq(codes(ctx(54, "New Place", { paid: food.slice(0, 4), memberClaimsLast24h: 0 })), [], "fewer than 5 samples");
    eq(codes(ctx(54, "Old Cafe", { paid: food })), ["AMOUNT_OUTLIER"], "known vendor: outlier only");
    eq(codes(ctx(54, "", { paid: food })), ["AMOUNT_OUTLIER"], "missing vendor: no new-vendor signal");
    eq(codes(ctx(54, "New Place", undefined)), [], "no history at all");
  });

  await finish();
}

async function finish() {
  console.log("\nID  Result  Check");
  for (const r of rows) console.log(`${r.id.padEnd(4)}${(r.ok ? "PASS" : "FAIL").padEnd(8)}${r.name}${r.ok ? "" : `\n${" ".repeat(12)}-> ${r.detail}`}`);
  const failed = rows.filter((r) => !r.ok).length;
  console.log(`\n${failed ? "FAIL" : "PASS"}: ${rows.length - failed}/${rows.length} checks passed${failed ? `, ${failed} FAILED` : ""}`);
  if (cleanup && !failed && !process.env.WHATIF_KEEP) {
    await cleanup().catch(() => undefined);
    console.log("What-if check club removed from Supabase (WHATIF_KEEP=1 keeps it).");
  }
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(`what-if check crashed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
  rows.push({ id: "!", name: "check harness", ok: false, detail: e instanceof Error ? e.message : String(e) });
  void finish();
});
