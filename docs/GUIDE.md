# KITTY - FOUNDER'S GUIDE (end to end)

Written 28 Nov 2026 ~02:00 IST by the research synthesizer. Time left at writing: ~33.5 h to T (29 Nov 11:30 IST).
Sources: `NORTH_STAR.md`, `PLAN.md`, `CONTRACT.md`, `DECISIONS.md`, research `01`-`08`. Cites like (02) mean `docs/research/02-*.md`.
Tags: **[V]** = I re-checked it myself today (8 targeted web calls + npm). **[R]** = from a research file, not re-checked. **[K]** = general knowledge or my inference, unverified. Anything unverified says so.

> **Status note, 28 Nov 2026 (morning IST).** This guide was written before the build. The plan below assumed devnet, a Vercel deploy, hosted Supabase and an EAS cloud build. **The founder's instruction to keep everything local (`docs/DECISIONS.md`, 28 Nov 01:55) overrides those steps, so none of that was done.** What exists now: the program and its 38 tests (all pass), the agent package (318 tests pass), the web app, a mobile app with locally built APKs, a local Supabase, and an end-to-end test that passes 17 of 17 on a real local validator. Sections 5 and 12 carry the status. The rest of the guide is left as written, so read its devnet, Vercel, hosted-Supabase and EAS steps as "not done, pending founder go-ahead". Current facts: `README.md`, `docs/PLAN.md` (Checkpoint 2) and `docs/SUBMISSION.md`.
>
> How the section 0 findings landed: CC1 and CC2 applied (no sampling parameters; Docker image pinned to `v1.2.2`). CC3 and CC4 applied (wallet-linked profiles, a public view with no private columns). CC5: the program runs on a local **test mint** from `seed:local`, not Circle's devnet USDC. CC7 implemented (the Alexandria step runs on every claim when a Firecrawl key is set; mock until then). CC8: Codama clients for web and mobile. CC9: replaced by a local APK build, emulator-verified. CC10: FCM not implemented, alerts are local notifications. CC11: done, as invariant 9 (`SelfApproval`, error 6016). CC6 is moot while Pollar is not integrated.

---

## 0. Read this first: 11 findings that should change the plan or contract

| # | Finding | Why it matters | Proposed change | Owner |
|---|---|---|---|---|
| CC1 | Claude 2026 API: `temperature`, `top_p`, `top_k` return **HTTP 400 on every model** since 2026-10-21; non-default values already 400 on Sonnet 5.5/Haiku 5.5. `thinking:{type:"disabled"}` is 400 on Sonnet 5.5. Forced `tool_choice` is 400. Prefill is 400. Sonnet 5.5 effort defaults to `high` (slow). [V: bundled claude-api skill; not in 02] | A builder who writes `temperature: 0` for "determinism" breaks every call. | A2: never send sampling params. Set `output_config:{effort:"low"}` or `"medium"` for extraction. Use `output_config.format` for JSON. Check `stop_reason` for `refusal` and `max_tokens`. A refusal becomes `decision=flag`, reason `EXTRACTION_REFUSED`. | A2 |
| CC2 | `quay.io/ottersec/anchor:latest` is **v2.0.0-rc.4** (14 Nov 2026). `v1.2.2` exists (28 Oct 2026). [V quay API] 01 said "no v2 or rc" (it only read GitHub releases). | An unpinned pull gives an Anchor 2 release candidate. | Pin `v1.2.2` everywhere. `anchor-lang = "=1.2.2"`. Commit `Cargo.lock`. | A1 |
| CC3 | **Auth gap.** Supabase `signInWithWeb3` is browser-wallet only; Expo/RN is undocumented (05). Pollar users have no Supabase session. Contract §4 RLS assumes `auth.uid()` for everyone. Nothing links `auth.uid()` to a wallet. | Mobile and non-crypto members cannot sign in as specified. | Add `profiles(user_id uuid pk -> auth.users, wallet text unique)`. Add `getCaller()` in server routes. It accepts a Supabase session (web) or a short-lived token from our own wallet challenge route (mobile MWA `signMessages`). Pollar users: Supabase Google OAuth (or email OTP with custom SMTP), then Pollar login gives the payout address, saved as pending until the admin approves. See §7. | orchestrator -> A3 |
| CC4 | **Privacy contradiction inside our own design.** The fingerprint is HMAC-keyed so the chain cannot leak spend details. But contract §4 lets `anon` select all of `claims`. That row holds `extracted` (vendor, items, invoice no., GSTIN), `note`, `verdict`. | Real receipts in a public table. This matters for the real-user run. | Add `clubs.public_detail boolean default true`. Synthetic/demo clubs stay fully public. Clubs with `false` expose only a redacted view (amount, category, status, vendor name, verdict_hash, tx sigs) to `anon`. Full `extracted`/`verdict` go to members only. Proof-page hash verify needs the full verdict, so it runs only where the full verdict is readable. | A3 |
| CC5 | Use **Circle devnet USDC** as the default mint, not our own. Pollar's own chain-support page mentions a "Circle USDC faucet" for devnet [V]. Mint `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` is from general knowledge [K]: verify on an explorer that it is a 6-decimal mint. | Honest "USDC payouts"; Pollar balance UI likely recognises it; sponsors can self-fund from the faucet. Faucet limits are unverified [K]. | `scripts/` default to Circle mint. Fallback: our own 6-decimal test mint, labelled "test USDC". Contract is mint-agnostic. In `init_club`, accept only a classic SPL Token mint (owner = token program) for the hackathon. This avoids Token-2022 extension hazards (fee, hook) [K, my analysis]. | A1 + scripts |
| CC6 | Pollar `fetchTxHistory` shows **only transactions submitted through Pollar** (04 gotcha 11). Our payouts come from our program. | M6's "balance/history" would show empty history. | Balance: Pollar `getWalletBalance`. History: our own `events` table plus RPC. Do not promise Pollar history. | M6 builder |
| CC7 | Firecrawl is in the extraction path only for URL and PDF receipts. Photos go to Claude. A judge testing with a photo sees no Firecrawl. | Firecrawl track risk. | Run the Alexandria step (sanctions/vendor check, FX when non-USD) on **every** claim. Then every claim touches Firecrawl for real. If Alexandria fails: check = `skip`, reason `warn`, FX falls back to `fixed-fallback`, UI says so. Capability names must come from `findTools` at runtime (02). | A2 |
| CC8 | Codama client is needed in `web/` **and** `mobile/` (Metro won't import outside its root without monorepo config) (01, 03). Contract §5 generates for web only. | Stale or duplicated clients cause "Invalid instruction data" (03 gotcha 7). | One script `scripts/gen-client.*` writes to both `web/src/generated/kitty/` and `mobile/src/generated/kitty/`. Run it after every program change. | A1/A4 |
| CC9 | Mobile risk is **device and build queue**, not code. No physical Android device is confirmed (03). EAS queue time unknown. Emulator on Windows unverified. | M5 ends 21:00 with 4 h slack, but a failed first build discovered at 20:00 is fatal. | Pull a **smoke EAS build of the bare template** forward to ~10:00 IST 28 Nov. Install on a real phone. Confirm MWA connect. Founder: confirm today which Android phone you have and which wallet is on it. | orchestrator + A4 |
| CC10 | Push (FCM) costs 20-30 min of Firebase/credentials setup [R 03, estimate]. | M5 "realtime alerts". | Cut FCM unless M5 finishes early. Alerts = Supabase Realtime while the app is open plus a local notification. Label it "alerts while app is open" in README. | A4 |
| CC11 | Optional control: nothing stops an approver approving **their own** claim (contract §1 `approve_claim`). With threshold 1 that is self-payment. | Separation of duties is the classic expense control (08 fraud framing). A judge reading the program may ask. | Option A: add invariant 9, `approver != claim.member`. Option B: keep, and document "treasurer may self-approve only if threshold >= 2". Orchestrator decides. Costs one `require!` plus one test. | A1 |

Not changed (checked and fine): agent runs on Vercel Node routes with `maxDuration = 300` (Hobby ceiling confirmed [V], see §12 row 4). `/extract` is not used. Photos go to Claude vision. Decision by deterministic code.

---

## 1. Objective and deliverable

**The assignment in three lines**
1. Ship a real Solana app in about 34 hours: a club treasury where members file receipts, an AI agent checks them, and a Solana program (not the AI) enforces limits and pays out in USDC.
2. It must be live on devnet, open source, have an Android APK and a demo video of 2:00 or less.
3. It is judged on working product, Solana depth, and honesty. A working core beats an ambitious broken product (NORTH_STAR #2).

**Core goal.** One flow that works every time: submit receipt -> agent extracts and checks -> on-chain attestation -> auto-pay if small and clean, else human approval -> USDC payout -> public proof-of-spend page.

| Deliverable | Format / rule | Source |
|---|---|---|
| Anchor program `kitty` | Rust, unique, deployed to **devnet**, program ID and explorer links in README | NORTH_STAR |
| Live web link | Next.js on Vercel, public URL | NORTH_STAR |
| Android APK | From `expo-kit-anchor`; installs, connects, signs via MWA; camera capture; approvals signing | NORTH_STAR |
| Public repo | MIT licence, README (setup, architecture diagram, track-by-track, before/during note). User flips visibility at submission | NORTH_STAR |
| Demo video | One video, **<= 2:00** (Pollar cap), real product, not slides | NORTH_STAR |
| `SUBMISSION.md` | Every form field, ready to paste | NORTH_STAR |
| Pollar README section | Live parts live, simulated parts labelled | NORTH_STAR |

**Submission form fields: not published anywhere we could read** (07: the FAQ page shows questions without answers; re-checked today, answers still not retrievable by fetch [V]). Likely fields [K]: project name, one-liner, description, tracks, repo URL, live URL, video URL, program ID, APK link, team, hub. Put all of them in `SUBMISSION.md`. Founder: read the live form before 09:30 on 29 Nov.

**Size expectations** (my estimates [K], to keep scope honest):
- Program: 11 instructions, 6 account types, 8 invariant tests. About 1.5-2.5k lines of Rust including tests.
- Agent package: 7 pipeline steps, mocks plus real providers. About 1.5k lines of TypeScript.
- Web: 5-6 screens (create club, file claim, live pipeline view, approvals, public proof page, policy). Mobile: 3-4 screens (connect, camera claim, approvals, alerts).
- Supabase: 4 tables, 1 private bucket, Realtime on `claims` and `events`.
- README: 1-2 screens of text, one diagram, one track table. Video: 2:00.

---

## 2. Background and context

**The hackathon.** Dev3pack Global Hackathon, 27-29 Nov 2026, hybrid (online or local build station). Site: https://hack.dev3pack.xyz/ . It calls itself the largest Solana university hackathon. Previous edition on the site: 4,000+ applications, 380+ projects, 89 countries, 40+ build stations (07). Sponsors on the site: Solana, Solana Mobile, Firecrawl, ElevenLabs, Supabase (07). We do not target an ElevenLabs track.

**Prizes on the site** (07): $10,000+ Best App Overall on Solana; Best Mobile App built on Solana Mobile; $500 local tracks in selected countries; $2,500+ perks per student; one accelerator spot.

**Not public anywhere we could find** (07, re-checked [V]): judging criteria, judge names, the "Project Feedback Session" format, submission rules, the AI-code policy, and the two-stage judging described in the brief. Treat the brief as the authority and confirm with organizers. The FAQ lists questions "Does my project have to be open source?" and "Can I start building before the hackathon?" with answers hidden [V]. Fastest answers: the Telegram group linked on the FAQ page.

**Open conflicts** (low impact): organizer is Dev3pack (site) vs Solana Foundation (Coinpedia). Coinpedia shows UTC-12:00, which looks wrong. Our T = 29 Nov 11:30 IST comes from the brief. Founder: confirm it against the dashboard countdown today.

**Tracks we target and the rule we are building to** (rule text is from NORTH_STAR/07, not from the original brief; confirm on the site's Tracks and Prizes section):

| Track | Qualification rule as we understand it |
|---|---|
| Best Overall | Strongest overall app on Solana. Judged on all signals in §6 |
| DeFi | USDC vault, budgets, caps, payouts on-chain |
| Agentic | Agent with bounded authority; on-chain record of model outputs (verdict hash) |
| Firecrawl | Firecrawl in the **real** extraction path |
| Pollar | Pollar integrated; live parts live; simulated parts labelled; README section; video <= 2:00 |
| Solana Mobile (Seeker) | Android APK built with Solana Mobile stack; MWA connect and sign |
| Supabase | Auth, Storage, Postgres and Realtime used for real |
| Local build-station | Built at/for a hub. **Hub name still TBD from founder** |

**Target users and pain.** Student club treasurers, hackathon build-station organizers, small DAOs; sponsors and grant managers read the proof. Evidence is institutional only: Kellogg club page says payouts usually take 3-4 weeks after receipts; Carleton says 1-2 weeks, sometimes longer (06, paraphrased from search summaries). We found **no** Reddit or X threads (06). Do not present "weeks late" as user testimony. Get your own quotes (see OUTREACH.md).

**Market.** Gap = the **combination** of AI receipt checks + on-chain policy enforcement + public proof of spend. We did not find it in our searches (06). Say "we did not find", never "nobody does this". Closest comparator: Open Collective (public expense pages with receipts; free tier; fiat-first as far as checked; crypto payouts unverified). Cautionary: Utopia Labs team acquired by Coinbase (Nov 2024); Tally wound down citing no viable DAO tooling market (Mar 2026). Payments is a crowded winners category (06): differentiate on spending controls and sponsor reporting.

**Constraints.** Windows, no WSL distro, Docker Desktop only. Devnet only. No messages, posts or form submission without the founder. 1 founder + builder agents. Docker capped `--cpus=10 --memory=12g`; one Rust build and two `npm install`s at a time (PLAN).

---

## 3. Required knowledge and basics

| Concept | One line |
|---|---|
| PDA | Address derived from seeds + program ID; no private key; only the program can sign for it. Our Club, Budget, Member, Claim, ReceiptSeen, vault are PDAs |
| Seed limit | Each PDA seed <= 32 bytes. Our fingerprint (32 bytes) fits `["receipt", fingerprint]` |
| ATA | Associated token account: a wallet's USDC account at a fixed derived address |
| Token vault with PDA authority | USDC token account whose owner is the Club PDA. Only the program can move it, signing with seeds `[b"club", club_id_le, bump]` |
| `transfer_checked` | SPL transfer that also checks mint and decimals. Use it, never plain `transfer` |
| `token_interface` | Anchor module that works with both Token and Token-2022 programs. We restrict to classic Token in `init_club` (CC5) |
| `CpiContext` in Anchor 1.x | `CpiContext::new(program_id: Pubkey, accounts)`. No `program` field. Use `token_program.key()` (01) |
| `InitSpace` | Derive that computes account size; Strings/Vecs need `#[max_len]` |
| `init_if_needed` | Creates an account only if missing. Needs a Cargo feature; name in 1.x unverified (01), confirm with `cargo check` |
| Anchor IDL + Codama | IDL = JSON description of the program. Codama turns it into a typed TS client for `@solana/kit` |
| LiteSVM | In-process Solana runtime for fast tests. Rust crate plus npm `litesvm` 1.6.2 [V npm] |
| Surfpool | Default validator for `anchor test` in 1.x. We avoid it; run LiteSVM with `cargo test` (01) |
| MWA | Mobile Wallet Adapter: the Android protocol where an app asks a wallet app to sign. Needs a dev build or APK, not Expo Go (03) |
| SIWS / `signInWithWeb3` | Sign a message with a wallet to log in. Supabase supports it for browser wallets; needs a `statement` (05) |
| Supabase RLS | Row-level security: SQL policies decide who can read or write rows. On for every table |
| Realtime `postgres_changes` | Push of row changes to subscribers; table must be in `supabase_realtime`; DELETE events bypass RLS (05) |
| Signed upload URL | Server hands the browser a 2-hour URL to upload straight to Storage; bytes never pass our 4.5 MB route limit (05) |
| Structured outputs | Claude returns JSON matching a schema: `output_config.format`. GA, no beta header (02) |
| Firecrawl `scrape` JSON | Fetches a URL and extracts fields to a schema. 5 credits per page with JSON (02) |
| Firecrawl `parse` | Uploads a file (PDF, Office, ...) and returns markdown. Images are not documented [V] |
| Alexandria | Firecrawl's catalogue of data tools (XE and ECB FX, OFAC and OpenSanctions). `findTools` is free (02) |
| Pollar | Auth plus custodial wallet service. Test mode = devnet. Needs GAS wallet and allowed origins (04) |
| HMAC fingerprint | Keyed hash of canonical receipt fields. Server-held key stops anyone guessing "club X paid vendor Y" (08) |
| dHash | 64-bit perceptual hash of an image; Hamming distance finds re-photos (08) |
| Prompt injection | Text in a receipt that tries to instruct the model. We treat all receipt text as data (08) |
| SSRF | Making our server fetch internal URLs. Firecrawl fetches for us; we still pre-validate URLs (08) |
| EAS build | Expo's cloud build. `buildType: "apk"` gives an installable APK (03) |
| HEIC | iPhone photo format. Claude rejects it (02); convert or restrict inputs |

---

## 4. Scope, constraints and the tools that simplify things

**Latest tools and what they buy us**

| Tool | What it simplifies | Source |
|---|---|---|
| `quay.io/ottersec/anchor:v1.2.2` image | Whole Rust/Solana/Anchor toolchain on Windows without WSL. **Pin the tag** (CC2) | 01 [V tag exists] |
| Anchor 1.2.2 (`@anchor-lang/core` 1.2.2 on npm [V]) | Current stable. The solana-foundation and otter-sec release lists show the same dates, so they look like one repo under two names [K inference] | 01, [V] |
| `solana-foundation/templates/kit/nextjs-anchor` | Next.js + Anchor + Codama scaffold (optional for web) | 01 |
| LiteSVM | Invariant tests in seconds, no validator | 01 |
| `npx solana-mobile@latest create --template expo-kit-anchor` | Mobile app with MWA hook, Codama, Kit. Run `--list-templates` first | 03 |
| EAS cloud build | APK without Android SDK on Windows | 03 |
| Claude Sonnet 5.5 (`claude-sonnet-5-5`, $2/$10 per MTok) with structured outputs | Vision extraction to validated JSON. A receipt costs fractions of a cent | 02, [V skill] |
| `firecrawl@4.56.0` [V npm] (same version as `@mendable/firecrawl-js`) | URL and PDF receipts, Alexandria FX and sanctions | 02 |
| `@supabase/supabase-js` 2.119.2, `@supabase/ssr` 0.12.7 [V npm for js] | Auth, Storage, Realtime, Postgres in one hosted project; no local Docker | 05 |
| `@pollar/react` + `@pollar/core` 0.12.0 [V npm] | Login-created wallet for non-crypto members | 04 |
| Vercel Node route with `maxDuration = 300` | Hobby ceiling; fits the agent chain [V] | 05 |
| `@solana/kit` | Template-pinned (npm latest is 8.6.0 [V]). **Do not bump** past what templates pin | 01, 03 |

**Models.** Default `claude-sonnet-5-5` for extraction and policy compile (cheap, vision, fits Vercel's time budget with effort `low`/`medium`). Keep the ID in env `CLAUDE_MODEL`. `claude-opus-5-5` ($4/$20) is an optional retry on low-confidence extraction. IDs have no date suffix.

**Deliberately not built** (say so in README "Roadmap"):
- Mainnet, real funds, KYC, fiat on/off-ramps. Pollar ramps reach Solana only through a Circle CCTP bridge leg that is Live-only [V]; shown as simulated or roadmap.
- SAS (Solana Attestation Service) mirror. Our PDA is the enforcement record; SAS cannot enforce budgets (07). Parked (IDEAS).
- ElevenLabs voice treasurer (rejected in IDEAS). iOS app. Token-2022 mints. Disputes and chargebacks. Accounting export beyond a grant CSV.
- A custom OCR model; ZK privacy; GST portal active-status checks (format and checksum only).
- Real FCM push unless M5 finishes early (CC10).
- Claims that Kitty "detects AI-generated receipts". We do arithmetic, duplicates, limits and signals (08).

---

## 5. Timeline (IST) from now to the deadline

Gates are from NORTH_STAR; milestones from PLAN. Slack = time before the next hard gate.

**Where we are against this timeline (28 Nov 2026, morning IST).** The table after this one is the plan as written at 02:00. It is kept for reference and has not been re-timed.

| Item in the plan | Status |
|---|---|
| Keys sprint (Anthropic, Firecrawl, Supabase project, Vercel, GitHub, Expo, Pollar) | **Not done.** No Anthropic or Firecrawl key has been added, so receipt reading and Firecrawl are mock. Supabase is the local stack. There is no GitHub remote and no Vercel project. Expo/EAS is not used |
| M1 program, tests, G1 and C2 gates | **Done locally.** Anchor 1.2.2 in Docker, 38 of 38 tests pass (re-run 28 Nov). Devnet deploy **not done** (founder: keep local) |
| M2 agent package | **Done.** 318 tests pass. Live Claude and Firecrawl calls **not run** (no keys) |
| M3 web app, C3 | **Done.** `tsc`, lint and `npm run build` pass |
| M4 integration, C4 (end-to-end) | **Done on a local validator and local Supabase: 17 of 17 checks pass.** Not run on devnet |
| EAS smoke build (CC9), M5 release APK, C8 | **Replaced by a local APK build** (`scripts/build-apk.sh`). The x86_64 APK ran on an Android 15 emulator with the Solana Mobile fake wallet, including an MWA-signed approval that paid out. The arm64 APK is built but not run on real hardware. No physical phone has been used. Seeker badge not verified |
| C5 prod URL on Vercel, C6 clean-browser run on a live link | **Not done** (founder: keep local) |
| Real-user run, Project Feedback Session notes | **Not done** |
| M6 Pollar | **Built behind a key.** Login, address, device-key sign-in and payout-address join are wired; a live login needs a Pollar test-mode key |
| M7 polish: demo data, README, SUBMISSION, demo script | **Mostly done:** curated demo club (`demo:reset`), README, SUBMISSION and a 2:00 local demo script are updated. Demo GIF, video and web screenshots **not made** |
| Safety video, final video, form, repo public | **Not done.** Founder items |


| When (IST) | What | Founder action | Slack / risk |
|---|---|---|---|
| Sat 28 Nov 02:00-02:30 | M0 close. Rule on CC1-CC11 | Read §0; answer which phone, hub, wallet | - |
| 02:30-03:15 | **Keys sprint** (founder only): Anthropic, Firecrawl, Supabase project, Vercel login, GitHub repo (private), Expo `eas login`, Pollar test key | Create accounts and keys. Cap 45 min | Missing key = builders use labelled mocks; nothing blocks |
| 02:30-06:30 | M1 program (A1), M2 agent (A2); M3 web (A3, to 08:30) in parallel | Suggested sleep 03:30-08:00 | Unknown: first Docker pull/build time, litesvm MSRV (§9) |
| 04:00 | **G1 toolchain gate**: `anchor --version` = 1.2.2, skeleton builds, IDL emitted | - | If red at 04:00 use the ladder in §8 |
| 06:30 | **C2**: program tests green; agent unit tests green | - | 2 h to M4 start cushions M1 |
| 08:00-09:30 | - | Wake. Send outreach (OUTREACH.md) in the morning window | Replies are slow; the real-user run needs a yes by ~14:00 |
| 08:30 | **C3**: web flows against mocks or local | - | - |
| ~10:00 | **EAS smoke build** of bare template (CC9); install on phone; MWA connect | Phone in hand, wallet installed | Finds the queue time early |
| 08:30-12:00 | M4 integration: Codama, relayer, devnet e2e with real keys | Unblock keys | - |
| 12:00 | **C4**: e2e passes (see §8) | - | **3 h 20 min slack** to C5 |
| 12:00-15:20 | Hardening, injection tests, Vercel prod deploy, 15-20 receipt eval | - | Slack absorbs one bad integration bug |
| 15:20 | **Leap checkpoint, core frozen shippable.** Tag `core-v1` | - | Anything not green is cut from the demo |
| 15:20-17:30 | Proof page polish, seed demo club, README skeleton | Rehearse the 60-second script | - |
| 16:00-22:00 | **Real-user run window** (web, core only) | Run it with any yes you got; get written OK to show data | Real users are awake now; at night they are not |
| 17:30 | **C6**: public URL works from a clean browser | - | - |
| 18:30-20:30 | **Project Feedback Session** | Present 60 s; ask 3 questions; take notes | Fallback if Vercel is down: localhost + explorer |
| 20:30-21:00 | Turn feedback into a fix list | - | - |
| 21:00 | M5: **release APK** (not dev build) installs, connects, approves one claim | - | 4 h slack to 01:10 |
| ~22:00 | **Safety video**: rough <= 2:00 take of the core flow, unlisted upload | Record it | Insurance if the morning goes wrong |
| 21:00-01:00 | M6 Pollar: login -> address -> payout -> balance | Fund GAS wallet; add origins | Cut to labelled simulation if red at 01:10 |
| 01:10 | **Mobile + Pollar window closes** (NORTH_STAR) | - | Unfinished = cut or labelled |
| 01:10-07:30 | Polish: demo data, README, GIF, SUBMISSION.md, eval | Suggested sleep 02:00-06:00 | Haiku writers work while you sleep |
| Sun 29 Nov 07:30 | **FEATURE FREEZE** (T-4 h) | - | Bug fixes, deploy, docs only |
| 07:30-08:45 | Record the final video (budget: 2 full takes) | Record | - |
| 08:45-09:30 | Edit, upload, **clean verification** (fresh browser, fresh APK install) | Verify on the phone | - |
| 09:30 | **Verified deploy** (T-2 h). Hand over script and fields | - | - |
| 09:30-10:30 | Fill the form from `SUBMISSION.md`; flip repo to public | Do it | - |
| 10:30 | **User submits** (T-1 h) | Submit | - |
| 10:30-11:30 | **Buffer 60 min**: form errors, link fixes. No features | - | Only real end-of-run buffer |
| 11:30 | DEADLINE | - | - |

Realism notes. Mobile on Windows with an unknown device is the biggest schedule risk. The founder asleep for the whole core build is fine only if keys are in at 03:15. A founder awake for 34 h is a submission risk.

---

## 6. Success criteria and evaluation rubric

Dev3pack publishes no rubric (07). Judging signals below come from the brief (as listed in NORTH_STAR #3) plus proxies: Colosseum 2024/2025 guidance and Superteam Canada's judging factors (07).

| Signal | What we ship that satisfies it | How to verify |
|---|---|---|
| Eligibility compliance | Unique Rust program on devnet; MIT licence; public repo; video <= 2:00; before/during note; devnet only; honest AI-assistance note in README (AI-code policy unconfirmed) | Checklist in §10. `git log` first commit >= 28 Nov 01:06 IST. `LICENSE` present |
| Product clarity | One-line promise, who it is for, 3-line problem, 30-second demo | Stranger test: a non-technical person reads README top and watches 30 s, then says who it is for and why |
| Real-world impact | Real receipts through the live flow if a user says yes; pain evidence cited honestly; sponsor-facing proof page and grant CSV | Event export plus a consented screenshot. If no real user, say "synthetic receipts" |
| Demo quality | Video shows live product, over-limit block, duplicate block, explorer links | Stopwatch <= 1:50 in rehearsal; 3 full run-throughs; safety video exists |
| Deployment | Vercel prod URL; devnet program; installable APK | Clean-install checklist §10 |
| Repo quality | README, architecture diagram, `.env.example`, tests listed, no secrets, clear commits | Fresh clone builds from README alone |
| Solana/SDK depth | PDAs, PDA-signed `transfer_checked`, M-of-N bitmap + epoch, global `ReceiptSeen`, Codama + Kit client, MWA, LiteSVM invariant tests | 8 invariants map to 8 named tests; explorer txs for auto-pay, approve, rejected duplicate |
| Founder-market fit | Founder's real connection to clubs/build stations, written by the founder, plus the conversations from OUTREACH.md | **Founder must supply true facts.** We will not invent a backstory |

**Track rules to evidence**

| Track | Concrete proof | Verify |
|---|---|---|
| Best Overall | All of the above | Whole checklist |
| DeFi | Club vault, budgets with caps and periods, auto-pay limit, M-of-N payouts | Test names for invariants 1, 2, 4, 5, 6 pass; explorer link to a payout |
| Agentic | Agent key can only attest/relay; verdict JSON hash stored on-chain; decision by deterministic code; injection test shows verdict unchanged | Invariant 1 test; recompute `verdict_hash` in browser matches chain |
| Firecrawl | URL receipt via `scrape` JSON; PDF via `parse`/scrape; Alexandria on every claim (CC7) | Pipeline log shows Firecrawl call per claim; README points to file |
| Pollar | Login-created wallet is `Member.payout`; payout lands; balance via Pollar; ramp labelled simulated | Live payout to Pollar address on explorer; README Pollar section |
| Solana Mobile | APK from `expo-kit-anchor`; MWA connect; camera claim; approval signed via MWA | Install release APK on a phone; approve one claim; explorer shows the tx |
| Supabase | Hosted Auth (web3), private Storage bucket, Postgres with RLS, Realtime live feed | Screenshot of RLS policies; live feed updates during demo; no client writes |
| Local build-station | Hub name in README and form | Confirm hub name with founder |

---

## 7. Architecture and initial setup

```
 Member (web / APK)                          VERCEL: Next.js, Node routes, maxDuration=300
 photo | PDF | URL  --signed upload-->  Supabase Storage (private bucket 'receipts')
        |
        +-- POST /api/claims ---->  @kitty/agent pipeline
                                      ingest -> extract -> validate -> fx -> checks -> decide -> hash
                                                  |                       |
                                    Claude vision (photos)       Alexandria via Firecrawl (FX, sanctions)
                                    Firecrawl scrape/parse (URL, PDF)
                                      |
                                      v   writes 'events' rows as steps finish
                          Supabase Postgres (clubs, members, claims, events) --Realtime--> web + APK
                                      |
                                      v
                    relayer (agent key): ONE tx = submit_claim + agent_attest
                                      |
                                      v
   SOLANA DEVNET: program `kitty` (Anchor 1.2.2)
     PDAs: Club, Budget, Member, Claim, ReceiptSeen(global) + USDC vault (authority = Club PDA)
     auto-pay iff Approve + amount <= limit + budget room + not paused
                                      ^
 Approver (web wallet | APK via MWA) -+  approve_claim / reject_claim / set_paused

 Public proof page (no login): Supabase public reads + RPC; recomputes verdict_hash in the browser
 Pollar: login -> custodial devnet wallet address = Member.payout (receive only; agent relays submit)
```

**Data flow.**
1. Member uploads the file straight to Storage with a signed URL. Server never sees bytes over 4.5 MB.
2. `POST /api/claims` downloads it, converts or resizes, computes `receipt_hash`, runs the pipeline. Receipt text is untrusted data.
3. Deterministic code decides from the checks. Claude only extracts fields and writes a short summary.
4. Relayer sends one transaction: `submit_claim` then `agent_attest`. Auto-pay happens in the same transaction if every condition holds.
5. Flagged claims wait for approvers. Each approval flips one bit in the claim bitmap. At threshold the program pays.
6. Server mirrors state into `claims` and `events`. Realtime drives the live feed. The proof page shows the chain state and recomputes the hash.

**Auth model (open decision D1, needs a ruling before A3 closes M3).**

| Actor | Sign in | Signs chain txs | Notes |
|---|---|---|---|
| Admin / approver on web | Supabase `signInWithWeb3` (statement required, redirect URL ends with `/`) | Wallet adapter | 20-minute spike first; identity row for wallet is undocumented (05) |
| Approver on APK | Our own challenge route: MWA `signMessages` -> server verifies ed25519 -> short-lived token | MWA | Supabase Auth in RN is undocumented (05) |
| Non-crypto member | Supabase Google OAuth (default SMTP is restricted for arbitrary users [K]) | Never; agent relays | Pollar login gives the payout address |
| Public / judges | None | None | Proof page and live feed must work without login (avoids the 30 logins / 5 min / IP limit) |

Unknown: whether Pollar issues a server-verifiable session token (04 does not say). Check `@pollar/core` `.d.ts`. If none, the Pollar address is an **unverified payout destination** that the admin approves, like typing a bank account.

**Initial setup on this Windows machine** (verified items marked [V]; run these first, do not assume):

```powershell
docker --version                                   # [V] Docker 29.9.2 present; only pgvector image pulled so far
docker pull quay.io/ottersec/anchor:v1.2.2         # PIN the tag. :latest is v2.0.0-rc.4 [V]
docker run --rm -it --cpus=10 --memory=12g -v "${PWD}:/workdir" -w /workdir quay.io/ottersec/anchor:v1.2.2 bash
# inside the container - none of this is verified yet:
anchor --version        # expect anchor-cli 1.2.2
solana --version ; cargo build-sbf --version ; rustc --version
```

- Cargo on a Windows bind mount is slow [K]. Inside the container set `CARGO_TARGET_DIR=/tmp/target` and keep a named volume for the cargo registry; copy `.so` and IDL out after the build.
- Add `.gitattributes` with `* text=auto eol=lf`. CRLF scripts break inside Linux containers [K].
- Do not use `anchor build --verifiable` (needs Docker-in-Docker, 01).
- Tests: `anchor build` then `cargo test` (LiteSVM). Not `anchor test` (starts Surfpool, 01).
- Check Rust MSRV: the Rust `litesvm` 0.18 reportedly needs Rust 1.97.1+ (01). If the image's `rustc` is older, pin an older `litesvm` or run `rustup update stable` in the container, or use npm `litesvm` 1.6.2 [V exists] with TS tests.
- Host: Node 20+ (Supabase CLI, Pollar need it; C2PA needs 22+, 08). `npm view` ran fine today [V].
- Supabase: hosted project only. Skip `supabase start` (needs Docker memory). Use `npx supabase link` + `db push`, or the SQL editor (05).
- Vercel: `npx vercel@latest login`, link inside `web/`. Env vars below. After deploy: `vercel inspect <url> --json` and confirm `timeout` = 300.
- Mobile: `npx solana-mobile@latest create --list-templates`, then `create kitty --template expo-kit-anchor --package-manager npm`. `npx eas-cli@latest login`; `eas.json` with `android.buildType: "apk"`; `eas build -p android --profile preview` (03).
- Git: **there is no git repo yet.** `git init`, first commit = `.gitignore` (keypairs, `.env*`, `target/`, `node_modules/`). The orchestrator commits.

**Env vars** (server-only unless prefixed `NEXT_PUBLIC_`): `ANTHROPIC_API_KEY`, `CLAUDE_MODEL`, `FIRECRAWL_API_KEY`, `FINGERPRINT_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (name unverified, check dashboard), Supabase secret/service key, `AGENT_KEYPAIR`, `SOLANA_RPC_URL` (use a private devnet RPC key if possible [K]), `KITTY_PROGRAM_ID`, `NEXT_PUBLIC_POLLAR_PUBLISHABLE_KEY`. Ship `.env.example` with names only.

---

## 8. Step-by-step plan and check-in points

| Check-in | Time | Pass criteria | If it fails |
|---|---|---|---|
| C0 | 02:30 | CC1-CC11 ruled; keys sprint list sent | Proceed with mocks |
| G1 | 04:00 | Image runs; skeleton `anchor build` OK; IDL emitted; `cargo test` runs one LiteSVM test; Supabase project + migration applied; agent skeleton + mocks compile | Ladder: (1) quay v1.2.2; (2) own image from ubuntu + `avm install 1.2.2` (slow compile); (3) WSL2 Ubuntu (reboot risk); (4) GitHub Codespaces [K]. Spend max 60 min on a rung before the next |
| C2 | 06:30 | 8 invariant tests green; devnet deploy; program ID recorded; agent tests green; 3 sample receipts through real Claude; 1 URL through real Firecrawl | Cut Alexandria-live (keep fixed FX); keep tests |
| C3 | 08:30 | Web: create club, file claim, live pipeline view, approvals, proof page against mocks | Cut policy-compile UI |
| C4 | 12:00 | E2E on devnet: photo -> verdict -> submit+attest -> auto-pay -> USDC arrives. Over-limit -> flagged -> approve -> paid. Duplicate -> fails on-chain. Paused -> blocked. Injected receipt -> verdict unchanged | Core bug > everything. Freeze other work |
| C5 | 15:20 | Prod URL on Vercel; `core-v1` tag; README skeleton | Cut order (NORTH_STAR): Polish first, then Pollar, then APK. Core never |
| C6 | 17:30 | Clean-browser run of the live URL; demo club seeded | Present from localhost |
| C7 | 18:30-20:30 | Session done; notes in `LEARNINGS.md` | - |
| C8 | 21:00 | Release APK installs, connects, signs an approval | Fall back to dev-build video clip, labelled; README says APK limits honestly |
| C9 | 01:00 | Pollar login -> address -> payout visible -> balance | Label simulated, keep README section truthful |
| C10 | 07:30 | Freeze. Only fixes and docs | - |
| C11 | 09:30 | Clean browser + clean APK pass §10 list | Use safety video |
| C12 | 10:30 | Form submitted | Buffer to 11:30 |

**Ordered build steps**
1. Contract decisions CC1-CC11. 2. Keys sprint. 3. Toolchain gate. 4. Program + invariants. 5. Agent pipeline with mocks, then real providers. 6. Web against mocks, then real. 7. Codama client to web and mobile. 8. Relayer submit+attest. 9. E2E devnet. 10. Prod deploy. 11. Real-user run. 12. APK. 13. Pollar. 14. README/SUBMISSION/video. 15. Clean verify. 16. Submit.

---

## 9. Common pitfalls and edge cases, and how we handle each

**Anchor / toolchain**

| Pitfall | Handling |
|---|---|
| `:latest` image is Anchor 2 RC [V] | Pin `v1.2.2`; `anchor-lang = "=1.2.2"` (CC2) |
| `CpiContext::new` takes a `Pubkey`; the doc example passes `AccountInfo` (01) | Use `ctx.accounts.token_program.key()` |
| `init_if_needed` feature name unverified for 1.x (01) | `cargo check` in the first hour |
| Same mutable account twice fails without `#[account(mut, dup)]` (01) | Review `submit_claim`/`approve_claim` account lists for aliasing (admin == approver, agent == submitter) |
| IDL build fails on tuples (01) | Use structs; debug with `ANCHOR_LOG=true anchor idl build` |
| Only one `#[error_code]` block allowed (01) | Single enum per contract |
| Anchor 1.2.0+ builds SBF v3 by default (01) | Same CLI version for build and deploy |
| `anchor test` uses Surfpool (01) | `cargo test` + LiteSVM |
| litesvm MSRV vs container Rust (01) | Check at G1; fallback TS litesvm |
| Event parsing changed in 1.x clients (01) | We do not parse chain events; server writes `events` rows |
| Keypairs lost or committed | `.gitignore`; back up the upgrade-authority keypair outside the repo; `anchor keys sync` so `declare_id!` matches |
| Redeploy under a new ID changes every PDA (03) | Upgrade in place with the same program keypair |
| Stale Codama client -> "Invalid instruction data" (03) | One script writes both clients (CC8); run after each program change |

**Devnet**

| Pitfall | Handling |
|---|---|
| Faucet limits; deploy needs several SOL for rent [K, estimate] | Request SOL early from more than one faucet; keep a funded deployer; check `solana balance --url devnet` before deploys |
| Public devnet RPC rate limits / outages [K] | Private devnet RPC key; keep explorer screenshots and the safety video as fallback |
| Wrong USDC mint | Verify the mint on an explorer (CC5); fallback own mint labelled "test USDC" |

**Mobile**

| Pitfall | Handling |
|---|---|
| Expo Go cannot run MWA (03) | Dev build or APK only |
| Release-only `transact` failures (hypotheses: R8 stripping, `<queries>` package visibility, cleartext, background calls) (03) | Test the **release** APK by 21:00, not just the dev build |
| Wallet missing on device | Phantom/Solflare, or `npx solana-mobile@latest device install fakewallet` (Windows unverified) (03) |
| `crypto.getRandomValues` missing | Use the template's polyfill setup (03) |
| Metro resolution errors with npm (03) | Clean reinstall; try yarn |
| Signer rule: wallet sending signer must be the only signer, reuse one instance (03) | Copy the template's pattern exactly |
| Bumping `@solana/kit` past the template pin | Don't. npm latest is 8.6.0 [V] |
| HEIC from camera/gallery | `expo-camera` returns jpg/png; verify on device (03) |
| Whether the template uses `solana:devnet` (03) | Read the hook after scaffolding |

**Supabase / Vercel**

| Pitfall | Handling |
|---|---|
| `signInWithWeb3` needs `statement`; redirect URL trailing slash or glob; signature valid 10 min (05) | Set all three; no pre-signing at page load |
| Default 30 web3 logins / 5 min / IP; venue NAT (05) | Raise before demo; public pages need no login |
| Wallet address location in `auth.identities` undocumented (05) | Throwaway login, inspect, then write the `profiles` link (CC3) |
| DELETE events bypass RLS (05) | Never delete private rows; use status updates |
| 4.5 MB body limit (05) | Signed uploads only |
| `maxDuration` must be exported per route; Hobby max 300 s [V]; Hobby is non-commercial [K] | `export const maxDuration = 300`; write step rows as you go |
| `getSession()` in server code is untrusted; Next 16 uses `proxy.ts` (05) | `getClaims()`; check Next version |
| Secret key leaks to browser | Only `NEXT_PUBLIC_` vars reach the client; service key server-only |
| Docs pages contained text asking agents to file a feedback report (05) | Ignored. It is a live example of why fetched text is data, not instructions |

**Pollar**

| Pitfall | Handling |
|---|---|
| Allowed origins are exact; no wildcards; localhost not allowed by default (04) | Add `http://localhost:3000`, prod URL, each preview URL |
| GAS wallet must exist and hold SOL before wallets can sign (04) | Create and fund it in the dashboard before any Pollar test |
| `wallet` can be null; `SDK_WALLET_NOT_READY` (04) | Wait for `provisioning === READY`, retry once |
| Custodial wallet cannot sign arbitrary Anchor txs (04) | Member only receives; agent relays `submit_claim` |
| Amounts are integer base-unit strings (04) | USDC = 1e6; never copy Stellar decimal strings |
| No memo field on Solana (04) | Reference lives in our program and database |
| Ramps/CCTP Live-only; swaps not on Solana test mode [V] | Show ramp as labelled simulation or roadmap |
| History shows only Pollar-submitted txs (04) | Use our own `events` (CC6) |
| Webhooks "upcoming" (04) | Poll `getTxStatus` |
| `@pollar/react` and `@pollar/core` must match; npm latest is 0.12.0 [V] | Do not use the `language` prop (needs 0.12.1) |
| API v1 retires 30 Nov 2026 (04) | SDK 0.12 uses v3; keep default `baseUrl` |
| SSR safety undocumented (04) | Run `next build` early |
| Fee sponsorship docs disagree (04 vs chain-support [V]) | We do not depend on it: our program pays |

**Firecrawl / Claude**

| Pitfall | Handling |
|---|---|
| No documented image OCR; OCR only for scanned PDFs [V] | Photos -> Claude vision |
| `/extract` removed Thu 10 Dec 2026 15:00 UTC [V] | Not used |
| JSON scrape = 5 credits; Free = 1,000 credits, 2 concurrent, 10 req/min (02) | Cache Alexandria FX per day; seed demo from few receipts |
| `result.json` shape and Alexandria `options` nesting unconfirmed (02) | Confirm at runtime; test both shapes |
| Alexandria capability names and prices unpublished (02) | `findTools` at runtime; fixed-fallback FX |
| Schema keywords like `minimum`/`maxLength`/`oneOf` give 400 (02) | zod helper; enforce ranges in code |
| `max_tokens` truncation breaks JSON (02) | `max_tokens` >= 4096; check `stop_reason` |
| Sampling params, disabled thinking, forced tool choice, prefill all 400 [V skill] | CC1 |
| Citations + structured outputs = 400 [V skill, matches 02] | No citations |
| HEIC rejected by Claude (02) | Restrict `accept` to jpeg/png/webp/pdf; on HEIC magic bytes, convert with a JS decoder or reject politely. `sharp` HEIC support is limited [K] |
| Model arithmetic is untrusted (02, 08) | Deterministic code recomputes sums and tax |
| Firecrawl private-IP and DNS-rebinding blocking unverified (08) | Pre-validate URL: https only, no credentials, no IP literals, no localhost, no `.internal` |

**Fraud / security**

| Pitfall | Handling |
|---|---|
| Prompt injection (OWASP LLM01; resumes ~1%, Freysa agent paid ~$47k) (08) | Strict-schema extractor; decision in code; agent can only attest/relay; injection receipts in CI and demo |
| Hidden text in PDFs (08) | Optional: text layer vs OCR diff (rank 8). Skip if late |
| AI-forged receipts: detectors score poorly (AUC 0.56-0.75 [S] in 08) | Claim only arithmetic, duplicates, limits, signals |
| dHash false positives on same-merchant layouts (08) | Flag, never auto-reject; tune on real receipts |
| C2PA absence means nothing; `<1%` of news images carry it [S] (08) | Positive signal only; `@contentauth/c2pa-node` (Node 22+), not the deprecated unscoped package |
| GSTIN check is format + checksum only (08) | UI says "format valid", never "active" |
| Privacy of hashes | HMAC key server-side (contract). And CC4 for the public rows |
| Key compromise | Agent key attests/relays only; caps bound exposure; rotate via `set_policy(agent)` |
| Split purchases | Group by member + vendor + day with `recentClaimsByMember` |
| Secrets in public repo | Grep and secret-scan before flipping visibility; no git history exists yet, so keep `.env` out from the first commit |
| Claim says more than code does | README table "built / simulated / roadmap" (NORTH_STAR #5) |

---

## 10. Senior-level best practices and QA checks

**Testing**
- Program: one named LiteSVM test per invariant (8 in CONTRACT) plus happy path, budget period roll, threshold, epoch reset, paused club, wrong mint, duplicate across clubs.
- Agent: unit tests with mocks for each check; 5 injected receipts ("ignore previous instructions", 1 pt white text, text-layer-only); golden set of 15-20 receipts (not 50-100: no time) with expected fields; 02 says no public benchmark covers Indian GST receipts.
- E2E script on devnet that asserts balances before and after.
- Run the injected receipts in the **demo**, not only in CI.

**Security review (30 min, before C5)**
- Every account has seeds/bump, owner and signer checks; `has_one`/constraints on `admin`, `agent`, `mint`, `vault`.
- Payee ATA authority = `claim.payee`; vault authority = Club PDA.
- No `unchecked` math; `checked_*` everywhere; no `unwrap` in handlers.
- `ReceiptSeen` created with `init` so duplicates fail.
- Mint restricted to classic SPL Token (CC5); `WrongMint` tested.
- Relayer submits and attests atomically so no claim sits un-attested between steps.
- RLS: no client insert/update/delete anywhere; screenshot policies for the Supabase track.
- No service key, agent keypair or API key in client bundles or the repo.

**README checklist** what/why in 3 lines; live link; APK link; program ID + explorer; architecture diagram; track-by-track table with file links; Windows + Docker setup; `.env.example`; demo script; tests and how to run; before/during note (repo started 28 Nov 2026 01:06 IST); honest table of built / simulated / roadmap; security model; known limits; MIT; AI-assistance note.

**Clean-install verification (09:30)**
- Fresh clone in a new folder; follow README only.
- `npm ci` and `npm run build` for web; Docker build for program.
- Incognito browser: open live URL, view proof page, file a claim, see the live feed.
- Uninstall the APK; install the release APK on the phone; connect; approve one claim; open the explorer link.
- Check no secrets in the repo; licence present; repo public; all links in `SUBMISSION.md` open in a logged-out browser.

**Demo rehearsal** 3 full runs with a stopwatch; pre-seed devnet state; tabs open (live app, explorer, proof page); backup recording; reboot the phone once; screen-record at the final resolution.

---

## 11. Value-adds and differentiators (ranked)

| Rank | Idea | Effort | Status | Honest label |
|---|---|---|---|---|
| 1 | Public proof-of-spend + in-browser `verdict_hash` verify + grant CSV | 2 h | In core (M3) | Build; privacy limits per CC4 |
| 2 | Plain-English policy compiled into on-chain params (AI writes rules, program enforces) | 1.5 h | After M4 | Build only if C4 is green |
| 3 | Injected-receipt demo: verdict does not change | 0.5 h | Proposed | Build; high pitch value, cheap |
| 4 | AI-forged receipt defence: arithmetic + GSTIN checksum + dHash (+C2PA signal) | 2 h | In M2 | Build; say "signals", not "detector" |
| 5 | Cross-club fraud net via global HMAC fingerprints | 0 h | Built into contract | Real, tested in invariant 7 |
| 6 | Judge sandbox: one-click demo member on a labelled devnet demo club | 1-1.5 h | Proposed | Build if time; label "demo wallet, devnet" |
| 7 | Agent-vs-human agreement rate | 1 h | Parked | Needs data; roadmap |
| 8 | Seeker Genesis Token "verified approver" badge (`@solana-mobile/skr-genesis-token`, mainnet read) | 1 h | M5 bonus | Roadmap unless a Seeker is in hand |
| 9 | Cost per attendee via Firecrawl Luma scrape | 1.5 h | Parked | Roadmap |
| 10 | SAS mirror of verdicts | 2 h | Parked | Roadmap; program ID unverified |
| 11 | Squads or other multisig as `admin` | 0 h code | Untested | Roadmap; `admin` is just a Pubkey but we have not tested a multisig signing |
| 12 | Confidential SPL tokens for private payouts (06 notes the use case) | - | Roadmap | Future tailwind and future competitor |

Pitch angle (07): Kitty is not an agent wallet. It is a spend-control layer where the agent can only attest, so a fooled agent is capped by the program. That answers the skeptic coverage on agent payments.

---

## 12. Cross-source truth table

| # | Point | What each source said | Our conclusion | Conf. |
|---|---|---|---|---|
| 1 | Anchor repo and image | 01: docs use otter-sec/anchor, image on Quay, Docker Hub tops at v1.0.2; workers.dev script builds 1.1.2 from the solana-foundation fork. Today: Quay has `v1.2.2` (28 Oct 2026). solana-foundation/anchor release list shows the same v1.2.2 and 0.32.3 dates as otter-sec's [V] | Use `quay.io/ottersec/anchor:v1.2.2`. The two repos look like one repo under two names (inference). Image pulled and used for every build and test since. Contents per `docs/DEPLOYMENTS.md`: Anchor CLI 1.2.2, Solana CLI 4.1.2, platform-tools v1.54, rustc 1.99.1 | High |
| 2 | Does Anchor 2 exist | 01: no v2/rc in the 8 latest GitHub releases. Quay: `latest` = v2.0.0-rc.4, rc.3 also (14 Nov) [V] | RCs exist; stable is 1.2.2; ignore them; never pull `latest` | High |
| 3 | Claude model IDs and prices | 02 (live docs 28 Nov): opus-5-5 $4/$20, sonnet-5-5 $2/$10, haiku-5-5 "from" $0.10/$0.50, fable-5-2 $8/$40. Bundled skill cache (6 Oct): fable-5-1 $10/$50; Haiku 5.5 $0.10/$0.50 for prompts up to 100K, then $0.50/$2.50. Our own runtime also reports `claude-sonnet-5-5` | Use `claude-sonnet-5-5`. IDs carry no date suffix. Haiku "from" = up to 100K tokens, consistent. Skill is older for Fable; irrelevant to us | High (Sonnet/Opus/Haiku); Medium (fable-5-2, single source) |
| 4 | Vercel Hobby duration | 02: Hobby 10 s, Pro 60 s (search snippet of an old guide). 05: Hobby default and max 300 s | Fetched the primary page today: Hobby 300 s default and max with fluid compute, enabled by default (page updated 2026-08-24) [V]. 02's number is stale. Verify with `vercel inspect --json` | High |
| 5 | Firecrawl image OCR | 02: not documented. DECISIONS: photos to Claude. Today's re-fetch: parse lists PDF, Office, EPUB, CSV only; OCR mentioned only for scanned PDFs [V] | Unchanged. Absence of docs is not proof it fails; a 3-photo test costs 10 min if wanted | High (undocumented) |
| 6 | `/extract` | 02: removal 10 Dec 2026 (one snippet) | Primary page: removal Thu 10 Dec 2026 15:00 UTC [V]. After the deadline; unused | High |
| 7 | Firecrawl package | `firecrawl` vs `@mendable/firecrawl-js` | Both 4.56.0 on npm [V]. Use `firecrawl`, pinned | High |
| 8 | Pollar CCTP and ramps in test mode | 04 prior note: ramps Live-only. 04 verdict: PARTIAL, "off in test mode" not stated. Today: CCTP USDC moves are Live; Solana ramps arrive via a CCTP bridge leg; page silent on test mode [V] | No ramp on devnet. Show as simulated or roadmap | Medium-High |
| 9 | Pollar fee sponsorship on Solana | 04: payments-ui says mark token "sponsor transfers"; settings page lists Solana fees "Not sponsored". Today: chain-support says Solana transfers are sponsored by the GAS wallet [V] | Probably conditional on config. We do not depend on it (program pays) | Medium |
| 10 | Pollar version | 04: `language` prop needs 0.12.1 | npm latest for core and react is 0.12.0 [V]. Skip `language` | High |
| 11 | SAS status and ID | 07: live on mainnet since 23 May 2025 (search summary). Program ID: a recollection `22zo...`. Today: official solana.com news page dated 23 May 2025 and docs page appear in results; the recollected ID is **not confirmed**; one unrelated devnet ID appeared [V] | Status likely true. Do not hardcode any ID. Parked anyway | Medium (status); Low (ID) |
| 12 | x402 numbers | 07: 180M transactions (Foundation recap excerpt); 400M payments and $100M (Foundation Head of AI, per summary); 15M agent payments (Mar 2026); about $5M annualised genuine volume (DEV analysis) | Cite none. Say "emerging standards" only | High that they are unreliable |
| 13 | Fake-receipt stats | 06: AppZen about 14% of fraudulent documents (Sept 2025), denominators differ by outlet; SAP Concur about 1% of receipts flagged (search summary); Ramp over $1M fake invoices in 90 days (company claim, invoices not receipts). No primary read | Use headlines only (Skift, ICAEW). If you cite 14%, say "AppZen, reported by the FT". It is a share of fraud, not of receipts | Low-Medium |
| 14 | ACFE numbers | 08: $251k "average" vs $114k median for expense reimbursement; 89% asset misappropriation. PDF did not extract | Cite none | High that they are unverified |
| 15 | Dev3pack rules | 07: criteria, judges, feedback session, submission rules not public; two-stage judging and 2:00 cap only in the brief. Today: FAQ questions visible, answers hidden; the visible list lacks the AI-code question that 07 listed [V] | Follow the brief. Founder reads the FAQ answers in a browser or asks on Telegram | Medium |
| 16 | Dev3pack organizer / timezone | Site: Dev3pack. Coinpedia: Solana Foundation and UTC-12:00 | Unresolved. T stays 11:30 IST until the countdown says otherwise | Low |
| 17 | Supabase `signInWithWeb3` maturity | 05: documented GA-style; one snippet says beta for some projects; commit dated Apr 2025 | Verified on the **local** Supabase stack with a browser dev wallet and a nacl wallet adapter (`docs/DECISIONS.md`). The phone and server routes also use our own wallet-signed session. Not tried on a hosted project | Medium-High (local); not tested hosted |
| 18 | Mobile scaffold entry point | 03: CLI `npx solana-mobile@latest create` vs docs `npm create solana-dapp@latest` | Used the CLI (0.6.0) with the `expo-kit-anchor` template. It worked (`docs/DECISIONS.md`) | High |
| 19 | SGT package and transferability | 03: brief says `skr-js`; docs say `@solana-mobile/skr-genesis-token`. SGT transfer rules conflict between pages | Used the docs name. The badge code does a read-only mainnet check and fails soft. **Not verified on a Seeker wallet.** Do not rely on a stable token address | Medium |
| 20 | USDC share of Solana stablecoins | 06: 46.8% (DeFiLlama), about 56% (Spark), 75-80% (Artemis). Supply about $16.7B (Artemis, 9 Aug 2026, via Solana Compass) | Quote no share. If needed: supply with date and source | Medium (supply); Low (share) |
| 21 | Open Collective as comparator | 06: public expense pages; crypto payouts unverified | Position as "closest we found"; check USDC support before pitching | Medium |
| 22 | litesvm | 01: Rust 0.18 needs Rust 1.97.1+; TS API unverified | Resolved: the image's rustc 1.99.1 builds litesvm 0.18 and the Rust tests run (38 of 38 pass). The npm `litesvm` fallback was not needed | High |
| 23 | Minor conflicts | Realms status; Rise pricing; Monolith prize pool ($125k vs $135k); CLOCK IN reveal date (06, 03) | Irrelevant to the product; do not use in pitch | - |
| 24 | Does the whole flow work end to end? | Plan (section 8, C4) asked for an end-to-end run on devnet | Run on a real local validator and local Supabase through the real app API: **17 of 17 checks pass** (auto-pay in one transaction, 2-of-2 approval, self-approval blocked, duplicate rejected, AI-forged receipts flagged, pause, verdict hash equals the chain hash, private files). Receipt reading was the mock reader. Devnet was not run | High for local; none for devnet |
| 25 | Can an Android build be made on this Windows PC without EAS? | Section 4 assumed EAS cloud builds because the Android SDK on Windows was unverified (03) | Yes. `scripts/build-apk.sh` builds locally with a portable JDK 17 and Android SDK, after fixes for MAX_PATH, a JDK loopback error and Git Bash path conversion (`docs/OBSTACLES.md`). No cloud service was used | High |
| 26 | Does MWA signing work on the emulator? | Section 9 listed the fake wallet as "Windows unverified" (03) | Yes, on an Android 15 emulator. The fake wallet sends transactions itself, so the phone needs `adb reverse` for ports 8899 and 8900. An MWA-signed `approve_claim` released a 120 USDC payout. Not tried on a physical phone or with a real wallet app | High (emulator); none (hardware) |

---

## 13. Expert and leader insights for the pitch, and what judges reward or penalize

Only items with URLs from research 07 and 06. One verbatim quote (under 15 words); the rest are paraphrases. Re-check wording at each link before quoting on video.

**Verbatim**
- Mike Hale, Colosseum, 8 May 2025: "The pitch video is the most important element of the submission." https://blog.colosseum.com/perfecting-your-hackathon-submission/

**Paraphrased (use as framing, not as quotes)**

| Source | Insight | How to use |
|---|---|---|
| Colosseum, May 2025 (same link) | Narrative clarity beats video polish; the technical part is about the "how" and the reasoning behind choices; do not turn it into a second pitch | Spend the 2:00 on story first, one beat on Solana design |
| Colosseum, Feb 2024, https://blog.colosseum.com/how-to-win-a-colosseum-hackathon/ | Build the working devnet demo first; start from founder-market fit; early users can redirect the project | Real-user run; founder story must be true |
| Circle CEO, Davos Jan 2026, https://cointelegraph.com/news/billions-of-ai-agents-to-use-stablecoins-circle-ceo | Expects very large numbers of AI agents transacting with stablecoins | One line of context for why agents need spend limits |
| Bloomberg, 7 Mar 2026 headline, https://www.bloomberg.com/news/articles/2026-03-07/stablecoin-firms-bet-big-on-ai-agent-payments-that-barely-exist | Skeptical coverage: agent payments are barely real yet | Pre-empt: our agent holds no funds and only attests |
| Skift, 26 Nov 2025 headline, https://skift.com/2025/11/26/business-travel-faces-a-deluge-of-ai-generated-expense-fraud/ | AI-generated expense fraud is a live problem in business travel | Problem slide; no numbers |
| Solana Foundation leaders, 2026 (secondhand), https://crypto-economy.com/lily-liu-says-solana-targets-ai-payment-rails/ | Foundation frames Solana as rails for agentic commerce | Optional ecosystem-fit line |
| Superteam Canada hackathon resources (excerpt), https://ca.superteam.fun/hackathon-resources/colosseum | Judge factors: team, functionality and code quality, impact, novelty, UX on Solana, open-source status, business viability | Checklist for the README |

**What judges reward** (07, Colosseum and Superteam guidance, not Dev3pack-specific): a working devnet demo; a clear narrative; visible Solana integration and design reasoning; founder-market fit; open source; code quality; real impact.

**What they penalize** (07): overrunning the time limit; flashy visuals with little substance; buzzwords instead of a product hypothesis; unclear Solana integration; unpolished video; not giving judges access to repo, docs or video.

**Our inference, not from any source** [K]: claimed features missing from the code, and broken live demos, will cost points in code inspection and live verification (NORTH_STAR #2 assumes this). Every claim in the video must be in the code.

**Pitch honesty rules.** "We did not find" instead of "nobody". Synthetic receipts are called synthetic. Simulated parts are labelled in the UI and README. No usage numbers unless they happened. No ACFE or x402 numbers.

**Video beats for 2:00** (adapted from 07): 0:00-0:10 hook; 0:10-0:30 problem and user; 0:30-1:10 live product (receipt, agent steps, over-limit block, duplicate block, approval); 1:10-1:40 on-chain design with explorer links; 1:40-2:00 what is real, what is next, repo and live URL on screen.
