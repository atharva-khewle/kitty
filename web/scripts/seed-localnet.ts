/**
 * Seed the LOCAL stack for the demo (idempotent; safe to re-run, also after `scripts/localnet.sh up` wiped the chain).
 *
 *   cd web && npm run seed:local
 *
 * Needs: local validator on :8899 (bash scripts/localnet.sh up) and local Supabase (npx supabase start).
 * Does:   keys/local/*.json (gitignored) + web/.dev-wallets.json, SOL airdrops, a 6-decimal "Kitty test USDC
 *         (localnet)" mint (stable address: keypair kept in keys/local/usdc-mint.json), the demo club on chain
 *         (init_club, 4 budgets, 2 members, 1,500 deposit), its mirror in local Supabase, and the three
 *         chain variables in web/.env.local. Prints public keys only.
 *         SEED_DEPOSIT_USDC=0 seeds the club WITHOUT the 1,500 deposit (demo:reset does that, then makes two sponsor-tagged
 *         deposits instead). The default deposit is untagged, so it shows as "Unattributed".
 */
import fs from "node:fs";
import path from "node:path";
import { createKeyPairSignerFromBytes, type Address } from "@solana/kit";
import {
  fetchMaybeClub,
  fetchMaybeMember,
  fetchMaybeBudget,
  findBudgetPda,
  findClubPda,
  findMemberPda,
  findVaultPda,
  getAddMemberInstructionAsync,
  getDepositInstructionAsync,
  getInitClubInstructionAsync,
  getSetBudgetInstructionAsync,
} from "@/lib/kitty-program";
import type { PolicyJson } from "@/lib/types";
import {
  DEV_WALLETS,
  ENV_LOCAL,
  KEYS_DIR,
  ROLES,
  accountExists,
  assertLocalRpc,
  createAtaIdempotentInstruction,
  createMintInstructions,
  createRpc,
  ensureSecretKey,
  ensureSol,
  fmtUsdc,
  loadEnvLocal,
  mintToInstruction,
  programIdFromIdl,
  rpcUrl,
  sendInstructions,
  signerFor,
  tokenAccountBalance,
  tokenBalance,
  upsertEnv,
  usdc,
  waitForRpc,
} from "./lib/local";

const DEMO_CLUB_ID = Number(process.env.SEED_CLUB_ID ?? 2026112801);
const DEMO_CLUB_NAME = process.env.SEED_CLUB_NAME ?? "Dev3pack Build Station — Demo"; // 31 UTF-8 bytes (program limit: 32)
const MINT_LABEL = "Kitty test USDC (localnet)";
const WEEK = 7 * 86_400;
const MONTH = 30 * 86_400;
const CATEGORIES = [
  { id: 0, name: "Food", capMinor: Number(usdc(300)), periodSecs: WEEK },
  { id: 1, name: "Venue", capMinor: Number(usdc(800)), periodSecs: MONTH },
  { id: 2, name: "Printing", capMinor: Number(usdc(60)), periodSecs: 0 },
  { id: 3, name: "Travel", capMinor: Number(usdc(200)), periodSecs: 0 },
];
const AUTO_PAY_LIMIT = Number(usdc(25));
const SPONSOR_MINT = usdc(5_000);
/** USDC the seed deposits from the sponsor wallet (0 = none: demo:reset makes its own sponsor-tagged deposits) */
const DEPOSIT_USDC = Number(process.env.SEED_DEPOSIT_USDC ?? 1_500);
if (!Number.isFinite(DEPOSIT_USDC) || DEPOSIT_USDC < 0) throw new Error(`SEED_DEPOSIT_USDC must be a USDC amount, got "${process.env.SEED_DEPOSIT_USDC}"`);
const DEPOSIT = usdc(DEPOSIT_USDC);

const log = (m: string) => console.log(m);

async function main() {
  loadEnvLocal();
  assertLocalRpc();
  const programId = programIdFromIdl();
  const rpc = createRpc(rpcUrl());
  await waitForRpc(rpc);
  log(`localnet ${rpcUrl()}   program ${programId}`);

  // ── 1. keys + dev wallets file ───────────────────────────────────────────
  const signers = Object.fromEntries(await Promise.all(ROLES.map(async (r) => [r, await signerFor(r)] as const))) as Record<(typeof ROLES)[number], Awaited<ReturnType<typeof signerFor>>>;
  const mintAuthority = await signerFor("mint-authority");
  fs.writeFileSync(
    DEV_WALLETS,
    JSON.stringify(
      ROLES.map((r) => ({ label: r, secretKey: ensureSecretKey(r) })),
      null,
      2,
    ),
  );
  log(`keys: ${path.relative(process.cwd(), KEYS_DIR)}  dev wallets: ${path.relative(process.cwd(), DEV_WALLETS)}`);

  // ── 2. SOL (localnet faucet) ─────────────────────────────────────────────
  const sol: Record<string, number> = { admin: 50, agent: 50, sponsor: 10, approver1: 10, approver2: 10, member1: 2, member2: 2 };
  for (const [name, target] of Object.entries(sol)) await ensureSol(rpc, signers[name as keyof typeof signers].address, target);
  await ensureSol(rpc, mintAuthority.address, 5);

  // ── 3. test USDC mint ────────────────────────────────────────────────────
  const mintKeyFile = path.join(KEYS_DIR, "usdc-mint.json");
  if (!fs.existsSync(mintKeyFile)) {
    const b = Array.from((await import("tweetnacl")).default.sign.keyPair().secretKey);
    fs.writeFileSync(mintKeyFile, JSON.stringify(b));
  }
  const mintSigner = await createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(fs.readFileSync(mintKeyFile, "utf8")) as number[]));
  const mint = mintSigner.address;
  let mintCreated = false;
  if (!(await accountExists(rpc, mint))) {
    const ixs = await createMintInstructions(rpc, mintAuthority, mintSigner, mintAuthority.address, 6);
    await sendInstructions({ rpc, payer: mintAuthority, instructions: ixs });
    mintCreated = true;
  }
  fs.writeFileSync(path.join(KEYS_DIR, "usdc-mint.meta.json"), JSON.stringify({ mint, name: MINT_LABEL, decimals: 6, mintAuthority: mintAuthority.address }, null, 2));
  log(`mint: ${mint}  "${MINT_LABEL}" (6 decimals)${mintCreated ? "  [created]" : "  [exists]"}`);

  // sponsor holds 5,000 test USDC; everyone who is paid gets an ATA (the program creates payee ATAs itself)
  const sponsorHave = await tokenBalance(rpc, signers.sponsor.address, mint);
  if (sponsorHave < SPONSOR_MINT) {
    const ixs = [
      await createAtaIdempotentInstruction(mintAuthority, signers.sponsor.address, mint),
      await mintToInstruction(mint, signers.sponsor.address, mintAuthority, SPONSOR_MINT - sponsorHave),
    ];
    await sendInstructions({ rpc, payer: mintAuthority, instructions: ixs });
  }

  // ── 4. demo club on chain ────────────────────────────────────────────────
  const clubPda = await findClubPda(DEMO_CLUB_ID, programId);
  const vault = await findVaultPda(clubPda, programId);
  let club = await fetchMaybeClub(rpc, clubPda);
  let clubCreated = false;
  const txs: { init?: string; budgets: string[]; members: string[]; deposit?: string } = { budgets: [], members: [] };
  if (!club) {
    const init = await getInitClubInstructionAsync({
      admin: signers.admin,
      mint,
      clubId: DEMO_CLUB_ID,
      name: DEMO_CLUB_NAME,
      approvers: [signers.approver1.address, signers.approver2.address],
      threshold: 2,
      autoPayLimit: AUTO_PAY_LIMIT,
      agent: signers.agent.address,
      programId,
    });
    txs.init = (await sendInstructions({ rpc, payer: signers.admin, instructions: [init] })).signature;
    clubCreated = true;
    club = await fetchMaybeClub(rpc, clubPda);
  }
  if (!club) throw new Error("init_club did not create the club account");
  if (club.admin !== signers.admin.address) throw new Error(`club ${clubPda} exists on chain with a different admin (${club.admin}); reset the ledger: bash scripts/localnet.sh up`);
  if (club.mint !== mint) throw new Error(`club ${clubPda} uses mint ${club.mint}, not ${mint}; reset the ledger: bash scripts/localnet.sh up`);
  log(`club: ${clubPda}  id ${DEMO_CLUB_ID}  "${club.name}"${clubCreated ? "  [created]" : "  [exists]"}`);

  // budgets (set_budget is an upsert; only send the ones that are missing or differ)
  const budgetIxs = [];
  for (const c of CATEGORIES) {
    const b = await fetchMaybeBudget(rpc, await findBudgetPda(clubPda, c.id, programId));
    if (!b || b.cap !== c.capMinor || b.periodSecs !== c.periodSecs || b.name !== c.name) {
      budgetIxs.push(await getSetBudgetInstructionAsync({ admin: signers.admin, club: clubPda, categoryId: c.id, name: c.name, cap: c.capMinor, periodSecs: c.periodSecs, programId }));
    }
  }
  if (budgetIxs.length) txs.budgets.push((await sendInstructions({ rpc, payer: signers.admin, instructions: budgetIxs })).signature);

  // members: own wallet is the payout address
  const memberRoles = ["member1", "member2"] as const;
  for (const r of memberRoles) {
    const w = signers[r].address;
    const m = await fetchMaybeMember(rpc, await findMemberPda(clubPda, w, programId));
    if (!m) {
      const ix = await getAddMemberInstructionAsync({ admin: signers.admin, club: clubPda, wallet: w, payout: w, programId });
      txs.members.push((await sendInstructions({ rpc, payer: signers.admin, instructions: [ix] })).signature);
    }
  }

  // deposit up to 1,500 from the sponsor (only the shortfall)
  club = (await fetchMaybeClub(rpc, clubPda))!;
  const short = DEPOSIT - BigInt(club.totalDeposited);
  if (short > 0n) {
    const ix = await getDepositInstructionAsync({ depositor: signers.sponsor, club: clubPda, mint, amount: short, programId });
    txs.deposit = (await sendInstructions({ rpc, payer: signers.sponsor, instructions: [ix] })).signature;
  }
  const vaultBal = await tokenAccountBalance(rpc, vault);
  log(`vault: ${vault}  balance ${fmtUsdc(vaultBal)} USDC   budgets ${CATEGORIES.map((c) => `${c.name} ${fmtUsdc(c.capMinor)}`).join(", ")}`);

  // ── 5. mirror into local Supabase (service role, through the app's store layer) ───────────
  const supa = await mirrorToSupabase({
    programId,
    clubPda,
    mint,
    freshChain: clubCreated,
    txs,
    signers: { admin: signers.admin.address, agent: signers.agent.address, approvers: [signers.approver1.address, signers.approver2.address], members: memberRoles.map((r) => signers[r].address) },
  });

  // ── 6. web/.env.local ────────────────────────────────────────────────────
  const { changed } = upsertEnv(ENV_LOCAL, {
    AGENT_SECRET_KEY: JSON.stringify(ensureSecretKey("agent")),
    NEXT_PUBLIC_KITTY_PROGRAM_ID: programId,
    NEXT_PUBLIC_USDC_MINT: mint,
  });
  log(`web/.env.local: ${changed.length ? `updated ${changed.join(", ")}` : "already up to date"} (restart \`npm run dev\` if it was running)`);

  // ── summary (public keys only) ───────────────────────────────────────────
  log("\n=== Kitty localnet seed ===");
  log(`program      ${programId}`);
  log(`mint         ${mint}   ${MINT_LABEL}`);
  for (const r of ROLES) log(`${r.padEnd(12)} ${signers[r].address}`);
  log(`club         ${clubPda}   (id ${DEMO_CLUB_ID}, "${DEMO_CLUB_NAME}")`);
  log(`vault        ${vault}   ${fmtUsdc(vaultBal)} USDC`);
  log(`supabase     club ${supa.clubId}   invite ${supa.inviteCode}   members ${supa.members}`);
  log(`open         http://localhost:3000/c/${supa.clubId}`);
}

async function mirrorToSupabase(a: {
  programId: string;
  clubPda: Address;
  mint: Address;
  freshChain: boolean;
  txs: { init?: string; budgets: string[]; members: string[]; deposit?: string };
  signers: { admin: Address; agent: Address; approvers: Address[]; members: Address[] };
}) {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("Local Supabase is not configured in web/.env.local (run `npx supabase start`, then copy the keys; see web/README.md).");
  }
  const { createSupabaseStore } = await import("@/server/store/supabase");
  const { getServiceClient } = await import("@/server/supabase");
  const store = createSupabaseStore();
  const db = getServiceClient();

  const policy: PolicyJson = {
    approvers: a.signers.approvers,
    threshold: 2,
    autoPayLimitMinor: AUTO_PAY_LIMIT,
    categories: CATEGORIES,
    blockedKeywords: ["alcohol", "beer", "wine"],
    dateWindowDays: 60,
    homeCurrency: "INR",
    paused: false,
  };

  let existing = (await db.from("clubs").select("*").eq("onchain_id", DEMO_CLUB_ID).maybeSingle()).data as { id: string } | null;
  if (existing && a.freshChain) {
    // the chain was reset (club just re-created), so the old mirror points at accounts that no longer exist
    const del = await db.from("clubs").delete().eq("id", existing.id);
    if (del.error) throw new Error(`could not drop the stale club mirror: ${del.error.message}`);
    console.log("note: the ledger was fresh, so the old Supabase mirror of the demo club was replaced");
    existing = null;
  }
  let clubRow = existing ? await store.getClub(existing.id) : null;
  const created = !clubRow;
  if (!clubRow) {
    clubRow = await store.createClub({
      onchain_id: DEMO_CLUB_ID,
      pda: a.clubPda,
      name: DEMO_CLUB_NAME,
      mint: a.mint,
      admin_wallet: a.signers.admin,
      agent_wallet: a.signers.agent,
      policy_text: "Food $300/week, Venue $800/month, Printing $60, Travel $200. Claims up to $25 from a clean receipt are paid by the agent; anything bigger needs 2 of 2 approvers. No alcohol.",
      policy_json: policy,
    });
    await store.addEvent({ club_id: clubRow.id, kind: "club_created", data: { name: DEMO_CLUB_NAME, simulated: false }, tx_sig: a.txs.init ?? null });
    for (const [i, c] of CATEGORIES.entries()) {
      await store.addEvent({ club_id: clubRow.id, kind: "budget_set", data: { category_id: c.id, name: c.name, cap_minor: c.capMinor, period_secs: c.periodSecs, simulated: false }, tx_sig: a.txs.budgets[0] && i === 0 ? a.txs.budgets[0] : null });
    }
    if (DEPOSIT > 0n) {
      await store.addEvent({
        club_id: clubRow.id,
        kind: "deposit",
        data: { amount_minor: Number(DEPOSIT), from: "sponsor", simulated: false, sponsor: "Unattributed", sponsor_slug: "unattributed", earmark: [], memo: null },
        tx_sig: a.txs.deposit ?? null,
      });
    }
  } else if (JSON.stringify(clubRow.policy_json) !== JSON.stringify(policy) || clubRow.mint !== a.mint || clubRow.pda !== a.clubPda) {
    await db.from("clubs").update({ policy_json: policy, mint: a.mint, pda: a.clubPda, agent_wallet: a.signers.agent }).eq("id", clubRow.id);
  }

  const names = ["Member One (dev)", "Member Two (dev)"];
  for (const [i, wallet] of a.signers.members.entries()) {
    const pda = await findMemberPda(a.clubPda, wallet, a.programId);
    const prev = await store.getMember(clubRow.id, wallet);
    await store.upsertMember({ club_id: clubRow.id, wallet, payout: wallet, display_name: names[i], status: "active", member_pda: pda });
    if (!prev || prev.status !== "active") await store.addEvent({ club_id: clubRow.id, kind: "member_added", data: { wallet, simulated: false }, tx_sig: a.txs.members[i] ?? null });
  }
  if (created) console.log("supabase: demo club mirrored");
  const fresh = await store.getClub(clubRow.id);
  return { clubId: clubRow.id, inviteCode: fresh!.invite_code, members: a.signers.members.length };
}


main().catch((e) => {
  console.error(`\nseed failed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
