# OUTREACH (drafts for the founder to send)

Nothing here has been sent. The founder sends every message. Fill the [brackets].
Rules: no invented usage, partners or quotes. Say "devnet, no real money". Only say what is true at the time you send. Replace "Kitty" details with whatever is live that day.
Best send window: Sat 28 Nov morning IST, roughly 08:30-09:30. The real-user run window is 16:00-22:00 IST, so you need a yes by about 14:00.

---

## (a) Dev3pack build-station organizer

> Hi [Name], I'm [your name], building a project for the Dev3pack hackathon this weekend. It's called Kitty: a member files a receipt, an AI checks it, and a Solana program on devnet decides if it auto-pays or needs an approver. Devnet only, no real money moves.
>
> Two quick questions: how do you handle receipts and reimbursements at [hub] today, and what's the most annoying part?
>
> And a favour: could you or one of your builders share 3-5 real receipts from this weekend (photo or PDF, blur anything private)? I'll run them through Kitty and send you what it found. Nothing gets shown publicly without your OK. A 10-minute chat works too.

## (b) Student club / Superteam chapter lead

> Hi [Name], I'm [your name] from [university or hub]. For the Dev3pack hackathon I'm building Kitty, a treasury for clubs: the treasurer writes the rules in plain English, members file receipts, and an AI plus a Solana program checks them. It's all on devnet, so no real money.
>
> How does [club or chapter] reimburse people now? Spreadsheet, a form, someone's card? And how long does it usually take?
>
> If you're up for it, send me 3-5 receipts from this weekend (blur names and card numbers). I'll run them through Kitty on devnet and show you what it flags. I'll only share what you say I can.

## (c) Hackathon sponsor or grant manager

> Hi [Name], I'm [your name], a Dev3pack participant. I'm building Kitty: AI checks a receipt, a Solana program enforces the spend limits, and there's a public proof-of-spend page. Devnet only.
>
> Could I get your view in a few minutes? How do grantees or hubs report spend to you today, and what would make a spend report easy to trust?
>
> If you have a redacted sample receipt or report format you're happy to share, I'll run it through Kitty and send back the output. I'm not asking for funding or an endorsement, just feedback. I won't quote you without your OK.

---

## If someone says yes

Send this back (edit as needed):

> Thanks. What happens: you send receipts, I run them on devnet with test USDC, so no real money. Receipts are stored privately. Nothing public shows your details unless you say so; by default I'll show only amount, category and status. I can delete everything on request. Is that OK, and may I mention [hub/club] by name afterwards?

Keep a log as you go (copy into `docs/LEARNINGS.md`):

| When | Who | What they said (their words, or marked as paraphrase) | OK to name them? | OK to show receipts? |
|---|---|---|---|---|

Only claim in README, SUBMISSION.md or the video what this log supports. Zero replies is fine: say "synthetic receipts" and do not imply users. Pain evidence you may cite today is institutional only (Kellogg and Carleton reimbursement pages, per research 06); there is no social-media evidence.

---

## 60-second spoken walkthrough: Project Feedback Session (Sat 28 Nov, 18:30-20:30 IST)

About 150 words. Rehearse out loud with a stopwatch. If you run long, cut the "bigger claim" beat. Square brackets are things to fill or delete based on what is actually live that evening.

**[0:00] Hook.**
"Hi, I'm [name]. Club treasurers spend weeks chasing receipts, and sponsors can't see where the money went. [SCREEN: Kitty home]"

**[0:08] What it is.**
"Kitty is a treasury where members file a receipt and an AI agent checks it, but a Solana program makes the decision stick."

**[0:16] Live: small claim.**
"I upload this receipt. [SCREEN: pipeline view] The agent reads it, checks the arithmetic, the date, duplicates and the club's rules, then attests on-chain. It's under the auto-pay limit, so USDC goes straight to the member. [SCREEN: explorer link]"

**[0:36] Live: bigger claim.**
"A bigger one gets flagged and waits for approvers. [SCREEN: approvals] Two of three sign, then the program pays. [If the APK is ready: 'I can sign from an Android phone.']"

**[0:46] Why it's safe.**
"The guardrails are in the program, not the AI. The agent can only attest, the payee is fixed, and a duplicate receipt fails on-chain."

**[0:54] Honest close and ask.**
"This is devnet. [Name what is simulated.] My question for you: which control would you trust first?"

**Three questions to ask the mentors or judges** (pick one if time is short)
1. Which control would you want before letting an AI approve any spend?
2. What would a sponsor need to see to trust a spend report?
3. What is the one thing in this demo you would not believe without more proof?

**Do not say:** "first", "only", "nobody does this" (say "we didn't find another"); any user count or partner that did not happen; "detects AI-generated receipts" (say "checks arithmetic, duplicates and limits"); that Pollar ramps or SAS are live if they are simulated or roadmap.

**Write down** every piece of feedback in `docs/LEARNINGS.md` right after the session, with the time and who said it.
