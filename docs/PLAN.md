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

## Now
- 28 Nov 02:20 — user-approved extras (CONTRACT §7): AI-forged receipt shield (C2PA+EXIF), Ask-the-Treasury agent, cost per attendee (Firecrawl event page), agent trust score + burn-down. Agent-package parts → A2 now; web UI parts → A3 after its core pages pass `npm run build`.
- 28 Nov 01:55 — user directive: local only, no deployment (see DECISIONS).
- A1 program, A2 agent pipeline, A3 web, A4 mobile scaffold run in parallel (separate dirs, no commits by builders; orchestrator commits).
- Waiting on user: keys, hub, cutoff, GitHub, real-user contact.

## Load discipline (user asked)
Docker builds capped at `--cpus=10 --memory=12g`. At most one Rust build and two `npm install`s at a time. Check RAM/CPU at each checkpoint.
