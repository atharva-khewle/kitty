# 07 - Judging insight, expert advice, and agentic-payments state

Research date: 2026-11-28. Method: WebSearch and WebFetch, about 25 tool calls. Several solana.com pages and the attest.solana.com redirect returned HTTP 429 or timed out. Those items rest on search-excerpt text and are marked "excerpt". Quotes are verbatim from fetched pages unless marked otherwise, and each is under 15 words.

---

## 1. TL;DR

- **Dev3pack publishes no judging criteria, judges, feedback-session format, or submission rules that we could find.** The hack site lists six FAQ questions with no answers. The two that matter most are "Are AI-generated code and tools allowed?" and "Does my project have to be open source?". Get answers from the FAQ page (`/faq`) or the organizers before finalizing scope.
- **Colosseum's guidance (Feb 2024, May 2025) agrees on the core rule: the pitch/demo video matters most.** Keep it under 3 minutes (we target 2), show a working devnet demo, and prove founder-market fit. We found no 2026 Colosseum guidance.
- **Known losing patterns in published guidance:** overrunning the time limit, flashy visuals with little substance, buzzwords in place of a product hypothesis, unclear Solana integration, unpolished video, and not giving judges access to repo, docs, or video. "Claimed features missing from the code" and "broken demo" are not in any source we found. Treat them as inferences from Stage 2 code inspection.
- **SAS (Solana Attestation Service) is reported live on mainnet since 23 May 2025.** The program ID is not verified in this session. Recommendation: keep our own PDA as the enforcement record, and treat SAS attestations as an optional mirror, built last, only if time allows.
- **2026 agent-payment standards are x402 (Coinbase, now under the x402 Foundation) and MPP (Stripe + Tempo, launched 18 Mar 2026).** Solana payment channels authorize a spending limit once and settle once (excerpt). Position our Anchor budget and M-of-N enforcement as the Solana-native control layer.
- **x402 volume figures conflict across sources** (180M transactions; 400M payments / $100M; about $5M annualized genuine volume). Do not put any number in the pitch without a primary source.
- **Best quotable hook:** Circle CEO Jeremy Allaire at Davos, Jan 2026, on "billions, literally billions of AI agents." Pre-empt the skeptic angle: Bloomberg, Mar 2026, "AI Agent Payments That Barely Exist."
- **Demo structure for 2 minutes:** hook (0:00-0:10), problem and user (0:10-0:30), live app with MWA approval and an over-limit rejection (0:30-1:10), on-chain tech depth (1:10-1:40), traction and ask (1:40-2:00).

---

## 2. Dev3pack facts

| Item | Finding | Source |
|---|---|---|
| Hackathon site | https://hack.dev3pack.xyz/ | hack site (fetched) |
| Org site | dev3pack.xyz (linked from hack site) | hack site (fetched) |
| Registration | https://app.dev3pack.xyz/hackathon/register | Coinpedia listing (https://events.coinpedia.org/dev3pack-global-hackathon-9086/) |
| X / social | x.com/dev3pack, plus Instagram and LinkedIn links | hack site (fetched) |
| Dates | Hackathon 27-29 Nov 2026, 3 days, hybrid (online or local build station). Solana Rust bootcamp 2-27 Nov (EN/ES). Bridge Accelerator starts 7 Dec. | hack site (fetched) |
| Time zone | Coinpedia lists UTC-12:00, which looks wrong. Verify. | Coinpedia (fetched) |
| Organizer | Hack site: Dev3pack runs the event. Coinpedia: "Organized by the Solana Foundation." Conflict; unconfirmed. | both |
| Founders / team names | Not found | - |
| Sponsors (site) | Solana, Solana Mobile, Firecrawl, ElevenLabs, Supabase. Supporters: Blockchain Developer Report, Bonfires. | hack site (fetched) |
| Prizes (site) | $10,000+ Best App Overall on Solana; Best Mobile App built on Solana Mobile; $500 local tracks in selected countries; $2,500+ perks per student; one accelerator spot for under-represented talent | hack site (fetched) |
| Past edition (May 2026, site) | 4,000+ applications, 1,700+ universities, 380+ projects, 89 countries, 40+ build stations | hack site (fetched) |
| Self-description | "The largest Solana university hackathon." A search summary also called Dev3pack a "Web3 & AI fellowship supporting young women builders." Not confirmed on the site; treat as unverified. | hack site; search summary |
| Judges | Not named. Site has only an application link for mentors and judges. | hack site (fetched) |
| Judging criteria | Not found | - |
| "Project Feedback Session" | Not found in any search or fetch | - |
| Submission rules (video length, repo, deployment) | Not found on the home page. The full FAQ and register page were not retrieved. | - |
| Eligibility | Aimed at university students. No explicit rule found. | hack site (fetched) |
| FAQ (unanswered on home page) | Start building before the event? In-person required? Submission deadline? How many tracks? AI-generated code allowed? Open source required? | hack site (fetched) |

Two items in the brief (the two-stage judging, and the 2-minute video cap) were not found on any public Dev3pack page. Confirm both with organizers.

---

## 3. Judge and expert advice (with URLs and dates)

### Colosseum, "How to Win a Colosseum Hackathon" (mattytay, 20 Feb 2024)
URL: https://blog.colosseum.com/how-to-win-a-colosseum-hackathon/ (dated 2024, so stale)
- Prizes go to teams intending to build full-time with a viable business model.
- Recommends recording the pitch with Loom: "we recommend using Loom over a slide deck."
- Build the working devnet demo first: "prioritize the features that allow you to create an amazing working demo on devnet."
- Cover team background, product, why you started, market, early usage or feedback, and a demo. Keep it under 3 minutes.
- "teams need to start with strong founder-market fit." This matches the Stage 2 "founder-market fit" criterion in our brief.
- "Initial users can significantly alter the direction of a project." Build in public from registration.
- Winning teams mix technical and non-technical members.

### Colosseum, "Perfecting Your Hackathon Submission" (Mike Hale, 8 May 2025)
URL: https://blog.colosseum.com/perfecting-your-hackathon-submission/ (newest Colosseum guidance found)
- "The pitch video is the most important element of the submission."
- Under three minutes. Treat it "like a brief startup pitch, not a product demo."
- "A clear and well-structured narrative is more valuable than professional video editing."
- Technical demo (2-3 min) is "about the how." "Teams should avoid turning this into another pitch."
- "Judges are particularly interested in the reasoning behind these decisions."
- Emphasize Solana integration, on-chain logic, and architecture.
- Avoid: exceeding the time limit; "overly flashy visuals with little substance"; buzzwords instead of a product hypothesis; "failing to explain Solana integration clearly"; "incomplete or unpolished" videos; forgetting to grant judges access to docs, videos, and GitHub repos.
- Not covered: README guidance, claimed-but-missing features, broken demos.

### Superteam Canada hackathon resources (excerpt, not fetched)
URL: https://ca.superteam.fun/hackathon-resources/colosseum
- Judging factors: team background; functionality and code quality; potential impact; novelty; UX on Solana; open-source status; business viability.
- A judging panel builds a shortlist by reviewing code and presentation.

### Superteam FAQ (excerpt, not fetched)
URL: https://superteamcan.notion.site/Colosseum-1ae380b97c4681cabad4e7f85ae0af7b
- Colosseum syncs with judges and picks winners from scores and feedback. Winners are announced within a month of submission.
- Marketing and presentation deserve as much attention as code.

### Colosseum / Solfate podcast with Matty Taylor (2 Apr 2024, excerpt, stale)
URL: https://solana.com/podcasts/solfate/episodes/scaling-the-solana-hackathons-w-matty-co-founder-of-colosseum-2024-04-02
- Pitch quality is a major factor in who wins. Business viability is weighted above code quality. Not fetched.

### Solana Season Hackathon winners (excerpt, date not confirmed)
URL: https://solana.com/news/announcing-winners-of-the-solana-season-hackathon
- Five judging categories: functionality, potential impact, novelty, design/UX, composability.

### Solana Foundation leaders (2026, secondhand)
- Lily Liu, at Consensus Miami (early May 2026), said Solana is building payment rails for agentic commerce. She cited Meta and Western Union stablecoin integrations on Solana. No verbatim quote found. Source: https://crypto-economy.com/lily-liu-says-solana-targets-ai-payment-rails/ (summary, not fetched)
- CoinDesk, 25 Mar 2026: Foundation says Solana is becoming core infrastructure for the agentic internet. Title only, not fetched: https://www.coindesk.com/business/2026/03/25/solana-bets-on-ai-agents-foundation-says-network-is-becoming-core-infrastructure-for-agentic-internet

### Anatoly Yakovenko (Oct 2025, not payments)
- TechCrunch Disrupt, 29 Oct 2025: described as "a big fan of agentic coding." https://techcrunch.com/2025/10/29/solana-co-founder-anatoly-yakovenko-is-a-big-fan-of-agentic-coding (title only). Secondhand "force multiplier" wording via Dataconomy, not verbatim. No 2026 interview found.

### Not searched or not found
Matty Taylor (2026), Clay Robbins, Raj Gokal, Mert Mumtaz (Helius), Akshay BD, Kash Dhanda (Superteam), Solana Agent Kit / Sendai, Bridge/Stripe CEO quotes, Anthropic on agent payments.

---

## 4. Quotable insights (verbatim, under 15 words, with URLs)

1. Jeremy Allaire (Circle CEO), Davos, 22-23 Jan 2026: "billions, literally billions of AI agents conducting economic activity." https://cointelegraph.com/news/billions-of-ai-agents-to-use-stablecoins-circle-ceo
2. Same source: "They need an economic system. They need a financial system." Use for the "agents need rails" framing.
3. Same source: "other than stablecoins to do that right now." Use with the first quote. Excerpt from a longer sentence.
4. Mike Hale, Colosseum, 8 May 2025: "The pitch video is the most important element of the submission." https://blog.colosseum.com/perfecting-your-hackathon-submission/
5. Same source: "A clear and well-structured narrative is more valuable than professional video editing."
6. Same source: "Judges are particularly interested in the reasoning behind these decisions." Use for the 2-minute tech-depth segment.
7. mattytay, Colosseum, 20 Feb 2024: "prioritize the features that allow you to create an amazing working demo on devnet." https://blog.colosseum.com/how-to-win-a-colosseum-hackathon/
8. Same source: "teams need to start with strong founder-market fit."
9. Bloomberg, 7 Mar 2026 (headline): "Stablecoin Firms Bet Big on AI Agent Payments That Barely Exist." Counter-narrative to pre-empt. https://www.bloomberg.com/news/articles/2026-03-07/stablecoin-firms-bet-big-on-ai-agent-payments-that-barely-exist

Excluded: a search summary attributed "Stablecoins are becoming the backbone of payments for AI agents" to Allaire. It did not appear in the fetched article, so we did not use it.

---

## 5. Agentic payments and SAS state (late 2026)

### 5a. Standards and products

- **x402 (Coinbase).** Launched May 2025. Now stewarded by an x402 Foundation under the Linux Foundation. Early members reportedly include the Solana Foundation. Formation date conflicts (2 Apr 2026 vs 14 Jul 2026). Source (title only): https://www.biia.com/visa-mastercard-and-stripe-back-open-standard-letting-ai-agents-pay-autonomously/
- **MPP (Stripe + Tempo).** Debut 18 Mar 2026 per a dev.to summary. Solana is one of several settlement options. Stripe SPT covers fiat. Source (excerpt, not fetched): https://dev.to/kirothebot/the-agent-payment-wars-x402-mpp-and-ap2-what-actually-shipped-in-q2-2026-24mm
- **Solana payment channels (Solana Foundation, excerpt, not fetched; fetch timed out).** https://solana.com/payment-channels. The agent authorizes a spending limit once, spends against it, and settles once. Per-call actions are signatures, and consumed amounts are recorded on-chain in one batch. The page says this maps to x402 and MPP and lists an x402 "UPTO" entry.
- **Solana Foundation webinar recap, 5 Aug 2026 (excerpt; fetch returned 429).** https://solana.com/news/webinar-recap-agentic-payments
- **Chainstack tutorial, updated June 2026 (excerpt).** https://docs.chainstack.com/docs/solana-agent-allowances-x402. Uses the Solana Subscriptions and Allowances program: a fixed, capped, optionally time-limited budget. Devnet only.
- **Squads v4 spending limits.** https://docs.squads.so/main/navigating-your-squad/settings/spending-limits. Pre-authorized budget for low-value transactions without full multisig approval. Squads v4 reported audited by Neodyme, OtterSec, and Trail of Bits (https://squads.xyz/blog/spending-limits, excerpt). No Squads agent-specific product found. A third-party page mentions a "Smart Account Program" (unverified).
- **Alternatives.** Virtuals Protocol adds Solana signing-layer caps and kill switches: https://cryptobriefing.com/virtuals-protocol-agent-wallet-prompt-injection/ . Lightspark Grid evaluates policy before agent actions: https://www.lightspark.com/news/lightspark/introducing-ai-agent-support-for-grid-global-accounts
- **Circle "Agent Stack".** Secondary source only (KuCoin), unverified: https://www.kucoin.com/blog/ai-agents-stablecoin-payment-revolution
- **Solana Agent Kit (Sendai).** No 2026 status found.

### 5b. Adoption figures (conflicting, Foundation-reported)

- Solana Foundation recap (Aug 2026, excerpt): x402 has processed over 180 million transactions.
- Rishin Sharma, Solana Foundation Head of AI (per summary): x402 has processed over 400 million payments and $100M volume.
- Vibhu Norby, Solana Foundation (March 2026, per summary): 15 million onchain payments from agents.
- DEV Community analysis: genuine commercial x402 volume near $5M annualized after excluding test and gamified activity.

Do not cite these in the pitch without the primary source.

### 5c. SAS (Solana Attestation Service)

- **Status.** Announced as live on mainnet, 23 May 2025, by the Solana Foundation and Solana Identity Group: https://solana.com/news/solana-attestation-service (search summary, not fetched). Described as a permissionless credential system.
- **Docs and clients.** https://solana.com/docs/tools/attestations (fetch returned 429; search summary only). JavaScript client `sas-lib` (npm). Rust crate `solana-attestation-service-client`. Integration hub: attest.solana.com, which redirects to the docs.
- **Program ID: NOT VERIFIED.** The search did not return it, and both fetches failed. Low-confidence recollection: `22zoJMtdu4tQc2PzL74ZUT7FrwgYCPvPaSmfJfJjZbq`. Do not use it until you confirm it against the exported constant in `sas-lib` or a block explorer.
- **Concepts.** Schema, credential (issuer authority), attestation. Revocation and expiry support: not verified in this session.

**Can our verdicts be SAS attestations instead of, or in addition to, our PDA?**
- **Instead of: no.** SAS records credentials; it does not enforce budgets, auto-pay limits, or M-of-N. Enforcement has to stay in our Anchor program.
- **In addition to: optional, and last.** Keep the PDA as the source of truth that the program reads. Mirror each verdict as an SAS attestation for interoperability and third-party discoverability. Suggested fields: receipt hash, amount, category, model ID and version, output hash, verdict, timestamp. Cost: schema design, an extra signer, and a client-side write. Skip it if the core Anchor flow is not green.
- **Track fit.** The brief's "on-chain records of model outputs" is met by a PDA that stores a model-output hash. We found no source saying SAS is designed for model outputs. That is our inference.

---

## 6. Demo video structure (under 2 minutes)

No winner-specific evidence was found. The structure below is synthesized from the Colosseum 2024 and 2025 guidance (which allows up to 3 minutes; we use 2) and the judging stages in our brief.

| Time | Beat | Content | Basis |
|---|---|---|---|
| 0:00-0:10 | Hook | One-line statement of the product and the pain (club treasurer, receipts) | "The pitch video is the most important element." |
| 0:10-0:30 | Problem and user | Who has the problem, what breaks today, any early user feedback | Mike Hale: problem, target users, feedback |
| 0:30-1:10 | Live product | Real Android app; Mobile Wallet Adapter approval; agent attests a receipt; an over-limit payment is rejected on-chain; public proof-of-spend page | "Substance beats polish" |
| 1:10-1:40 | Tech depth | Architecture diagram; explorer links to the attestation transaction; program checks budget, M-of-N, and USDC payout; why these choices | "The technical demo is about the how" |
| 1:40-2:00 | Traction and ask | Real usage if any; next step; repo and live URL on screen | Grant judges access; avoid unsupported claims |

Production rules:
- Record a working build, not slides.
- Pre-seed devnet state, and test each live step the day before.
- Show explorer links for every on-chain claim.
- Put nothing on screen that the code does not implement.

---

## 7. Unknowns and flags

- **Dev3pack:** judging criteria, judges, feedback session, submission rules (video length, repo, deployment), AI-code policy, open-source requirement. Check https://hack.dev3pack.xyz/faq and the register page, or ask on X (@dev3pack).
- **Dev3pack organizer conflict:** Dev3pack (site) vs Solana Foundation (Coinpedia).
- **Colosseum 2026 guidance:** none found. The latest is May 2025, and the Solfate podcast is April 2024.
- **README best practices:** no source found.
- **"Claimed integrations not in code" and "broken demos":** no published source. Treat as inference.
- **Expert quotes not found or not searched:** Matty Taylor (2026), Clay Robbins, Raj Gokal, Mert Mumtaz (Helius), Akshay BD, Kash Dhanda, and Stripe/Bridge CEOs.
- **SAS:** program ID not verified; revocation and expiry support not verified; mainnet date based on a search summary.
- **x402 and MPP volume:** conflicting, Foundation-reported.
- **Not fetched:** Solana payment-channels page, Solana webinar recap, Colosseum workshop write-up, and the Superteam page (excerpts only).
- **Solana Agent Kit (Sendai):** 2026 status not found.
- **Circle Agent Stack:** secondary source only.
- **Dev3pack timezone:** UTC-12:00 on Coinpedia looks wrong.
