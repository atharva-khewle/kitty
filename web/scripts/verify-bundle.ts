/**
 * Offline verifier for a Kitty audit bundle (the JSON from "Download audit bundle" on a club's proof page, or
 * GET /api/clubs/<id>/closes/<closeId>/bundle). It needs NOTHING but a Solana RPC: not the web app, not the database.
 *
 *   npm run verify:bundle -- <bundle.json> [--rpc http://127.0.0.1:8899]
 *
 * It checks:
 *   1. every leaf hash is sha256(0x00 || canonical json of the record) and the Merkle root of the leaves equals the
 *      root in the bundle (so no record was changed after the period was closed)
 *   2. the memo transaction exists on chain, the club admin signed it, and its memo is a Kitty close memo for this
 *      club and period carrying exactly this root (and these counts and totals)
 *   3. for every claim: the on-chain Claim account has the expected club, status, amount and verdict hash
 *   4. for every paid claim: its payout transaction contains a token transfer of that amount out of the club vault
 *
 * Prints a report and exits 1 on any mismatch (2 on bad usage).
 */
import fs from "node:fs";
import { address } from "@solana/kit";
import { toHex } from "@/lib/canonical";
import { checkLeaves, merkleRoot, parseCloseMemo, readCloseTx, type ClaimLeafData, type Leaf, type LooseTx } from "@/lib/ledger-close";
import { fetchMaybeClaim, findVaultPda } from "@/lib/kitty-program";
import { createRpc } from "@/lib/tx";

interface Bundle {
  format?: string;
  version?: number;
  club: { id?: string; name?: string; pda: string | null; mint: string | null; admin: string };
  programId: string | null;
  period: { from: string; to: string };
  root: string;
  memoTxSig: string;
  totals?: { claims: number; deposits: number; paid: string; deposited: string };
  leaves: Leaf[];
  claims: { claimId: string; claimPda: string | null; expectedVerdictHash: string | null; status: string; amountMinor: number; payoutTx: string | null }[];
}

let failures = 0;
let warnings = 0;
const ok = (msg: string) => console.log(`  ok    ${msg}`);
const bad = (msg: string) => {
  failures++;
  console.log(`  FAIL  ${msg}`);
};
const warn = (msg: string) => {
  warnings++;
  console.log(`  warn  ${msg}`);
};
const short = (s: string | null | undefined) => (s ? `${s.slice(0, 8)}...` : "none");

function usage(): never {
  console.error("usage: npm run verify:bundle -- <bundle.json> [--rpc http://127.0.0.1:8899]");
  process.exit(2);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getTx(rpc: ReturnType<typeof createRpc>, sig: string): Promise<LooseTx | null> {
  for (let i = 0; i < 4; i++) {
    const tx = (await rpc.getTransaction(sig as never, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }).send()) as unknown as LooseTx | null;
    if (tx) return tx;
    await sleep(300);
  }
  return null;
}

interface ParsedIx {
  program?: string;
  parsed?: { type?: string; info?: Record<string, unknown> };
}

/** Amounts of token transfers (top-level or inner, transfer or transferChecked) whose source is `vault`. */
function transfersFrom(tx: LooseTx, vault: string): bigint[] {
  const out: bigint[] = [];
  const consider = (ix: ParsedIx) => {
    if (ix.program !== "spl-token" || !ix.parsed?.info) return;
    const t = ix.parsed.type;
    const info = ix.parsed.info;
    if (info.source !== vault) return;
    if (t === "transfer" && typeof info.amount === "string") out.push(BigInt(info.amount));
    if (t === "transferChecked") {
      const ta = info.tokenAmount as { amount?: string } | undefined;
      if (ta?.amount) out.push(BigInt(ta.amount));
    }
  };
  for (const ix of tx.transaction.message.instructions as ParsedIx[]) consider(ix);
  const inner = ((tx as unknown as { meta?: { innerInstructions?: { instructions: ParsedIx[] }[] } }).meta?.innerInstructions ?? []) as { instructions: ParsedIx[] }[];
  for (const g of inner) for (const ix of g.instructions) consider(ix);
  return out;
}

async function main() {
  const args = process.argv.slice(2);
  const rpcFlag = args.indexOf("--rpc");
  const rpcUrl = rpcFlag >= 0 ? args[rpcFlag + 1] : (process.env.SOLANA_RPC_URL ?? "http://127.0.0.1:8899");
  const file = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--rpc");
  if (!file || (rpcFlag >= 0 && !rpcUrl)) usage();

  let bundle: Bundle;
  try {
    bundle = JSON.parse(fs.readFileSync(file, "utf8")) as Bundle;
  } catch (e) {
    console.error(`cannot read ${file}: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(2);
  }
  if (bundle.format !== "kitty-audit-bundle" || bundle.version !== 1 || !Array.isArray(bundle.leaves) || !Array.isArray(bundle.claims) || !bundle.club?.pda || !bundle.programId) {
    console.error("not a Kitty audit bundle (version 1) for an on-chain club");
    process.exit(2);
  }
  console.log(`Kitty audit bundle: ${bundle.club.name ?? bundle.club.pda}   period ${bundle.period.from} to ${bundle.period.to}   rpc ${rpcUrl}`);
  console.log(`  club ${bundle.club.pda}\n  root ${bundle.root}\n  memo tx ${bundle.memoTxSig}\n`);

  // 1. the leaves and their root, offline
  console.log("1. ledger leaves");
  const chk = await checkLeaves(bundle.leaves);
  if (chk.ok) ok(`all ${bundle.leaves.length} leaf hashes match their records`);
  else bad(`${chk.bad.length} leaf hash(es) do not match the record they claim to hash: ${chk.bad.join(", ")}`);
  const root = await merkleRoot(bundle.leaves);
  if (root === bundle.root) ok(`recomputed Merkle root equals the bundle root (${short(root)})`);
  else bad(`recomputed root ${root} differs from the bundle root ${bundle.root}: a record changed after the period was closed`);
  const claimLeaves = bundle.leaves.filter((l) => l.data.type === "claim");
  const depositLeaves = bundle.leaves.filter((l) => l.data.type === "deposit");
  if (bundle.totals) {
    const paid = claimLeaves.reduce((s, l) => s + ((l.data as ClaimLeafData).status === "paid" ? BigInt((l.data as ClaimLeafData).amount_minor) : 0n), 0n);
    const dep = depositLeaves.reduce((s, l) => s + BigInt((l.data as { amount_minor: number }).amount_minor), 0n);
    if (claimLeaves.length === bundle.totals.claims && depositLeaves.length === bundle.totals.deposits && paid.toString() === bundle.totals.paid && dep.toString() === bundle.totals.deposited) {
      ok(`counts and totals match the leaves (${claimLeaves.length} claims, ${depositLeaves.length} deposits, paid ${paid}, deposited ${dep})`);
    } else bad(`counts/totals in the bundle do not match its leaves (leaves: ${claimLeaves.length} claims, ${depositLeaves.length} deposits, paid ${paid}, deposited ${dep})`);
  }

  const rpc = createRpc(rpcUrl);
  try {
    await rpc.getHealth().send();
  } catch (e) {
    bad(`cannot reach the RPC at ${rpcUrl}: ${e instanceof Error ? e.message : String(e)}`);
    return finish();
  }

  // 2. the memo transaction
  console.log("\n2. anchoring transaction");
  const memoTx = await getTx(rpc, bundle.memoTxSig);
  if (!memoTx) bad("the memo transaction was not found on chain");
  else {
    const info = readCloseTx(memoTx);
    if (info.failed) bad("the memo transaction failed on chain");
    else ok("memo transaction found and succeeded");
    if (info.signers.includes(bundle.club.admin)) ok(`signed by the club admin (${short(bundle.club.admin)})`);
    else bad(`the club admin ${bundle.club.admin} did not sign the memo transaction (signers: ${info.signers.map(short).join(", ")})`);
    if (info.closeMemos.length !== 1) bad(`expected exactly one close memo, found ${info.closeMemos.length}`);
    else {
      const p = parseCloseMemo(info.closeMemos[0]);
      if (p.kind !== "ok") bad(`the close memo is malformed: ${p.kind === "invalid" ? p.error : "not a close memo"}`);
      else {
        const m = p.memo;
        if (m.root === bundle.root) ok(`the memo's root equals the bundle root`);
        else bad(`the memo's root ${m.root} differs from the bundle root ${bundle.root}`);
        if (m.club === bundle.club.pda) ok("the memo is for this club");
        else bad(`the memo is for another club (${m.club})`);
        if (m.from === bundle.period.from && m.to === bundle.period.to) ok(`the memo covers the same period (${m.from} to ${m.to})`);
        else bad(`the memo covers ${m.from} to ${m.to}, the bundle says ${bundle.period.from} to ${bundle.period.to}`);
        if (m.claims === claimLeaves.length && m.deposits === depositLeaves.length) ok("the memo's counts match the leaves");
        else bad(`the memo says ${m.claims} claims and ${m.deposits} deposits; the leaves have ${claimLeaves.length} and ${depositLeaves.length}`);
      }
    }
  }

  // 3 + 4. every claim against the chain
  console.log("\n3. claims on chain");
  const vault = await findVaultPda(address(bundle.club.pda), bundle.programId);
  const wantStatus: Record<string, string> = { paid: "Paid", rejected: "Rejected" };
  for (const c of bundle.claims) {
    const label = `claim ${c.claimId.slice(0, 8)} (${c.status}, ${c.amountMinor})`;
    if (!c.claimPda) {
      warn(`${label}: no on-chain claim account (it never reached the chain), nothing to compare`);
      continue;
    }
    let acct;
    try {
      acct = await fetchMaybeClaim(rpc, address(c.claimPda));
    } catch (e) {
      bad(`${label}: cannot read the on-chain claim ${short(c.claimPda)}: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    if (!acct) {
      bad(`${label}: the claim account ${short(c.claimPda)} does not exist on chain`);
      continue;
    }
    const problems: string[] = [];
    if (acct.club !== bundle.club.pda) problems.push(`belongs to another club (${acct.club})`);
    if (acct.status !== wantStatus[c.status]) problems.push(`on-chain status ${acct.status}, expected ${wantStatus[c.status] ?? c.status}`);
    if (acct.amount !== c.amountMinor) problems.push(`on-chain amount ${acct.amount}, expected ${c.amountMinor}`);
    const chainHash = toHex(acct.verdictHash);
    if (c.expectedVerdictHash && chainHash !== c.expectedVerdictHash) problems.push(`on-chain verdict hash ${chainHash.slice(0, 12)}..., expected ${c.expectedVerdictHash.slice(0, 12)}...`);
    if (!c.expectedVerdictHash) problems.push("the bundle has no verdict hash to compare");
    if (problems.length) bad(`${label}: ${problems.join("; ")}`);
    else ok(`${label}: status, amount and verdict hash match the on-chain account`);

    // 4. the payout
    if (c.status === "paid") {
      if (!c.payoutTx) {
        bad(`${label}: paid but the bundle has no payout transaction`);
        continue;
      }
      const tx = await getTx(rpc, c.payoutTx);
      if (!tx) bad(`${label}: payout transaction ${short(c.payoutTx)} not found on chain`);
      else if (tx.meta?.err) bad(`${label}: payout transaction ${short(c.payoutTx)} failed on chain`);
      else if (transfersFrom(tx, vault).some((a) => a === BigInt(c.amountMinor))) ok(`${label}: payout ${short(c.payoutTx)} moved ${c.amountMinor} out of the club vault`);
      else bad(`${label}: payout ${short(c.payoutTx)} has no token transfer of ${c.amountMinor} out of the club vault (${short(vault)})`);
    }
  }
  return finish();
}

function finish() {
  console.log(`\n${failures ? "VERIFICATION FAILED" : "VERIFIED"}: ${failures} mismatch(es), ${warnings} warning(s)`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(`verifier crashed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
  process.exit(1);
});
