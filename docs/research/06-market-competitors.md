# Kitty: market reality, competitors, user pain (as of 2026-11-28)

**Method and limits.** WebSearch returned result lists and summaries; only one page was fetched in full (Open Collective pricing). The Superteam winners page failed (redirect loop) and the Blockworks Utopia article returned 403, so those claims rest on search snippets. Quotes marked **[headline]** are verbatim article titles. Anything else is a paraphrase and must not be presented as a user quote. Stale or undated items are flagged.

---

## 1. TL;DR

- **Gap is real but unproven as "nobody":** I found no product combining AI receipt verification, on-chain policy enforcement, and sponsor-facing public proof of spend. Pieces exist separately (see table). Say "not found in our searches."
- **Closest threat is Open Collective:** public expense pages with receipts, free tier, and 2026 pricing of Discover $0 / Basic $60 / Pro $320 per month. It is fiat-first as far as I checked, which is a gap to test.
- **Cautionary precedent:** Utopia Labs (DAO payroll and expenses) had its team acquired by Coinbase (Nov 2024), and a sunset was reported. Tally shut down (Mar 2026) citing no viable market for DAO tooling. Pure SaaS for DAO payouts has struggled; test the sponsor-report side as the wedge.
- **AI-fake receipts are documented and dated:** AppZen said AI-generated receipts were about 14% of fraudulent documents in Sept 2025, up from 0% in 2024. That is a share of flagged fraud, not of all receipts.
- **Ramp's AI detector relies on file metadata markers,** which can be stripped or lost on re-save. Pitch AI checks as one signal, with on-chain caps as the hard limit.
- **Student pain is evidenced by university policy pages, not by social posts.** Payouts of 1 to 4 weeks after receipts, and strict receipt rules. I found no Reddit or X thread on this. Run our own treasurer interviews before saying "weeks late" as user evidence.
- **Solana stablecoin base is big and growing:** about $16.7B supply (Artemis, 9 Aug 2026), third globally. USDC share is disputed (about 47% to 80% depending on source), so quote a range.
- **Past Solana winners are payments-heavy,** e.g. Breakout's CargoBill ($25k USDC top payments prize), Radar's Ribh Finance, Renaissance's Nomad. I found no treasury or payroll winner in the lists I checked. Payments alone won't differentiate.
- **Grant reporting is per-listing:** Superteam and Solana Foundation grants are milestone-gated, often with weekly community updates. I found no standard receipt-reporting rule. Don't claim a formal reporting mandate.

---

## 2. Competitor table

| Product | What it does | Receipt-based reimbursement | AI receipt check | On-chain enforcement | Small-group pricing | 2026 status / staleness | Sources |
|---|---|---|---|---|---|---|---|
| **Open Collective** | Fiscal hosting, public budgets and expenses for OSS, student and DAO groups | Yes: public expense pages with receipts (example: 1.5C DAO receipt page) | Not found | Not found; crypto payout support not verified | Discover $0 (1 active collective, 10 paid expenses/mo); Basic $60/mo (5 collectives, 50 expenses); Pro $320/mo; no receipt fee listed; applies from March 2026 | Active; pricing reset Mar to Apr 2026 | https://opencollective.com/organizations/pricing ; https://opencollective.com/1point5_dao/expenses/249046 ; https://opencollective.com/ofico/updates/updated-pricing-for-organizations-designed-for-long-term-sustainability |
| **Request Finance** | Crypto invoicing, payroll and expenses on Request Network | Yes: claims with receipt photos, sign-off, bulk payouts (Feb 2023 product post) | Not found | Not found | Basic $600/mo on pricing page (undated) | Active per vendor pages; no 2026 product news found. Stale product post | https://www.request.finance/expenses ; https://www.request.finance/post/introducing-an-expenses-app-for-crypto ; https://www.request.finance/pricing |
| **Utopia Labs** | DAO payroll and expenses, fiat or crypto | Described as payroll/expense software; receipt flow not verified | Not found | Not found | Not found | Team acquired by Coinbase (13 Nov 2024). Blockworks headline says services sunset; article not fetched (403), date unverified | https://www.axios.com/pro/fintech-deals/2024/11/13/coinbase-acquires-utopia-labs-team ; https://blockworks.co/news/utopia-labs-business-model-shift-sunset |
| **Squads** | Solana multisig; "Altitude" business accounts for stablecoin payroll and vendor payouts | Not found | No | Yes for multisig approvals (core product). Altitude policy engine not verified | Not found | Active. $18M round led by Solana Ventures (29 Apr 2026); $42.9M total funding | https://fintech.global/2026/04/30/squads-raises-18m-to-expand-stablecoin-finance-platform/ ; https://www.theblock.co/news/deals/2026-04-29-solana-ventures-squads-funding-stablecoin-altitude-399386 |
| **Coinshift** | DAO and web3 treasury management; Superfluid payroll streams | Not found | Not found | Partial: streamed payroll on-chain; policy enforcement not found | Not found | Active per vendor claims. Announcement date not confirmed | https://bravenewcoin.com/insights/coinshift-integrates-superfluid-to-automate-crypto-native-payroll |
| **Realms** | Solana DAO governance | No | No | On-chain votes; no budget or payout policy engine found | Core tooling free and open source (Solana Compass) | **Conflicting:** a June 2026 QuickNode guide says the web UI stopped 1 Jul 2026; Solana Compass and an Apr 2026 podcast say active | https://solanacompass.com/projects/realms ; https://www.quicknode.com/ko/guides/solana-development/legacy/dao-with-realms |
| **Tally** | DAO governance tooling | No | No | No | n/a | Winding down; cited no viable market for DAO tooling (Mar 2026) | https://cointelegraph.com/news/tally-winds-down-citing-lack-of-viable-market-for-dao-tooling |
| **Helio (MoonPay)** | Solana merchant payment processor | No | No | No | n/a | Acquired by MoonPay, announced 13 Jan 2025; reported $175M. No 2026 news found | https://www.theblock.co/post/334269/moonpay-acquires-premiere-solana-payment-firm-helio-in-175-million-deal ; https://www.moonpay.com/newsroom/helio-acquisition |
| **Rise** | Hybrid fiat and crypto global payroll | No (payroll, not receipts) | No | No | **Conflicting:** $50 per contractor per month (one comparison) vs quote-based (another) | Active. "Rise Earn" launch in early 2026 reported only via comparison pages, unverified | https://www.riseworks.io/blog/state-of-crypto-payroll-report-2026 (vendor) ; https://www.circle.com/case-studies/rise |
| **Deel** | HR and EOR; stablecoin salary payouts | No | No | No | Enterprise | Added stablecoin payouts; date not checked | https://finance.yahoo.com/markets/crypto/articles/deel-launches-stablecoin-salary-payouts-000158253.html |
| **Expensify** (web2) | Receipt capture and expense reports | Yes (per its pricing and product pages; not re-verified) | Yes, vendor-claimed AI receipt verification | No | Submit free; Collect $5/member/mo (Capterra); Control about $9/active member (aggregator; conditions per Ramp) | Active; markets AI fraud defense | https://use.expensify.com/blog/ai-fraud ; https://www.capterra.com/p/97594/Expensify/pricing/ |
| **Ramp** (web2) | Corporate cards plus expense and AP | Yes | Yes: metadata-based AI-receipt detector | No | Free $0/user/mo; Plus $15/user/mo plus platform fee (via Corpay, not verified on ramp.com) | Active; company-reported >$1M fake invoices caught in 90 days | https://www.accountingtoday.com/news/ramp-releases-tool-to-detect-ai-generated-receipts-for-fraud ; https://www.corpay.com/resources/blog/ramp-pricing |

**Not found or not researched:** Parcel, Sphere, Llama and Den returned no relevant results (cannot confirm they exist as described). Not researched: Streamflow, Safe, Brex, Splitwise, Superteam Earn's reimbursement features.

**Gap analysis (Kitty's three-part combination).**
- *AI-verified receipts:* present in web2 (Ramp, Expensify, AppZen, SAP Concur), absent in crypto-native tools found.
- *On-chain enforced policy:* present in multisig (Squads) and streamed payroll (Coinshift), not found as receipt-attested budget caps or auto-pay limits.
- *Public proof of spend for sponsors:* closest is Open Collective's public expense pages, which are not AI-checked or on-chain.
- Honest framing: the **combination** is what we did not find. Open Collective is the main comparator. Verify whether it supports USDC payouts before the pitch.

---

## 3. Pain evidence

No Reddit, X or Quora thread on club or DAO reimbursements surfaced in the searches. Evidence below is institutional or opinion.

| Claim | Evidence | Source | Quote or paraphrase |
|---|---|---|---|
| Club payouts take weeks after receipts | Kellogg (Northwestern) club page says payments usually ready 3 to 4 weeks after electronic receipts are submitted | https://www.kellogg.northwestern.edu/serial/clubs-events/club-resources/individual-reimbursement/ | Paraphrase (search summary) |
| Club payouts are slow and uncertain | Carleton student-government page: usually 1 to 2 weeks, sometimes longer | https://www.carleton.edu/orgs/csa/administration/reimbursement/ | Paraphrase (search summary) |
| Reimbursement delays hurt student groups | NYU student opinion piece on club reimbursement | https://nyunews.com/opinion/guestessay/2024/09/20/club-reimbursement-nyu-needs-improvement/ | **[headline]** "club reimbursement nyu needs improvement". Body paraphrase: delays repeatedly hurt new board members |
| Receipt rules are strict | Club reimbursement forms require original, complete receipts; blurry or incomplete ones get rejected | Search summaries of several university pages (page not identified; verify before citing) | Paraphrase |
| Lost receipts and frustration | Treasurer guide: without a set process, receipts get lost | https://moneyminder.com/blog/student-organization-finances-a-semester-by-semester-guide-for-college-treasurers/ (appears to be the source; verify) | Paraphrase |
| Treasurer onboarding is ad hoc | Peer question from a new treasurer asking for advice (mirror of r/college, content not read) | https://reddit.rtrace.io/r/college/comments/1cslloi/school_org_treasurer_advices/ | Weak; mirror site, not reddit.com |
| DAO funding and accountability frustration | Harmony grant controversy: shortcomings in DAO funding | https://blockworks.co/news/harmony-grant-controversy-illuminates-shortcomings-in-dao-funding | **[headline]** "Harmony Grant Controversy Illuminates Shortcomings in DAO Funding" (2022-era; not about reimbursements specifically) |
| DAO contributor reimbursements have backlogs | CoW DAO 2024 proposal set up structured contributor reimbursement, with $3,000 to cover accumulated reimbursements | https://gl.app/dao/cowgrants.eth/proposals/0x9a1e882ba1abf940032f95e920e20040db58809aa13f4cffef873678baf9721f | Paraphrase; year from search summary |
| Public receipts are already expected in DAOs | Open Collective shows receipts on public expense pages | https://opencollective.com/1point5_dao/expenses/249046 | Shows the format sponsors can already see |
| Grant payouts are milestone-gated | Solana Foundation x Finternet listing: weekly community updates; funds released at self-defined milestones | https://earn.superteam.fun/grants/finternet-grants | Paraphrase (search summary) |
| Student campus leads paid in USDC | Solana University page: event funding plus semester stipend in USDC | https://solana.com/university | Paraphrase (search summary) |

Note: DAO "contributors paid late" posts were not found. Treat that as a gap to test with interviews.

---

## 4. Fake AI receipt news (dated)

- **Financial Times report (Oct 2025),** covered by Sumsub (29 Oct 2025): https://www.sumsub.com/media/news/workers-increasingly-defrauding-employers-with-ai-generated-expense-receipts . FT original not fetched.
- **Skift (26 Nov 2025):** **[headline]** "Business Travel Faces a Deluge of AI-Generated Expense Fraud" https://skift.com/2025/11/26/business-travel-faces-a-deluge-of-ai-generated-expense-fraud/
- **ICAEW (Nov 2025):** **[headline]** "expenses fraud how to spot an ai generated receipt" https://www.icaew.com/insights/viewpoints-on-the-news/2025/nov-2025/expenses-fraud-how-to-spot-an-ai-generated-receipt
- **TechRadar (undated):** **[headline]** "Workers are scamming their employers using AI-generated fake expense receipts" https://www.techradar.com/pro/security/workers-are-scamming-their-employers-using-ai-generated-fake-expense-receipts
- **Ramp detection tool (Accounting Today, date unverified):** **[headline]** "Ramp releases tool to detect AI-generated receipts" https://www.accountingtoday.com/news/ramp-releases-tool-to-detect-ai-generated-receipts-for-fraud

**Statistics (with caveats):**
- AppZen: AI-generated receipts were about 14% of fraudulent documents in Sept 2025, versus 0% in 2024. Denominator varies by outlet (fraudulent receipts vs fraudulent claims). Via FT coverage in the sources above.
- SAP Concur: about 1% of receipts flagged as potentially AI-generated (search summary of coverage; no primary source confirmed).
- Ramp: over $1M of fake invoices flagged in 90 days. Company-reported, invoices not receipts.
- No independent share of all receipts that are AI-made was found.

**Detection methods:** metadata markers (Ramp, OpenAI says its image outputs carry AI metadata, which can be stripped), duplication patterns, and spend-history consistency (Expensify and others). Ramp is studying pixel and text analysis but had not shipped it, per the snippet.

**Demo angle:** show a real receipt and a fake one, with the AI flag and the on-chain cap blocking payout above the limit. Keep claims modest.

---

## 5. Past Solana winners (payments and treasury)

- **Breakout (Solana's 11th hackathon, Colosseum's third run):** CargoBill, stablecoin payments for supply chains, won the top payments prize ($25k USDC). Also placed: Decal (payments and loyalty), LocalPay (stablecoin payments for emerging markets), Xelio (SMS money transfer). Sources: https://solana.com/news/solana-breakout-winners ; https://blog.colosseum.com/breakout-winners-confidential-spl-token-solana-ecosystem-report/
- **Radar (announced 12 Nov 2024):** Ribh Finance, payment and inventory restocking for SMEs, among prize winners. Source: https://solana.com/news/solana-radar-winners
- **Renaissance (6 May 2024):** Nomad, Nigeria-based payment and off-ramp app, third in its track. Source: https://solana.com/de/news/solana-renaissance-winners
- **Colosseum newsletter:** confidential SPL tokens are described as enabling institutional payroll and vendor payments. A stated use case, not a winner. A future tailwind and a future competitor.
- **Not checked:** Superteam past-winners page (fetch failed), Cypherpunk, Colosseum Copilot, Sendai ideas.

**Crowdedness:** payments is a crowded winners category. Differentiate on spending controls, sponsor reporting, and AI verification, not on "payments."

---

## 6. Pitch numbers (with sources)

- **Solana stablecoin supply: about $16.7B** (Artemis, as of 9 Aug 2026), up from about $1.5B three years earlier; third globally behind Ethereum and Tron. https://solanacompass.com/news/solana-stablecoin-supply-reaches-167b-growing-11x-in-three-years-to-rank-third-globally
- **Solana transfer-volume share:** headline says 2.6% to 35% in two years (Spark Research, 2026). Body not read. **[headline]** "Solana's Stablecoin Surge: From 2.6% to 35% of Transfer Volume in Two Years" https://www.spark.money/research/solana-stablecoin-transfer-volume-surge-2026
- **USDC share of Solana stablecoins (disputed):** about 46.8% (DeFiLlama), about 56% or $7B (Spark), about 75 to 80% or over $10.5B (Artemis). Use a range. Sources: the Spark and Solana Compass links above; DeFiLlama figure from search summary (no URL confirmed).
- **PYUSD on Solana: about $680M** (Spark, Q2 2026). Same Spark link.
- **Solana stablecoin supply growth:** Analytics Insight reports 15x since 2025 (date unverified): https://www.analyticsinsight.net/solana/solana-stablecoin-supply-jumps-15x-since-2025-driving-network-growth
- **Squads:** $18M round (29 Apr 2026), $42.9M total. https://fintech.global/2026/04/30/squads-raises-18m-to-expand-stablecoin-finance-platform/
- **Helio:** $1.5B+ transactions processed per MoonPay; acquired for about $175M (Jan 2025). https://www.moonpay.com/newsroom/helio-acquisition
- **Open Collective pricing:** Discover $0; Basic $60/mo; Pro $320/mo (March 2026). https://opencollective.com/organizations/pricing
- **Expensify and Ramp pricing:** Collect $5/member/mo (Capterra); Ramp Free $0, Plus $15/user/mo (Corpay, unverified). Use only as aggregator figures.
- **Stablecoin payroll on Solana:** Solana Foundation case study (22 Apr 2026) on freelancer payroll with low fees. https://solana.com/news/case-study-noah (vendor-like; read before citing)

Do not use: the Solana non-USDC/USDT supply slug (it reads "481 billion," unclear whether $4.81B or a typo) until confirmed.

---

## 7. Unknowns and gaps

1. **Pain evidence:** no Reddit, X, Quora or Medium thread found on club or DAO reimbursements. Need our own treasurer and organizer interviews, and to log every quote we use.
2. **Utopia Labs sunset:** date and scope unconfirmed (Blockworks returned 403).
3. **Request Finance pricing and product** undated; no 2026 release found.
4. **Realms status** conflicting (June 2026 guide says web UI stopped; other sources say active).
5. **Parcel, Sphere, Llama, Den:** no results. Need a direct check of their sites before naming them in a deck.
6. **Open Collective crypto support and student-group usage:** not verified. Important for positioning.
7. **Superteam and Solana Foundation reporting rules:** no standard receipt-reporting requirement found. Check the specific grant terms on earn.superteam.fun, and ask a Superteam contact directly.
8. **Dev3pack, MLH, ETHGlobal student-club grant reporting:** not found. Ask organizers.
9. **Past winners:** Superteam winners page not read; Cypherpunk and Colosseum Copilot not searched.
10. **AI receipt statistics:** no primary FT or AppZen report read; denominators inconsistent. No independent rate for Ramp's detector.
11. **Coinshift and Rise dates** unconfirmed. Solana stablecoin numbers are from Aug to Sep 2026; no late-November figure found.
12. **Hackathon organizer receipt chaos:** no source found. Treat as a hypothesis to validate with build-station organizers.
