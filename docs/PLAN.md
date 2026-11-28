# PLAN (living — rewritten at every checkpoint)

T = 29 Nov 2026 11:30 IST (06:00 UTC). Kickoff 28 Nov 01:06 IST. Read `NORTH_STAR.md` first.

## Product (v0, unchanged from seed except where DECISIONS.md says so)
Kitty — AI-checked treasury & reimbursements for clubs / build stations / small DAOs. Spec: `docs/CONTRACT.md`.

## Milestones (IST)
| # | Milestone | Owner | Budget | Target |
|---|---|---|---|---|
| M0 | Research (8 slices) + living docs + contract | orchestrator + Haiku researchers | 1 h | 28 Nov 02:30 |
| M1 | Anchor program + LiteSVM invariant tests, built in Docker, deployed to devnet | Sonnet builder A1 | 4 h | 28 Nov 06:30 |
| M2 | Agent pipeline package `agent/` (Claude vision, Firecrawl scrape/parse, Alexandria FX + sanctions, deterministic checks, hashes) with mocks + unit tests | Sonnet builder A2 | 4 h | 28 Nov 06:30 |
| M3 | Web app: create club, file claim, live pipeline view, approvals, public proof-of-spend, Supabase schema | Sonnet builder A3 | 6 h | 28 Nov 08:30 |
| M4 | Integration: Codama client, server relayer (submit+attest in one tx), end-to-end on devnet with real keys | orchestrator + A3 | 3 h | 28 Nov 12:00 |
| — | **Leap checkpoint + core frozen as shippable** | orchestrator | | 28 Nov 15:20 |
| M5 | Mobile APK (expo-kit-anchor): MWA connect, camera claim, approvals with MWA signing, realtime alerts | Sonnet builder A4 | 6 h | 28 Nov 21:00 |
| M6 | Pollar: wallet at login for non-crypto members, payouts to Pollar address, balance/history; ramp per research | Sonnet builder | 3 h | 29 Nov 01:00 |
| M7 | Polish, demo data, real-user run, README, GIF, SUBMISSION.md, demo script | Haiku writers + orchestrator | 5 h | 29 Nov 07:30 (freeze) |
| M8 | Clean verify (browser + APK), hand-off | orchestrator + user | 2 h | 29 Nov 09:30 |

## Checkpoint 1 — 28 Nov 03:41 IST (T−31.8 h, ~92% of time left)
Done (all local, committed): program + 38 LiteSVM tests (9 invariants); agent pipeline (318 tests); web app + 4 extras + Pollar seam; local Supabase (auth/storage/realtime/RLS verified); local validator; Codama clients; seed + **e2e 15/15 on the real local chain**; mobile phase 1 (tsc/tests/export green); README/SUBMISSION/DEMO drafts.
In flight: APK (Windows MAX_PATH workarounds), emulator MWA test next.
Gaps vs judging: (1) not deployed — devnet program + live link are track requirements → needs founder go-ahead; (2) real Claude/Firecrawl/Pollar runs need keys; (3) mobile UI never rendered on a device.
Leaps considered: Solana Actions/blinks approvals (needs public URL → parked), direct vendor pay via Solana Pay (breaks invariant 1 without approvals → roadmap), sponsor-earmarked deposits (small, maybe polish).

## Checkpoint 2 — 28 Nov 2026 (IST morning)
Everything below is local. Nothing is deployed, by the founder's instruction.

Done since checkpoint 1:
- **Mobile polish.** The claim flow is phone-ready: photos upload through the API (the phone cannot reach Supabase's own signed upload URL), a failed submit shows a retry card and keeps the form, wallet errors show inline with Try again, the session persists across restarts (`expo-secure-store`), layout checked at 1080x2400 and 720x1600. `scripts/phone-setup.sh` sets `adb reverse`.
- **Device verification.** Two APKs built locally (arm64-v8a and x86_64, no cloud). The x86_64 APK ran on an Android 15 emulator with the Solana Mobile fake wallet: MWA authorize, sign-in, join by invite code, a 6.80 USDC claim auto-paid, and a phone-signed approval that completed a 2-of-2 and released a 120 USDC payout. The approve button is disabled on the member's own claim. Nine real screenshots are in `docs/screenshots/`.
- **Demo tooling.** `npm run demo:reset` (curated demo club), `npm run demo:phone` (phone wallet as approver and member), `npm run demo:approve` (laptop half of a 2-of-2).
- **End to end: 17 of 17** on the real local validator and local Supabase, through the real app API (was 15 of 15 at checkpoint 1). It now includes the on-chain failure state and the phone upload path.
- **Program tests re-run: 38 of 38 pass** (5 unit, 19 invariant, 14 lifecycle). `docker/run.sh` now accepts `KITTY_DOCKER_CPUS` and `KITTY_DOCKER_MEM`.
- **Upload security fix.** Signed receipt links worked for both read and write. They are now bound to one purpose, and API uploads are write-once (403 for the wrong purpose, 409 for different bytes, both in the end-to-end run).
- **Other results.** Agent package 318 tests pass. Mobile `tsc` clean, 19 tests pass. Web `tsc`, lint and build pass.
- **Docs.** README, SUBMISSION, DEMO_SCRIPT (a 2:00 local script), GUIDE status, PLAN, OBSTACLES and LEARNINGS brought up to date.

What remains:
- **Founder decisions:** deploy or stay local (devnet program ID, hosted web app and Supabase, public APK link); hub name; team; GitHub repo and visibility; confirmation of originality and the AI-assistance wording; Pollar (integrate or drop the track).
- **Keys and the live AI run:** add `ANTHROPIC_API_KEY` and `FIRECRAWL_API_KEY`, then run `cd agent && npm run smoke` on the fixtures and file a few claims through the app. Until then receipt reading is a labelled mock and Firecrawl is mock (FX uses a fixed fallback rate).
- **Web screenshots** (landing, dashboard, proof page). Headless Edge was blocked on this PC and the emulator's Chrome needs its terms accepted, so none were captured automatically.
- **Demo video and GIF.** The 2:00 local script is ready. Not recorded.
- **Hardware checks:** a physical phone, the arm64 APK on real hardware, a real wallet app, and the Seeker badge on a Seeker wallet.
- **Real users:** treasurer interview evidence and any real-user run.

Gaps vs judging, updated: (1) not deployed, so the devnet program ID and live link are missing and need the founder's go-ahead; (2) the AI paths have only run in mock mode; (3) mobile is verified on an emulator, not on a phone.

## Checkpoint 3 — 28 Nov 2026 (IST afternoon)

User asked to finish the remaining add-ons; keys come later. Built by four parallel agents, reviewed and committed by the orchestrator:

- **Approval blinks (Solana Actions).** Approve or reject from any wallet; the server returns an unsigned tx with exactly one Kitty instruction and verifies the confirmed tx before recording it. `actions:local` 12 of 12.
- **Sponsor-earmarked deposits.** Deposit memo on chain, server-side verification, pro-rata attribution rule (20 unit tests), proof-page Sponsors section, printable sponsor report, CSV columns, migration 0003. `sponsors:local` 12 of 12. Demo club now funded by two fictional sponsors.
- **Mobile.** Offline-safe claim queue (never double-sends), notification and `kitty://approve` deep links, full wallet address copy, camera path checked on the emulator, Back no longer stalls on the connect screen. 73 tests.
- **Scripts.** `setup-android.sh` (idempotent toolchain installer, `--check`), `dev-up.sh` / `dev-down.sh`, `check-all.sh`.
- **Docs.** Pollar corrected to "built, waiting for a key" (it was wired all along).
- Remaining: keys and live AI runs, founder decisions (deploy, hub, team, repo), web screenshots, demo video, a physical phone.

## Now
- 28 Nov 02:20 — user-approved extras (CONTRACT §7): AI-forged receipt shield (C2PA+EXIF), Ask-the-Treasury agent, cost per attendee (Firecrawl event page), agent trust score + burn-down. All four are built and shown in the web app.
- 28 Nov 01:55 — user directive: local only, no deployment (see DECISIONS). Still in force.
- Program, agent pipeline, web app and mobile app are built and run together locally. Builders ran in parallel in separate dirs with no commits; the orchestrator commits.
- Waiting on user: keys, hub, team, GitHub, deploy go-ahead, real-user contact.

## Load discipline (user asked)
Docker builds capped at `--cpus=10 --memory=12g`. At most one Rust build and two `npm install`s at a time. Check RAM/CPU at each checkpoint.
