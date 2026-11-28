/**
 * Make the PHONE wallet an approver of the demo club (local chain only).
 *
 *   cd web
 *   npm run demo:phone -- <PHONE_WALLET_PUBKEY>        (or: set PHONE_WALLET=<pubkey>)
 *   npm run demo:phone -- AbCd..WxYz                   (the shortened key from the app's Activity tab, after "Request to join")
 *   npm run demo:phone -- --reset                      (put approver2 back instead of the phone)
 *   npm run demo:phone -- <PUBKEY> --club <uuid|onchain id|name prefix>     (default: the club named "Dev3pack…")
 *
 * With the admin key it sends set_policy (approvers = approver1 + phone, threshold stays 2), add_member(phone,
 * payout = phone) so the phone can also file claims, mirrors both into Supabase, tops the phone up to 2 SOL (fees +
 * payee-ATA rent when its approval triggers a payout) and prints the demo club id and invite code. Idempotent.
 * Run `npm run demo:reset` first for a fresh demo state (or pass PHONE_WALLET to it to do both in one go).
 */
import { BASE } from "./lib/api";
import { loadEnvLocal } from "./lib/local";
import { printPhoneSetup, setupPhoneApprover } from "./lib/phone";

loadEnvLocal();

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const reset = process.argv.includes("--reset");
  const club = arg("--club");
  const flagValues = new Set([club].filter(Boolean));
  const positional = process.argv.slice(2).filter((a) => !a.startsWith("--") && !flagValues.has(a));
  const phone = positional[0] ?? process.env.PHONE_WALLET;
  const setup = await setupPhoneApprover({ phone, reset, club });
  printPhoneSetup(setup, BASE);
  if (setup.phone) {
    console.log("\nOn the phone: connect the fake wallet (the key above), open the app, join/open this club (invite code above),");
    console.log("go to Approvals and approve the AWAITING APPROVALS claim. Approve it as approver1 on the web too");
    console.log("(wallet menu > Local dev wallet > approver1): whichever of the two goes second triggers the payout.");
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(`\ndemo:phone failed: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  },
);
