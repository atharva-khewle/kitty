# Kitty web

The Next.js app: the UI, plus the API routes that act as the receipt agent and the gasless relayer
(`src/server/*`). On-chain code is `src/lib/kitty-program.ts`, a thin facade over the Codama client rendered from
`../idl/kitty.json` into `src/generated/kitty` (`npm run codama`). Read `AGENTS.md` before touching Next.js code.

With no environment variables it runs in **mock mode** (in-memory data, simulated chain steps, mock extractor).
Everything below runs **only on this machine**: a local validator, a local Supabase, no public cluster.

## Run it locally

Run from the repo root unless a line says `cd web`. Needs Docker and Node 24.

```bash
# 1. Chain: local validator on http://127.0.0.1:8899 with the kitty program preloaded.
#    This starts a FRESH ledger (wipes chain state), so re-run the seed afterwards.
bash scripts/localnet.sh up

# 2. Database: local Supabase (Postgres, Auth, Storage, Realtime) in Docker. Studio: http://127.0.0.1:54323
npx supabase start

# 3. Config + seed (idempotent, safe to re-run)
cd web
npm install
cp -n .env.example .env.local     # then fill the Supabase keys from `npx supabase status` and set FINGERPRINT_KEY
npm run seed:local

# 4. The app on http://localhost:3000
npm run dev

# 5. End-to-end test on the real local chain (second terminal, app must be running)
npm run e2e:local
```

`.env.local` needs `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`,
`FINGERPRINT_KEY` (any long random string, keep it stable), `SOLANA_RPC_URL` and `NEXT_PUBLIC_SOLANA_RPC_URL`
(`http://127.0.0.1:8899`). The seed adds `AGENT_SECRET_KEY`, `NEXT_PUBLIC_KITTY_PROGRAM_ID` and
`NEXT_PUBLIC_USDC_MINT` and leaves every other line alone. Restart `npm run dev` after the first seed.

### What `npm run seed:local` does

- Creates `keys/local/{admin,approver1,approver2,agent,sponsor,member1,member2}.json` (git-ignored) and writes
  `web/.dev-wallets.json`, which `/api/dev-wallets` serves. In the wallet menu pick **Local dev wallet** to act as
  any of them (localnet and dev server only).
- Airdrops SOL from the validator faucet.
- Creates a 6-decimal SPL mint, "Kitty test USDC (localnet)". Its keypair is kept in `keys/local/usdc-mint.json`, so the
  address stays the same after a ledger reset. The sponsor gets 5,000.
- Creates the demo club **Dev3pack Build Station — Demo** on chain: approvers `approver1` + `approver2`, threshold 2,
  auto-pay limit 25 USDC, agent = `agent`. Budgets: Food 300/week, Venue 800/month, Printing 60, Travel 200.
  Members `member1` and `member2` (payout = their own wallet). The sponsor deposits 1,500.
- Mirrors the club and members into local Supabase through the app's store layer, and prints public keys only.

If you run `scripts/localnet.sh up` again, run `npm run seed:local` again: it notices the fresh ledger and replaces the
stale Supabase mirror of the demo club.

### What `npm run e2e:local` checks

It drives the real API with signed-header auth (`x-kitty-wallet` / `-ts` / `-sig`), uploads the receipts in
`../agent/fixtures` to local storage, and sends approver transactions to the validator. Each run creates its own club
(`E2E <id>`), so the seeded demo club is not touched. It prints a PASS/FAIL table and exits 1 on any failure.

| ID | Check |
|---|---|
| a | small clean receipt: ONE tx `[submit_claim + agent_attest]`, claim Paid, member USDC up, localnet explorer link |
| b | 120 USDC claim stays pending; approver1 then approver2 sign `approve_claim`; Paid on the 2nd |
| c | an approver approving their own claim fails with `SelfApproval` (and the API refuses) |
| d | the same receipt again is rejected off-chain and by the on-chain `ReceiptSeen` account; not paid |
| e | AI-forged receipts (unsigned marker and a validly signed C2PA manifest) are flagged, not auto-paid |
| f | paused club: the app refuses claims; a small approved claim does not auto-pay while paused; pays after unpause |
| g | `verdict_hash` on chain = sha256(canonicalJson(stored verdict)) = what the proof page's Verify computes |
| h, i, j, x | reject flow, member view, admin builders (`set_policy`, `set_member_active`), demo club consistency |

The e2e needs the **mock extractor** (no `ANTHROPIC_API_KEY` / `FIRECRAWL_API_KEY` in the dev server's environment):
in mock mode the receipt fields come from the fixture file name, not from the image. A `~token` in the file name
(`cafe-bill~a1b2.jpg`) is appended to the invoice number, so every run gets a fresh fingerprint. This is mock-only.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` / `build` / `start` | Next.js |
| `npm run typecheck` / `typecheck:scripts` | `tsc` for the app / for `scripts/` |
| `npm run lint` | ESLint (`src/generated` is ignored) |
| `npm run codama` | Render `../idl/kitty.json` into `src/generated/kitty`. Re-run after every `anchor build`. |
| `npm run seed:local`, `npm run e2e:local` | See above |

## What is still simulated

- Receipt reading uses the labelled mock extractor until `ANTHROPIC_API_KEY` is set. FX uses the fixed fallback rate.
- Without `AGENT_SECRET_KEY` + program id + mint, every chain step is marked "simulated" and nothing is sent.
- Pollar payout wallets and the mobile app are separate seams (`POLLAR.md`, `../mobile`).
