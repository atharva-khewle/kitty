# Demo script: Kitty (2:00 maximum)

Draft, 28 Nov 2026. Everything on screen must come from the running product, not slides. Simulated parts keep their "simulated" badge in the frame, and the voice-over says so when it matters.

**Rules for the take**

- Show only what the code does. If a value is simulated, the badge stays visible.
- Synthetic receipts are called synthetic, on screen and in the voice-over.
- No keys, wallet secrets, personal data or user-folder paths on screen.
- Target 1:50 so there is a buffer under the 2:00 cap.

## Timing and shot list

| Time | Beat | Shot | What the viewer sees | Voice-over |
|---|---|---|---|---|
| 0:00 to 0:15 | Problem | S1 (0:00 to 0:15) | Web landing page, problem line and one-liner (`web/src/app/page.tsx`) | VO-1 |
| 0:15 to 0:40 | Receipt to verdict to auto-pay | S2 (0:15 to 0:20) | Android claim screen: camera on a receipt. Zoom on category chips and remaining budget (`mobile/src/app/(tabs)/claim.tsx`) | VO-2 |
| | | S3 (0:20 to 0:27) | Submit. Pipeline steps stream in order: ingest, extract, validate, FX, checks, decide, hash. Zoom on the step list | |
| | | S4 (0:27 to 0:33) | Verdict card: approve, risk bar, reasons, verdict hash. Zoom on the hash line and any "simulated" badge | |
| | | S5 (0:33 to 0:40) | Split screen: web club dashboard. Feed updates live, budget bar moves, claim shows Paid. Zoom on the transaction link (`web/src/app/c/[clubId]/page.tsx`) | |
| 0:40 to 1:00 | Large claim, phone alert, approval, payout | S6 (0:40 to 0:45) | Claim above the auto-pay limit. Verdict shows `ABOVE_AUTO_PAY_LIMIT` (info). Status: awaiting approvals | VO-3 |
| | | S7 (0:45 to 0:50) | Approver phone shows the in-app alert: a claim needs approval (`mobile/src/features/notifications/notifications.ts`) | |
| | | S8 (0:50 to 0:55) | Approve on the phone. The MWA wallet prompt appears. Zoom on the wallet prompt (`mobile/src/app/(tabs)/approvals.tsx`) | |
| | | S9 (0:55 to 1:00) | Dashboard: approval count against threshold, then the Paid event and the payout transaction link | |
| 1:00 to 1:10 | AI-forged receipt flagged | S10 (1:00 to 1:04) | Upload the synthetic signed fixture `agent/fixtures/cafe-bill-c2pa-signed-synthetic.jpg`. Its footer says SYNTHETIC | VO-4 |
| | | S11 (1:04 to 1:10) | Verdict card: flag. Reason `AI_GENERATED_IMAGE` (block). Status: not paid. Zoom on the reason and risk score | |
| 1:10 to 1:30 | Proof of spend, Verify | S12 (1:10 to 1:15) | Public proof page: budgets, totals, claims list (`web/src/app/c/[clubId]/proof/page.tsx`) | VO-5 |
| | | S13 (1:15 to 1:25) | Click Verify on a paid claim. Zoom on the result line and the hash row | |
| | | S14 (1:25 to 1:30) | A simulated row, if the take has one, with its badge. If the take is live, hold on the verified row | |
| 1:30 to 1:50 | Tracks | S15 (1:30 to 1:35) | Architecture diagram, rendered from the README mermaid block | VO-6 |
| | | S16 (1:35 to 1:40) | Program code: `programs/kitty/src/instructions/agent_attest.rs`, the auto-pay guard. Hold on the `require!` and `has_room` lines | |
| | | S17 (1:40 to 1:45) | Supabase RLS, or `supabase/migrations/0001_init.sql` if the hosted project is not ready | |
| | | S18 (1:45 to 1:50) | Firecrawl call in the pipeline log for a claim. Pollar shot only if Pollar is integrated before freeze | |
| 1:50 to 2:00 | Ask and links | S19 (1:50 to 1:55) | Repository page with the README and the MIT licence visible | VO-7 |
| | | S20 (1:55 to 2:00) | Live link on screen, then the end card with the links | |

## Voice-over

Word counts are approximate. The total must stay at or under 260 words.

- **VO-1 (0:00 to 0:15).** Club treasurers reimburse receipts from chat photos and spreadsheets. Sponsors ask where the money went, and the answer is a folder of receipts.
- **VO-2 (0:15 to 0:40).** A member photographs a receipt. Claude extracts the fields. Code runs the checks: arithmetic, dates, caps, duplicates, sanctions. The agent attests the verdict on Solana, and a small, clean claim is paid in USDC straight away.
- **VO-3 (0:40 to 1:00).** A larger claim waits. The approver's phone gets an alert. One wallet signature approves it. The program pays only when the threshold is met, and only to the payout address the admin fixed.
- **VO-4 (1:00 to 1:10).** This receipt carries an AI-generator content credential. The verdict flags it, so it never pays automatically.
- **VO-5 (1:10 to 1:30).** Anyone can open the club's proof page. It recomputes each verdict hash in the browser and checks it against the chain. Simulated rows say so.
- **VO-6 (1:30 to 1:50).** Solana holds the vault, the budgets and the approvals. Firecrawl reads web receipts and screens vendors. Supabase stores the live feed and private receipts. Claude reads photos and writes the policy rules. Kitty is open source under MIT.
- **VO-6 optional line, only if Pollar is integrated.** Members without a crypto wallet sign in with email through Pollar.
- **VO-7 (1:50 to 2:00).** The repo and the live link are on screen. We are asking for judges' feedback, and a club treasurer to pilot Kitty with us. `[TBD: founder confirms the ask]`

**Voice-over wording changes by fallback.** If the Claude key is not set, the take shows the "MOCK MODE" badge, and VO-2 says "a mock reader extracts the fields". If the receipt is a synthetic fixture, VO-2 says "a synthetic test receipt". Change the wording to match what is on screen.

## Rehearsal checklist

### 1. Data to pre-seed

- [ ] Local validator running: `bash scripts/localnet.sh up`. Program built first: `bash docker/run.sh "anchor build"`. `[TBD: devnet instead, if deployed by then]`
- [ ] Test USDC mint and demo club created by a seed script. `[TBD: seed script is not in scripts/ yet]`. Name the demo club `[TBD: demo club name]`. Do not use a real club's name.
- [ ] Budgets: at least one category with a cap and a period. Cap `[TBD amount]`. Use the period setting the viewer will not see change mid-take.
- [ ] Blocked keyword `alcohol` in the policy, which matches the default test policy in `agent/fixtures/README.md`.
- [ ] Auto-pay limit `[TBD amount]`. The small claim must fall under it. The large claim must fall over it. For the approval beat, lower the limit before recording, or use a second club.
- [ ] Approvers and members: `[TBD wallets]`. Choose threshold 2 only if both approver wallets can sign on camera. If not, use threshold 1 and do not say "two approvers".
- [ ] Vault funded with `[TBD test USDC amount]`.
- [ ] Fixtures regenerated for the day of the take: `cd agent`, then `npm run fixtures -- YYYY-MM-DD`. Receipt dates are printed on the images, and the date-window check flags old ones.
- [ ] Keys in `web/.env.local`: `ANTHROPIC_API_KEY`, `FIRECRAWL_API_KEY`, `FINGERPRINT_KEY`, and the chain variables from `web/.env.example`. Never show keys on screen.

### 2. Receipts to use

- [ ] Small, clean claim (auto-pay): `agent/fixtures/cafe-bill.jpg`. The fixtures README expects approve, about 4.90 USD. The claim amount must not exceed the receipt total in USD.
- [ ] Large claim (approval): the same cafe receipt, with the auto-pay limit below the claim amount.
- [ ] AI-forged receipt: `agent/fixtures/cafe-bill-c2pa-signed-synthetic.jpg`. Its C2PA content credential is signed by a throwaway test CA. Say "content credential", not "proof".
- [ ] Optional B-roll, 5 seconds, only if time allows: resubmit `cafe-bill.jpg` and show the duplicate rejected, with reason `DUPLICATE_RECEIPT_HASH`.
- [ ] Optional, only if time allows: one question in the Ask the Treasury panel on the proof page, with the cited claim IDs on screen. The answer must be labelled MOCK if no Claude key is set.
- [ ] Real paper receipt, if the founder supplies one: blur names, card digits, addresses and any personal ID before it goes near the video. If the real receipt is used, the VO can say "a receipt". Otherwise call it synthetic.

### 3. Screens and windows

- [ ] Laptop browser at 1440 by 900. One window for the club dashboard, one tab for the proof page. Bookmarks bar hidden. Notifications off.
- [ ] Phone: Android device or emulator with the APK installed. `[TBD: APK build and install]`. Do Not Disturb on, with only Kitty alerts allowed. Record the screen with `adb screenrecord` or another tool `[TBD: choose tool]`.
- [ ] Editor and terminal for code shots: large font. Crop or hide the path, because `C:\Users\sohail.shaikh_eyewa\...` shows the Windows user name. A clean clone path is better.
- [ ] Localnet explorer links need `?cluster=custom&customUrl=...`, which a judge cannot open from the live link. Use a devnet explorer link after deploy, or show the transaction signature on screen. `[TBD]`

### 4. What to zoom

- [ ] Pipeline step list and each step's status.
- [ ] Verdict card: reasons, risk bar, verdict hash line.
- [ ] Any "simulated" or "MOCK MODE" badge, held long enough to read.
- [ ] Transaction link or signature.
- [ ] The Verify result line and its tick.
- [ ] The budget bar and the event feed entry.
- [ ] The MWA wallet prompt text.
- [ ] `require!` and guard lines in the program source.

### 5. Timing and audio

- [ ] Read the voice-over aloud at least twice to time it. Target 1:50.
- [ ] Record the voice-over in a quiet room, separate from the screen capture.
- [ ] Record three full takes. Keep one full-length safety recording, in case a live step fails on the day.
- [ ] Check the exported file runs 2:00 or less in a media player.

### 6. Honesty check before export

- [ ] Every on-screen claim maps to a file named in `README.md` or `docs/SUBMISSION.md`.
- [ ] Every simulated value has its badge in the frame.
- [ ] "Claude", "Firecrawl", "Supabase", "MWA" and "Verified on-chain" appear only if that path actually ran in the take. If not, say so.
- [ ] "Pollar" appears only if it is integrated. Otherwise the Pollar shot and line are removed.
- [ ] Synthetic receipts are labelled SYNTHETIC on screen or called synthetic in the voice-over.

### 7. Fallbacks

- [ ] Phone fails live: play the recorded clip and show "recorded run" on screen.
- [ ] Chain is unavailable: the web app switches to simulated mode, and the take says so.
- [ ] Claude key missing: "MOCK MODE" badge on screen, and the VO changes as described above.
- [ ] Hosted link not ready: show the local app and say "local build" in VO-7.
