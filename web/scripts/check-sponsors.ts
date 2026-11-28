/**
 * Local check for sponsor-earmarked deposits, on the REAL local chain through the REAL app API.
 *
 *   npm run dev                      # the app on :3000 (store Supabase, chain live, mock extractor)
 *   npm run sponsors:local           # this script; prints PASS/FAIL per check and exits 1 on any failure
 *
 * It creates its OWN club ("E2E-sponsors <run id>": excluded from the landing page and public stats, and not touched by
 * the e2e script's "E2E %" purge), makes two tagged deposits (one earmarked to Food) from the sponsor wallet, files and
 * auto-pays small claims in three categories, and checks:
 *   - the sponsor memo is on chain, in the SAME transaction as each deposit instruction
 *   - the API's sponsor view equals the pure attribution function run independently over what the script knows
 *   - totals reconcile with the vault: deposited - paid == vault balance (chain)
 *   - the printable report page and the proof page are served and contain the sponsor names; the CSV has the new columns
 *   - a deposit whose client-claimed sponsor differs from the on-chain memo is rejected (and nothing is recorded)
 * The club is removed from Supabase again after a fully green run (SPONSORS_KEEP=1 keeps it; a failing run always keeps it).
 * Nothing leaves this machine.
 */
import { randomBytes } from "node:crypto";
import { address, type Address } from "@solana/kit";
import { fetchMaybeClub, findClubPda, findVaultPda, getAddMemberInstructionAsync, getInitClubInstructionAsync, getSetBudgetInstructionAsync } from "@/lib/kitty-program";
import { MEMO_PROGRAM, encodeSponsorMemo } from "@/lib/sponsor-memo";
import { attributeSpend, type Attribution, type DepositInput, type PaidClaimInput, type SponsorView } from "@/lib/sponsors";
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
  tokenAccountBalance,
  tokenBalance,
  usdc,
  waitForRpc,
  type Role,
} from "./lib/local";
import { depositTagged, recordDeposit, sendDepositTx } from "./lib/sponsors";

loadEnvLocal();
const runId = randomBytes(3).toString("hex");
const CLUB_PREFIX = "E2E-sponsors";
/**
 * The member who files this check's claims is a wallet of its own (keys/local/sponsors-check.json, created on first use):
 * the agent flags "split purchases" per member + vendor + day ACROSS clubs, so reusing member1 / member2 would collide
 * with whatever the demo club or the e2e filed with the same fixtures.
 */
const FILER = "sponsors-check" as Role;

// ───────────────────────────── tiny harness (same shape as e2e-localnet.ts) ─────────────────────────────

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

// ───────────────────────────── what the script itself knows (independent of the app's view) ─────────────────────────────

let seq = 0; // a monotonic "time" for the pure function: the script records everything strictly in this order
const expectedDeposits: DepositInput[] = [];
const expectedClaims: PaidClaimInput[] = [];
const noteDeposit = (id: string, sponsor: string, amountMinor: bigint, earmark: number[]) => expectedDeposits.push({ id, at: ++seq, sponsor, amountMinor: Number(amountMinor), earmark });
const noteClaim = (id: string, categoryId: number, amountMinor: bigint) => expectedClaims.push({ id, at: ++seq, categoryId, amountMinor: Number(amountMinor) });

/** the attribution without anything that depends on the app's clock or event ids */
const normalise = (a: Attribution) => ({
  sponsors: a.sponsors.map((s) => ({
    slug: s.slug,
    name: s.name,
    deposited: s.depositedMinor,
    attributed: s.attributedMinor,
    remaining: s.remainingMinor,
    byCategory: s.spendByCategory,
    claims: s.claims.map((c) => [c.claimId, c.categoryId, c.amountMinor]),
    deposits: s.depositIds.length,
  })),
  unattributed: { amount: a.unattributed.amountMinor, byCategory: a.unattributed.spendByCategory, claims: a.unattributed.claims.map((c) => [c.claimId, c.categoryId, c.amountMinor]) },
  totals: a.totals,
});

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");

/** minimal CSV reader (RFC 4180 quoting) */
function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      out.push(row);
      row = [];
      cell = "";
    } else if (ch !== "\r") cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    out.push(row);
  }
  return out;
}

async function main() {
  assertLocalRpc();
  const programId = programIdFromIdl();
  const rpc = createRpc(rpcUrl());
  await waitForRpc(rpc);
  await loadActors();
  signers[FILER] = await signerFor("sponsors-check");
  pubs[FILER] = signers[FILER].address;
  console.log(`Kitty sponsors check on localnet   run ${runId}   app ${BASE}   rpc ${rpcUrl()}\n`);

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
    await db.from("claims").update({ phash: null }).like("note", "sponsors:%");
  };
  // earlier runs of this check (a failing run keeps its club): purge them so duplicate checks start clean
  await db.from("clubs").delete().like("name", `${CLUB_PREFIX} %`);
  await db.from("claims").update({ phash: null }).not("phash", "is", null).like("note", "sponsors:%");

  // ── 1. setup: a fresh club (init_club + 4 budgets + 1 member), mirrored through the real onboarding routes ─────────
  const clubId = Math.floor(Date.now() / 1000) * 1000 + Math.floor(Math.random() * 1000);
  const clubName = `${CLUB_PREFIX} ${runId}`;
  const categories = [
    { id: 0, name: "Food", capMinor: Number(usdc(300)), periodSecs: 7 * 86_400 },
    { id: 1, name: "Venue", capMinor: Number(usdc(800)), periodSecs: 30 * 86_400 },
    { id: 2, name: "Printing", capMinor: Number(usdc(60)), periodSecs: 0 },
    { id: 3, name: "Travel", capMinor: Number(usdc(200)), periodSecs: 0 },
  ];
  const [FOOD, VENUE, PRINTING, TRAVEL] = [0, 1, 2, 3];
  const state: { dbId?: string; clubPda?: Address; vault?: Address; sInit?: string } = {};
  const ok1 = await check("1", "setup: init_club + 4 budgets + the filing member, mirrored via /api/clubs + /api/members (no deposit yet)", async () => {
    const clubPda = await findClubPda(clubId, programId);
    const init = await getInitClubInstructionAsync({ admin: signers.admin, mint, clubId, name: clubName, approvers: [pubs.approver1, pubs.approver2], threshold: 2, autoPayLimit: usdc(25), agent: pubs.agent, programId });
    const sInit = (await sendInstructions({ rpc, payer: signers.admin, instructions: [init] })).signature;
    const budgets = await Promise.all(categories.map((c) => getSetBudgetInstructionAsync({ admin: signers.admin, club: clubPda, categoryId: c.id, name: c.name, cap: c.capMinor, periodSecs: c.periodSecs, programId })));
    const sBud = (await sendInstructions({ rpc, payer: signers.admin, instructions: budgets })).signature;
    const addMember = await getAddMemberInstructionAsync({ admin: signers.admin, club: clubPda, wallet: pubs[FILER], payout: pubs[FILER], programId });
    const sMem = (await sendInstructions({ rpc, payer: signers.admin, instructions: [addMember] })).signature;
    // the sponsor wallet needs enough test USDC for this run (the mint authority key is local)
    if ((await tokenBalance(rpc, pubs.sponsor, mint)) < usdc(100)) {
      const authority = await signerFor("mint-authority");
      await sendInstructions({ rpc, payer: authority, instructions: [await createAtaIdempotentInstruction(authority, pubs.sponsor, mint), await mintToInstruction(mint, pubs.sponsor, authority, usdc(5_000))] });
    }
    const policy = { approvers: [pubs.approver1, pubs.approver2], threshold: 2, autoPayLimitMinor: Number(usdc(25)), categories, blockedKeywords: ["alcohol", "beer", "wine"], dateWindowDays: 60, homeCurrency: "INR" };
    const created = await http("POST", "/api/clubs", "admin", { name: clubName, adminWallet: pubs.admin, agentWallet: pubs.agent, mint, onchainId: clubId, policyText: "sponsors check club", policy, txs: { init: sInit, budgets: [sBud] } });
    assert(created.status === 201 && created.json?.club?.id, `POST /api/clubs -> ${created.status} ${created.text.slice(0, 300)}`);
    const dbId = created.json.club.id as string;
    const m = await http("POST", "/api/members", "admin", { clubId: dbId, wallet: pubs[FILER], payout: pubs[FILER], displayName: "Sponsors check member", txSig: sMem });
    assert(m.status === 200 && m.json?.member?.status === "active", `POST /api/members -> ${m.status} ${m.text.slice(0, 200)}`);
    state.dbId = dbId;
    state.clubPda = clubPda;
    state.vault = await findVaultPda(clubPda, programId);
    state.sInit = sInit;
    const view = (await http("GET", `/api/clubs/${dbId}/sponsors`, null)).json as unknown as SponsorView;
    assert(view && view.attribution.sponsors.length === 0 && view.deposits.length === 0, "a brand new club should have no sponsors");
    return `club ${String(clubPda).slice(0, 6)}… db ${dbId.slice(0, 8)}…`;
  });
  if (!ok1) return finish();
  const dbId = state.dbId!;
  const clubPda = state.clubPda!;
  const vault = state.vault!;
  const sponsorView = async () => {
    const r = await http("GET", `/api/clubs/${dbId}/sponsors`, null);
    assert(r.status === 200 && r.json, `GET sponsors -> ${r.status} ${r.text.slice(0, 200)}`);
    return r.json as unknown as SponsorView;
  };
  const chainTx = async (sig: string) => {
    const tx = await rpc.getTransaction(sig as never, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }).send();
    assert(tx, `transaction ${sig} not found`);
    return (tx.transaction.message.instructions ?? []) as unknown as { programId: string; parsed?: unknown }[];
  };

  // ── 2. two tagged deposits ────────────────────────────────────────────────
  const deposits: { name: string; amount: bigint; earmark: number[]; sig?: string; memo?: string }[] = [
    { name: "Campus Tech Fund", amount: usdc(40), earmark: [] },
    { name: "Alumni Circle", amount: usdc(12), earmark: [FOOD] },
  ];
  await check("2", "two tagged deposits from the sponsor wallet (40 general, 12 earmarked to Food): memo + deposit in ONE tx, recorded via the API", async () => {
    for (const d of deposits) {
      const r = await depositTagged({ rpc, programId, clubPda, mint, clubDbId: dbId, who: "sponsor", amountMinor: d.amount, sponsor: { name: d.name, earmark: d.earmark } });
      assert(r.res.status === 200 && r.res.json?.ok === true, `deposit "${d.name}" -> ${r.res.status} ${r.res.text.slice(0, 300)}`);
      eq(r.res.json?.sponsor, d.name, "sponsor echoed by the API");
      eq(r.res.json?.memo, r.memo, "memo echoed by the API");
      d.sig = r.sig;
      d.memo = r.memo;
      noteDeposit(r.sig, d.name, d.amount, d.earmark);
    }
    return deposits.map((d) => `${d.name} ${fmtUsdc(d.amount)}`).join(", ");
  });

  // ── 3. the memo is on chain, in the same transaction as the deposit ──────
  await check("3", "each deposit transaction carries its sponsor memo on chain, next to the kitty deposit instruction", async () => {
    for (const d of deposits) {
      assert(d.sig && d.memo, `deposit "${d.name}" was not made (check 2 failed)`);
      const ixs = await chainTx(d.sig);
      const memos = ixs.filter((i) => i.programId === MEMO_PROGRAM);
      eq(memos.length, 1, `${d.name}: memo instructions in the tx`);
      eq(memos[0].parsed, d.memo, `${d.name}: memo text on chain`);
      eq(ixs.filter((i) => i.programId === programId).length, 1, `${d.name}: kitty instructions in the same tx`);
      assert(d.memo.startsWith("kitty:sponsor:v1:") && new TextEncoder().encode(d.memo).length < 200, `${d.name}: memo format/size: ${d.memo}`);
    }
    eq(deposits[1].memo, 'kitty:sponsor:v1:{"name":"Alumni Circle","earmark":[0]}', "earmarked memo text");
    eq(deposits[0].memo, 'kitty:sponsor:v1:{"name":"Campus Tech Fund","earmark":[]}', "general memo text");
    const v = await sponsorView();
    for (const d of deposits) {
      const rec = v.deposits.find((x) => x.txSig === d.sig);
      assert(rec, `${d.name}: deposit not in the API's sponsor view`);
      eq(rec.memo, d.memo, `${d.name}: memo as recorded by the app`);
      eq(rec.amountMinor, Number(d.amount), `${d.name}: amount recorded`);
      eq(rec.earmark, d.earmark, `${d.name}: earmark recorded`);
      eq(rec.simulated, false, `${d.name}: simulated flag`);
    }
    return `${deposits[0].memo!.length} and ${deposits[1].memo!.length} characters`;
  });

  // ── 4. small claims, auto-paid by the agent, in three categories ─────────
  const receiptOf = async (base: string, fixture: string, letter: string) => ({ bytes: withNoise(await mirrored(fixtureBytes(fixture))), filename: `${base}~${runId}${letter}.jpg` });
  const plan = [
    { label: "Food 6.50 (snack bar)", base: "snack-box", fixture: "snack-box.jpg", letter: "a", amount: 6.5, category: FOOD },
    { label: "Travel 15.00 (cab)", base: "cab-ride", fixture: "cab-ride.jpg", letter: "b", amount: 15, category: TRAVEL },
    { label: "Food 10.00 (dinner): spills past the Food earmark", base: "dinner-bill", fixture: "dinner-bill.jpg", letter: "c", amount: 10, category: FOOD },
    { label: "Printing 10.00 (copy shop)", base: "print-shop", fixture: "print-shop.jpg", letter: "d", amount: 10, category: PRINTING },
  ];
  await check("4", `file and auto-pay ${plan.length} small claims through the real API (Food, Travel, Food, Printing)`, async () => {
    for (const p of plan) {
      const r = await receiptOf(p.base, p.fixture, p.letter);
      const res = await submitClaim({ clubDbId: dbId, who: FILER, bytes: r.bytes, filename: r.filename, amountUsdc: p.amount, categoryId: p.category, note: `sponsors:${runId} ${p.label}` });
      assert(res.result, `${p.label}: HTTP ${res.status} ${res.error ?? ""}`);
      eq(res.result.status, "paid", `${p.label}: status (reasons: ${((res.result.reasons ?? []) as { code: string }[]).map((x) => x.code).join(",")})`);
      eq(res.result.simulated, false, `${p.label}: simulated`);
      noteClaim(res.result.claimId as string, p.category, usdc(p.amount));
    }
    return `${fmtUsdc(usdc(6.5 + 15 + 10 + 10))} USDC paid`;
  });

  // ── 5. API sponsor view == the pure function, and the numbers a human would work out by hand ──────────
  await check("5", "the API's sponsor view equals the pure attribution function (and the hand-computed split)", async () => {
    assert(expectedClaims.length === plan.length, "claims were not all filed (check 4 failed)");
    const v = await sponsorView();
    const expected = attributeSpend(expectedDeposits, expectedClaims);
    eq(normalise(v.attribution), normalise(expected), "attribution");
    // by hand: Food 6.50 -> Alumni (earmark first); Travel 15 -> Campus (only general money may pay it);
    // Food 10 -> Alumni's last 5.50 then 4.50 spills to Campus; Printing 10 -> Campus
    const alumni = v.attribution.sponsors.find((s) => s.slug === "alumni-circle");
    const campus = v.attribution.sponsors.find((s) => s.slug === "campus-tech-fund");
    assert(alumni && campus, "both sponsors should be listed");
    eq([alumni.depositedMinor, alumni.attributedMinor, alumni.remainingMinor], [Number(usdc(12)), Number(usdc(12)), 0], "Alumni Circle deposited/attributed/remaining");
    eq(alumni.spendByCategory, [{ categoryId: FOOD, amountMinor: Number(usdc(12)) }], "Alumni Circle spend by category");
    eq([campus.depositedMinor, campus.attributedMinor, campus.remainingMinor], [Number(usdc(40)), Number(usdc(29.5)), Number(usdc(10.5))], "Campus Tech Fund deposited/attributed/remaining");
    eq(campus.spendByCategory, [{ categoryId: FOOD, amountMinor: Number(usdc(4.5)) }, { categoryId: PRINTING, amountMinor: Number(usdc(10)) }, { categoryId: TRAVEL, amountMinor: Number(usdc(15)) }], "Campus Tech Fund spend by category");
    eq(v.attribution.unattributed.amountMinor, 0, "nothing unattributed");
    return `Alumni ${fmtUsdc(alumni.attributedMinor)} spent, Campus ${fmtUsdc(campus.attributedMinor)} spent / ${fmtUsdc(campus.remainingMinor)} left`;
  });

  // ── 6. totals reconcile with the vault ───────────────────────────────────
  const reconcile = async (label: string) => {
    const v = await sponsorView();
    const vaultChain = await tokenAccountBalance(rpc, vault);
    const club = (await fetchMaybeClub(rpc, clubPda))!;
    const detail: ClubDetail = await clubDetail(dbId);
    const t = v.attribution.totals;
    eq(t.depositedMinor - t.paidMinor, Number(vaultChain), `${label}: deposited - paid == vault balance on chain`);
    eq(t.depositedMinor, club.totalDeposited, `${label}: sponsor deposits == club.total_deposited on chain`);
    eq(t.paidMinor, club.totalPaid, `${label}: paid claims == club.total_paid on chain`);
    eq(t.attributedMinor + t.unattributedMinor, t.paidMinor, `${label}: attributed + unattributed == paid`);
    eq(t.remainingMinor, Number(vaultChain) + t.unattributedMinor, `${label}: sum of sponsors' remaining == vault (+ unattributed)`);
    eq(v.unrecordedDepositMinor, 0, `${label}: unrecorded deposits`);
    eq(v.chain?.vaultMinor, Number(vaultChain), `${label}: view.chain.vault`);
    eq(detail.totals.vaultMinor, Number(vaultChain), `${label}: club detail vault`);
    return `deposited ${fmtUsdc(t.depositedMinor)} - paid ${fmtUsdc(t.paidMinor)} = vault ${fmtUsdc(vaultChain)}`;
  };
  await check("6", "totals reconcile: sponsor deposits - paid claims == vault balance on chain, and every claim is fully accounted for", () => reconcile("after claims"));

  // ── 7. public pages + CSV ────────────────────────────────────────────────
  const page = async (path: string) => {
    const res = await fetch(`${BASE}${path}`);
    return { status: res.status, html: await res.text() };
  };
  await check("7", "printable report page and proof page return 200 with the sponsor names; unknown sponsor is a 404", async () => {
    const campusReport = await page(`/c/${dbId}/sponsors/campus-tech-fund`);
    eq(campusReport.status, 200, "campus report status");
    for (const needle of ["Campus Tech Fund", clubName, "Print / Save as PDF", "@media print", esc(deposits[0].memo!), deposits[0].sig!, "On chain the vault is one pool"]) {
      assert(campusReport.html.includes(needle), `campus report is missing: ${needle}`);
    }
    const v = await sponsorView();
    const campus = v.attribution.sponsors.find((s) => s.slug === "campus-tech-fund")!;
    for (const share of campus.claims) {
      const c = v.claims[share.claimId];
      assert(c.verdictHash && campusReport.html.includes(c.verdictHash), `campus report is missing the verdict hash of claim ${share.claimId}`);
      assert(c.txPay && campusReport.html.includes(c.txPay), `campus report is missing the payout tx of claim ${share.claimId}`);
    }
    const alumniReport = await page(`/c/${dbId}/sponsors/alumni-circle`);
    eq(alumniReport.status, 200, "alumni report status");
    assert(alumniReport.html.includes("Alumni Circle") && alumniReport.html.includes(esc(deposits[1].memo!)), "alumni report is missing its name or memo");
    assert(!alumniReport.html.includes("Sponsors check member") && !alumniReport.html.includes(pubs[FILER]), "the public report leaks a member identity");
    eq((await page(`/c/${dbId}/sponsors/no-such-sponsor`)).status, 404, "unknown sponsor");
    const proof = await page(`/c/${dbId}/proof`);
    eq(proof.status, 200, "proof page status");
    for (const needle of ["Sponsors", "Campus Tech Fund", "Alumni Circle", "On chain the vault is one pool", `/c/${dbId}/sponsors/campus-tech-fund`, `/c/${dbId}/sponsors/alumni-circle`]) {
      assert(proof.html.includes(needle), `proof page is missing: ${needle}`);
    }
    eq((await page(`/c/${dbId}`)).status, 200, "dashboard status");
    return "report x3, proof, dashboard";
  });

  await check("8", "grant CSV keeps its 13 columns and adds sponsor attribution (plus a per-sponsor section)", async () => {
    const res = await fetch(`${BASE}/api/clubs/${dbId}/report`);
    eq(res.status, 200, "csv status");
    const rowsCsv = parseCsv(await res.text());
    const original = ["claim_date", "receipt_date", "vendor", "category", "amount_usdc", "status", "decision", "risk_score", "receipt_hash", "verdict_hash", "tx_attest", "tx_pay", "onchain_claim_id"];
    eq(rowsCsv[0], [...original, "sponsor_attribution", "unattributed_usdc"], "csv header");
    const paid = rowsCsv.slice(1).filter((r) => r[5] === "paid");
    eq(paid.length, plan.length, "paid rows");
    const v = await sponsorView();
    for (const r of paid) {
      assert(r.length === original.length + 2, `row has ${r.length} columns`);
      const claim = Object.values(v.claims).find((c) => c.txPay === r[11] && c.verdictHash === r[9]);
      assert(claim, `csv row ${r[2]} does not match a paid claim`);
      const want = v.attribution.sponsors
        .flatMap((s) => s.claims.filter((c) => c.claimId === claim.id).map((c) => `${s.name}: ${(c.amountMinor / 1e6).toFixed(2)}`))
        .sort();
      eq(r[13].split("; ").filter(Boolean).sort(), want, `csv sponsor_attribution of ${r[2]}`);
      eq(r[14], "", "csv unattributed_usdc");
    }
    const sec = await fetch(`${BASE}/api/clubs/${dbId}/report?section=sponsors`);
    eq(sec.status, 200, "sponsor csv status");
    const secRows = parseCsv(await sec.text());
    eq(secRows[0].slice(0, 5), ["sponsor", "sponsor_slug", "deposited_usdc", "attributed_usdc", "remaining_usdc"], "sponsor csv header");
    const campusRow = secRows.find((r) => r[0] === "Campus Tech Fund");
    assert(campusRow && campusRow[2] === "40.00" && campusRow[3] === "29.50" && campusRow[4] === "10.50", `sponsor csv row for Campus: ${JSON.stringify(campusRow)}`);
    assert(campusRow[7] === deposits[0].memo, "sponsor csv memo");
    return `${paid.length} claim rows, ${secRows.length - 1} sponsor rows`;
  });

  // ── 9. a client-claimed sponsor that differs from the on-chain memo is rejected ───────────────────────────
  const countDeposits = async () => (await sponsorView()).deposits.length;
  await check("9", "a deposit whose claimed sponsor differs from the on-chain memo is rejected (name, earmark, tag where there is none) and records nothing", async () => {
    const before = await countDeposits();
    // a transaction tagged "Real Sponsor" (earmark Venue)
    const real = encodeSponsorMemo({ name: "Real Sponsor", earmark: [VENUE] });
    const sig = await sendDepositTx({ rpc, programId, clubPda, mint, who: "sponsor", amountMinor: usdc(1), memo: real.memo });
    const wrongName = await recordDeposit({ clubDbId: dbId, who: "sponsor", amountMinor: usdc(1), txSig: sig, sponsor: { name: "Other Sponsor", earmark: [VENUE] } });
    eq(wrongName.status, 409, "wrong name -> status");
    assert(/mismatch/i.test(String(wrongName.json?.error)) && String(wrongName.json?.error).includes("Real Sponsor"), `unclear error for a wrong name: ${wrongName.text.slice(0, 300)}`);
    const wrongEarmark = await recordDeposit({ clubDbId: dbId, who: "sponsor", amountMinor: usdc(1), txSig: sig, sponsor: { name: "Real Sponsor", earmark: [] } });
    eq(wrongEarmark.status, 409, "wrong earmark -> status");
    assert(/mismatch/i.test(String(wrongEarmark.json?.error)), `unclear error for a wrong earmark: ${wrongEarmark.text.slice(0, 300)}`);
    const wrongAmount = await recordDeposit({ clubDbId: dbId, who: "sponsor", amountMinor: usdc(2), txSig: sig, sponsor: { name: "Real Sponsor", earmark: [VENUE] } });
    eq(wrongAmount.status, 409, "wrong amount -> status");
    // an untagged transaction cannot be recorded under a sponsor name
    const bare = await sendDepositTx({ rpc, programId, clubPda, mint, who: "sponsor", amountMinor: usdc(0.5) });
    const ghost = await recordDeposit({ clubDbId: dbId, who: "sponsor", amountMinor: usdc(0.5), txSig: bare, sponsor: { name: "Ghost Sponsor", earmark: [] } });
    eq(ghost.status, 409, "tag without a memo -> status");
    assert(/no sponsor memo/i.test(String(ghost.json?.error)), `unclear error for a tag without a memo: ${ghost.text.slice(0, 300)}`);
    // a transaction that is not a deposit into this club
    const notDeposit = await recordDeposit({ clubDbId: dbId, who: "sponsor", amountMinor: usdc(1), txSig: state.sInit!, sponsor: { name: "Real Sponsor", earmark: [] } });
    eq(notDeposit.status, 409, "not a deposit -> status");
    eq(await countDeposits(), before, "rejected requests recorded nothing");
    const v = await sponsorView();
    assert(!v.attribution.sponsors.some((s) => /other|ghost|real/i.test(s.name)), "a rejected sponsor name leaked into the view");

    // the chain wins: recording WITHOUT a client tag stores the on-chain one
    const chainWins = await recordDeposit({ clubDbId: dbId, who: "sponsor", amountMinor: usdc(1), txSig: sig });
    assert(chainWins.status === 200 && chainWins.json?.ok === true, `chain-tag deposit -> ${chainWins.status} ${chainWins.text.slice(0, 300)}`);
    eq(chainWins.json?.sponsor, "Real Sponsor", "stored sponsor comes from the chain");
    eq(chainWins.json?.memo, real.memo, "stored memo comes from the chain");
    noteDeposit(sig, "Real Sponsor", usdc(1), [VENUE]);
    // replay: the same transaction is recorded once (idempotent), never twice
    const replay = await recordDeposit({ clubDbId: dbId, who: "sponsor", amountMinor: usdc(1), txSig: sig });
    assert(replay.status === 200 && replay.json?.duplicate === true, `replay -> ${replay.status} ${replay.text.slice(0, 300)}`);
    eq(await countDeposits(), before + 1, "replay did not add a deposit");
    // the legacy un-tagged path still works: no sponsor field, no memo -> "Unattributed"
    const legacy = await recordDeposit({ clubDbId: dbId, who: "sponsor", amountMinor: usdc(0.5), txSig: bare });
    assert(legacy.status === 200 && legacy.json?.sponsor === "Unattributed", `legacy un-tagged deposit -> ${legacy.status} ${legacy.text.slice(0, 300)}`);
    noteDeposit(bare, "Unattributed", usdc(0.5), []);
    eq(await countDeposits(), before + 2, "two accepted deposits");
    return "6 rejections, chain tag wins, replay is idempotent, un-tagged deposit is Unattributed";
  });

  await check("10", "invalid sponsor input is refused with a clear 400 before anything touches the chain", async () => {
    const bad: [string, { name?: unknown; earmark?: unknown }, RegExp][] = [
      ["empty name", { name: "   ", earmark: [] }, /required/i],
      ["49 characters", { name: "x".repeat(49), earmark: [] }, /at most 48/i],
      ["reserved name", { name: "Unattributed", earmark: [] }, /reserved/i],
      ["markup", { name: "<b>Bold</b>", earmark: [] }, /plain text/i],
      ["control character", { name: "two\nlines", earmark: [] }, /plain text/i],
      ["unknown category", { name: "Fine Sponsor", earmark: [99] }, /does not exist/i],
      ["earmark not a list", { name: "Fine Sponsor", earmark: "0" }, /list of category ids/i],
    ];
    for (const [what, sponsor, re] of bad) {
      const r = await http("POST", `/api/clubs/${dbId}/action`, "sponsor", { action: "deposit", amountMinor: 1, txSig: "1".repeat(64), sponsor });
      eq(r.status, 400, `${what} -> status`);
      assert(re.test(String(r.json?.error)), `${what}: unexpected error text: ${r.text.slice(0, 200)}`);
    }
    return `${bad.length} bad inputs`;
  });

  await check("11", "after the extra deposits everything still reconciles and the API still equals the pure function", async () => {
    const v = await sponsorView();
    eq(normalise(v.attribution), normalise(attributeSpend(expectedDeposits, expectedClaims)), "attribution after extra deposits");
    eq(v.attribution.sponsors.map((s) => s.name).sort(), ["Alumni Circle", "Campus Tech Fund", "Real Sponsor", "Unattributed"], "sponsors listed");
    return reconcile("final");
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
  if (cleanup && !failed && !process.env.SPONSORS_KEEP) {
    await cleanup().catch(() => undefined);
    console.log(`Sponsors-check club removed from Supabase (SPONSORS_KEEP=1 keeps it).`);
  }
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(`sponsors check crashed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
  rows.push({ id: "!", name: "check harness", ok: false, detail: e instanceof Error ? e.message : String(e) });
  void finish();
});
