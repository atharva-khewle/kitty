# Kitty

**AI-checked treasury and reimbursements for student clubs.** Members file receipts, an AI agent checks them, and a Solana program enforces the limits and pays out in USDC.

> **Draft status (28 Nov 2026).** The stack is built to run locally: a Docker validator, the Next.js web app and an Android dev build. The end-to-end local run is not yet recorded `[TBD]`. Nothing is deployed to devnet or hosted yet. Unfinished items are marked `[TBD: ...]`. Simulated parts are labelled in the UI and in this README.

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

## Links

| Item | Link |
|---|---|
| Live web app | `[TBD: live link, pending founder go-ahead]` |
| Android APK | `[TBD: APK link]` |
| Demo video (2:00 max) | `[TBD: video link]` |
| Program ID, devnet | `[TBD: devnet program ID, pending founder go-ahead]` |
| Program ID, as declared in code | `3dCDekcf5PcjAxavNETX956yVPNL6RK5PRwyFEGEDxXt` (local only, not deployed) |
| Design record | [docs/CONTRACT.md](docs/CONTRACT.md), [docs/DECISIONS.md](docs/DECISIONS.md) |
| Agent package | [agent/README.md](agent/README.md) |
| Mobile app | [mobile/README.md](mobile/README.md) |

## How it works

1. **Club setup.** The admin writes the club's rules in plain English. `POST /api/policy/compile` turns them into limits: an auto-pay limit, category caps, a date window and blocked keywords. The admin sees the compiled explanation before the club is created. The club, its budgets and its USDC vault are then created on-chain (`init_club`, `set_budget`), and funds are added with `deposit`.
2. **Members join.** An invite code leads to a join request. The admin activates the member and registers their payout address on-chain (`add_member`).
3. **A claim is filed.** The receipt is uploaded to a private Supabase Storage bucket through a signed upload URL. The claim row is written, and the feed updates live.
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
    POLLAR["Pollar managed wallets (planned, not wired)"]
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
  WEB -. "planned" .-> POLLAR
  APP -. "planned" .-> POLLAR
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

The suite is LiteSVM. `programs/kitty/tests/invariants.rs` holds 19 tests, and `programs/kitty/tests/lifecycle.rs` holds 14 more covering the instruction flow. `lifecycle.rs` includes a test named `token_2022_end_to_end`. `[TBD: cargo test result at freeze. The suite has not been run in this draft.]`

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

## Extras

| Extra | What it does | Where | Status |
|---|---|---|---|
| Plain-English policy compiler | Claude proposes the rules. Code validates and clamps them. The explanation is rendered from the validated rules. | `agent/src/compilePolicy.ts`, `web/src/app/api/policy/compile/route.ts`, `web/src/app/clubs/new/page.tsx` | In the UI. Without `ANTHROPIC_API_KEY` it runs a labelled regex heuristic (`mock-heuristic`). Live Claude path `[TBD: live run]`. |
| Ask the Treasury | Read-only Q and A over the public data of a club, the same fields the proof page shows. Answers cite claim IDs. Rate limited per client. Data is treated as untrusted. | `agent/src/treasury.ts`, `web/src/server/ask.ts`, `web/src/app/api/clubs/[id]/ask/route.ts`, `web/src/components/ask-treasury.tsx` (on the dashboard and the proof page) | Built. Without `ANTHROPIC_API_KEY` answers come from a mock that labels itself MOCK. Live Claude answer `[TBD: live run]`. |
| Cost per attendee | The admin links an event page. The agent scrapes the headline numbers through Firecrawl, with an SSRF guard. The dashboard and proof page show cost per attendee. | `agent/src/events.ts`, `web/src/app/api/clubs/[id]/event/route.ts`, `web/src/components/extras.tsx` (`CostPerAttendee`, `EventLinkForm`), `supabase/migrations/0002_extras.sql` | Built. Without a Firecrawl key the numbers are labelled `mock`. Live scrape `[TBD]`. |
| Agent trust score and burn-down | Agreement between the agent and human decisions, overrides, spend per day and projected budget exhaustion. Derived from claims and events, with no extra table. | `trustSummary` and `burnDown` in `web/src/server/club-view.ts`, `TrustCard` and `BurnDown` in `web/src/components/extras.tsx`, `web/src/app/c/[clubId]/page.tsx` | Built and shown on the dashboard. Trust counts only claims a person decided, so it is empty until people decide claims. |
| AI-forged receipt shield | C2PA content credentials and camera EXIF raise the `AI_GENERATED_IMAGE`, `EDITING_SOFTWARE` and `NO_CAMERA_EXIF` reasons. A provenance badge shows on the claim and proof pages. | `agent/src/provenance.ts`, `ProvenanceBadge` in `web/src/components/extras.tsx` | Built. C2PA verified on a synthetic signed fixture. Not tested on real AI-generated images. |
| Proof-of-spend page | Public page per club. Recomputes each verdict hash in the browser and compares it with the chain. Simulated rows are labelled. | `web/src/app/c/[clubId]/proof/page.tsx`, `web/src/lib/canonical.ts` | Built. Verify depends on the RPC being reachable. |
| Grant CSV | Downloadable sponsor report for a club. | `web/src/app/api/clubs/[id]/report/route.ts` | Built. |

## Tracks

Each track lists the product idea, the user flow and where to look in the code. Gaps are stated, not hidden.

### Best Overall (Solana)

- **Product.** A club treasury on Solana. Members file receipts, an AI agent checks them, and the program enforces the limits and pays USDC.
- **Flow.** Set up the club, file a claim, agent verdict and attestation, auto-pay or approval, public proof.
- **Where.** `programs/kitty/src/lib.rs`, `web/src/server/claim-flow.ts`, `web/src/server/solana.ts` (`relayClaim`), `mobile/src/app/(tabs)/approvals.tsx`, `web/src/app/c/[clubId]/proof/page.tsx`.
- **Status.** The core flow is implemented in code. `[TBD: end-to-end run record on the local validator]`. Devnet and live link are pending.

### DeFi

- **Product.** A USDC vault per club, with per-category budgets (cap and optional period), an auto-pay limit and M-of-N approvals. Payouts are PDA-signed transfers to fixed addresses.
- **Flow.** The sponsor deposits. The agent auto-pays within the limit. Larger claims need M approvals. The payout goes to the member's fixed payout address.
- **Where.** `programs/kitty/src/state.rs` (`Budget::roll`, `Budget::has_room`), `instructions/deposit.rs`, `instructions/set_budget.rs`, `instructions/agent_attest.rs` (auto-pay), `instructions/approve_claim.rs` (bitmap, epoch, threshold), `instructions/payout.rs` (`transfer_checked` signed by the Club PDA).
- **Status.** Implemented. The 19 invariant tests and 14 lifecycle tests are written (names in the security table above). `[TBD: cargo test result at freeze]`. Devnet payout transaction `[TBD]`. The local mint is a test mint `[TBD: seed script, not yet in scripts/]`.

### Agentic

- **Product.** An AI agent with bounded authority. It reads receipts and attests verdicts. It cannot move funds to anyone the admin did not fix, cannot exceed limits and cannot change policy.
- **Flow.** Agent reads, code decides, verdict hash goes on-chain, approvers see the same verdict.
- **Where.** `agent/src/pipeline.ts`, `agent/src/policy.ts` (`decide`), `agent/src/extract/claude.ts`, `agent/src/hashing.ts`, `programs/kitty/src/instructions/agent_attest.rs`, `web/src/server/solana.ts` (one transaction per claim).
- **Status.** The decision code and the injection test are in place. Claude extraction is implemented but has not run against a live key yet `[TBD: live extraction record]`.

### Firecrawl

- **Product.** Firecrawl is the reader for URL receipts (scrape to JSON) and PDFs (parse). It also powers the Alexandria FX and sanctions checks that run on every claim when a Firecrawl key is set.
- **Flow.** A member pastes a receipt URL. The SSRF guard runs, Firecrawl scrapes the page, the agent extracts and checks it. Every claim also gets an FX lookup for non-USD receipts and a vendor sanctions check.
- **Where.** `agent/src/extract/firecrawl.ts`, `agent/src/extract/router.ts`, `agent/src/alexandria.ts`, `agent/src/deps.ts`, `agent/src/ssrf.ts`.
- **Status.** Implemented and unit-tested with fakes. Not yet called against the live API `[TBD: live call log]`. Photos go to Claude, because Firecrawl does not document image OCR.

### Pollar

- **Product.** Members who do not use crypto sign in with email or Google and get a managed Solana wallet. They can be reimbursed without knowing anything about wallets.
- **Planned flow.** Member signs in with Pollar. The address becomes the wallet and payout address at join. The admin approves it. Claims pay to it. Balance is read through Pollar. Transaction history comes from our own events, because Pollar's history only lists transactions sent through Pollar.
- **Where.** `web/src/lib/pollar.ts` (the seam), `web/src/app/join/[code]/page.tsx`. `@pollar/core` and `@pollar/react` are listed in `web/package.json`.
- **Status: not integrated.** `POLLAR_AVAILABLE` is `false`, so the join page shows "coming in this build". `[TBD: integrate before freeze, or remove this track from the submission]`

### Solana Mobile (Seeker)

- **Product.** An Android app. Members file claims with the camera. Approvers get an alert and approve with one wallet signature.
- **Flow.** Connect with MWA. Sign in with one message. Snap a receipt and see the verdict card. Approver alert. Approve, and MWA signs `approve_claim`. The app then reports the signature to the API.
- **Where.** `mobile/src/app/index.tsx` (connect), `mobile/src/app/(tabs)/claim.tsx` (`expo-camera`), `mobile/src/app/(tabs)/approvals.tsx`, `mobile/src/features/approvals/use-decision.ts`, `mobile/src/kitty/program.ts` (instruction builders), `mobile/src/features/session/session-provider.tsx` (`signMessages`), `mobile/src/features/notifications/notifications.ts`, `mobile/src/features/seeker/use-seeker.tsx` (Seeker Genesis Token check on mainnet).
- **Status.** Unit tests, type check and bundle export pass, per [mobile/README.md](mobile/README.md). The APK, MWA on a real device and the camera flow are not verified yet `[TBD: device run and APK link]`. Alerts are local notifications only. Push (FCM) is not implemented.

### Supabase

- **Product.** The off-chain record: clubs, members, claims, events and profiles. Private receipt storage. A live feed on the web app and the phone.
- **Flow.** Signed upload URL, then a private bucket. Claim row. Event rows. Realtime updates on the web and the phone.
- **Where.** `supabase/migrations/0001_init.sql` (tables, RLS, `supabase_realtime` publication, `receipts` bucket), `web/src/server/store/supabase.ts` (service-role adapter, `createSignedUploadUrl`), `web/src/lib/api.ts` (`postgres_changes` on `events`), `web/src/lib/wallet/context.tsx` (`signInWithWeb3`), `mobile/src/features/activity/realtime.ts`.
- **Status.** Schema, policies and adapter are in the repo. No hosted project is connected yet. Without Supabase env vars the app runs on an in-memory store and says so `[TBD: hosted project, migration run, RLS screenshot]`.

### Local build station

- **Product.** The whole stack runs on one machine. This is for hub demos without a public cluster.
- **Where.** `docker/Dockerfile.anchor`, `docker/run.sh`, `scripts/anchor.sh`, `scripts/localnet.sh`, `web/.env.example` (localnet defaults), `web/src/server/dev-wallets.ts` (localnet-only dev wallets).
- **Hub.** `[TBD: hub name, from the founder]`
- **Status.** Scripts are in the repo. `[TBD: first full local run record]`

## Live vs simulated

| Part | Real today | Simulated, or not yet | How it is labelled |
|---|---|---|---|
| Program logic | Rust source; built to `target/deploy/kitty.so`. LiteSVM tests written (19 invariant and 14 lifecycle) | Not deployed to any cluster. Test run result `[TBD]` | Program ID is marked local |
| Chain steps in the web app | `submit_claim` and `agent_attest` in one transaction, when `AGENT_SECRET_KEY`, the program ID and the USDC mint are set | Without those, every chain step, total and budget is applied off-chain | Tagged `simulated` on claims, events and totals |
| Approvals | Approver's wallet signs `approve_claim` and `reject_claim` | Off-chain M-of-N when there is no live chain | Events tagged `simulated` |
| Receipt reading (Claude) | Implemented | Without `ANTHROPIC_API_KEY`, a mock extractor returns canned fixture data | Verdict `extractor: mock`, `MOCK_EXTRACTOR` reason, "MOCK MODE" in the summary |
| Firecrawl (URL, PDF) | Implemented, unit-tested with fakes | Not yet called live. Without the key, URL receipts are unsupported | Source kind rejected with a clear error |
| Alexandria FX and sanctions | Implemented, unit-tested with fakes. Highest-risk integration | FX falls back to a static table. Sanctions are `skip` | `fx.source: fixed-fallback`, check `skip` |
| C2PA provenance | Verified on a synthetic signed fixture (throwaway test CA) | Not tested on real AI-generated images | Fixtures carry a "SYNTHETIC TEST RECEIPT" footer |
| Policy compiler | Claude path implemented | Regex heuristic without the key | `source: mock-heuristic` shown in the UI |
| Database and realtime | Supabase schema, RLS and adapter | In-memory store with demo data when Supabase is not configured | "demo data (no backend configured)" badge |
| Mobile wallet | MWA connect, sign-in and sign-and-send code | Needs an MWA wallet on a device. Not device-verified | `[TBD]` |
| Mobile alerts | Local notifications while the app runs | No remote push (FCM) | Labelled "in-app alerts (local notifications)" |
| Seeker badge | Mainnet read through `@solana-mobile/skr-genesis-token` | Fails soft to no badge | Shown only for approvers of the club |
| Pollar | Not integrated | Everything | Join page says "coming in this build" |
| Ask the Treasury | Route, server code, and the panel on the dashboard and proof page | Without `ANTHROPIC_API_KEY` the answers come from a mock | Mock answers say MOCK |
| Cost per attendee | Admin link route, Firecrawl scrape code, and the cards on the dashboard and proof page | Without a Firecrawl key the numbers are a mock | Labelled `mock` in the stored source |
| Trust score and burn-down | Computed on the server and shown on the dashboard | Agreement % is empty until a person decides a claim | Shown as derived, with no extra table |
| Demo identities and dev wallets | Mock mode and localnet only | Never on a live chain | Labelled "Demo identities" and "Local dev wallet" |

## Local setup

**Prerequisites**

- Docker Desktop. The scripts cap containers at `--cpus=10 --memory=12g`. The validator uses 4 CPUs and 4 GB.
- Git Bash (the scripts are bash).
- Node.js 20 or newer (`agent/package.json` requires `>=20`).
- For the Android dev build only: JDK 17+, Android SDK platform 37, build-tools 37.0.0, NDK 27.1.12297006. See [mobile/README.md](mobile/README.md).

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
cp .env.example .env.local        # never commit .env.local
npm run dev                       # http://localhost:3000
```

For a live localnet run, fill in `AGENT_SECRET_KEY`, `NEXT_PUBLIC_KITTY_PROGRAM_ID`, `NEXT_PUBLIC_USDC_MINT` and `FINGERPRINT_KEY`, and add `ANTHROPIC_API_KEY` and `FIRECRAWL_API_KEY` for real extraction. The test USDC mint, the demo club and those three variables come from `cd web && npm run seed:local` (needs the validator and `npx supabase start` running first); `npm run e2e:local` then checks the whole flow on the local chain. Step by step: [web/README.md](web/README.md#run-it-locally).

**5. Android dev build.** Expo Go cannot run MWA, so use a development build on a device or an emulator with an MWA wallet. See [mobile/README.md](mobile/README.md).

```bash
cd mobile
npm install
npm run android                   # prebuild, Gradle, install, start Metro
```

**Program tests** (LiteSVM, in `programs/kitty/tests`):

```bash
bash docker/run.sh "cargo test -p kitty"
```

`[TBD: paste the result summary at freeze]`

## Deployment (devnet + live link): pending founder go-ahead

**Status: not done.** The founder asked for everything to stay local for now. The hackathon's main track needs a devnet program ID and a live link. Both are still to do. Nothing below has been run.

| Step | Status |
|---|---|
| Deploy `kitty` to devnet and record the program ID | `[TBD: devnet program ID]` |
| Host the web app with a public URL, and connect a hosted Supabase project | `[TBD: live link]` |
| Build and sign a release APK, and record its link | `[TBD: APK link]` |
| Explorer links for one auto-pay, one approval and one rejected duplicate | `[TBD: explorer links]` |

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
- Confidential SPL tokens for private payouts.

## License

MIT. See [LICENSE](LICENSE).
