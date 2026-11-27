# LEARNINGS

- Firecrawl does not document JSON-from-image; use Claude vision for photos (research 02).
- Claude structured outputs GA: `output_config.format` json_schema; zod helper; no min/max in schema → enforce in code. HEIC unsupported → convert.
- Supabase `signInWithWeb3` needs a `statement`; redirect URL trailing slash; rate limit 30/5 min per IP — raise before demo.
- Vercel body limit 4.5 MB → upload receipts direct to Supabase Storage via signed upload URL.
- Seeker SGT package is `@solana-mobile/skr-genesis-token`.
- AppZen: AI-generated receipts ~14% of fraudulent docs (Sept 2025) — a share of fraud, not of all receipts.
- Do not cite ACFE or x402 volume numbers without a primary source.
- Docker Hub `solanafoundation/anchor` stops at v1.0.2; 1.2.2 lives at `quay.io/ottersec/anchor`.
- (synth 28 Nov ~02:30) `quay.io/ottersec/anchor:latest` = v2.0.0-rc.4 (14 Nov); pin `v1.2.2` (tag exists, 28 Oct). Never pull `latest`.
- (synth) Claude API: `temperature`/`top_p`/`top_k` give HTTP 400 on every model since 2026-10-21; Sonnet 5.5 rejects `thinking:{type:"disabled"}`, forced `tool_choice`, and prefill; effort defaults to `high` on Sonnet 5.5 (set `low`/`medium` for extraction); citations + `output_config.format` = 400; handle `stop_reason: refusal`.
- (synth) Vercel Hobby `maxDuration` default and max = 300 s with fluid compute (primary page, updated 2026-08-24). Research 02's "Hobby 10 s" is stale.
- (synth) Firecrawl: `/extract` removal is Thu 10 Dec 2026 15:00 UTC (primary page). Parse docs still list no image types; OCR only for scanned PDFs. `firecrawl` and `@mendable/firecrawl-js` are both 4.56.0.
- (synth) Pollar: CCTP USDC moves are Live-only; `fetchTxHistory` shows only Pollar-submitted txs (our program payouts will not appear); `@pollar/core` and `@pollar/react` latest on npm = 0.12.0 (no `language` prop). Pollar chain-support mentions a "Circle USDC faucet" for devnet.
- (synth) Supabase `signInWithWeb3` is browser-wallet only and Expo/RN is undocumented; no table links `auth.uid()` to a wallet in the contract yet. Needs a `profiles` link and a wallet-challenge token route for mobile (see GUIDE CC3).
- (synth) Privacy: HMAC fingerprint protects the chain, but contract RLS lets `anon` read `claims.extracted/verdict/note`. Add `clubs.public_detail` and a redacted view before any real-user receipts (GUIDE CC4).
- (synth) Dev3pack FAQ answers (open source, build-before, AI code) are not retrievable by fetch; read in a browser or ask on the Telegram link on the FAQ page. SAS program ID `22zo...` is NOT confirmed by search; do not hardcode.
- (synth) No git repo exists yet at `b1/`; first commit must be `.gitignore` (keypairs, `.env*`, `target/`).
