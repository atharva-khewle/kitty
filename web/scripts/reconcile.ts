/**
 * Compare Kitty's database with the chain and (unless --dry-run) heal it.
 *
 *   npm run reconcile:local -- <clubId>            # one club (database id), repair
 *   npm run reconcile:local -- --all               # every club that has an on-chain account
 *   npm run reconcile:local -- --all --dry-run     # report only, writes nothing
 *
 * Needs the local validator and local Supabase (reads web/.env.local). Prints the report.
 */
import fs from "node:fs";
import path from "node:path";

// Load web/.env.local BEFORE anything that reads NEXT_PUBLIC_* at import time (lib/config.ts): so every server import below is dynamic.
const envFile = path.resolve(__dirname, "..", ".env.local");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

async function main(): Promise<void> {
  const { assertLocalRpc, rpcUrl } = await import("./lib/local");


  const args = process.argv.slice(2);
  const dry = args.includes("--dry-run");
  const all = args.includes("--all");
  const ids = args.filter((a) => !a.startsWith("--"));
  if (!all && ids.length === 0) throw new Error("usage: npm run reconcile:local -- [clubId|--all] [--dry-run]");
  assertLocalRpc(rpcUrl());

  const { reconcileClub } = await import("@/server/reconcile");
  const { getStore } = await import("@/server/store");
  const store = getStore();
  const targets = all ? (await store.listClubs(500)).filter((c) => c.pda || c.onchain_id !== null) : ids.map((id) => ({ id, name: id }));

  let drifted = 0;
  for (const c of targets) {
    const r = await reconcileClub(c.id, { repair: !dry });
    const label = `${c.name} (${c.id})`;
    if (!r.live) {
      console.log(`- ${label}: ${r.note ?? "not live"}`);
      continue;
    }
    const state = r.inSync ? "in sync" : r.repaired.length && r.unrepairable.length === 0 && r.repaired.length >= r.drift.length ? "repaired" : dry ? "DRIFT" : "DRIFT (some not repairable)";
    if (!r.inSync) drifted++;
    console.log(`- ${label}: ${state}; ${r.claimsChecked} claims checked; vault chain ${r.vault?.chain} vs recorded ${r.vault?.expected} (diff ${r.vault?.diff})`);
    for (const d of r.drift) console.log(`    ${dry ? "would repair" : r.repaired.includes(d) ? "repaired" : "NOT repaired"}: ${d.kind} claim ${d.claimId} ${d.txSig ? `tx ${d.txSig.slice(0, 12)}…` : ""} ${d.detail}`);
    for (const u of r.unrepairable) console.log(`    unrepairable: ${u.kind}${u.claimId ? ` claim ${u.claimId}` : ""}: ${u.detail}`);
  }
  console.log(`\n${targets.length} club(s), ${drifted} with differences${dry ? " (dry run: nothing written)" : ""}.`);
  if (ids.length === 1 && !all) console.log(JSON.stringify(await reconcileClub(ids[0], { repair: false }), null, 2));
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
