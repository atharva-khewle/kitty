/**
 * Local check for appeals (a member answers an AI flag, approvers decide), on the REAL local chain through the REAL app API.
 *
 *   npm run dev                      # the app on :3000 (store Supabase, chain live, mock extractor)
 *   npm run appeals:local            # this script; prints PASS/FAIL per check and exits 1 on any failure
 *
 * It creates its OWN club ("E2E-appeals <run id>": excluded from the landing page and public stats, and not touched by the
 * e2e script's "E2E %" purge), funds the vault, files one small claim that the agent pays by itself and one bar-bill claim
 * that the mock reader flags (blocked keyword), and checks:
 *   - control characters and bad lengths are handled (400), the member's appeal is accepted (200) and stored cleaned
 *   - a second appeal is 409, another wallet gets 403, an appeal on an auto-paid claim is 409, no token is 401
 *   - an approver's club view and GET /api/claims/<id> show the appeal; the public view and the public events do not
 *   - both approvers then approve on chain (like demo:approve), the claim is paid and the appeal stays in its history
 * The club is removed from Supabase again after a fully green run (APPEALS_KEEP=1 keeps it; a failing run always keeps it).
 * Nothing leaves this machine.
 */
import { randomBytes } from "node:crypto";
import { address, type Address } from "@solana/kit";
import { describeTxError } from "@/lib/kitty-errors";
import { fetchMaybeClaim, findClubPda, getAddMemberInstructionAsync, getApproveClaimInstructionAsync, getInitClubInstructionAsync, getSetBudgetInstructionAsync, popcount } from "@/lib/kitty-program";
import type { ClubDetail } from "@/lib/types";
import { BASE, clubDetail, fixtureBytes, http, loadActors, mirrored, pubs, signers, submitClaim, withNoise } from "./lib/api";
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
  tokenBalance,
  usdc,
  waitForRpc,
  type Role,
} from "./lib/local";
import { depositTagged } from "./lib/sponsors";

loadEnvLocal();
const runId = randomBytes(3).toString("hex");
const CLUB_PREFIX = "E2E-appeals";
/** a wallet of its own (keys/local/appeals-check.json, created on first use): the agent flags split purchases per member across clubs */
const FILER = "appeals-check" as Role;
const WANT = "Team dinner after the workshop, the organiser said yes";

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

async function main() {
  assertLocalRpc();
  const programId = programIdFromIdl();
  const rpc = createRpc(rpcUrl());
  await waitForRpc(rpc);
  await loadActors();
  signers[FILER] = await signerFor("appeals-check");
  pubs[FILER] = signers[FILER].address;
  console.log(`Kitty appeals check on localnet   run ${runId}   app ${BASE}   rpc ${rpcUrl()}\n`);

  let mint = "" as Address;
  await check("0", "app is live: chain live, Supabase store, agent key = seeded agent, mock extractor", async () => {
    const r = await http("GET", "/api/config", null);
    assert(r.status === 200 && r.json, `GET /api/config -> ${r.status}; is \`npm run dev\` running on ${BASE}?`);
    eq(r.json.chain, "live", "chain");
    eq(r.json.store, "supabase", "store");
    eq(r.json.programId, programId, "program id");
    eq(r.json.agentWallet, pubs.agent, "agent wallet");
    assert(r.json.agent === "mock", "this check relies on the labelled MOCK extractor (fixture file names drive the extraction). Restart `npm run dev` without ANTHROPIC_API_KEY / FIRECRAWL_API_KEY.");
    mint = address(r.json.usdcMint);
    return `mint ${mint.slice(0, 6)}…`;
  });
  if (!mint) return finish();

  const db = (await import("@/server/supabase")).getServiceClient();
  cleanup = async () => {
    await db.from("clubs").delete().like("name", `${CLUB_PREFIX} %`);
    await db.from("claims").update({ phash: null }).like("note", "appeals:%");
  };
  await db.from("clubs").delete().like("name", `${CLUB_PREFIX} %`);
  await db.from("claims").update({ phash: null }).not("phash", "is", null).like("note", "appeals:%");

  // ── 1. setup: a fresh club (2 approvers, threshold 2, auto-pay limit 25), one member, a funded vault ─────────────
  const clubId = Math.floor(Date.now() / 1000) * 1000 + Math.floor(Math.random() * 1000);
  const clubName = `${CLUB_PREFIX} ${runId}`;
  const categories = [{ id: 0, name: "Food", capMinor: Number(usdc(300)), periodSecs: 7 * 86_400 }];
  const state: { dbId?: string; clubPda?: Address } = {};
  const ok1 = await check("1", "setup: init_club + budget + the filing member + a 100 USDC deposit, mirrored via /api/clubs + /api/members", async () => {
    const clubPda = await findClubPda(clubId, programId);
    const init = await getInitClubInstructionAsync({ admin: signers.admin, mint, clubId, name: clubName, approvers: [pubs.approver1, pubs.approver2], threshold: 2, autoPayLimit: usdc(25), agent: pubs.agent, programId });
    const sInit = (await sendInstructions({ rpc, payer: signers.admin, instructions: [init] })).signature;
    const budgets = await Promise.all(categories.map((c) => getSetBudgetInstructionAsync({ admin: signers.admin, club: clubPda, categoryId: c.id, name: c.name, cap: c.capMinor, periodSecs: c.periodSecs, programId })));
    const sBud = (await sendInstructions({ rpc, payer: signers.admin, instructions: budgets })).signature;
    const addMember = await getAddMemberInstructionAsync({ admin: signers.admin, club: clubPda, wallet: pubs[FILER], payout: pubs[FILER], programId });
    const sMem = (await sendInstructions({ rpc, payer: signers.admin, instructions: [addMember] })).signature;
    if ((await tokenBalance(rpc, pubs.sponsor, mint)) < usdc(100)) {
      const authority = await signerFor("mint-authority");
      await sendInstructions({ rpc, payer: authority, instructions: [await createAtaIdempotentInstruction(authority, pubs.sponsor, mint), await mintToInstruction(mint, pubs.sponsor, authority, usdc(5_000))] });
    }
    const policy = { approvers: [pubs.approver1, pubs.approver2], threshold: 2, autoPayLimitMinor: Number(usdc(25)), categories, blockedKeywords: ["alcohol", "beer", "wine"], dateWindowDays: 60, homeCurrency: "INR" };
    const created = await http("POST", "/api/clubs", "admin", { name: clubName, adminWallet: pubs.admin, agentWallet: pubs.agent, mint, onchainId: clubId, policyText: "appeals check club", policy, txs: { init: sInit, budgets: [sBud] } });
    assert(created.status === 201 && created.json?.club?.id, `POST /api/clubs -> ${created.status} ${created.text.slice(0, 300)}`);
    const dbId = created.json.club.id as string;
    const m = await http("POST", "/api/members", "admin", { clubId: dbId, wallet: pubs[FILER], payout: pubs[FILER], displayName: "Appeals check member", txSig: sMem });
    assert(m.status === 200 && m.json?.member?.status === "active", `POST /api/members -> ${m.status} ${m.text.slice(0, 200)}`);
    const dep = await depositTagged({ rpc, programId, clubPda, mint, clubDbId: dbId, who: "sponsor", amountMinor: usdc(100), sponsor: { name: "Appeals Fund", earmark: [] } });
    assert(dep.res.status === 200, `deposit -> ${dep.res.status} ${dep.res.text.slice(0, 200)}`);
    state.dbId = dbId;
    state.clubPda = clubPda;
    return `club ${String(clubPda).slice(0, 6)}… db ${dbId.slice(0, 8)}…`;
  });
  if (!ok1) return finish();
  const dbId = state.dbId!;
  void state.clubPda;

  // ── 2. one auto-paid claim and one flagged claim ─────────────────────────
  const ids: { paid?: string; flagged?: string; flaggedPda?: string } = {};
  const receipt = async (base: string, fixture: string, letter: string) => ({ bytes: withNoise(await mirrored(fixtureBytes(fixture))), filename: `${base}~${runId}${letter}.jpg` });
  const ok2 = await check("2", "file a small claim the agent auto-pays and a bar-bill claim the agent flags (blocked keyword)", async () => {
    const a = await receipt("snack-box", "snack-box.jpg", "a");
    const paid = await submitClaim({ clubDbId: dbId, who: FILER, bytes: a.bytes, filename: a.filename, amountUsdc: 6.5, categoryId: 0, note: `appeals:${runId} small` });
    assert(paid.result, `small claim: HTTP ${paid.status} ${paid.error ?? ""}`);
    eq(paid.result.status, "paid", "small claim status");
    ids.paid = paid.result.claimId as string;
    const b = await receipt("bar-bill", "bar-bill.jpg", "b");
    const flagged = await submitClaim({ clubDbId: dbId, who: FILER, bytes: b.bytes, filename: b.filename, amountUsdc: 18, categoryId: 0, note: `appeals:${runId} bar` });
    assert(flagged.result, `bar-bill claim: HTTP ${flagged.status} ${flagged.error ?? ""}`);
    eq(flagged.result.status, "agent_flagged", `bar-bill status (reasons: ${((flagged.result.reasons ?? []) as { code: string }[]).map((x) => x.code).join(",")})`);
    ids.flagged = flagged.result.claimId as string;
    const got = await http("GET", `/api/claims/${ids.flagged}`, "approver1");
    ids.flaggedPda = got.json?.claim?.claim_pda;
    assert(ids.flaggedPda, "the flagged claim has no on-chain account");
    eq(got.json?.appeal, null, "no appeal yet (GET /api/claims/[id])");
    return `paid ${ids.paid.slice(0, 8)}…, flagged ${ids.flagged.slice(0, 8)}…`;
  });
  if (!ok2) return finish();
  const flaggedId = ids.flagged!;
  const appealUrl = `/api/claims/${flaggedId}/appeal`;

  // ── 3. validation, then the member's appeal ───────────────────────────────
  await check("3", "bad notes are rejected (400); the member's appeal is accepted (200) and stored as plain text", async () => {
    for (const [what, note] of [
      ["empty", ""],
      ["blank after cleaning", " \n\t "],
      ["too long", "x".repeat(281)],
      ["not text", 42],
    ] as const) {
      const r = await http("POST", appealUrl, FILER, { note });
      eq(r.status, 400, `${what} -> status (${r.text.slice(0, 120)})`);
    }
    const none = await http("POST", appealUrl, null, { note: "no token" });
    eq(none.status, 401, "no token -> status");
    const r = await http("POST", appealUrl, FILER, { note: "  Team dinner\u0000 after the\nworkshop,\tthe organiser said yes  " });
    assert(r.status === 200, `appeal -> ${r.status} ${r.text.slice(0, 200)}`);
    eq(r.json?.claim?.appeal?.note, WANT, "stored note (control characters stripped)");
    eq(r.json?.claim?.status, "agent_flagged", "still waiting for approvers");
    const max = await http("POST", `/api/claims/${ids.paid}/appeal`, FILER, { note: "x".repeat(280) });
    eq(max.status, 409, "280 characters is valid (so the paid claim answers 409, not 400)");
  });

  await check("4", "a second appeal is 409; another wallet is 403; an appeal on the auto-paid claim is 409", async () => {
    const again = await http("POST", appealUrl, FILER, { note: "one more try" });
    eq(again.status, 409, `second appeal -> ${again.text.slice(0, 120)}`);
    const other = await http("POST", appealUrl, "member1", { note: "not my claim" });
    eq(other.status, 403, "another wallet");
    const approver = await http("POST", appealUrl, "approver1", { note: "approvers do not appeal for members" });
    eq(approver.status, 403, "an approver");
    const paid = await http("POST", `/api/claims/${ids.paid}/appeal`, FILER, { note: "this one was paid" });
    eq(paid.status, 409, `auto-paid claim -> ${paid.text.slice(0, 160)}`);
  });

  await check("5", "an approver sees the appeal (GET /api/claims/[id] and the club view); the public view and public events do not", async () => {
    const got = await http("GET", `/api/claims/${flaggedId}`, "approver1");
    eq(got.json?.appeal?.note, WANT, "GET /api/claims/[id] appeal.note");
    assert(typeof got.json?.appeal?.at === "string", "appeal.at is a timestamp");
    const detail = await clubDetail(dbId, "approver1");
    eq(detail.claims.find((x) => x.id === flaggedId)?.appeal?.note, WANT, "club view appeal.note (approver)");
    eq((await clubDetail(dbId, FILER)).claims.find((x) => x.id === flaggedId)?.appeal?.note, WANT, "club view appeal.note (the member)");
    eq(detail.claims.find((x) => x.id === ids.paid)?.appeal, null, "the other claim has none");
    const pub = await http("GET", `/api/clubs/${dbId}`, null);
    const pc = (pub.json as unknown as ClubDetail).claims.find((x) => x.id === flaggedId);
    assert(pc && !pc.appeal && !pc.staff, "the public view has no appeal and no private fields");
    assert(!pub.text.includes("organiser said yes"), "the appeal text is nowhere in the public response");
    const ev = detail.events.find((e) => e.kind === "appealed" && e.claim_id === flaggedId);
    assert(ev, "an `appealed` event is in the feed");
    eq(Object.keys(ev.data).length, 0, "the event carries no text");
    const stored = await db.from("events").select("data").eq("claim_id", flaggedId).eq("kind", "appealed");
    assert(!JSON.stringify(stored.data).includes("organiser"), "the stored event has no text either");
  });

  // ── 6. both approvers approve on chain; the claim is paid and the appeal stays ──────────────────────────────────
  await check("6", "two approvers approve on chain (approve_claim) and the claim is paid; the appeal is still in its history", async () => {
    const cfg = (await http("GET", "/api/config", null)).json as unknown as { usdcMint: string };
    const before = await tokenBalance(rpc, pubs[FILER], mint);
    for (const who of ["approver1", "approver2"] as const) {
      const c = await fetchMaybeClaim(rpc, address(ids.flaggedPda!));
      assert(c, "claim account missing on chain");
      const ix = await getApproveClaimInstructionAsync({ approver: signers[who], club: c.club, claim: address(ids.flaggedPda!), categoryId: c.categoryId, mint: address(cfg.usdcMint), payee: c.payee, programId });
      let sig: string;
      try {
        sig = (await sendInstructions({ rpc, payer: signers[who], instructions: [ix] })).signature;
      } catch (e) {
        throw new Error(`${who}: transaction failed: ${describeTxError(e)}`);
      }
      const r = await http("POST", `/api/claims/${flaggedId}/decision`, who, { action: "approve", txSig: sig });
      assert(r.status === 200, `${who} decision -> ${r.status} ${r.text.slice(0, 200)}`);
    }
    const after = await fetchMaybeClaim(rpc, address(ids.flaggedPda!));
    eq(after ? popcount(after.approvals) : -1, 2, "approvals on chain");
    const got = await http("GET", `/api/claims/${flaggedId}`, "approver1");
    eq(got.json?.claim?.status, "paid", "claim status");
    eq(got.json?.appeal?.note, WANT, "appeal kept after payment");
    const detail = await clubDetail(dbId, "approver2");
    assert(detail.events.some((e) => e.kind === "appealed" && e.claim_id === flaggedId), "the appealed event is still in the history");
    eq(detail.claims.find((x) => x.id === flaggedId)?.appeal?.note, WANT, "club view keeps the appeal");
    const late = await http("POST", appealUrl, FILER, { note: "too late" });
    eq(late.status, 409, "an appeal on a paid claim");
    const gained = (await tokenBalance(rpc, pubs[FILER], mint)) - before;
    eq(Number(gained), Number(usdc(18)), "the member received the 18 USDC");
    return `paid ${fmtUsdc(gained)} USDC`;
  });

  await finish();
}

async function finish() {
  const w = Math.max(...rows.map((r) => r.name.length), 10);
  console.log("\n" + "ID".padEnd(4) + "Result  " + "Check");
  console.log("-".repeat(Math.min(w + 14, 130)));
  for (const r of rows) console.log(`${r.id.padEnd(4)}${(r.ok ? "PASS" : "FAIL").padEnd(8)}${r.name}${r.ok ? "" : `\n${" ".repeat(12)}-> ${r.detail}`}`);
  const failed = rows.filter((r) => !r.ok).length;
  console.log(`\n${failed ? "FAIL" : "PASS"}: ${rows.length - failed}/${rows.length} checks passed${failed ? `, ${failed} FAILED` : ""}`);
  if (cleanup && !failed && !process.env.APPEALS_KEEP) {
    await cleanup().catch(() => undefined);
    console.log(`Appeals-check club removed from Supabase (APPEALS_KEEP=1 keeps it).`);
  }
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(`appeals check crashed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
  rows.push({ id: "!", name: "check harness", ok: false, detail: e instanceof Error ? e.message : String(e) });
  void finish();
});
