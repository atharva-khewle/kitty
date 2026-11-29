# Kitty

**AI-checked treasury and reimbursements for student clubs.** Members file receipts, an AI agent checks them, and a Solana program enforces the limits and pays out in USDC.

> **Status (28 Nov 2026).** The whole stack runs end to end on one PC: a local Solana validator with the real program, a local Supabase, the Next.js web app, and the Android app on an emulator. The end-to-end test passes 19 of 19 checks. **Nothing is deployed, by the founder's choice:** no devnet program, no hosted web app, no public APK link. Those items are marked `[TBD: pending founder go-ahead]`. The demo video is not recorded yet. Everything else not done is marked `[TBD: ...]`. Receipt reading is in **mock mode** until an `ANTHROPIC_API_KEY` is set, and this is labelled in the UI. See [Live vs simulated](#live-vs-simulated).

---

## The problem

Picture the treasurer of a student club after a build night. A member paid for pizza on a personal card. The receipt arrives as a photo in a chat. The treasurer types the amount into a spreadsheet, checks by eye that the photo was not claimed before, asks the sponsor for the money, and sends it by hand. At the end of term the sponsor asks where the money went. The answer is a folder of receipts.

This is a scenario, not a user quote. `[TBD: treasurer interview evidence]`

Public reimbursement pages describe similar waits. Kellogg (Northwestern) says club payments are usually ready 3 to 4 weeks after electronic receipts are submitted. Carleton says 1 to 2 weeks, sometimes longer. Both are paraphrased from search summaries, and the sources are in [docs/research/06-market-competitors.md](docs/research/06-market-competitors.md). AI-generated expense receipts are also a live concern. Skift reported on it in November 2025: https://skift.com/2025/11/26/business-travel-faces-a-deluge-of-ai-generated-expense-fraud/

The closest product we found is Open Collective, which publishes expense receipts. We did not find a tool that combines AI receipt checks, on-chain spend limits and a public proof-of-spend page. "We did not find" is the claim we make.

## What Kitty does

- **Files a claim** from a photo, a PDF or a web receipt URL, with a category and a USDC amount. Members can use the web app or the Android app.
- **Checks the receipt with an AI agent that only reads.** Claude or Firecrawl extracts the fields. Deterministic code makes the decision: arithmetic, dates, budget caps, GSTIN format, duplicates, sanctions and AI-image signals.
- **Records the verdict on Solana.** The agent attests the decision, risk score and verdict hash on-chain. Small, clean claims are paid automatically.
- **Routes everything else to M-of-N approvers**, who sign with their wallet in the web app or on Android through Mobile Wallet Adapter (MWA).
- **Pays only to the address the admin fixed for each member.** A public proof-of-spend page lets anyone recompute each verdict hash in the browser and compare it with the chain.

## Demo

`[TBD: demo GIF, e.g. docs/media/demo.gif. Not recorded yet.]`

The web app uses Material UI with a black-and-gold theme (dark by default, a sun/moon toggle in the header for light); the phone app uses the same palette. The local demo script (2:00) is in [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md). Real screenshots from the Android emulator are in [Phone (Solana Mobile)](#phone-solana-mobile). `[TBD: web screenshots — landing, dashboard, proof page]`

## Links

| Item | Link |
|---|---|
| Live web app | https://kitty-club-ashen.vercel.app (devnet) |
| Android APK | `[TBD: APK link, pending founder go-ahead]`. Two APKs were built locally into `dist/` (git-ignored), so there is no download link yet. |
| Demo video (2:00 max) | `[TBD: video link]` |
| Program ID, devnet | [`3dCDekcf5PcjAxavNETX956yVPNL6RK5PRwyFEGEDxXt`](https://explorer.solana.com/address/3dCDekcf5PcjAxavNETX956yVPNL6RK5PRwyFEGEDxXt?cluster=devnet) (deployed 29 Nov 2026) |
| Program ID, as declared in code | `3dCDekcf5PcjAxavNETX956yVPNL6RK5PRwyFEGEDxXt` (local only, not deployed) |
| Design record | [docs/CONTRACT.md](docs/CONTRACT.md), [docs/DECISIONS.md](docs/DECISIONS.md) |
| Agent package | [agent/README.md](agent/README.md) |
| Web app and local run | [web/README.md](web/README.md#run-it-locally) |
| Mobile app | [mobile/README.md](mobile/README.md) |

## Status and test results

Run on one Windows PC on 28 Nov 2026. Nothing here ran on devnet or mainnet.

| Part | Result | How to re-run |
|---|---|---|
| Program (Anchor 1.2.2, LiteSVM) | **48 of 48 pass**: 7 unit tests (`state.rs`), 27 invariant tests (`tests/invariants.rs`), 14 lifecycle tests (`tests/lifecycle.rs`, including `token_2022_end_to_end`) | `KITTY_DOCKER_CPUS=4 KITTY_DOCKER_MEM=6g bash docker/run.sh "cargo test -p kitty -- --test-threads=4"` |
| Agent package (`agent/`) | **341 tests pass** (anomaly signals and the what-if simulator included) | `cd agent && npm test` |
| Mobile (`mobile/`) | `tsc`, lint and prettier clean, **89 tests pass** (claim queue, deep links, appeals, approval auth gate, API client) | `cd mobile && npm test` |
| Web (`web/`) | `tsc`, lint and `npm run build` pass | `cd web && npm run typecheck && npm run lint && npm run build` |
| End to end on the real local validator and local Supabase, through the real app API | **19 of 19 pass** | `cd web && npm run e2e:local` (validator, Supabase and the app must be running) |
| Approval blinks, played by a wallet-side script on its own club | **12 of 12 pass** | `cd web && npm run actions:local` |
| Sponsor deposits on its own club (memo on chain, attribution, forged tags rejected) | **12 of 12 pass**; attribution rule **20 unit tests pass** | `cd web && npm run sponsors:local` and `npm run test:sponsors` |
| Tamper-evident period close on its own club (memo, proof API, offline verifier, a database tamper caught) | **11 of 11 pass**; Merkle module **16 unit tests pass** | `cd web && npm run close:local` and `npm run test:ledger-close` |
| Chain reconciler on its own club (decisions sent straight to the chain are found and recorded; a corrupted row is restored) | **10 of 10 pass** | `cd web && npm run reconcile:check` |
| Policy what-if simulator on its own club | **9 of 9 pass** | `cd web && npm run whatif:local` |
| Appeals on its own club (who may appeal, once, privacy of the note, then an on-chain approval) | **7 of 7 pass** | `cd web && npm run appeals:local` |
| Everything above in one go, one suite at a time | summary table, logs in `.cache/check-all/` | `bash scripts/check-all.sh` (`--quick` skips the program and e2e) |

The end-to-end run uses the mock receipt reader, so the receipt fields come from the file name, not from the image. See [Live vs simulated](#live-vs-simulated).

**What the 19 end-to-end checks cover**

| Check | What it proves |
|---|---|
| 0 | App is live: chain is live, store is Supabase, agent key is seeded |
| 1 | Setup: `init_club`, 4 budgets, 2 members, 400 USDC deposit |
| a | A small valid receipt (4.00 USDC) goes through ONE transaction, `submit_claim` plus `agent_attest`, and is **Paid** |
| b | A 120 USDC claim waits. Approver 1, then approver 2, sign `approve_claim`. It is **Paid** on the second |
| c | An approver approving their own claim fails with `SelfApproval` (6016). The API also refuses |
| d | The same receipt again is rejected, off-chain (duplicate) and on-chain (`ReceiptSeen`) |
| e1 | An AI-forged receipt with an unsigned C2PA-like AI marker is flagged `AI_GENERATED_IMAGE` |
| e2 | An AI-forged receipt with a validly signed C2PA "AI generated" manifest is flagged |
| f1 | A paused club: the app refuses new claims (409) |
| f2 | Pause between submit and attest: no auto-pay, the second approval is blocked, it pays after unpause |
| h | An approver rejects a flagged claim: **Rejected**, and the receipt stays burned |
| k | If the on-chain step fails, the claim shows `failed` with `stage=chain`. It is not shown as simulated |
| j | The `set_member_active` and `set_policy` instruction builders encode correctly |
| i | The member's `/api/me` view shows on-chain payouts with transaction links |
| m | Phone upload path (`via=api`): bytes go phone, API, private bucket. Read links and upload links are not interchangeable (403). Uploads are write-once (409 on different bytes) |
| g | The `verdict_hash` on chain equals `sha256(canonicalJson(stored verdict))` for 6 claims |
| n | With a daily auto-pay cap, three clean claims auto-pay up to the cap and the next one waits (`cap_blocked`); two human approvals still pay it, because humans are never capped |
| o | A flagged claim for a member with no USDC token account does not create one, and the agent pays only the transaction fee |
| x | The seeded demo club is consistent and featured |

## Run it locally

Quick path. Everything stays on this machine. Needs Docker Desktop, Git Bash and Node. Step by step, with what each command does: [web/README.md](web/README.md#run-it-locally) and [mobile/README.md](mobile/README.md).

```bash
# One command for the stack: Docker check, validator (left alone if already healthy), local Supabase,
# env check and seed when needed. Stop it again with scripts/dev-down.sh.
bash scripts/dev-up.sh

# Or step by step. Chain: Agave test validator in Docker with the program preloaded. Fresh ledger each time.
# Needs target/deploy/kitty.so. If it is missing, build it first: bash docker/run.sh "anchor build"
bash scripts/localnet.sh up

# Database: local Supabase (Postgres, Auth, Storage, Realtime).
npx supabase start

# Web app (first time: npm install, cp -n .env.example .env.local, fill the Supabase keys and FINGERPRINT_KEY)
cd web
npm run seed:local        # test USDC mint, agent key, dev wallets, demo club
npm run dev               # http://localhost:3000

# In a second terminal, from web/: the curated demo club
npm run demo:reset
```

For the phone or emulator:

```bash
bash scripts/setup-android.sh --check          # JDK 17 + Android SDK in .cache/android? (installs with --accept-licenses)
bash scripts/build-apk.sh                      # dist/kitty-arm64-v8a.apk. ABIS=x86_64 for the emulator.
bash scripts/phone-setup.sh                    # adb reverse 3000 (API), 8899 and 8900 (RPC)
cd web && npm run demo:phone -- hfkT..9E9v     # phone wallet (short form from the app's Activity tab) becomes an approver and a member
cd web && npm run demo:approve -- <claimId> [approver1|approver2] [--reject]   # laptop half of a 2-of-2 approval
```

- `demo:reset` restarts the validator, resets the local database, runs the seed and then builds the demo club (about 2 minutes, it wipes local chain and database state). The demo club is **Dev3pack Build Station — Demo**: 1,500 USDC (test mint) deposited by two fictional sponsors, Campus Tech Fund (1,000, any category) and Alumni Circle (500, earmarked to Food), each deposit tagged with an on-chain memo, three INR/GST receipts auto-paid (cafe 4.90, printing 10.50, cab 15.00 USDC), a 120 USDC venue claim waiting for 2-of-2 approvals, a bar bill flagged `BLOCKED_KEYWORD` (beer), an AI-forged dinner receipt flagged `AI_GENERATED_IMAGE` (risk 92), a duplicate of the cafe receipt rejected, and an event page with mock numbers (42 attendees) for cost per attendee. The invite code and ids change on every reset.
- `scripts/phone-setup.sh --supabase` also reverses 54321 for live Activity updates. This is optional: Activity polls every 5 seconds without it.
- No AI API keys are needed (the local Supabase keys come from `npx supabase status`). Without `ANTHROPIC_API_KEY` the receipt reader is a labelled mock. Add `ANTHROPIC_API_KEY` and `FIRECRAWL_API_KEY` to `web/.env.local` for live reading `[TBD: live run once the key is added]`.

## How it works

1. **Club setup.** The admin writes the club's rules in plain English. `POST /api/policy/compile` turns them into limits: an auto-pay limit, category caps, a date window and blocked keywords. The admin sees the compiled explanation before the club is created. The club, its budgets and its USDC vault are then created on-chain (`init_club`, `set_budget`), and funds are added with `deposit`.
2. **Members join.** An invite code leads to a join request. The admin activates the member and registers their payout address on-chain (`add_member`).
3. **A claim is filed.** The receipt goes into a private Supabase Storage bucket. The browser can use a signed upload link. The phone sends the file to the API, which writes it (the phone cannot reach Supabase's own upload URL). Each signed link works for one purpose only, read or write, and API uploads are write-once, so evidence behind an on-chain receipt hash cannot be swapped through the app. The claim row is written, and the feed updates live.
4. **The agent checks it.** The pipeline runs ingest, extract, validate, FX, checks, decide and hash. The decision comes from deterministic code. The LLM only extracts fields.
5. **The relayer attests on-chain.** In live mode, the server signs one transaction with the agent key: `submit_claim` (the agent is the submitter, so the member needs no SOL) and `agent_attest` (the verdict hash and risk score).
6. **The program pays or waits.** `agent_attest` pays automatically only if the decision is approve, the amount is within the auto-pay limit, the budget has room, the club is not paused and the vault holds the funds. Otherwise the claim waits.
7. **Approvers decide.** Each approver signs `approve_claim` or `reject_claim` with their wallet. When the threshold is reached, the program pays the member's fixed payout address.
8. **Sponsors read the proof.** The public proof page lists claims and budgets, recomputes each verdict hash in the browser, and compares it with the on-chain `Claim.verdict_hash`. A grant CSV export is available. Receipt files stay private.

## Architecture

```mermaid
flowchart LR
  subgraph Clients
    WEB["Web app: Next.js App Router (web/)"]
    APP["Android app: Expo with MWA (mobile/)"]
  end

  subgraph Server["Next.js route handlers, Node runtime"]
    API["API routes and relayer (web/src/app/api, web/src/server)"]
    AGENT["@kitty/agent receipt pipeline (agent/)"]
  end

  subgraph External["External services"]
    CLAUDE["Claude API: extract, policy, Q and A"]
    FC["Firecrawl: scrape, parse, Alexandria FX and sanctions"]
    POLLAR["Pollar managed wallets (wired; needs a publishable key)"]
  end

  DB[("Supabase: Postgres with RLS, Storage, Realtime, Auth")]

  subgraph Chain["Solana cluster (localnet for now)"]
    PROG["Anchor program kitty (programs/kitty)"]
    VAULT[("USDC vault, owned by the Club PDA")]
  end

  WEB -- "HTTPS" --> API
  APP -- "HTTP with session header" --> API
  API --> AGENT
  AGENT --> CLAUDE
  AGENT --> FC
  API -- "relay: submit_claim and agent_attest" --> PROG
  WEB -- "approve or reject, wallet signs" --> PROG
  APP -- "approve or reject, MWA signs" --> PROG
  PROG --> VAULT
  API <--> DB
  WEB -. "realtime events" .-> DB
  APP -. "realtime events" .-> DB
  WEB -. "email login, payout address" .-> POLLAR
```

| Path | What it is |
|---|---|
| `programs/kitty/` | Anchor program `kitty` (Rust). Eleven instructions, six account types. |
| `idl/kitty.json` | IDL generated from the program. |
| `agent/` | `@kitty/agent`: receipt pipeline, checks, policy compiler, extras (TypeScript, vitest). |
| `web/` | Next.js 16 app: pages, API routes, relayer, proof page. |
| `mobile/` | Expo app from the Solana Mobile `expo-kit-anchor` template. |
| `supabase/migrations/` | Postgres schema, RLS and realtime publication (`0001_init.sql`), event-page columns for cost per attendee (`0002_extras.sql`), receipts bucket. |
| `docker/`, `scripts/` | Pinned Anchor toolchain image and localnet scripts. |

## On-chain design (`programs/kitty`)

**Accounts**

| Account | PDA seeds | What it holds |
|---|---|---|
| `Club` | `["club", club_id]` | Admin, agent, mint, vault, approvers (max 5), threshold, approver epoch, auto-pay limit, paused flag, counters. |
| Vault | `["vault", club]` | Token account for the club's USDC. Its authority is the Club PDA. |
| `Budget` | `["budget", club, category_id]` | Cap, spent, period start and length (0 means it never resets). |
| `Member` | `["member", club, wallet]` | Active flag and the admin-fixed `payout` address. |
| `Claim` | `["claim", club, claim_id]` | Amount, category, `payee` (fixed at submission), receipt hash, fingerprint, verdict hash, risk score, status, approval bitmap. |
| `ReceiptSeen` | `["receipt", fingerprint]` (global, across clubs) | Which claim first used this fingerprint. |

**Instructions**

| Instruction | Signer | Effect |
|---|---|---|
| `init_club` | admin | Creates the club and its vault. Requires 1 ≤ threshold ≤ approvers ≤ 5, unique approvers, name ≤ 32 bytes. |
| `set_budget` | admin | Creates or updates a category budget. Updates keep `spent`. |
| `add_member` | admin | Registers a member wallet and its payout address. |
| `set_member_active` | admin | Activates or deactivates a member. |
| `deposit` | anyone | Moves USDC from the sponsor's token account into the vault. |
| `submit_claim` | member, or the agent relaying for them | Files a claim. The payee is copied from the member. A duplicate fingerprint fails. |
| `agent_attest` | club agent | Records approve or flag, risk score and verdict hash. Auto-pays only if every guard holds. |
| `approve_claim` | an approver | Sets the approver's bit. Pays when the threshold is reached. |
| `reject_claim` | admin or approver | Rejects an unpaid claim. The `ReceiptSeen` record stays as a fraud record. |
| `set_policy` | admin | Changes approvers, threshold, auto-pay limit or agent. Any approver-list change bumps the epoch. |
| `set_paused` | admin (either way), or an approver (pause only) | Emergency stop. |

Events are emitted for each step. Each carries the club and a timestamp. Errors are a single `KittyError` enum.

**Security invariants**

| # | Invariant | Enforced in | Tests in `programs/kitty/tests/invariants.rs` |
|---|---|---|---|
| 1 | The agent can only attest and relay. It moves funds only to `claim.payee`, never above `auto_pay_limit`, never beyond a budget. | `agent_attest.rs`, `payout.rs` | `inv1_agent_cannot_redirect_a_payout`, `inv1_only_the_club_agent_can_attest`, `inv1_agent_has_no_admin_or_approver_powers`, `inv1_a_stolen_agent_key_has_a_bounded_blast_radius` |
| 2 | Auto-pay needs agent approve, amount ≤ auto-pay limit, budget room, not paused, and funds in the vault. | `agent_attest.rs` | `inv2_a_flagged_claim_is_never_auto_paid`, `inv2_a_claim_above_the_limit_waits_for_humans`, `inv2_without_budget_room_the_claim_waits_for_humans`, `inv2_an_underfunded_vault_defers_instead_of_failing` |
| 3 | Approvals are a bitmap, so none is counted twice. Non-approvers are rejected. Changing the approver set voids stale approvals (epoch). | `approve_claim.rs`, `set_policy.rs` | `inv3_an_approver_counts_once`, `inv3_only_listed_approvers_can_approve`, `inv3_changing_the_approver_set_voids_stale_approvals` |
| 4 | A paused club cannot pay. Attestation leaves the claim pending, and approval errors. | `agent_attest.rs`, `approve_claim.rs`, `set_paused.rs` | `inv4_a_paused_club_cannot_pay` |
| 5 | Checked math everywhere. Overflow returns `MathOverflow`. | `state.rs`, `payout.rs`, `submit_claim.rs` | `inv5_overflow_is_an_error_not_a_wrap` |
| 6 | The payout destination is fixed at submission. The payee token account must belong to `claim.payee`. | `submit_claim.rs`, `agent_attest.rs`, `approve_claim.rs` | `inv6_payee_is_fixed_when_the_claim_is_filed` |
| 7 | A duplicate receipt fingerprint fails on-chain, across all clubs (global `ReceiptSeen`). | `submit_claim.rs` | `inv7_a_receipt_fingerprint_can_only_be_filed_once`, `inv7_the_fingerprint_is_global_across_clubs`, `inv7_a_rejected_receipt_stays_blocked` |
| 8 | Non-members, inactive members and wrong submitters cannot file a claim. | `submit_claim.rs` | `inv8_only_active_members_can_submit_via_themselves_or_the_agent` |
| 9 | Nobody can approve their own claim (`SelfApproval`). Added during the build, see [docs/DECISIONS.md](docs/DECISIONS.md). | `approve_claim.rs` | `inv9_an_approver_cannot_approve_their_own_claim` |
| 10 | Without a human, at most the club's daily auto-pay cap can leave the vault per UTC day, even with a stolen agent key. The admin sets it with `set_daily_auto_cap` (0 = off); human approvals are never capped. | `agent_attest.rs`, `state.rs` (`auto_has_room`) | `a_stolen_agent_key_moves_at_most_the_daily_cap_per_day` |

The suite is LiteSVM. `programs/kitty/tests/invariants.rs` holds 27 tests, and `programs/kitty/tests/lifecycle.rs` holds 14 more covering the instruction flow. `lifecycle.rs` includes a test named `token_2022_end_to_end`. Seven unit tests in `state.rs` bring the total to 48. The payee's token account is created only when a claim is actually paid (`a_flagged_attest_does_not_create_the_payee_token_account`), and a token account other than the payee's own is refused (`a_wrong_payee_token_account_is_rejected`). **Result on 28 Nov 2026: 48 of 48 pass** (command in [Status and test results](#status-and-test-results)). Some of these rules were also exercised on a real local validator by the end-to-end run: self-approval (`SelfApproval`, error 6016), a duplicate receipt (`ReceiptSeen`) and a paused club.

## AI agent (`agent/`)

**Principle: the AI only reads. Deterministic code decides.** Claude extracts fields from photos. Firecrawl extracts them from URLs and PDFs. Extraction runs with no tools and a strict schema. Receipt text is treated as data, never as instructions. The verdict is hashed (SHA-256 of its canonical JSON), and the hash goes on-chain so the proof page can recompute it.

**Pipeline:** ingest, extract, validate, FX, checks, decide, hash.

**Decision rule.** The claim is approved only if no check raised a warn or block reason. The risk score is the sum of reason weights, capped at 100. Weights are in `agent/src/policy.ts`.

**Failure policy.** An unreadable, refused or malformed document gets a flagged verdict with `EXTRACTION_FAILED`, so a person reviews it. A provider outage or bad credentials throws, and nothing is recorded, so the claim can be retried.

**Deterministic checks** (full table in [agent/README.md](agent/README.md))

| Check | What it catches | Example reason codes |
|---|---|---|
| Provenance (C2PA, EXIF) | An AI-image marker in the content credentials, editing software, or no camera EXIF on a photo. | `AI_GENERATED_IMAGE` (block), `EDITING_SOFTWARE` (warn), `NO_CAMERA_EXIF` (info) |
| Arithmetic | Line items plus tax do not match the printed total. | `ARITHMETIC_MISMATCH` (warn up to 10% off, block above) |
| GSTIN | Format, state code and mod-36 check character of an Indian GST number. This is a format check, not proof the number is active. | `GSTIN_CHECKSUM_FAIL` (warn) |
| Duplicate | The same file hash, or the same canonical fields via a keyed HMAC fingerprint. | `DUPLICATE_RECEIPT_HASH`, `DUPLICATE_FINGERPRINT` (block) |
| Perceptual duplicate | A near-identical image (64-bit dHash within 6 bits). Flag only. | `PERCEPTUAL_DUPLICATE` (warn) |
| Split purchase | Same member, vendor and day. Each part is under the auto-pay limit, the total is over it. | `SPLIT_PURCHASE` (warn) |
| Sanctions | Fuzzy vendor match against OFAC and OpenSanctions, through Alexandria. A provider outage is `skip`, never `pass`. | `SANCTIONS_MATCH` (warn) |
| Dates | Receipt older than the policy window, or dated in the future. | `DATE_TOO_OLD` (warn), `DATE_IN_FUTURE` (block) |
| Amount vs receipt | Requested USDC above the receipt total in USD, with a 2% tolerance (10% on the static FX table). | `AMOUNT_EXCEEDS_RECEIPT` (block) |
| Category cap | Spent plus this claim is over the category cap, or over the per-claim limit. | `CATEGORY_CAP_EXCEEDED` (warn) |
| Blocked keywords | Policy words, for example `alcohol`, in vendor, items or note. | `BLOCKED_KEYWORD` (block) |
| Extraction signals | Injection suspected, not a receipt, low legibility. These can only add flags. | `PROMPT_INJECTION_SUSPECTED` (warn), `NOT_A_RECEIPT` (block) |
| Auto-pay limit | Above the limit, the claim waits for approvers. | `ABOVE_AUTO_PAY_LIMIT` (info) |

**Cross-club duplicate detection.** The fingerprint is HMAC-SHA256 over vendor, date, total, currency and invoice number, keyed with `FINGERPRINT_KEY`. Only this keyed value goes on-chain, so the chain cannot be used to guess spend. The on-chain `ReceiptSeen` check is global to the program. Off-chain fingerprints match only within one deployment that shares the same key.

**Security notes.** Extraction cannot call tools, and its output is re-validated and length-capped. Control and bidi characters are stripped from receipt text. The URL guard resolves DNS and rejects private, loopback and metadata addresses. An injection test shows that an injection signal turns into a flag and can never approve a claim (`agent/test/pipeline.test.ts`).

**Known trade-offs**

- **Prompt injection.** The model only extracts fields. A deterministic policy engine decides. The injection test above runs in the 318-test agent suite.
- **Receipt files.** The bucket is private. Signed links are bound to one purpose (read or write), and API uploads are write-once.
- **Self-approval.** It is blocked on chain (`SelfApproval`, 6016) and in the API. Both were checked in the end-to-end run (check c).
- **Rent paid by the agent.** The first time a payee is paid, the agent wallet pays the rent for that payee's USDC token account. This is a small SOL cost on the agent, and a known trade-off.
- **Mock reader.** Until an Anthropic key is set, the receipt reader is a mock. Its output is labelled, and the policy engine still runs on it.

## Extras

| Extra | What it does | Where | Status |
|---|---|---|---|
| Plain-English policy compiler | Claude proposes the rules. Code validates and clamps them. The explanation is rendered from the validated rules. | `agent/src/compilePolicy.ts`, `web/src/app/api/policy/compile/route.ts`, `web/src/app/clubs/new/page.tsx` | In the UI. Without `ANTHROPIC_API_KEY` it runs a labelled regex heuristic (`mock-heuristic`). Live Claude path `[TBD: live run]`. |
| Ask the Treasury | Read-only Q and A over the public data of a club, the same fields the proof page shows. Answers cite claim IDs. Rate limited per client. Data is treated as untrusted. | `agent/src/treasury.ts`, `web/src/server/ask.ts`, `web/src/app/api/clubs/[id]/ask/route.ts`, `web/src/components/ask-treasury.tsx` (on the dashboard and the proof page) | Built. Without `ANTHROPIC_API_KEY` answers come from a mock that labels itself MOCK. Live Claude answer `[TBD: live run]`. |
| Cost per attendee | The admin links an event page. The agent scrapes the headline numbers through Firecrawl, with an SSRF guard. The dashboard and proof page show cost per attendee. | `agent/src/events.ts`, `web/src/app/api/clubs/[id]/event/route.ts`, `web/src/components/extras.tsx` (`CostPerAttendee`, `EventLinkForm`), `supabase/migrations/0002_extras.sql` | Built. Without a Firecrawl key the numbers are labelled `mock`. The demo club's 42 attendees are mock numbers. Live scrape `[TBD]`. |
| Agent trust score and burn-down | Agreement between the agent and human decisions, overrides, spend per day and projected budget exhaustion. Derived from claims and events, with no extra table. | `trustSummary` and `burnDown` in `web/src/server/club-view.ts`, `TrustCard` and `BurnDown` in `web/src/components/extras.tsx`, `web/src/app/c/[clubId]/page.tsx` | Built and shown on the dashboard. Trust counts only claims a person decided, so it is empty until people decide claims. |
| AI-forged receipt shield | C2PA content credentials and camera EXIF raise the `AI_GENERATED_IMAGE`, `EDITING_SOFTWARE` and `NO_CAMERA_EXIF` reasons. A provenance badge shows on the claim and proof pages. | `agent/src/provenance.ts`, `ProvenanceBadge` in `web/src/components/extras.tsx` | Built. C2PA verified on a synthetic signed fixture. Flagged and not auto-paid in the end-to-end run, for both an unsigned marker and a validly signed manifest (checks e1, e2). Not tested on real AI-generated images. |
| Proof-of-spend page | Public page per club. Recomputes each verdict hash in the browser and compares it with the chain. Simulated rows are labelled. | `web/src/app/c/[clubId]/proof/page.tsx`, `web/src/lib/canonical.ts` | Built. The end-to-end run checks that the on-chain `verdict_hash` equals the hash of the stored verdict for 6 claims (check g), which is what Verify computes. Verify needs the RPC to be reachable. `[TBD: web screenshots — landing, dashboard, proof page]` |
| Grant CSV | Downloadable report for a club, with sponsor attribution columns and a per-sponsor section (`?section=sponsors`). | `web/src/app/api/clubs/[id]/report/route.ts` | Built. |
| Approval blinks (Solana Actions) | Approve or reject a pending claim from any Actions-aware wallet. `GET/POST /api/actions/approve/:claimId` returns an unsigned transaction with exactly one `approve_claim` (or `reject_claim`), simulated first. `/done` checks the confirmed transaction on chain before recording it, once. `/actions.json` and the Actions CORS headers are served. The claim card shows the action URL, the `solana-action:` link and a QR code. | `web/src/server/approve-action.ts`, `web/src/server/actions.ts`, `web/src/app/api/actions/`, `web/src/app/actions.json/route.ts`, `ApprovalBlink` in `web/src/components/claim-card.tsx` | Built and tested locally by a script that plays the wallet and refuses to sign anything unexpected (12 of 12). Unfurling on X or Telegram needs a public HTTPS URL, so it is not shown in this local build. Not tried with a real wallet app. |
| Sponsor-earmarked deposits | A deposit names its sponsor and can be earmarked to categories. The tag is an SPL Memo in the same transaction as the deposit. The server re-reads depositor, amount and memo from the chain and rejects mismatches. Paid claims are attributed to sponsors by a published rule: earmarked sponsors first, then general ones, pro-rata, in integer micro-USDC. The proof page lists each sponsor, and `/c/:id/sponsors/:slug` is a printable sponsor report. | `web/src/lib/sponsors.ts` (the rule), `web/src/lib/sponsor-memo.ts`, `web/src/server/deposit-verify.ts`, `web/src/server/sponsor-view.ts`, `web/src/components/sponsors.tsx`, `web/src/app/c/[clubId]/sponsors/[slug]/page.tsx`, `supabase/migrations/0003_deposit_once.sql` | Built. It is an accounting view: on chain the vault is one pool. Print layout checked on screen only. |
| Tamper-evident books | The admin closes a period (a month or a date range). The app builds a sha256 Merkle tree over every claim decided and every deposit recorded in it, and the admin signs one transaction with an SPL Memo `kitty:close:v1:{club, from, to, root, counts, totals}`. The server re-reads the memo from the chain and refuses a root that differs from the database. The proof page's **Verify** recomputes the root in the browser, reads the memo from the RPC and says either "Matches the root anchored on chain" or "Changed since close" with the records that changed. Auditors download a JSON bundle and check it with `npm run verify:bundle -- bundle.json --rpc <url>`, which needs only an RPC: root, memo signer, every claim account and every payout transfer. | `web/src/lib/ledger-close.ts`, `web/src/server/close-verify.ts`, `web/src/app/api/clubs/[id]/close/`, `web/src/app/api/clubs/[id]/closes/`, `web/src/components/close-period.tsx`, `web/src/components/closed-periods.tsx`, `web/scripts/verify-bundle.ts` | Built. `close:local` changes a closed claim's amount in the database and both the proof API and the offline verifier catch it. The dashboard card and the Verify button were checked by their API, not clicked through. |
| Daily auto-pay cap | The admin sets a club-wide limit on what the agent may pay without a human per UTC day (`set_daily_auto_cap`, 0 = off). Once it is reached, approved claims wait for approvers like any above-limit claim, with a "Waiting: daily auto-pay cap reached" badge. The dashboard shows "Auto-paid today X of Y USDC" and the proof page says "Without a human, at most Y USDC can leave per day". | `programs/kitty/src/instructions/set_daily_auto_cap.rs`, `agent_attest.rs`, `web/src/lib/kitty-program.ts`, `web/src/app/c/[clubId]/page.tsx` | Built and on chain (invariant 10, e2e check n). The demo club runs with a 100 USDC/day cap. The what-if simulator does not model it yet. |
| Chain reconciler | The chain is the source of truth. The app reads every Claim account of a club (`getProgramAccounts`), compares it with the database, and replays any decision it never heard about (an approval sent from a wallet that never reported back, a blink used without its callback) through the normal recording path, with the real signatures and `source: chain-sync`. Orphans, missing accounts and vault gaps are reported. Public dry run, staff repair, and a quiet auto-heal when a club is opened. | `web/src/server/reconcile.ts`, `web/src/app/api/clubs/[id]/reconcile/route.ts`, `web/src/components/chain-sync.tsx`, `web/scripts/reconcile.ts` | Built. `reconcile:check` approves and rejects claims straight on chain without telling the app, then checks the repair. |
| History-aware anomaly signals | Three deterministic checks that use the club's own history: `AMOUNT_OUTLIER` (robust z-score against the category's paid claims), `NEW_VENDOR_HIGH_AMOUNT` and `CLAIM_BURST`. Each needs enough history (5 samples) and is info level with a small risk weight, so none flags a clean claim on its own. The reason text carries the numbers. | `agent/src/checks/anomaly.ts`, `agent/src/policy.ts`, `web/src/server/claim-history.ts` | Built, 23 new agent tests. Silent in young clubs (the demo club stays below the thresholds). |
| Policy what-if | Before changing a rule, staff see what it would have done: the deterministic rules are replayed over past claims under the proposed auto-pay limit, blocked keywords, date window and category caps, with per-claim before and after and the totals. The AI extraction is not re-run, and the panel says so. | `agent/src/simulate.ts`, `web/src/app/api/clubs/[id]/policy/simulate/route.ts`, `web/src/components/policy-whatif.tsx` | Built. |
| Appeals | A member can appeal an AI flag once, with a short note, while the claim is pending. Approvers see it next to the AI reasons (web and phone) and get a phone alert. The note is stored privately on the claim; the public feed only says that an appeal happened. | `web/src/app/api/claims/[id]/appeal/route.ts`, `web/src/lib/appeal.ts`, `web/src/components/claim-card.tsx`, `mobile/src/features/claims/appeal-box.tsx` | Built. The phone screens were not opened on the emulator (see Phone). |

## Phone (Solana Mobile)

An Expo app from the Solana Mobile `expo-kit-anchor` template. Members file claims. Approvers review the AI check and sign `approve_claim` with Mobile Wallet Adapter (MWA). Detail: [mobile/README.md](mobile/README.md).

These are real screenshots from the Android 15 emulator (x86_64) with the official Solana Mobile fake wallet, against the local validator and the local web app. The receipt reader was in mock mode, and the screens say so. The receipts are synthetic test receipts (the fixtures say "SYNTHETIC TEST RECEIPT" on the page).

<table>
<tr>
<td align="center"><img src="docs/screenshots/phone-authorize.png" width="240" alt="MWA authorize screen showing Kitty"><br>MWA authorize. The wallet shows the name Kitty, the URI http://localhost:3000 and the cluster solana:localnet. The icon is the Kitty app icon, served by the web app. The fake wallet's status line reads "Verification failed": the wallet could not tie the app to its web address, which a plain http://localhost address cannot prove. Authorize still works.</td>
<td align="center"><img src="docs/screenshots/phone-result-autopaid.png" width="240" alt="Claim result: 6.80 USDC paid automatically"><br>6.80 USDC auto-paid, risk 7/100, with the payout transaction link. The MOCK MODE labels are visible.</td>
<td align="center"><img src="docs/screenshots/phone-wallet-sign-tx.png" width="240" alt="Fake wallet sign transaction screen"><br>The fake wallet's sign-transaction screen. An approval is signed here.</td>
<td align="center"><img src="docs/screenshots/phone-approved-paid.png" width="240" alt="Approvals list with Paid claims and payout links"><br>Approvals list after 2-of-2 approvals: the 120.00 and 18.00 USDC claims show Paid with payout links.</td>
</tr>
</table>

More screenshots in [docs/screenshots/](docs/screenshots/): a claim queued while the API was unreachable (`phone-offline-queue.png`), a claim whose answer was lost (`phone-sent-not-confirmed.png`), a `kitty://approve/<id>` link opening the claim with a highlight (`phone-deeplink-approve.png`), the full wallet address copied (`phone-wallet-full-address.png`), a claim filed with the camera and auto-paid (`phone-camera-autopaid.png`), the claim form (`phone-form.png`), the retry card after a failed submit (`phone-submit-failed-retry.png`), the approvals tab with AI reasons and a disabled approve button on the member's own claim (`phone-final-approvals.png`), the receipt photo in approvals (`phone-receipt-photo.png`) and the activity feed (`phone-activity.png`).

**Verified on the emulator**

- MWA authorize shows Kitty with its name, URI and icon. The Android launcher shows the Kitty icon too. Sign-in with the wallet works. Joining a club with the invite code works.
- Filing a claim from the phone: the photo goes phone to API to the private Supabase bucket (the phone needs only the API host and the RPC). The AI result shows, and a 6.80 USDC claim was auto-paid with a "Submit + attest + payout tx" link.
- The Approvals tab shows the AI reasons, the risk score and the receipt photo. "Approve and sign" sends `approve_claim` through MWA. With approver 1 signing from the laptop (`demo:approve`), the phone's signature released a 120 USDC payout, and the card changed to Paid with a payout link. An 18.00 USDC claim was paid the same way.
- On the member's own claim, the approve button is disabled ("This is your own claim: another approver has to decide").
- A failed submit shows a retry card (Try again, Dismiss) and keeps the form. A wallet error shows inline with Try again. The session persists across app restarts (`expo-secure-store`).
- **Fingerprint before approving** (built, not yet tried on the emulator). Before the wallet opens for an approve or reject, the phone asks for device authentication when it has a screen lock; a cancelled or failed check never opens the wallet. A switch on Activity turns it off.
- **Offline-safe sending.** With the API unreachable, a claim is kept on the phone (the photo is copied to app storage) and a banner says "1 claim waiting to send", with Send now and Discard. It was sent by itself once the connection came back, also after a force-stop and after an offline cold start. If the request went out but no answer came back, the claim is marked "Sent — not confirmed" and is never re-sent automatically; "Check Activity" found it on the server.
- **Deep links.** `kitty://approve/<claimId>` and a tapped approver notification open Approvals scrolled to that claim with a highlight, from a running app and from a cold start. `kitty://join/<code>` opens the join screen.
- Tapping the shortened wallet on Activity shows the full address and copies it.
- "Snap receipt" with the emulator camera: capture, preview, form, AI result, auto-paid.
- Android Back from the tabs leaves the app instead of stopping on the connect screen.
- Layout was checked at 1080x2400 and 720x1600.

**Not verified**

- A physical phone. `dist/kitty-arm64-v8a.apk` (49,858,913 bytes, SHA-256 `2412c8df3aff7d8476ffc533e3cf0cf07e08f590021cc27b75a7668826efbe68`) was built but never run on real hardware. `dist/kitty-x86_64.apk` (52,466,655 bytes, SHA-256 `f38a7ddb55c1f533cbed1edba75f6459565833e0127176caee00f1a6eef7c39d`) is the emulator build. Both were built on 28 Nov from the same source, with the daily-cap program client, the black-and-gold theme, appeals and the fingerprint gate; this latest build has not been opened on the emulator yet (its screen is locked). `dist/` is git-ignored, so there is no download link yet `[TBD: APK link, pending founder go-ahead]`.
- A real wallet app (Seed Vault, Phantom, Solflare). Only the fake wallet was used.
- The Seeker Genesis Token badge. The code does a read-only mainnet check. It needs a real Seeker wallet and has not been verified.
- Push notifications. FCM is not implemented. Alerts are local notifications.

**Mock-mode caveat.** The mock reader picks a canned receipt from the file name. Android's Gallery picker hides file names, so every Gallery photo reads as the same demo bill, and later ones are flagged as duplicates. The "Browse files instead" button keeps real names. With a real `ANTHROPIC_API_KEY`, the file content is read instead.

## Tracks

Each track lists the product idea, the user flow and where to look in the code. Gaps are stated, not hidden.

### Best Overall (Solana)

- **Product.** A club treasury on Solana. Members file receipts, an AI agent checks them, and the program enforces the limits and pays USDC.
- **Flow.** Set up the club, file a claim, agent verdict and attestation, auto-pay or approval, public proof.
- **Where.** `programs/kitty/src/lib.rs`, `web/src/server/claim-flow.ts`, `web/src/server/solana.ts` (`relayClaim`), `mobile/src/app/(tabs)/approvals.tsx`, `web/src/app/c/[clubId]/proof/page.tsx`.
- **Status.** The core flow runs end to end on the local validator: 19 of 19 checks pass (see [Status and test results](#status-and-test-results)). It covers auto-pay in one transaction, a 2-of-2 approval payout, a blocked self-approval, a rejected duplicate, flagged AI-forged receipts and a paused club. Approvers can also act from any Solana wallet through an approval blink (Solana Actions), checked by `npm run actions:local` (12 of 12). The books are tamper-evident (a period's Merkle root is anchored on chain in a memo and re-verified on the proof page), and the app heals itself from the chain when a client never reported a decision. Devnet program ID and live link: `[TBD: pending founder go-ahead]`.

### DeFi

- **Product.** A USDC vault per club, with per-category budgets (cap and optional period), an auto-pay limit and M-of-N approvals. Payouts are PDA-signed transfers to fixed addresses.
- **Flow.** The sponsor deposits. The agent auto-pays within the limit. Larger claims need M approvals. The payout goes to the member's fixed payout address.
- **Where.** `programs/kitty/src/state.rs` (`Budget::roll`, `Budget::has_room`), `instructions/deposit.rs`, `instructions/set_budget.rs`, `instructions/agent_attest.rs` (auto-pay), `instructions/approve_claim.rs` (bitmap, epoch, threshold), `instructions/payout.rs` (`transfer_checked` signed by the Club PDA).
- **Status.** Implemented and tested: 48 of 48 program tests pass (27 invariant, 14 lifecycle, 7 unit). A club-wide daily auto-pay cap bounds what the agent can pay without a human per day (invariant 10), and the payee's token account is created only on an actual payout. On the local validator, a 2-of-2 approval released a 120 USDC payout and a small claim auto-paid. The USDC is a local **test mint** created by `cd web && npm run seed:local` (`web/scripts/seed-localnet.ts`). It is not real USDC. Sponsors can tag a deposit with an SPL Memo in the same transaction (name and category earmark); the server verifies it against the chain and the proof page shows what each sponsor's money paid for, by a published pro-rata rule (`npm run sponsors:local`, 12 of 12). Devnet payout transaction `[TBD: pending founder go-ahead]`.

### Agentic

- **Product.** An AI agent with bounded authority. It reads receipts and attests verdicts. It cannot move funds to anyone the admin did not fix, cannot exceed limits and cannot change policy.
- **Flow.** Agent reads, code decides, verdict hash goes on-chain, approvers see the same verdict.
- **Where.** `agent/src/pipeline.ts`, `agent/src/policy.ts` (`decide`), `agent/src/extract/claude.ts`, `agent/src/hashing.ts`, `programs/kitty/src/instructions/agent_attest.rs`, `web/src/server/solana.ts` (one transaction per claim).
- **Status.** The decision code and the injection test are in place (341 agent tests pass, including history-aware anomaly signals and the policy what-if simulator). The agent's bounded authority is tested in the program (invariant 1), and the end-to-end run confirms the on-chain `verdict_hash` equals the hash of the stored verdict. Claude extraction is implemented but **mock until a key is added**: the demo runs on a labelled mock reader. `[TBD: live extraction record once ANTHROPIC_API_KEY is set]`.

### Firecrawl

- **Product.** Firecrawl is the reader for URL receipts (scrape to JSON) and PDFs (parse). It also powers the Alexandria FX and sanctions checks that run on every claim when a Firecrawl key is set.
- **Flow.** A member pastes a receipt URL. The SSRF guard runs, Firecrawl scrapes the page, the agent extracts and checks it. Every claim also gets an FX lookup for non-USD receipts and a vendor sanctions check.
- **Where.** `agent/src/extract/firecrawl.ts`, `agent/src/extract/router.ts`, `agent/src/alexandria.ts`, `agent/src/deps.ts`, `agent/src/ssrf.ts`.
- **Status.** Implemented and unit-tested with fakes. **Mock until `FIRECRAWL_API_KEY` is set**, and not called against the live API yet `[TBD: live call log]`. Without it, FX uses a labelled fixed fallback rate (INR to USD 0.0113, tolerance widened to 10%). Photos go to Claude, because Firecrawl does not document image OCR.

### Pollar (not entered)

**We are not entering the Pollar track.** The integration below is built but has never run against a live Pollar key, so we do not claim it. The code stays in the repo, switched off.

- **Product.** Members who do not use crypto sign in with email or Google and get a managed Solana wallet. They can be reimbursed without knowing anything about wallets.
- **Flow.** On the invite page, "I don't have a wallet" opens Pollar's own login (email, Google). Kitty reads the user's Solana address from `usePollar().wallets` and makes a throwaway device key in the browser to sign in to Kitty. The join request carries `payout = <Pollar address>` and `payout_kind: "pollar"`. The admin approves it, `add_member` fixes that payout address on chain, and every claim pays to it. `/me` shows payouts from our own events, because Pollar's history only lists transactions sent through Pollar. Pollar wallets are receive-only here: the agent relays claims, so the member never signs a Solana transaction. Full design: [web/POLLAR.md](web/POLLAR.md).
- **Where.** `web/src/lib/pollar.ts` (key check), `web/src/components/pollar-gate.tsx` and `pollar-section.tsx` (provider, login, address), `web/src/lib/device-key.ts`, `web/src/app/join/[code]/page.tsx`, `web/src/app/api/join/route.ts`, `web/src/app/me/page.tsx`. SDK `@pollar/react` and `@pollar/core` 0.12.0.
- **Status: built, not live, track not entered.** Everything is wired behind `NEXT_PUBLIC_POLLAR_PUBLISHABLE_KEY`. Without it the invite page says "Pollar not configured" and offers no fake login (checked on 28 Nov). A live Pollar login has not run yet `[TBD: live run once the founder adds a Pollar test-mode key]`. Pollar test mode maps Solana to devnet, so a payout landing in a Pollar wallet is visible in Pollar only after a devnet deploy `[TBD: pending founder go-ahead]`.

### Solana Mobile (Seeker)

- **Product.** An Android app. Members file claims with the camera. Approvers get an alert and approve with one wallet signature.
- **Flow.** Connect with MWA. Sign in with one message. Snap a receipt and see the verdict card. Approver alert. Approve, and MWA signs `approve_claim`. The app then reports the signature to the API.
- **Where.** `mobile/src/app/index.tsx` (connect), `mobile/src/app/(tabs)/claim.tsx` (`expo-camera`), `mobile/src/app/(tabs)/approvals.tsx`, `mobile/src/features/approvals/use-decision.ts`, `mobile/src/kitty/program.ts` (instruction builders), `mobile/src/features/session/session-provider.tsx` (`signMessages`), `mobile/src/features/notifications/notifications.ts`, `mobile/src/features/seeker/use-seeker.tsx` (Seeker Genesis Token check on mainnet).
- **Status.** Emulator-verified, not device-verified. `tsc`, lint and prettier are clean and 73 tests pass. Claims survive a lost connection (queued on the phone, sent later, never sent twice), and approver alerts and `kitty://approve/<id>` links open the right claim. Two release APKs were built locally. The x86_64 one ran on an Android 15 emulator with the official Solana Mobile fake wallet: connect, sign-in, join a club, file a claim, auto-pay, and an approval signed through MWA that released a 120 USDC payout. Details and screenshots: [Phone (Solana Mobile)](#phone-solana-mobile). Not verified: a physical phone, the arm64 APK on real hardware, a real wallet app (Seed Vault, Phantom, Solflare), the camera on a real sensor, and the Seeker badge. APK download link `[TBD: pending founder go-ahead]`. Alerts are local notifications only. Push (FCM) is not implemented.

### Supabase

- **Product.** The off-chain record: clubs, members, claims, events and profiles. Private receipt storage. A live feed on the web app and the phone.
- **Flow.** Signed upload URL, then a private bucket. Claim row. Event rows. Realtime updates on the web and the phone.
- **Where.** `supabase/migrations/0001_init.sql` (tables, RLS, `supabase_realtime` publication, `receipts` bucket), `web/src/server/store/supabase.ts` (service-role adapter, `createSignedUploadUrl`), `web/src/lib/api.ts` (`postgres_changes` on `events`), `web/src/lib/wallet/context.tsx` (`signInWithWeb3`), `mobile/src/features/activity/realtime.ts`.
- **Status.** The real **local** Supabase stack is verified by the end-to-end run: Auth (sign in with a Solana wallet), a private Storage bucket, Realtime, RLS and the `public_claims` view. No hosted project is connected. Without Supabase env vars the app runs on an in-memory store and says so. `[TBD: hosted project, RLS screenshot, pending founder go-ahead]`

### Local build station

- **Product.** The whole stack runs on one machine. This is for hub demos without a public cluster.
- **Where.** `docker/Dockerfile.anchor`, `docker/run.sh`, `scripts/localnet.sh`, `scripts/build-apk.sh`, `scripts/phone-setup.sh`, `web/scripts/` (`seed-localnet.ts`, `demo-reset.ts`, `e2e-localnet.ts`), `web/.env.example` (localnet defaults), `web/src/server/dev-wallets.ts` (localnet-only dev wallets).
- **Hub.** `[TBD: hub name, from the founder]`
- **Status.** The local run is done: validator, Supabase, web app, demo club and phone all run on one PC (see [Run it locally](#run-it-locally)). The end-to-end test passes 19 of 19. The hub name is still `[TBD]`.

## Live vs simulated

State on 28 Nov 2026. "Real" means the code ran for real on this PC. Nothing runs on devnet or mainnet, and no real money is involved anywhere.

| Part | Real today | Simulated, mock, or not run | How it is labelled |
|---|---|---|---|
| Solana program and chain | The real `kitty` program on a **local** validator (Agave test validator in Docker). Not devnet, not mainnet. Program ID declared in code: `3dCDekcf5PcjAxavNETX956yVPNL6RK5PRwyFEGEDxXt` (local only) | No devnet or mainnet deploy `[TBD: pending founder go-ahead]` | Program ID is marked local |
| USDC | A local **test mint** ("Kitty test USDC (localnet)") created by `npm run seed:local`. 6 decimals | Not real USDC. No real money anywhere | The seed script names the mint as a test mint |
| Chain steps in the web app | `submit_claim` and `agent_attest` in one transaction, `approve_claim`, `reject_claim`, payouts. Run on the local chain by the 17-check end-to-end test | Without `AGENT_SECRET_KEY`, the program ID and the mint, every chain step is applied off-chain | Tagged `simulated`. A failed on-chain step shows `failed` with `stage=chain`, never simulated |
| Receipt reading (Claude) | Implemented and unit-tested | **MOCK unless `ANTHROPIC_API_KEY` is set.** The mock returns canned data keyed on the file name. Live Claude extraction has **not** been run `[TBD: live run once the key is added]` | Verdict `extractor: mock`, a `MOCK_EXTRACTOR` reason, "MOCK MODE" in the summary and on the phone |
| Firecrawl (URL receipts, event pages, FX, sanctions) | Implemented, unit-tested with fakes | **Mock unless `FIRECRAWL_API_KEY` is set.** Not run live. With no keys at all the mock reader is used. With only a Claude key, URL receipts are rejected with a clear error (see `docs/DECISIONS.md`). Sanctions checks are `skip`, and FX uses a fixed fallback rate (`FX_FALLBACK_RATE`, INR to USD 0.0113, tolerance widened to 10%) | `fx.source: fixed-fallback`, check `skip`, "fx fallback rate" reason |
| Deterministic checks | **Real code, run on every claim:** policy engine, duplicate hash and fingerprint, perceptual hash, C2PA provenance, EXIF, GSTIN checksum, split purchase, SSRF guard | C2PA was verified on synthetic signed fixtures, not on real AI-generated images | Reason codes on every verdict |
| Supabase | The **local** Supabase stack: Auth (sign in with a Solana wallet), private Storage bucket, Realtime, RLS, `public_claims` view. Verified by the end-to-end run | No hosted project `[TBD: pending founder go-ahead]`. Without Supabase env vars the app uses an in-memory store | "demo data (no backend configured)" badge when in memory |
| Receipt files | Private bucket. Signed links are bound to one purpose (read or write). API uploads are write-once | | Links return 403 if used for the wrong purpose, and 409 on a second upload with different bytes |
| Approvals | Approver wallets sign `approve_claim` and `reject_claim` on the local chain, from the web and from the phone (MWA) | Off-chain M-of-N when there is no live chain | Events tagged `simulated` |
| Mobile wallet (MWA) | Connect, sign-in and sign-and-send ran on an Android 15 emulator with the Solana Mobile **fake wallet** | Not run on a physical phone or with a real wallet app (Seed Vault, Phantom, Solflare) | Stated in this README and in `mobile/README.md` |
| Seeker badge | Code does a read-only mainnet check (`@solana-mobile/skr-genesis-token`) | **Not verified.** Needs a real Seeker wallet. Fails soft to no badge | Shown only for approvers of the club |
| Mobile alerts | Local notifications while the app runs | No remote push (FCM) | "In-app alerts (local notifications)" |
| Pollar (track not entered) | Login, address read, device-key sign-in and payout-address join flow are wired, but never run live | A live login needs `NEXT_PUBLIC_POLLAR_PUBLISHABLE_KEY` (not set). Payouts land on the local chain, which Pollar cannot see | Invite page says "Pollar not configured" without a key |
| Event stats (cost per attendee) | Admin link route and Firecrawl scrape code | The demo club's 42 attendees are **mock numbers** | Labelled `mock` in the stored source |
| Policy compiler, Ask the Treasury | Claude paths implemented | Without `ANTHROPIC_API_KEY`: a regex heuristic (`mock-heuristic`) and a mock answerer | `source: mock-heuristic` in the UI, mock answers say MOCK |
| Trust score and burn-down | Computed on the server and shown on the dashboard | Agreement % is empty until a person decides a claim | Shown as derived, with no extra table |
| Demo identities and dev wallets | Local mode only | Never on a live chain | Labelled "Demo identities" and "Local dev wallet" |

## Local setup (detailed)

The quick path is in [Run it locally](#run-it-locally). This section covers the toolchain steps behind it.

**Prerequisites**

- Docker Desktop. `docker/run.sh` caps containers at 10 CPUs and 12 GB by default. Override with `KITTY_DOCKER_CPUS` and `KITTY_DOCKER_MEM`. The validator uses 4 CPUs and 4 GB.
- Git Bash (the scripts are bash).
- Node.js 20 or newer for the agent package (`agent/package.json` requires `>=20`). The web README says Node 24, and this PC runs Node 24.
- For the Android build only: `scripts/build-apk.sh` expects a portable JDK 17 and an Android SDK (platform 37.0, build-tools 37.0.0, NDK 27.1.12297006, CMake 3.31.6) under `.cache/android`. `bash scripts/setup-android.sh --check` reports what is there, and `bash scripts/setup-android.sh --accept-licenses` installs what is missing from the official Adoptium and Google URLs (`--emulator` adds the emulator image and the `kitty35` AVD). Windows also needs `LongPathsEnabled=1`, which the script checks. The download path is written but was not re-run on this PC, because the toolchain was already installed. See [mobile/README.md](mobile/README.md).

**1. Build the program** in the pinned Anchor 1.2.2 image. Output: `target/deploy/kitty.so`.

```bash
bash docker/run.sh "anchor build"
```

**2. Start a local validator** with the program preloaded, at http://127.0.0.1:8899.

```bash
bash scripts/localnet.sh up
bash scripts/localnet.sh logs     # optional
bash scripts/localnet.sh down     # stop
```

The script loads the program under the ID in `keys/kitty-program-keypair.json`, or `target/deploy/kitty-keypair.json` if that is absent. `declare_id!` must match the keypair that deploys the program. `keys/` is git-ignored, so a fresh clone needs the matching keypair, or `anchor keys sync` followed by a rebuild. `[TBD: confirm the fresh-clone steps]`

**3. Agent package.** Unit tests need no keys and no network.

```bash
cd agent
npm install
npm test
npx tsc --noEmit
```

**4. Web app.** With no environment variables it runs in mock mode, with in-memory data and simulated chain steps.

```bash
cd web
npm install
cp -n .env.example .env.local     # never commit .env.local
npm run dev                       # http://localhost:3000
```

For a live localnet run, fill in `FINGERPRINT_KEY` and the Supabase keys. `AGENT_SECRET_KEY`, `NEXT_PUBLIC_KITTY_PROGRAM_ID` and `NEXT_PUBLIC_USDC_MINT` are written by `cd web && npm run seed:local`, which also creates the test USDC mint and the demo club (it needs the validator and `npx supabase start` running first). `npm run e2e:local` then checks the whole flow on the local chain. Add `ANTHROPIC_API_KEY` and `FIRECRAWL_API_KEY` only when you want real extraction. Step by step: [web/README.md](web/README.md#run-it-locally).

**5. Android app.** Expo Go cannot run MWA, so use a built APK or a development build, on a device or an emulator with an MWA wallet. See [mobile/README.md](mobile/README.md).

```bash
bash scripts/build-apk.sh         # APK without any cloud service. ABIS=x86_64 for the emulator
cd mobile && npm install && npm run android    # or: dev build, prebuild + Gradle + install + Metro
```

**Program tests** (LiteSVM, in `programs/kitty/tests`). 48 of 48 passed on 28 Nov 2026 with these limits on Docker:

```bash
KITTY_DOCKER_CPUS=4 KITTY_DOCKER_MEM=6g bash docker/run.sh "cargo test -p kitty -- --test-threads=4"
```

## Deployment (devnet + live link): pending founder go-ahead

**Status: not done, by the founder's choice.** The founder asked for everything to stay local, so nothing is deployed and nothing has contacted a public cluster or a hosted service. The hackathon's main track needs a devnet program ID and a live link. Both are still to do. Nothing below has been run.

| Step | Status |
|---|---|
| Deploy `kitty` to devnet and record the program ID | Done 29 Nov 2026: `3dCDekcf5PcjAxavNETX956yVPNL6RK5PRwyFEGEDxXt` |
| Host the web app with a public URL, and connect a hosted Supabase project | Done: https://kitty-club-ashen.vercel.app (Vercel + Supabase Cloud, devnet) |
| Publish a release APK and record its link | Done: https://github.com/atharva-khewle/kitty/releases/download/v0.1.0-devnet/kitty-devnet-arm64-v8a.apk (devnet) |
| Explorer links for one auto-pay, one approval and one rejected duplicate | `[TBD: explorer links, devnet only]` |
| Demo video, 2:00 max | `[TBD: video link]` |

Use devnet only. No mainnet funds.

## Built before vs during the hackathon

All of the code in this repository was written during the Dev3pack Global Hackathon. The repository was started on 28 Nov 2026 at 01:06 IST (27 Nov 2026, 19:36 UTC).

Three things were reused and are credited here:

- Third-party packages from npm and crates.io, as listed in each `package.json` and `Cargo.toml`.
- The Anchor toolchain image `quay.io/ottersec/anchor:v1.2.2`.
- The Solana Mobile `expo-kit-anchor` template, generated with the `solana-mobile` CLI. Its counter demo was replaced with the Kitty screens.

`[TBD: founder to confirm that no code or design predates the event]`

**AI assistance.** AI coding agents (Claude) wrote much of this code under the founder's direction. `[TBD: founder to confirm the wording against the hackathon's AI-code policy, which we could not find]`

## Roadmap

These come from [docs/IDEAS.md](docs/IDEAS.md) and the build notes.

- Run Ask the Treasury and cost per attendee against live Claude and Firecrawl keys, and record the results.
- Agent-vs-human agreement over real claims, once there are enough decided claims to mean something.
- A judge sandbox: a demo member wallet on a labelled devnet demo club.
- Mirror each verdict as a Solana Attestation Service (SAS) record. The program ID is not verified yet, so this is parked.
- Squads multisig as the admin key. Not tested.
- Remote push notifications (FCM) for approvers.
- Pay a vendor directly with a Solana Pay QR for pre-approved spend, while keeping the approval rules.
- Confidential SPL tokens for private payouts.

## License

MIT. See [LICENSE](LICENSE).
