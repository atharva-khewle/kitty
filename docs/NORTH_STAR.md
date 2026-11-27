# NORTH STAR (immutable except user-confirmed facts)

## Deadline
- **T = 29 Nov 2026, 11:30 IST = 06:00 UTC** (from the brief; user to confirm against the dashboard countdown).
- Clock at kickoff: 28 Nov 2026 01:06 IST (27 Nov 19:36 UTC) → **~34.4 h** to T.

| Gate | IST | What is allowed |
|---|---|---|
| Core window (T−100%→T−60%) | until 28 Nov ~15:20 | Program, agent pipeline, web flow. Leaps allowed. |
| Mobile + Pollar (T−60%→T−30%) | until 29 Nov ~01:10 | APK, Pollar. Only high-score leaps < 1.5 h. |
| Polish (T−30%→T−4h) | until 29 Nov 07:30 | Demo data, real-user run, README. |
| **Feature freeze (T−4h)** | 29 Nov 07:30 | Bug fixes, deploy, README, demo script, SUBMISSION.md only. |
| Verified deploy (T−2h) | 29 Nov 09:30 | Clean browser + clean APK install verified; hand over script + fields. |
| User submits (T−1h) | 29 Nov 10:30 | Form submitted. |

## The five things that matter most
1. (blank in brief)
2. **A working, deployed, demoable core beats an ambitious broken product.** Judges do code inspection and live demo verification.
3. **Real-world value is scored**: eligibility compliance, product clarity, real-world impact, demo quality, deployment, repo quality, Solana/SDK depth; plus founder-market fit in stage 2.
4. **Think bigger while you build** — ambition with a parachute; the core stays shippable at all times.
5. **Be honest everywhere.** No claimed integration that is not in the code. Anything simulated is labelled simulated in UI and README.

## Hard rules
- Must be a unique Solana program in Rust, deployed at least to devnet; addresses in README.
- Open source mandatory (MIT). Public repo at submission (user flips visibility).
- One demo video, **≤ 2:00** (Pollar cap), real product, not slides.
- README states what was built before vs during the hackathon (all of it was built during: repo started 28 Nov 2026 01:06 IST).
- Devnet only. No mainnet funds. No messages/posts/form submission without the user.

## Tracks targeted
Best Overall · DeFi · Agentic · Firecrawl · Pollar · Solana Mobile (Seeker) · Supabase · Local build-station (hub: TBD by user).

## Definition of done
- [ ] Anchor program deployed to devnet; program ID in README.
- [ ] Program tests passing, incl. security invariants (agent can only attest; auto-pay needs agent approval + ≤ limit + budget; bitmap-deduped approvals; paused club cannot pay; checked math; payout destination fixed at submission; duplicate receipt fails on-chain).
- [ ] Web app deployed; public live link.
- [ ] End-to-end receipt flow: submit → agent extraction → on-chain attestation → auto-pay or approval → payout.
- [ ] Firecrawl in the real extraction path.
- [ ] Supabase for real: auth, Storage, Postgres, Realtime.
- [ ] Android APK (from `expo-kit-anchor`) that installs, connects and signs via MWA, with camera capture and approval signing.
- [ ] Pollar integrated (live parts live, simulated parts labelled), README Pollar section.
- [ ] Public repo: MIT, README, setup, architecture diagram, track-by-track, before/during note.
- [ ] Demo script ≤ 2:00 + shot list.
- [ ] `SUBMISSION.md` with every form field.

## Cut order (last cut first)
1. Core (program, web, agent w/ Firecrawl, Supabase) — never cut.
2. Seeker APK.
3. Pollar.
4. Polish and leaps.
