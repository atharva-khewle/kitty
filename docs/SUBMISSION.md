# Submission form draft: Kitty

Draft, 28 Nov 2026. The founder submits the form. Nothing here has been sent anywhere.

The live form's fields are not public. The list below is our best reading of the brief (see `docs/GUIDE.md` section 1). **Founder: read the live form in a browser before 09:30 IST on 29 Nov and align these fields to it.**

## Timing (IST)

| Gate | Time | Notes |
|---|---|---|
| Feature freeze | 29 Nov 07:30 | Bug fixes, deploy, README, demo script and this file only |
| Verified deploy | 29 Nov 09:30 | Clean browser and clean APK install verified |
| User submits | 29 Nov 10:30 | Form submitted by the founder |
| Deadline | 29 Nov 11:30 | Confirm against the dashboard countdown |

---

## 1. Project

| Field | Draft |
|---|---|
| Project name | Kitty |
| One-liner (100 characters or fewer) | See the three options below. Recommended: A. |
| Category or tracks | `[TBD: confirm the form's category options]`. Tracks we target: Best Overall, DeFi, Agentic, Firecrawl, Solana Mobile, Supabase, Local build station. Add Pollar only if it is integrated before freeze. |
| NoahAI used? | No. `[confirm]` The term does not appear in the repo, so confirm what the form means by it before answering. |
| When was it built? | During the hackathon. The repository was started on 28 Nov 2026 at 01:06 IST. |
| Contract address | `[TBD: devnet program ID, pending founder go-ahead]`. The ID declared in code is `3dCDekcf5PcjAxavNETX956yVPNL6RK5PRwyFEGEDxXt` (local only, not deployed). Enter the devnet ID only after the deploy. |
| Hub | `[TBD: hub name, from the founder]` |

### One-liner options (100 characters or fewer)

- **A (recommended):** AI checks each receipt, a Solana program enforces the limits and pays members in USDC.
- **B:** Club reimbursements: an AI agent reads receipts, a Solana program caps every payout.
- **C:** AI-checked club treasury on Solana: agent verifies receipts, program enforces limits.

Character counts are checked in the final pass (see the notes at the end of this file).

### Description, about 150 words

Kitty is an AI-checked treasury for student clubs and build stations. A member photographs a receipt or pastes a web receipt link, then asks for an amount in USDC. An AI agent reads the receipt and runs deterministic checks: arithmetic, dates, category caps, GSTIN format, duplicates, sanctions screening, and signals that an image was AI-generated. The model only extracts fields. Code makes the decision. The agent then records the verdict on a Solana program. Small, clean claims are paid automatically. Everything else waits for approvers, who sign with their wallet in the web app or on Android through Mobile Wallet Adapter. Payouts go only to the address the admin fixed for each member. Each receipt fingerprint is also recorded on-chain, so a duplicate fails. A public proof-of-spend page lets sponsors recompute each verdict hash in their browser and compare it with the chain. Sponsors can also download a grant CSV.

Status: the stack runs locally. Devnet deployment and the live link are `[TBD: update before submission]`.

### Description, about 300 words

Student clubs and build stations often reimburse members from a chat photo, a spreadsheet and a manual transfer. When a sponsor asks where the money went, the answer is a folder of receipts.

A member files a claim in the web or Android app: a receipt photo, PDF or web link, a category and an amount in USDC. An AI agent extracts the fields. The model never decides. Deterministic code runs the checks: arithmetic, dates, category caps, blocked keywords, Indian GSTIN format and checksum, duplicate files and fields, vendor sanctions, currency conversion, and signals that the image was AI-generated (content credentials and camera EXIF). With the real providers configured, these checks run on every claim. Any flag keeps a claim away from automatic payment.

The agent then records its verdict on a Solana program: the decision, a risk score and a SHA-256 verdict hash. The agent's key can only attest and relay. It cannot choose a payee, exceed the auto-pay limit or spend past a category budget. A small claim that the agent approved, and that fits the budget, is paid in USDC automatically. Anything else waits for approvers. The threshold is M of N, and nobody can approve their own claim. Payouts go only to the address the admin fixed for that member.

Each receipt fingerprint is recorded on-chain, so the same receipt cannot be filed twice on the same program. Receipt files stay private in Supabase Storage. The club's public proof-of-spend page lists claims and budgets, recomputes each verdict hash in the browser, and compares it with the on-chain record. Sponsors can download a grant CSV.

Kitty is open source under the MIT licence. Supabase provides the database, storage, realtime feed and auth. Firecrawl reads URL and PDF receipts and runs the FX and sanctions checks. Claude reads photos and turns plain-English policy into rules. Pollar is planned for members without a crypto wallet, but it is not integrated yet.

Status: the full stack is built and runs locally. The end-to-end local run, the devnet deployment and the live link are `[TBD: update before submission]`. Simulated parts are labelled in the UI.

---

## 2. Images to capture

Capture only what the code does. If a row is simulated, keep its "simulated" badge in the frame. Save captures under `docs/media/` (folder not yet created). Check each capture against the live build before it goes into the form.

| # | Capture | Where in the app | Must show |
|---|---|---|---|
| 1 | Landing page | `web/src/app/page.tsx` | Problem line and one-liner |
| 2 | Club creation with compiled policy | `web/src/app/clubs/new/page.tsx` | Plain-English rules, compiled explanation, and the `mock-heuristic` badge if no Claude key |
| 3 | Claim page mid-pipeline | `web/src/app/c/[clubId]/claim/page.tsx` | Live step list (ingest, extract, checks, decide, hash) |
| 4 | Verdict, approve and auto-paid | Claim page result | Decision, risk score, verdict hash, "simulated" badge if simulated |
| 5 | Verdict, AI-image flag | Claim page, using the fixture `agent/fixtures/cafe-bill-c2pa-signed-synthetic.jpg` | `AI_GENERATED_IMAGE` reason, claim not paid |
| 6 | Club dashboard | `web/src/app/c/[clubId]/page.tsx` | Budgets, claims feed, events |
| 7 | Approval progress on the web | Club dashboard, approve button | Approval count against threshold |
| 8 | Proof-of-spend page with Verify | `web/src/app/c/[clubId]/proof/page.tsx` | Verify result: "Verified on-chain" or "Matches stored hash (simulated)" |
| 9 | Grant CSV | `GET /api/clubs/[id]/report`, opened in a spreadsheet | Column headers and one row per claim |
| 10 | Android: connect and sign-in | `mobile/src/app/index.tsx` | MWA wallet prompt, cluster, API and RPC URLs |
| 11 | Android: camera claim | `mobile/src/app/(tabs)/claim.tsx` | Camera, category chips, verdict card |
| 12 | Android: approval with MWA prompt | `mobile/src/app/(tabs)/approvals.tsx` | Wallet signing prompt for `approve_claim` |
| 13 | Android: activity feed and alerts | `mobile/src/app/(tabs)/activity.tsx` | Feed entries and the in-app alerts card |
| 14 | Program build and test output | Terminal | `target/deploy/kitty.so` and `cargo test` results `[TBD: tests not yet in repo]` |
| 15 | Agent test output | Terminal, `agent` folder | `npm test` summary `[TBD: run at freeze]` |
| 16 | RLS policies in the Supabase dashboard | Supabase, hosted project | `[TBD: needs hosted project]` |
| 17 | Explorer transaction for auto-pay | Explorer | `[TBD: devnet explorer link after deploy]` |
| 18 | Architecture diagram | README, mermaid section | Diagram renders on GitHub |
| 19 | Ask the Treasury panel | `web/src/components/ask-treasury.tsx`, on the dashboard and proof page | Question, answer, cited claim IDs, and the "MOCK" label if no Claude key |
| 20 | Cost per attendee and event link | `web/src/components/extras.tsx` (`CostPerAttendee`, `EventLinkForm`) | Event stats card with its source label (`firecrawl-scrape` or `mock`) |
| 21 | Agent trust card and budget burn-down | `web/src/components/extras.tsx` (`TrustCard`, `BurnDown`), dashboard | Agreement %, overrides, pace and projected exhaustion, labelled as derived |
| 22 | AI-forged receipt badge | `ProvenanceBadge` in `web/src/components/extras.tsx`, claim and proof pages | Provenance badge with the C2PA explanation |

**Demo GIF for the README:** `[TBD: 10 to 15 seconds from the demo video]`.

---

## 3. Links

| Field | Value |
|---|---|
| Demo video (2:00 max) | `[TBD: video link]` |
| Repository | `[TBD: public GitHub URL, after the founder changes visibility to public]` |
| Live link | `[TBD: live web app URL, pending founder go-ahead]` |
| Android APK | `[TBD: APK link]` |
| Program explorer link | `[TBD: devnet explorer link]` |
| README | `README.md` in the repository root |
| Design record | `docs/CONTRACT.md`, `docs/DECISIONS.md` |

---

## 4. Team

`[TBD: team names, roles, contact details, and anything the form asks for about the team]`

Founder-market fit must come from the founder in their own words. Do not add a backstory that is not true.

---

## 5. Pre-submit checklist

Track rules below are our reading (from `docs/NORTH_STAR.md` and `docs/GUIDE.md`, section 6). They are not from the official Dev3pack rules page. **Confirm each track's rule on the site before submitting.** The "Evidence" column points to repo files. The "Still needed" column is what the founder or builders must add.

### Global rules

| Rule | Evidence | Status | Still needed |
|---|---|---|---|
| Unique Solana program written in Rust | `programs/kitty/` | Code exists | Devnet deploy |
| Deployed at least to devnet, with the program ID in the README | `README.md` links table | Not done | `[TBD: devnet program ID]` |
| Open source, MIT | `LICENSE` | Done | Repository set to public by the founder |
| Public repository | Repo | Not yet public | Founder flips visibility |
| Demo video, 2:00 or less, real product, not slides | `docs/DEMO_SCRIPT.md` | Script drafted | Record and cut video |
| README: setup, architecture, tracks, before and during note | `README.md` | Draft | Freeze review |
| Devnet only, no mainnet funds | `README.md` | Stated | Keep it that way |
| Nothing sent or posted on the founder's behalf | Process | Held | Founder submits the form |

### Track rules

| Track | Qualification rule (our reading) | Evidence in repo | Still needed |
|---|---|---|---|
| Best Overall | Strongest overall Solana app. Judged on all signals in the rubric (GUIDE section 6) | Everything above | Whole checklist passes on the live link |
| DeFi | USDC vault, budgets with caps and periods, auto-pay limit, M-of-N payouts on-chain | `programs/kitty/src/state.rs`, `instructions/agent_attest.rs`, `approve_claim.rs`, `payout.rs` | Tests for invariants 1, 2, 4, 5, 6 are written in `programs/kitty/tests/invariants.rs`. Run result `[TBD]`. Explorer link to one payout `[TBD]` |
| Agentic | Agent has bounded authority. Verdict hash recorded on-chain. Decision made by code | `agent/src/policy.ts`, `agent/src/pipeline.ts`, `programs/kitty/src/instructions/agent_attest.rs`, injection test in `agent/test/pipeline.test.ts` | Invariant 1 tests are written in `programs/kitty/tests/invariants.rs`; run result `[TBD]`. In-browser hash recompute matches chain `[TBD: needs a chain run]` |
| Firecrawl | Firecrawl in the real extraction path | `agent/src/extract/firecrawl.ts`, `agent/src/alexandria.ts`, `agent/src/deps.ts` | Live scrape and parse call `[TBD]`. Pipeline log shows Firecrawl per claim `[TBD]` |
| Pollar | Pollar integrated, live parts live, simulated parts labelled, README section | `web/src/lib/pollar.ts` (seam only), README Pollar section | **Not integrated.** Integrate before freeze, or drop this track. Payout to a Pollar address `[TBD]`. Balance through Pollar `[TBD]` |
| Solana Mobile (Seeker) | APK from `expo-kit-anchor`. MWA connect and signing. Camera claim. Approval signed through MWA | `mobile/` (template and Kitty screens), `mobile/src/kitty/program.ts`, `mobile/src/features/approvals/use-decision.ts` | APK built and installed on a phone `[TBD]`. One approval signed through MWA `[TBD]`. Explorer link for that transaction `[TBD]` |
| Supabase | Auth, Storage, Postgres, Realtime all used for real | `supabase/migrations/0001_init.sql`, `0002_extras.sql`, `web/src/server/store/supabase.ts`, `web/src/lib/api.ts`, `web/src/lib/wallet/context.tsx` | Hosted project `[TBD]`. RLS screenshot `[TBD]`. Live feed during the demo `[TBD]` |
| Local build station | Built at or for a hub | `docker/`, `scripts/anchor.sh`, `scripts/localnet.sh` | Hub name `[TBD: founder]` |

---

## Notes for the final pass

- One-liner character counts are checked before submission. Recount if any line changes.
- Description word counts (about 150 and about 300) are checked before submission.
- Do not add any number, user count, or quote that the repo cannot support.
