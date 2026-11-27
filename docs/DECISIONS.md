# DECISIONS

Format: date IST — decision — why — rejected alternatives.

- 28 Nov 01:40 — Build Anchor in Docker with `quay.io/ottersec/anchor:v1.2.2` — Windows host, no WSL distro; official image is fastest — rejected: workers.dev install script (builds 1.1.2 from source, hides failures), Solana Playground (no automation).
- 28 Nov 01:45 — Global `ReceiptSeen` PDA seeded by an HMAC fingerprint of canonical receipt fields (not per-club file hash) — catches re-photographed receipts and cross-club double-dipping without leaking spend details — rejected: unsalted per-club file hash (misses re-photos; brute-forceable).
- 28 Nov 01:45 — `Member` PDA with admin-fixed `payout`; agent may relay `submit_claim` (gasless members) — a stolen agent key can only pay real members to admin-set addresses within caps — rejected: member-signed submit only (members need SOL; Pollar users may not sign arbitrary txs).
- 28 Nov 01:45 — Photos → Claude vision; URLs → Firecrawl `scrape` JSON; PDFs → Firecrawl `parse`/scrape; Alexandria for FX + sanctions — Firecrawl does not document image OCR (research 02) — rejected: Firecrawl for photos.
- 28 Nov 01:45 — Decision by deterministic code; LLM only extracts — prompt-injection resistance (research 08).
- 28 Nov 01:45 — Agent runs in Next.js Node route handlers on Vercel (maxDuration 300), Supabase hosted (no local) — research 05 — rejected: Supabase Edge Functions (2 s CPU, Deno friction).
- 28 Nov 01:55 — **User directive: keep everything local inside the repo folder; no deployment** (no devnet deploy, no Vercel). Program runs on LiteSVM tests + a local validator in Docker; web defaults to localnet RPC; caches bind-mounted under `.cache/`. Note: hackathon qualification needs a devnet program ID + live link — revisit only when the user explicitly says to deploy.
