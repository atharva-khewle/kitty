# Submission form draft: Kitty

Draft, updated 28 Nov 2026. The founder submits the form. **Nothing here has been sent anywhere, and the form has not been submitted.**

## Where things stand (28 Nov 2026)

The founder said to keep everything local, so nothing is deployed. The whole stack runs on one PC.

| Area | State |
|---|---|
| Program | Real program on a local validator. 38 of 38 tests pass (5 unit, 19 invariant, 14 lifecycle). Not on devnet `[TBD: pending founder go-ahead]` |
| Agent package | 318 tests pass. Receipt reading is in mock mode until `ANTHROPIC_API_KEY` is set. Firecrawl is mock until `FIRECRAWL_API_KEY` is set. No live run yet `[TBD: live run once the keys are added]` |
| Web app | `tsc`, lint and `npm run build` pass. Runs on http://localhost:3000. Not hosted `[TBD: live link, pending founder go-ahead]` |
| End to end | `cd web && npm run e2e:local`: 17 of 17 pass on the real local validator and local Supabase, through the real app API. Check list in `README.md` |
| Mobile | `tsc`, lint and prettier clean, 73 tests pass. Offline-safe claim queue, `kitty://approve/<id>` deep links from alerts, full wallet address copy, camera path checked. Release APKs built locally. The x86_64 APK ran on an Android 15 emulator with the Solana Mobile fake wallet: sign-in, claim, auto-pay, and an approval signed through MWA that released a 120 USDC payout. Not run on a physical phone. Seeker badge not verified. APK link `[TBD: pending founder go-ahead]` |
| Supabase | The local stack is verified (Auth, private Storage, Realtime, RLS). No hosted project `[TBD]` |
| Pollar | Built behind a key: email login, Pollar payout address, device-key sign-in. Needs a Pollar test-mode key for a live run |
| Demo video, GIF, web screenshots | Not made `[TBD]`. Phone screenshots exist in `docs/screenshots/` |
| Founder items | Hub name, team, GitHub repo, originality confirmation and AI-assistance wording are all `[TBD]` |

The live form's fields are not public. The list below is our best reading of the brief (see `docs/GUIDE.md` section 1). **Founder: read the live form in a browser before 09:30 IST on 29 Nov and align these fields to it.**

## Timing (IST)

These gates assume a deploy. While the founder's "keep it local" instruction stands, the devnet deploy and the live-link gates are on hold.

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
| Category or tracks | `[TBD: confirm the form's category options]`. Tracks we target: Best Overall, DeFi, Agentic, Firecrawl (mock until a key is set), Solana Mobile (emulator-verified), Supabase (local stack verified), Local build station. Pollar (built behind a key; add it once a live login with a Pollar test-mode key has been checked `[TBD: founder decision]`). |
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

Status: the stack runs locally and passes a 17-check end-to-end test on a local validator. Receipt reading is in mock mode until an Anthropic key is set, and the UI says so. Devnet deployment and the live link are `[TBD: update before submission, pending founder go-ahead]`.

### Description, about 300 words

Student clubs and build stations often reimburse members from a chat photo, a spreadsheet and a manual transfer. When a sponsor asks where the money went, the answer is a folder of receipts.

A member files a claim in the web or Android app: a receipt photo, PDF or web link, a category and an amount in USDC. An AI agent extracts the fields. The model never decides. Deterministic code runs the checks: arithmetic, dates, category caps, blocked keywords, Indian GSTIN format and checksum, duplicate files and fields, vendor sanctions, currency conversion, and signals that the image was AI-generated (content credentials and camera EXIF). With the real providers configured, these checks run on every claim. Any flag keeps a claim away from automatic payment.

The agent then records its verdict on a Solana program: the decision, a risk score and a SHA-256 verdict hash. The agent's key can only attest and relay. It cannot choose a payee, exceed the auto-pay limit or spend past a category budget. A small claim that the agent approved, and that fits the budget, is paid in USDC automatically. Anything else waits for approvers. The threshold is M of N, and nobody can approve their own claim. Payouts go only to the address the admin fixed for that member.

Each receipt fingerprint is recorded on-chain, so the same receipt cannot be filed twice on the same program. Receipt files stay private in Supabase Storage. The club's public proof-of-spend page lists claims and budgets, recomputes each verdict hash in the browser, and compares it with the on-chain record. Sponsors can download a grant CSV.

Kitty is open source under the MIT licence. Supabase provides the database, storage, realtime feed and auth. Firecrawl reads URL and PDF receipts and runs the FX and sanctions checks. Claude reads photos and turns plain-English policy into rules. Pollar is planned for members without a crypto wallet, but it is not integrated yet.

Status: the full stack is built and runs locally. The program passes 38 of 38 tests, the agent package 318, and an end-to-end run on a real local validator and a local Supabase passes 17 of 17 checks. The Android app has been verified on an emulator, not on a physical phone. Receipt reading is in mock mode until an Anthropic key is set, and the USDC is a local test mint. The devnet deployment and the live link are `[TBD: update before submission, pending founder go-ahead]`. Simulated parts are labelled in the UI.

---

## 2. Images to capture

Capture only what the code does. If a row is simulated or in mock mode, keep its badge in the frame. Phone screenshots from the emulator are already saved in `docs/screenshots/`. New captures go under `docs/media/` (folder not yet created). Check each capture against the running build before it goes into the form.

The "Status" column says what exists today. Web screenshots were not captured: headless Edge was blocked on this PC, and the emulator's Chrome needs its terms accepted first. `[TBD: web screenshots — landing, dashboard, proof page]`

| # | Capture | Where in the app | Must show | Status |
|---|---|---|---|---|
| 1 | Landing page | `web/src/app/page.tsx` | Problem line and one-liner | `[TBD: not captured]` |
| 2 | Club creation with compiled policy | `web/src/app/clubs/new/page.tsx` | Plain-English rules, compiled explanation, and the `mock-heuristic` badge if no Claude key | `[TBD: not captured]` |
| 3 | Claim page mid-pipeline | `web/src/app/c/[clubId]/claim/page.tsx` | Live step list (ingest, extract, checks, decide, hash) | `[TBD: not captured]` |
| 4 | Verdict, approve and auto-paid | Claim page result | Decision, risk score, verdict hash, "simulated" badge if simulated | `[TBD: not captured on the web]`. The same result on the phone: `docs/screenshots/phone-result-autopaid.png` (6.80 USDC, risk 7/100, payout tx link, MOCK labels visible) |
| 5 | Verdict, AI-image flag | Claim page, using the fixture `agent/fixtures/cafe-bill-c2pa-signed-synthetic.jpg` | `AI_GENERATED_IMAGE` reason, claim not paid | `[TBD: not captured]`. Behaviour verified by end-to-end checks e1 and e2 |
| 6 | Club dashboard | `web/src/app/c/[clubId]/page.tsx` | Budgets, claims feed, events | `[TBD: not captured]` |
| 7 | Approval progress on the web | Club dashboard, approve button | Approval count against threshold | `[TBD: not captured]`. Behaviour verified by end-to-end check b |
| 8 | Proof-of-spend page with Verify | `web/src/app/c/[clubId]/proof/page.tsx` | Verify result: "Verified on-chain" or "Matches stored hash (simulated)" | `[TBD: not captured]`. The on-chain hash equals the stored-verdict hash for 6 claims (check g) |
| 9 | Grant CSV | `GET /api/clubs/[id]/report`, opened in a spreadsheet | Column headers and one row per claim | `[TBD: not captured]` |
| 10 | Android: connect and sign-in | `mobile/src/app/index.tsx` | MWA wallet prompt, cluster, API and RPC URLs | Partly captured: `docs/screenshots/phone-authorize.png` is the MWA authorize prompt (name Kitty, `http://localhost:3000`, `solana:localnet`). The app's own connect screen is `[TBD: not captured]` |
| 11 | Android: camera claim | `mobile/src/app/(tabs)/claim.tsx` | Camera, category chips, verdict card | Captured: `docs/screenshots/phone-form.png` (form, category chips, remaining budget), `phone-result-autopaid.png` (verdict card), `phone-submit-failed-retry.png` (retry card). How the photo was picked (camera, Gallery or file browser) was not recorded. The camera on a real sensor is not verified |
| 12 | Android: approval with MWA prompt | `mobile/src/app/(tabs)/approvals.tsx` | Wallet signing prompt for `approve_claim` | Captured: `docs/screenshots/phone-wallet-sign-tx.png` (fake wallet sign-transaction screen), `phone-final-approvals.png` (AI reasons, risk score, approve disabled on the member's own claim), `phone-receipt-photo.png`, `phone-approved-paid.png` (Paid with payout tx links) |
| 13 | Android: activity feed and alerts | `mobile/src/app/(tabs)/activity.tsx` | Feed entries and the in-app alerts card | Feed captured: `docs/screenshots/phone-activity.png`. The alerts card is not in that frame `[TBD]` |
| 14 | Program test output | Terminal | `cargo test` results | Result: 38 of 38 pass on 28 Nov (command in `README.md`). A terminal capture was not saved `[TBD: re-run and capture at freeze]` |
| 15 | Agent test output | Terminal, `agent` folder | `npm test` summary | Result: 318 tests pass on 28 Nov. A terminal capture was not saved `[TBD: re-run and capture at freeze]` |
| 15a | End-to-end output | Terminal, `web` folder | `npm run e2e:local` PASS table | Result: 17 of 17 pass on 28 Nov, local chain and local Supabase. A terminal capture was not saved `[TBD: re-run and capture]` |
| 16 | RLS policies in the Supabase dashboard | Supabase | RLS policies list | `[TBD: not captured]`. The local Studio (http://127.0.0.1:54323) can show the local stack's policies. A hosted project `[TBD: pending founder go-ahead]` |
| 17 | Explorer transaction for auto-pay | Explorer | A devnet transaction | `[TBD: devnet explorer link after deploy, pending founder go-ahead]`. The phone result card carries a localnet link only |
| 18 | Architecture diagram | README, mermaid section | Diagram renders on GitHub | `[TBD: check the render once the repo is on GitHub]` |
| 19 | Ask the Treasury panel | `web/src/components/ask-treasury.tsx`, on the dashboard and proof page | Question, answer, cited claim IDs, and the "MOCK" label if no Claude key | `[TBD: not captured]` |
| 20 | Cost per attendee and event link | `web/src/components/extras.tsx` (`CostPerAttendee`, `EventLinkForm`) | Event stats card with its source label (`firecrawl-scrape` or `mock`) | `[TBD: not captured]`. The demo club shows mock numbers (42 attendees) |
| 21 | Agent trust card and budget burn-down | `web/src/components/extras.tsx` (`TrustCard`, `BurnDown`), dashboard | Agreement %, overrides, pace and projected exhaustion, labelled as derived | `[TBD: not captured]` |
| 22 | AI-forged receipt badge | `ProvenanceBadge` in `web/src/components/extras.tsx`, claim and proof pages | Provenance badge with the C2PA explanation | `[TBD: not captured]` |

**Demo GIF for the README:** `[TBD: 10 to 15 seconds from the demo video]`.

---

## 3. Links

| Field | Value |
|---|---|
| Demo video (2:00 max) | `[TBD: video link]` |
| Repository | `[TBD: public GitHub URL]`. The local git repo has no remote yet. The founder creates the GitHub repo and sets it to public |
| Live link | `[TBD: live web app URL, pending founder go-ahead]` |
| Android APK | `[TBD: APK link, pending founder go-ahead]`. Two APKs are built locally in `dist/` (git-ignored) |
| Program explorer link | `[TBD: devnet explorer link, pending founder go-ahead]` |
| Phone screenshots | `docs/screenshots/` (real, from the Android emulator) |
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
| Unique Solana program written in Rust | `programs/kitty/`. 38 of 38 tests pass (28 Nov) | Code and tests done | Devnet deploy |
| Deployed at least to devnet, with the program ID in the README | `README.md` links table | Not done. The founder said to keep everything local | `[TBD: devnet program ID, pending founder go-ahead]` |
| Open source, MIT | `LICENSE` | Done | Repository set to public by the founder |
| Public repository | Local git repo, no remote | Not yet public | `[TBD: founder creates the GitHub repo and flips visibility]` |
| Demo video, 2:00 or less, real product, not slides | `docs/DEMO_SCRIPT.md` (2:00 local demo script) | Script written for the local demo. Video not recorded | Record and cut video `[TBD: video link]` |
| README: setup, architecture, tracks, before and during note | `README.md` | Updated 28 Nov with test results, local run steps, live-vs-simulated table, phone section | Freeze review. `[TBD]` items need the founder |
| Devnet only, no mainnet funds | `README.md` | Stated | Keep it that way |
| Nothing sent or posted on the founder's behalf | Process | Held | Founder submits the form |

### Track rules

| Track | Qualification rule (our reading) | Evidence in repo | Still needed |
|---|---|---|---|
| Best Overall | Strongest overall Solana app. Judged on all signals in the rubric (GUIDE section 6) | Everything above. End-to-end 17 of 17 on the local validator | Whole checklist passes on the live link `[TBD: live link and devnet, pending founder go-ahead]` |
| DeFi | USDC vault, budgets with caps and periods, auto-pay limit, M-of-N payouts on-chain | `programs/kitty/src/state.rs`, `instructions/agent_attest.rs`, `approve_claim.rs`, `payout.rs` | Tests for invariants 1, 2, 4, 5, 6 are in `programs/kitty/tests/invariants.rs`: 38 of 38 pass. On the local chain a 2-of-2 approval paid 120 USDC (test mint, not real USDC). Explorer link to one devnet payout `[TBD: pending founder go-ahead]` |
| Agentic | Agent has bounded authority. Verdict hash recorded on-chain. Decision made by code | `agent/src/policy.ts`, `agent/src/pipeline.ts`, `programs/kitty/src/instructions/agent_attest.rs`, injection test in `agent/test/pipeline.test.ts` | Invariant 1 tests pass (4 tests, in the 38). 318 agent tests pass. End-to-end check g: on-chain `verdict_hash` equals the hash of the stored verdict for 6 claims. A live Claude run has not happened: the reader is a mock until a key is set `[TBD: live run]`. Browser Verify screenshot `[TBD]` |
| Firecrawl | Firecrawl in the real extraction path | `agent/src/extract/firecrawl.ts`, `agent/src/alexandria.ts`, `agent/src/deps.ts` | Implemented and unit-tested with fakes. Mock until `FIRECRAWL_API_KEY` is set. FX uses a labelled fixed fallback rate. Live scrape and parse call `[TBD: needs a key]`. Pipeline log shows Firecrawl per claim `[TBD]` |
| Pollar | Pollar integrated, live parts live, simulated parts labelled, README section | `web/POLLAR.md`, `web/src/components/pollar-section.tsx`, `web/src/app/join/[code]/page.tsx`, README Pollar section | **Built, waiting for a key.** Live login `[TBD: Pollar test-mode key]`. Payout visible in Pollar needs devnet `[TBD: pending founder go-ahead]` |
| Solana Mobile (Seeker) | APK from `expo-kit-anchor`. MWA connect and signing. Camera claim. Approval signed through MWA | `mobile/` (template and Kitty screens), `mobile/src/kitty/program.ts`, `mobile/src/features/approvals/use-decision.ts` | Done on an Android 15 emulator with the Solana Mobile fake wallet: APK built and installed, MWA authorize and sign-in, claim filed and auto-paid, and an approval signed through MWA released a 120 USDC payout (screenshots in `docs/screenshots/`). Still needed: a run on a physical phone `[TBD]`, the camera on a real sensor `[TBD]`, the Seeker badge on a Seeker wallet `[TBD]`, an APK link `[TBD: pending founder go-ahead]`, and a devnet explorer link for an approval `[TBD]` |
| Supabase | Auth, Storage, Postgres, Realtime all used for real | `supabase/migrations/0001_init.sql`, `0002_extras.sql`, `web/src/server/store/supabase.ts`, `web/src/lib/api.ts`, `web/src/lib/wallet/context.tsx` | All four are used on the **local** Supabase stack and checked by the end-to-end run (sign in with a Solana wallet, private bucket with purpose-bound links and write-once uploads, RLS, `public_claims` view). Hosted project `[TBD: pending founder go-ahead]`. RLS screenshot `[TBD]`. Live feed during the demo: on the phone it polls every 5 s unless port 54321 is reversed |
| Local build station | Built at or for a hub | `docker/`, `scripts/localnet.sh`, `scripts/build-apk.sh`, `scripts/phone-setup.sh`, `web/scripts/` | The local run is done and tested. Hub name `[TBD: founder]` |

---

## Notes for the final pass

- One-liner character counts are checked before submission. Recount if any line changes.
- Description word counts (about 150 and about 300) are checked before submission.
- Do not add any number, user count, or quote that the repo cannot support.
