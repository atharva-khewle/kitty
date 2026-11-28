/**
 * Put the whole LOCAL stack into a clean, repeatable DEMO state.
 *
 *   cd web && npm run demo:reset          (the app must already be running: npm run dev, http://localhost:3000)
 *
 *   1. fresh local validator             bash scripts/localnet.sh up        (wipes the chain)
 *   2. fresh local database              npx supabase@3.4.0 db reset        (wipes Supabase, re-applies migrations)
 *   3. seed                              npm run seed:local                 (keys, test USDC, demo club; no deposit: see 4)
 *   4. two sponsor-tagged deposits       "Campus Tech Fund" 1,000 USDC (general) and "Alumni Circle" 500 USDC (earmarked to
 *      Food), FICTIONAL sponsors; each is one transaction [deposit + SPL Memo `kitty:sponsor:v1:{...}`], recorded via the API
 *   4b. a club-wide daily auto-pay cap of 100 USDC (set_daily_auto_cap, signed by the admin), so a stolen agent key is bounded
 *   5. a curated set of claims for "Dev3pack Build Station — Demo", filed through the REAL API
 *   6. event page numbers for the club   (mock event, 42 attendees) so cost-per-attendee shows
 *
 * The running dev server is reused, never restarted or duplicated: the program id, test-USDC mint and agent key are
 * the same after every reset, so its environment stays valid. Nothing here touches a public cluster.
 *
 * Flags: --skip-infra   skip steps 1-3 (only valid on an untouched, freshly seeded stack; refuses to double-file). Seed that stack with
 *                        SEED_DEPOSIT_USDC=0 npm run seed:local, or its 1,500 USDC deposit stays untagged ("Unattributed").
 *        --phone <pubkey>  (or env PHONE_WALLET) also make the phone wallet an approver + member, as `npm run demo:phone` does
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { BASE, clubDetail, fixtureBytes, http, loadActors, pubs, signers, submitClaim, withNoise, type Json } from "./lib/api";
import { getSetDailyAutoCapInstructionAsync } from "@/lib/kitty-program";
import { address } from "@solana/kit";
import { REPO_ROOT, WEB_ROOT, createRpc, sendInstructions, loadEnvLocal, fmtUsdc, programIdFromIdl, rpcUrl, sleep, usdc, type Role } from "./lib/local";
import { printPhoneSetup, setupPhoneApprover } from "./lib/phone";
import { depositTagged } from "./lib/sponsors";

loadEnvLocal();
const skipInfra = process.argv.includes("--skip-infra");
const DEMO_CLUB_PREFIX = "Dev3pack";
const TOKEN = "~dev3"; // file-name token: unique fingerprints for the curated receipts (mock extractor only)

const step = (n: number | string, title: string) => console.log(`\n[${n}] ${title}`);
const fail = (msg: string): never => {
  throw new Error(msg);
};

// ───────────────────────────── process helpers ─────────────────────────────

/** Git Bash on Windows (the plain `bash` on PATH may be the WSL launcher, which cannot run localnet.sh). */
function findBash(): string {
  if (process.platform !== "win32") return "bash";
  const roots = [process.env.GIT_INSTALL_ROOT, path.join(process.env.LOCALAPPDATA ?? "", "Programs", "Git"), path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Git"), path.join(process.env["ProgramFiles(x86)"] ?? "", "Git")].filter(Boolean) as string[];
  for (const r of roots) for (const rel of [["bin", "bash.exe"], ["usr", "bin", "bash.exe"]]) {
    const f = path.join(r, ...rel);
    if (fs.existsSync(f)) return f;
  }
  return "bash";
}

function run(cmd: string, args: string[], cwd: string, shell = false) {
  console.log(`  $ ${[cmd, ...args].join(" ")}   (in ${path.relative(process.cwd(), cwd) || "."})`);
  const r = spawnSync(cmd, args, { cwd, stdio: "inherit", shell });
  if (r.status !== 0) fail(`${cmd} ${args.join(" ")} exited with ${r.status ?? r.signal}`);
}

async function waitFor(what: string, probe: () => Promise<boolean>, timeoutMs: number) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      if (await probe()) return;
    } catch {
      /* not up yet */
    }
    await sleep(1500);
  }
  fail(`${what} did not become ready within ${Math.round(timeoutMs / 1000)}s`);
}

// ───────────────────────────── the curated claims ─────────────────────────────

interface Planned {
  label: string;
  who: Role;
  fixture: string;
  base: string; // file-name base the mock extractor keys on
  amount: number;
  category: number;
  note: string;
  expect: { status: string; outcome: string; reason?: string };
}

const DEMO_DAILY_CAP_USDC = 100;
const FOOD = 0;
const VENUE = 1;
const PRINTING = 2;
const TRAVEL = 3;

// Receipts are INR with GST, converted to USDC by the agent at its fixed fallback rate (INR 0.0113). Each claim is
// at or below the receipt total in USD, as the agent requires.
const PLAN: Planned[] = [
  { label: "cafe / snacks (auto-pay)", who: "member1", fixture: "cafe-bill.jpg", base: "cafe-bill", amount: 4.9, category: FOOD, note: "Chai and snacks for Friday build night", expect: { status: "paid", outcome: "paid" } },
  { label: "printing shop (auto-pay)", who: "member2", fixture: "print-shop.jpg", base: "print-shop", amount: 10.5, category: PRINTING, note: "A3 posters and spiral binding for demo day", expect: { status: "paid", outcome: "paid" } },
  { label: "cab / travel (auto-pay)", who: "member1", fixture: "cab-ride.jpg", base: "cab-ride", amount: 15, category: TRAVEL, note: "Airport cab to pick up our guest speaker", expect: { status: "paid", outcome: "paid" } },
  { label: "venue 120 USDC (AWAITING approvals)", who: "member1", fixture: "venue-invoice.jpg", base: "venue-invoice", amount: 120, category: VENUE, note: "Hall hire for the Dev3pack hack night, 4 hours", expect: { status: "agent_approved", outcome: "awaiting_approvals" } },
  { label: "bar bill with beer (blocked keyword)", who: "member2", fixture: "bar-bill.jpg", base: "bar-bill", amount: 18, category: FOOD, note: "Team celebration drinks", expect: { status: "agent_flagged", outcome: "awaiting_approvals", reason: "BLOCKED_KEYWORD" } },
  { label: "AI-forged C2PA receipt (flagged)", who: "member2", fixture: "dinner-bill-synthetic-c2pa-ai.jpg", base: "dinner-bill-synthetic-c2pa-ai", amount: 30, category: FOOD, note: "Team dinner after the hackathon", expect: { status: "agent_flagged", outcome: "awaiting_approvals", reason: "AI_GENERATED_IMAGE" } },
];

/** The demo's sponsors (FICTIONAL). Their deposits are made before any claim, so the claims draw on them in this order. */
const DEMO_SPONSORS = [
  { name: "Campus Tech Fund", amountUsdc: 1_000, earmark: [] as number[] },
  { name: "Alumni Circle", amountUsdc: 500, earmark: [FOOD] },
];

async function main() {
  console.log(`Kitty demo reset   app ${BASE}`);
  await loadActors();

  // ── 0. the app must be up (we reuse it) ──────────────────────────────────
  step(0, "check the running app");
  const cfg0 = await http("GET", "/api/config", null).catch((e: Error) => fail(e.message));
  if (cfg0.status !== 200 || !cfg0.json) fail(`GET ${BASE}/api/config -> ${cfg0.status}. Start the app first: cd web && npm run dev`);
  if (cfg0.json!.agent !== "mock") fail("the app is using the real extractor (an ANTHROPIC_API_KEY is set); the curated demo needs the labelled mock extractor, which reads receipts by file name");
  console.log(`  app is up (store ${cfg0.json!.store}, extractor ${cfg0.json!.agent})`);

  if (!skipInfra) {
    step(1, "fresh local validator (wipes the chain)");
    run(findBash(), ["scripts/localnet.sh", "up"], REPO_ROOT);

    step(2, "fresh local Supabase database (npx supabase@3.4.0 db reset)");
    run("npx", ["supabase@3.4.0", "db", "reset"], REPO_ROOT, true);
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
    await waitFor("Supabase REST API", async () => (await fetch(`${url}/rest/v1/clubs?select=id&limit=1`, { headers: { apikey: key, authorization: `Bearer ${key}` } })).ok, 120_000);
    await waitFor("Supabase storage", async () => (await fetch(`${url}/storage/v1/bucket/receipts`, { headers: { apikey: key, authorization: `Bearer ${key}` } })).ok, 120_000);

    step(3, "seed (keys, test USDC, demo club; the deposit is made as two sponsor-tagged ones below)");
    process.env.SEED_DEPOSIT_USDC = "0"; // inherited by the child process
    run("npx", ["tsx", "scripts/seed-localnet.ts"], WEB_ROOT, true);
  }

  // the seed may have just written the chain variables for the first time: the app must have them too
  const cfg = (await http("GET", "/api/config", null)).json as Json;
  if (cfg.chain !== "live" || cfg.programId == null) {
    fail("the app does not see the chain (AGENT_SECRET_KEY / program id / mint). It started before the seed wrote web/.env.local: restart `npm run dev` once, then run `npm run demo:reset` again");
  }

  // ── 4. the demo club, and its sponsors ───────────────────────────────────
  const { getServiceClient } = await import("@/server/supabase");
  const db = getServiceClient();
  const found = await db.from("clubs").select("id,name,pda").like("name", `${DEMO_CLUB_PREFIX}%`).order("created_at", { ascending: false }).limit(1);
  const club = (found.data as { id: string; name: string; pda: string | null }[] | null)?.[0];
  if (!club) fail("the demo club is not in Supabase (did the seed run?)");
  const existing = await clubDetail(club!.id, "admin");
  if (existing.claims.length > 0) fail(`the demo club already has ${existing.claims.length} claims; run \`npm run demo:reset\` without --skip-infra to start from a clean chain and database`);

  // tagged deposits BEFORE any claim (a claim is charged to the sponsor balances that exist when it is paid)
  step(4, `sponsor deposits: ${DEMO_SPONSORS.map((s) => `${s.name} ${s.amountUsdc.toLocaleString("en-US")}${s.earmark.length ? " (Food only)" : ""}`).join(" + ")} USDC`);
  if (!club!.pda) fail("the demo club has no on-chain account (did the seed run against a live chain?)");
  if (existing.totals.depositedMinor > 0) {
    // an older seed (or a manual deposit) already funded the vault without a sponsor tag; a memo cannot be added to a past transaction
    console.log(`  note: the vault already holds ${fmtUsdc(existing.totals.depositedMinor)} USDC deposited without a sponsor tag: it shows as "Unattributed". For the tagged demo sponsors start from a fresh stack: run \`npm run demo:reset\` without --skip-infra.`);
  } else {
    for (const sp of DEMO_SPONSORS) {
      const r = await depositTagged({
        rpc: createRpc(rpcUrl()),
        programId: programIdFromIdl(),
        clubPda: address(club!.pda!),
        mint: address(cfg.usdcMint as string),
        clubDbId: club!.id,
        who: "sponsor",
        amountMinor: usdc(sp.amountUsdc),
        sponsor: { name: sp.name, earmark: sp.earmark },
      });
      if (r.res.status !== 200 || !r.res.json?.ok) fail(`deposit for ${sp.name}: HTTP ${r.res.status} ${r.res.text.slice(0, 300)}`);
      console.log(`  ok   ${sp.name.padEnd(18)} ${fmtUsdc(usdc(sp.amountUsdc)).padStart(10)} USDC  ${sp.earmark.length ? "earmarked: Food" : "general        "}  tx ${r.sig.slice(0, 10)}…  memo ${r.memo}`);
    }
  }

  // ── 4b. the club-wide daily auto-pay cap (the three small demo auto-pays total 30.40 USDC, well under it) ──
  step("4b", `daily auto-pay cap: ${DEMO_DAILY_CAP_USDC} USDC per day (without a human, at most this much can leave)`);
  {
    const capMinor = Number(usdc(DEMO_DAILY_CAP_USDC));
    const ix = await getSetDailyAutoCapInstructionAsync({ admin: signers.admin, club: address(club!.pda!), cap: capMinor, programId: programIdFromIdl() });
    const sig = (await sendInstructions({ rpc: createRpc(rpcUrl()), payer: signers.admin, instructions: [ix] })).signature;
    const r = await http("POST", `/api/clubs/${club!.id}/action`, "admin", { action: "set_daily_cap", capMinor, txSig: sig });
    if (r.status !== 200) fail(`recording the daily cap: HTTP ${r.status} ${r.text.slice(0, 300)}`);
    console.log(`  ok   cap ${DEMO_DAILY_CAP_USDC} USDC/day  tx ${sig.slice(0, 10)}…`);
  }

  // ── 5. curated claims through the real API ───────────────────────────────
  step(5, "file the curated claims for the demo club");
  const filed: { p: Planned; id: string; sig: string | null; reasons: string[]; risk: number }[] = [];
  const submit = async (p: Planned, bytes: Uint8Array) => {
    const r = await submitClaim({ clubDbId: club!.id, who: p.who, bytes, filename: `${p.base}${TOKEN}.jpg`, amountUsdc: p.amount, categoryId: p.category, note: p.note });
    if (!r.result) fail(`${p.label}: HTTP ${r.status} ${r.error ?? ""}`);
    return r.result!;
  };
  // the exact bytes of the cafe receipt, kept so the duplicate below is the very same file
  const cafeBytes = withNoise(fixtureBytes(PLAN[0].fixture));
  for (const p of PLAN) {
    const res = await submit(p, p === PLAN[0] ? cafeBytes : withNoise(fixtureBytes(p.fixture)));
    const reasons = ((res.reasons ?? []) as { code: string }[]).map((x) => x.code).filter((c) => c !== "MOCK_EXTRACTOR");
    const ok = res.status === p.expect.status && res.outcome === p.expect.outcome && (!p.expect.reason || reasons.includes(p.expect.reason));
    console.log(`  ${ok ? "ok  " : "BAD "} ${p.label.padEnd(40)} ${String(res.status).padEnd(15)} ${fmtUsdc(usdc(p.amount)).padStart(8)} USDC  risk ${String(res.riskScore).padStart(3)}  ${reasons.slice(0, 3).join(",")}`);
    if (!ok) fail(`${p.label}: expected ${p.expect.status}/${p.expect.outcome}${p.expect.reason ? ` with ${p.expect.reason}` : ""}, got ${res.status}/${res.outcome} [${reasons.join(",")}]. Nothing else was filed.`);
    filed.push({ p, id: res.claimId as string, sig: (res.txSignature as string | null) ?? null, reasons, risk: res.riskScore as number });
  }
  // the duplicate: the café receipt, the very same file, filed again by the same member
  const dupPlan: Planned = { ...PLAN[0], label: "duplicate of the cafe receipt (rejected)", note: "Submitting my chai receipt again", expect: { status: "rejected", outcome: "rejected_duplicate" } };
  const dup = await submit(dupPlan, cafeBytes);
  const dupReasons = ((dup.reasons ?? []) as { code: string }[]).map((x) => x.code);
  const dupOk = dup.status === "rejected" && dup.outcome === "rejected_duplicate";
  console.log(`  ${dupOk ? "ok  " : "BAD "} ${dupPlan.label.padEnd(40)} ${String(dup.status).padEnd(15)} ${fmtUsdc(usdc(dupPlan.amount)).padStart(8)} USDC  ${dupReasons.filter((c) => c.startsWith("DUPLICATE")).join(",")}`);
  if (!dupOk) fail(`duplicate re-submission: expected rejected/rejected_duplicate, got ${dup.status}/${dup.outcome}`);

  // ── 5. event page numbers ────────────────────────────────────────────────
  step(6, "link the event page (mock numbers: 42 attendees)");
  const { createSupabaseStore } = await import("@/server/store/supabase");
  const store = createSupabaseStore();
  const day = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);
  const stats = { eventName: "Dev3pack Build Night, Bengaluru (demo numbers)", date: day, attendees: 42, registered: 55, city: "Bengaluru", host: "Dev3pack Build Station", source: "mock" as const };
  await store.updateClubEvent(club!.id, { url: "https://lu.ma/dev3pack-build-night", stats, at: new Date().toISOString() });
  await store.addEvent({ club_id: club!.id, kind: "event_linked", data: { attendees: stats.attendees, source: "mock", simulated: true } });

  // ── summary ───────────────────────────────────────────────────────────────
  const d = await clubDetail(club!.id, "admin");
  const venue = filed[3];
  const spent = d.claims.filter((c) => c.status === "paid").reduce((a, c) => a + c.amount_minor, 0);
  console.log("\n=== Demo state ===");
  console.log(`club        ${club!.name}`);
  console.log(`club id     ${club!.id}`);
  const inviteCode = (await store.getClub(club!.id))?.invite_code ?? "?";
  console.log(`invite code ${inviteCode}      join link: ${BASE}/join/${inviteCode}`);
  console.log(`open        ${BASE}/c/${club!.id}     proof: ${BASE}/c/${club!.id}/proof`);
  console.log(`vault       ${fmtUsdc(d.totals.vaultMinor)} USDC (deposited ${fmtUsdc(d.totals.depositedMinor)}, paid out ${fmtUsdc(spent)})  event: 42 attendees`);
  console.log(`daily cap   ${fmtUsdc(d.club.policy.dailyAutoCapMinor ?? 0)} USDC/day, auto-paid today ${fmtUsdc(d.club.policy.autoSpentTodayMinor ?? 0)}`);
  console.log(`claims      ${d.claims.length}: ${d.claims.filter((c) => c.status === "paid").length} paid, ${d.claims.filter((c) => c.status === "agent_approved" || c.status === "agent_flagged").length} pending/flagged, ${d.claims.filter((c) => c.status === "rejected").length} rejected`);
  console.log(`PENDING     ${venue.p.label}: claim ${venue.id}, 0 of 2 approvals. Approvers: approver1 ${pubs.approver1}, approver2 ${pubs.approver2}`);
  console.log(`            approve it live: web (wallet menu > Local dev wallet > approver1, then approver2) or the phone app`);
  console.log(`flagged     bar bill (beer) and the AI-forged dinner receipt wait for a human; reject or approve them live`);
  console.log(`unused      snack-box.jpg (clean, auto-pays), pizza-order.jpg (flagged: arithmetic) and the C2PA-signed cafe bill are left for filing live`);
  console.log(`members     member1 ${pubs.member1}   member2 ${pubs.member2}`);

  const phone = process.argv.includes("--phone") ? process.argv[process.argv.indexOf("--phone") + 1] : process.env.PHONE_WALLET;
  if (phone) printPhoneSetup(await setupPhoneApprover({ phone }), BASE);
  else console.log(`phone       not set up. To make the phone wallet an approver: npm run demo:phone -- <PHONE_WALLET_PUBKEY>   (or set PHONE_WALLET and re-run demo:reset)`);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(`\ndemo reset failed: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  },
);
