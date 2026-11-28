/**
 * Local check for tamper-evident books (closing a period), on the REAL local chain through the REAL app API.
 *
 *   npm run dev                      # the app on :3000 (store Supabase, chain live, mock extractor)
 *   npm run close:local              # this script; prints PASS/FAIL per check and exits 1 on any failure
 *
 * It creates its OWN club ("E2E-close <run id>": excluded from the landing page and public stats), deposits, files and
 * auto-pays claims, has one approved by hand (2 of 2 approvers), rejects one and leaves one pending, then CLOSES the
 * period as the admin (one SPL Memo transaction) and checks:
 *   - the memo is on chain with the exact format, and the API recorded the close (once per transaction)
 *   - the public proof API's stored leaves, its current leaves and the memo all give the same Merkle root
 *   - the audit bundle passes the OFFLINE verifier (scripts/verify-bundle.ts, run as a child process: RPC only)
 *   - a close whose memo root differs from the database, a close signed by a non-admin, and an overlapping close are rejected
 *   - replaying a close is idempotent
 *   - TAMPER: change a closed claim's amount in the database -> the proof API says "changed since close" naming that
 *     claim, and the verifier FAILS on a bundle built after the tamper; the row is restored afterwards
 * The club is removed from Supabase after a fully green run (CLOSE_KEEP=1 keeps it; a failing run always keeps it).
 * Nothing leaves this machine.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { address, type Address } from "@solana/kit";
import {
  fetchMaybeClaim,
  findClubPda,
  findVaultPda,
  getAddMemberInstructionAsync,
  getApproveClaimInstructionAsync,
  getInitClubInstructionAsync,
  getRejectClaimInstructionAsync,
  getSetBudgetInstructionAsync,
} from "@/lib/kitty-program";
import { diffLeaves, encodeCloseMemo, merkleRoot, type CloseMemo, type Leaf } from "@/lib/ledger-close";
import { MEMO_PROGRAM, memoInstruction } from "@/lib/sponsor-memo";
import { BASE, fixtureBytes, http, loadActors, mirrored, pubs, signers, submitClaim, withNoise } from "./lib/api";
import {
  WEB_ROOT,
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
const CLUB_PREFIX = "E2E-close";
/** a wallet of its own (keys/local/close-check.json, created on first use) so the agent's per-member split-purchase heuristics never see other checks' claims */
const FILER = "close-check" as Role;

// ───────────────────────────── tiny harness (same shape as check-sponsors.ts) ─────────────────────────────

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

const isoDay = (offsetDays: number) => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

async function main() {
  assertLocalRpc();
  const programId = programIdFromIdl();
  const rpc = createRpc(rpcUrl());
  await waitForRpc(rpc);
  await loadActors();
  signers[FILER] = await signerFor("close-check");
  pubs[FILER] = signers[FILER].address;
  console.log(`Kitty close-period check on localnet   run ${runId}   app ${BASE}   rpc ${rpcUrl()}\n`);

  // ── 0. preflight ─────────────────────────────────────────────────────────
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
    await db.from("claims").update({ phash: null }).like("note", "close:%");
  };
  // earlier runs (a failing run keeps its club): purge them so duplicate checks start clean
  await db.from("clubs").delete().like("name", `${CLUB_PREFIX} %`);
  await db.from("claims").update({ phash: null }).not("phash", "is", null).like("note", "close:%");

  // ── 1. setup ─────────────────────────────────────────────────────────────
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
  const ok1 = await check("1", "setup: init_club + 4 budgets + the filing member, mirrored via /api/clubs + /api/members", async () => {
    const clubPda = await findClubPda(clubId, programId);
    const init = await getInitClubInstructionAsync({ admin: signers.admin, mint, clubId, name: clubName, approvers: [pubs.approver1, pubs.approver2], threshold: 2, autoPayLimit: usdc(25), agent: pubs.agent, programId });
    const sInit = (await sendInstructions({ rpc, payer: signers.admin, instructions: [init] })).signature;
    const budgets = await Promise.all(categories.map((c) => getSetBudgetInstructionAsync({ admin: signers.admin, club: clubPda, categoryId: c.id, name: c.name, cap: c.capMinor, periodSecs: c.periodSecs, programId })));
    const sBud = (await sendInstructions({ rpc, payer: signers.admin, instructions: budgets })).signature;
    const addMember = await getAddMemberInstructionAsync({ admin: signers.admin, club: clubPda, wallet: pubs[FILER], payout: pubs[FILER], programId });
    const sMem = (await sendInstructions({ rpc, payer: signers.admin, instructions: [addMember] })).signature;
    if ((await tokenBalance(rpc, pubs.sponsor, mint)) < usdc(400)) {
      const authority = await signerFor("mint-authority");
      await sendInstructions({ rpc, payer: authority, instructions: [await createAtaIdempotentInstruction(authority, pubs.sponsor, mint), await mintToInstruction(mint, pubs.sponsor, authority, usdc(5_000))] });
    }
    const policy = { approvers: [pubs.approver1, pubs.approver2], threshold: 2, autoPayLimitMinor: Number(usdc(25)), categories, blockedKeywords: ["alcohol", "beer", "wine"], dateWindowDays: 60, homeCurrency: "INR" };
    const created = await http("POST", "/api/clubs", "admin", { name: clubName, adminWallet: pubs.admin, agentWallet: pubs.agent, mint, onchainId: clubId, policyText: "close check club", policy, txs: { init: sInit, budgets: [sBud] } });
    assert(created.status === 201 && created.json?.club?.id, `POST /api/clubs -> ${created.status} ${created.text.slice(0, 300)}`);
    const dbId = created.json.club.id as string;
    const m = await http("POST", "/api/members", "admin", { clubId: dbId, wallet: pubs[FILER], payout: pubs[FILER], displayName: "Close check member", txSig: sMem });
    assert(m.status === 200 && m.json?.member?.status === "active", `POST /api/members -> ${m.status} ${m.text.slice(0, 200)}`);
    state.dbId = dbId;
    state.clubPda = clubPda;
    const list = await http("GET", `/api/clubs/${dbId}/closes`, null);
    assert(list.status === 200 && Array.isArray(list.json?.closes) && list.json.closes.length === 0, `a new club should have no closes: ${list.text.slice(0, 200)}`);
    return `club ${String(clubPda).slice(0, 6)}… db ${dbId.slice(0, 8)}…`;
  });
  if (!ok1) return finish();
  const dbId = state.dbId!;
  const clubPda = state.clubPda!;
  const vault = await findVaultPda(clubPda, programId);
  void vault;

  // ── 2. two tagged deposits ───────────────────────────────────────────────
  const depSigs: string[] = [];
  await check("2", "two deposits from the sponsor wallet (150 general, 30 earmarked to Food), recorded via the API", async () => {
    for (const d of [
      { name: "Campus Tech Fund", amount: usdc(150), earmark: [] as number[] },
      { name: "Alumni Circle", amount: usdc(30), earmark: [FOOD] },
    ]) {
      const r = await depositTagged({ rpc, programId, clubPda, mint, clubDbId: dbId, who: "sponsor", amountMinor: d.amount, sponsor: { name: d.name, earmark: d.earmark } });
      assert(r.res.status === 200 && r.res.json?.ok === true, `deposit "${d.name}" -> ${r.res.status} ${r.res.text.slice(0, 300)}`);
      depSigs.push(r.sig);
    }
    return "150 + 30 USDC";
  });

  // ── 3. claims: 3 auto-paid, 1 approved by hand, 1 rejected, 1 left pending ─────────
  const receiptOf = async (base: string, fixture: string, letter: string) => ({ bytes: withNoise(await mirrored(fixtureBytes(fixture))), filename: `${base}~${runId}${letter}.jpg` });
  const file = async (label: string, base: string, fixture: string, letter: string, amount: number, category: number) => {
    const r = await receiptOf(base, fixture, letter);
    const res = await submitClaim({ clubDbId: dbId, who: FILER, bytes: r.bytes, filename: r.filename, amountUsdc: amount, categoryId: category, note: `close:${runId} ${label}` });
    assert(res.result, `${label}: HTTP ${res.status} ${res.error ?? ""}`);
    return res.result;
  };
  const claimIds: Record<string, string> = {};
  const approveTx = async (approver: "approver1" | "approver2", claimPda: string) => {
    const c = (await fetchMaybeClaim(rpc, address(claimPda)))!;
    const ix = await getApproveClaimInstructionAsync({ approver: signers[approver], club: clubPda, claim: address(claimPda), categoryId: c.categoryId, mint, payee: c.payee as Address, programId });
    return (await sendInstructions({ rpc, payer: signers[approver], instructions: [ix] })).signature;
  };
  const decision = (who: "approver1" | "approver2", claimId: string, action: "approve" | "reject", txSig: string) => http("POST", `/api/claims/${claimId}/decision`, who, { action, txSig });
  const claimRow = async (id: string) => {
    const { data, error } = await db.from("claims").select("*").eq("id", id).single();
    assert(!error && data, `claim row ${id}: ${error?.message}`);
    return data as { claim_pda: string | null; amount_minor: number; status: string };
  };

  await check("3", "file 3 small claims (auto-paid), 1 large claim (approved by both approvers), 1 flagged claim (rejected), 1 left pending", async () => {
    for (const p of [
      { key: "snack", label: "Food 6.50", base: "snack-box", fixture: "snack-box.jpg", letter: "a", amount: 6.5, cat: FOOD },
      { key: "cab", label: "Travel 15.00", base: "cab-ride", fixture: "cab-ride.jpg", letter: "b", amount: 15, cat: TRAVEL },
      { key: "print", label: "Printing 10.00", base: "print-shop", fixture: "print-shop.jpg", letter: "c", amount: 10, cat: PRINTING },
    ]) {
      const res = await file(p.label, p.base, p.fixture, p.letter, p.amount, p.cat);
      eq(res.status, "paid", `${p.label}: status (reasons: ${((res.reasons ?? []) as { code: string }[]).map((x) => x.code).join(",")})`);
      claimIds[p.key] = res.claimId as string;
    }
    // large claim: pending, then two on-chain approvals
    const pizza = await file("Venue 120.00 (needs approvals)", "pizza-order", "pizza-order.jpg", "d", 120, VENUE);
    assert(pizza.status === "agent_approved" || pizza.status === "agent_flagged", `expected a pending claim, got ${pizza.status}`);
    claimIds.pizza = pizza.claimId as string;
    const pizzaPda = (await claimRow(claimIds.pizza)).claim_pda!;
    for (const who of ["approver1", "approver2"] as const) {
      const sig = await approveTx(who, pizzaPda);
      const d = await decision(who, claimIds.pizza, "approve", sig);
      assert(d.status === 200, `${who} decision -> ${d.status} ${d.text.slice(0, 200)}`);
    }
    eq((await claimRow(claimIds.pizza)).status, "paid", "the hand-approved claim is paid after 2 of 2");
    // flagged claim: rejected by an approver
    const bar = await file("Food 18.00 (flagged, rejected)", "bar-bill", "bar-bill.jpg", "e", 18, FOOD);
    eq(bar.status, "agent_flagged", "bar bill status");
    claimIds.bar = bar.claimId as string;
    const barPda = (await claimRow(claimIds.bar)).claim_pda!;
    const rej = await getRejectClaimInstructionAsync({ signer: signers.approver2, club: clubPda, claim: address(barPda), reasonCode: 1, programId });
    const rejSig = (await sendInstructions({ rpc, payer: signers.approver2, instructions: [rej] })).signature;
    const d = await decision("approver2", claimIds.bar, "reject", rejSig);
    assert(d.status === 200, `reject decision -> ${d.status} ${d.text.slice(0, 200)}`);
    eq((await claimRow(claimIds.bar)).status, "rejected", "rejected claim status");
    // a pending claim stays open
    const open = await file("Food 40.00 (left pending)", "cafe-bill", "cafe-bill.jpg", "f", 40, FOOD);
    assert(open.status === "agent_approved" || open.status === "agent_flagged", `expected a pending claim, got ${open.status}`);
    claimIds.open = open.claimId as string;
    return `paid ${fmtUsdc(usdc(6.5 + 15 + 10 + 120))}, 1 rejected, 1 open`;
  });
  if (Object.keys(claimIds).length < 6) return finish();

  // ── 4. the period and its preview ────────────────────────────────────────
  const from = isoDay(-1);
  const to = isoDay(0);
  const base = `/api/clubs/${dbId}`;
  const paidMinor = String(usdc(6.5 + 15 + 10 + 120));
  const depositedMinor = String(usdc(180));
  let root = "";
  await check("4", "preview of the period: 5 claims decided, 2 deposits, totals as filed, 1 claim open at close", async () => {
    const r = await http("GET", `${base}/close?from=${from}&to=${to}`, null);
    assert(r.status === 200 && r.json, `preview -> ${r.status} ${r.text.slice(0, 300)}`);
    eq(r.json.claims, 5, "claims decided in the period");
    eq(r.json.deposits, 2, "deposits");
    eq(r.json.paid, paidMinor, "paid");
    eq(r.json.deposited, depositedMinor, "deposited");
    eq((r.json.openAtClose as { id: string }[]).map((x) => x.id), [claimIds.open], "open at close");
    assert(/^[0-9a-f]{64}$/.test(r.json.root), `root: ${r.json.root}`);
    root = r.json.root as string;
    const bad = await http("GET", `${base}/close?from=2026-13-01&to=${to}`, null);
    eq(bad.status, 400, "invalid dates -> status");
    eq((await http("GET", `${base}/close?from=${isoDay(1)}&to=${isoDay(2)}`, null)).status, 400, "future period -> status");
    return `root ${root.slice(0, 12)}…`;
  });
  if (!root) return finish();

  const memoFor = (over: Partial<CloseMemo> = {}) => encodeCloseMemo({ club: clubPda, from, to, root, claims: 5, deposits: 2, paid: paidMinor, deposited: depositedMinor, ...over });
  const sendMemo = async (who: Role, memo: string) => (await sendInstructions({ rpc, payer: signers[who], instructions: [memoInstruction(memo, signers[who])] })).signature;
  const postClose = (who: Role, txSig: string, f = from, t = to) => http("POST", `${base}/close`, who, { txSig, from: f, to: t });
  const closesList = async () => {
    const r = await http("GET", `${base}/closes`, null);
    assert(r.status === 200 && r.json, `GET closes -> ${r.status}`);
    return r.json.closes as { id: number; root: string; txSig: string }[];
  };

  // ── 5. rejected closes (nothing is recorded) ─────────────────────────────
  await check("5", "rejected: a memo whose root differs from the database, a non-admin signer, a non-admin caller, bad input", async () => {
    const wrongRoot = await sendMemo("admin", memoFor({ root: "00".repeat(32) }));
    const a = await postClose("admin", wrongRoot);
    eq(a.status, 409, "wrong root -> status");
    assert(/does not match/i.test(String(a.json?.error)) && /root/.test(String(a.json?.error)), `unclear error for a wrong root: ${a.text.slice(0, 300)}`);
    const wrongTotal = await sendMemo("admin", memoFor({ paid: "1" }));
    eq((await postClose("admin", wrongTotal)).status, 409, "wrong total -> status");
    const wrongClub = await sendMemo("admin", memoFor({ club: pubs.agent }));
    eq((await postClose("admin", wrongClub)).status, 409, "wrong club in the memo -> status");
    const okMemoByOther = await sendMemo("approver1", memoFor());
    const b = await postClose("admin", okMemoByOther);
    eq(b.status, 409, "memo signed by a non-admin -> status");
    assert(/not signed by the club admin/i.test(String(b.json?.error)), `unclear error for a non-admin signer: ${b.text.slice(0, 300)}`);
    eq((await postClose("approver1", okMemoByOther)).status, 403, "non-admin caller -> status");
    eq((await postClose(FILER, okMemoByOther)).status, 403, "member caller -> status");
    const anon = await http("POST", `${base}/close`, null, { txSig: okMemoByOther, from, to });
    eq(anon.status, 401, "no sign-in -> status");
    const notMemo = await postClose("admin", depSigs[0]);
    eq(notMemo.status, 409, "a transaction without a close memo -> status");
    eq((await postClose("admin", okMemoByOther, "2026-02-30", to)).status, 400, "invalid dates -> status");
    eq((await postClose("admin", okMemoByOther, from, isoDay(3))).status, 400, "future end -> status");
    const other = await postClose("admin", await sendMemo("admin", memoFor()), from, isoDay(-1));
    eq(other.status, 409, "memo period differs from the requested period -> status");
    eq((await closesList()).length, 0, "rejected requests recorded nothing");
    return "9 rejections, 0 recorded";
  });

  // ── 6. the real close ────────────────────────────────────────────────────
  const close: { sig?: string; memo?: string; id?: number } = {};
  await check("6", "the admin closes the period: ONE transaction with the memo; the API records it; the memo is on chain", async () => {
    close.memo = memoFor();
    close.sig = await sendMemo("admin", close.memo);
    const r = await postClose("admin", close.sig);
    assert(r.status === 200 && r.json?.ok === true && r.json?.duplicate === false, `close -> ${r.status} ${r.text.slice(0, 300)}`);
    close.id = r.json.close.id as number;
    const tx = await rpc.getTransaction(close.sig as never, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }).send();
    assert(tx, "close transaction not found");
    const ixs = (tx.transaction.message.instructions ?? []) as unknown as { programId: string; parsed?: unknown }[];
    eq(ixs.length, 1, "instructions in the close transaction");
    eq(ixs[0].programId, MEMO_PROGRAM, "program");
    eq(ixs[0].parsed, close.memo, "memo text on chain");
    assert(close.memo.startsWith('kitty:close:v1:{"club":"') && close.memo.includes(`"root":"${root}"`), `memo format: ${close.memo}`);
    const list = await closesList();
    eq(list.length, 1, "closes recorded");
    eq([list[0].root, list[0].txSig], [root, close.sig], "recorded root and tx");
    const rec = list[0] as unknown as { from: string; to: string; claims: number; deposits: number; paid: string; deposited: string; admin: string; openAtClose: { id: string }[] };
    eq([rec.from, rec.to, rec.claims, rec.deposits, rec.paid, rec.deposited, rec.admin], [from, to, 5, 2, paidMinor, depositedMinor, pubs.admin], "recorded period, counts, totals, admin");
    eq(rec.openAtClose.map((x) => x.id), [claimIds.open], "open at close, recorded");
    return `${close.memo.length} characters, tx ${close.sig.slice(0, 8)}…`;
  });
  if (!close.id || !close.sig) return finish();

  // ── 7. the public proof API ──────────────────────────────────────────────
  const detail = async () => {
    const r = await http("GET", `${base}/closes/${close.id}`, null);
    assert(r.status === 200 && r.json, `GET close detail -> ${r.status} ${r.text.slice(0, 200)}`);
    return { json: r.json, text: r.text };
  };
  await check("7", "public proof API: stored leaves, current leaves and the on-chain memo give the same root; nothing private leaks", async () => {
    const { json, text } = await detail();
    const stored = json.close.leaves as Leaf[];
    const current = json.current.leaves as Leaf[];
    eq(stored.length, 7, "stored leaves (5 claims + 2 deposits)");
    eq(await merkleRoot(stored), root, "root of the stored leaves");
    eq(await merkleRoot(current), root, "root of the current leaves");
    eq(json.current.root, root, "current root as reported");
    eq(json.changed, false, "changed since close");
    eq(stored.filter((l) => l.key.startsWith("claim:")).map((l) => l.key.slice(6)).sort(), [claimIds.snack, claimIds.cab, claimIds.print, claimIds.pizza, claimIds.bar].sort(), "claim leaves");
    assert(!stored.some((l) => l.key === `claim:${claimIds.open}`), "the pending claim must not be a leaf");
    eq(stored.filter((l) => l.key.startsWith("deposit:")).map((l) => l.key.slice(8)).sort(), [...depSigs].sort(), "deposit leaves");
    for (const needle of [`close:${runId}`, pubs[FILER], "Close check member", "file_path", "email"]) assert(!text.includes(needle), `the public close record leaks: ${needle}`);
    const memoTx = await rpc.getTransaction(close.sig as never, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }).send();
    const memoText = ((memoTx!.transaction.message.instructions ?? []) as unknown as { parsed?: string }[])[0].parsed!;
    assert(memoText.includes(`"root":"${await merkleRoot(current)}"`), "the root recomputed from the API leaves is not the one on chain");
    return `7 leaves, root ${root.slice(0, 12)}…`;
  });

  // ── 8. replay is idempotent; an overlapping close is refused ─────────────
  await check("8", "replay is idempotent (same tx, and the identical close in a new tx); an overlapping period is refused", async () => {
    const again = await postClose("admin", close.sig!);
    assert(again.status === 200 && again.json?.duplicate === true && again.json?.close?.id === close.id, `replay -> ${again.status} ${again.text.slice(0, 300)}`);
    const sig2 = await sendMemo("admin", close.memo!);
    const twin = await postClose("admin", sig2);
    assert(twin.status === 200 && twin.json?.duplicate === true && twin.json?.close?.id === close.id, `identical close in a new tx -> ${twin.status} ${twin.text.slice(0, 300)}`);
    eq((await closesList()).length, 1, "still one close");
    // a different period overlapping the closed one (all records are from today, so even the root matches)
    const sub = await http("GET", `${base}/close?from=${to}&to=${to}`, null);
    eq(sub.status, 200, "preview of the overlapping period");
    const subSig = await sendMemo("admin", memoFor({ from: to, root: sub.json!.root as string, claims: sub.json!.claims as number, deposits: sub.json!.deposits as number, paid: sub.json!.paid as string, deposited: sub.json!.deposited as string }));
    const overlap = await postClose("admin", subSig, to, to);
    eq(overlap.status, 409, "overlapping close -> status");
    assert(/overlaps/i.test(String(overlap.json?.error)), `unclear error for an overlap: ${overlap.text.slice(0, 300)}`);
    eq((await closesList()).length, 1, "the overlapping close was not recorded");
    const prev = await http("GET", `${base}/close?from=${from}&to=${to}`, null);
    eq((prev.json!.overlapping as { identical: boolean }[]).map((o) => o.identical), [true], "preview flags the identical close");
    return "replay + twin = 1 record, overlap refused";
  });

  // ── 9. the offline verifier ──────────────────────────────────────────────
  const tsxCli = path.join(WEB_ROOT, "node_modules", "tsx", "dist", "cli.mjs");
  const bundlePath = path.join(os.tmpdir(), `kitty-bundle-${runId}.json`);
  const runVerifier = async (label: string) => {
    const res = await fetch(`${BASE}${base}/closes/${close.id}/bundle`);
    assert(res.status === 200, `${label}: bundle -> ${res.status}`);
    assert(/attachment/.test(res.headers.get("content-disposition") ?? ""), `${label}: the bundle is not served as a download`);
    const text = await res.text();
    fs.writeFileSync(bundlePath, text);
    const p = spawnSync(process.execPath, [tsxCli, path.join("scripts", "verify-bundle.ts"), bundlePath, "--rpc", rpcUrl()], { cwd: WEB_ROOT, encoding: "utf8", timeout: 120_000 });
    return { status: p.status, out: `${p.stdout}\n${p.stderr}`, bundle: JSON.parse(text) as { leaves: Leaf[]; claims: unknown[]; memoTxSig: string; root: string; programId: string } };
  };
  await check("9", "the audit bundle passes the offline verifier (child process, RPC only): root, memo signer, every claim account and payout", async () => {
    const v = await runVerifier("bundle");
    eq([v.bundle.root, v.bundle.memoTxSig, v.bundle.programId], [root, close.sig!, programId], "bundle root, memo tx, program");
    eq(v.bundle.leaves.length, 7, "bundle leaves");
    eq(v.bundle.claims.length, 5, "bundle claims");
    assert(v.status === 0 && /VERIFIED: 0 mismatch/.test(v.out), `verifier exit ${v.status}:\n${v.out}`);
    assert(/payout .* moved .* out of the club vault/.test(v.out), `the verifier did not check the payouts:\n${v.out}`);
    return "exit 0, 4 payouts checked";
  });

  // ── 10. tamper ───────────────────────────────────────────────────────────
  await check("10", "TAMPER: change a closed claim's amount in the database -> proof API says changed since close (naming it), the verifier FAILS; restored afterwards", async () => {
    const before = await claimRow(claimIds.pizza);
    try {
      const { error } = await db.from("claims").update({ amount_minor: before.amount_minor + 1 }).eq("id", claimIds.pizza);
      assert(!error, `tamper update failed: ${error?.message}`);
      const { json } = await detail();
      eq(json.changed, true, "changed since close");
      eq(json.diff.changed, [{ key: `claim:${claimIds.pizza}`, fields: ["amount_minor"] }], "diff names the tampered claim and field");
      eq(json.diff.added, [], "added");
      eq(json.diff.removed, [], "removed");
      // what the browser does: stored leaves vs current leaves, from the public API alone
      eq(diffLeaves(json.close.leaves as Leaf[], json.current.leaves as Leaf[]).changed.map((c) => c.key), [`claim:${claimIds.pizza}`], "browser-side diff");
      assert((await merkleRoot(json.current.leaves as Leaf[])) !== root, "the root of the current leaves should differ from the anchored root");
      eq(await merkleRoot(json.close.leaves as Leaf[]), root, "the stored snapshot still hashes to the anchored root");
      const v = await runVerifier("tampered bundle");
      assert(v.status === 1, `the verifier should exit 1 on a tampered bundle, got ${v.status}:\n${v.out}`);
      assert(/VERIFICATION FAILED/.test(v.out) && /differs from the bundle root/.test(v.out), `the verifier did not explain the root mismatch:\n${v.out}`);
      assert(new RegExp(`claim ${claimIds.pizza.slice(0, 8)}.*on-chain amount`).test(v.out), `the verifier did not catch the amount against the on-chain claim:\n${v.out}`);
    } finally {
      await db.from("claims").update({ amount_minor: before.amount_minor }).eq("id", claimIds.pizza);
    }
    eq((await claimRow(claimIds.pizza)).amount_minor, before.amount_minor, "row restored");
    eq((await detail()).json.changed, false, "after the restore the period matches again");
    const v = await runVerifier("restored bundle");
    assert(v.status === 0, `the verifier should pass again after the restore:\n${v.out}`);
    return "amount +1: changed + verifier exit 1; restored: matches + exit 0";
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
  if (cleanup && !failed && !process.env.CLOSE_KEEP) {
    await cleanup().catch(() => undefined);
    console.log(`Close-check club removed from Supabase (CLOSE_KEEP=1 keeps it).`);
  }
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(`close check crashed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
  rows.push({ id: "!", name: "check harness", ok: false, detail: e instanceof Error ? e.message : String(e) });
  void finish();
});
