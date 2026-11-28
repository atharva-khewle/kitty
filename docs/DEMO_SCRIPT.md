# Demo script: Kitty (2:00 maximum, local demo)

Updated 28 Nov 2026. This script is for the **local** run: nothing is deployed, so there is no live link and no devnet. Two screens: a laptop (web dashboard and public proof page at http://localhost:3000) and a phone (the Kitty app on an Android emulator with the Solana Mobile fake wallet, or a USB phone). Everything on screen must come from the running product, not slides.

Planned length 1:54, so there are 6 seconds under the 2:00 cap. The video itself is not recorded yet `[TBD: video link]`.

**Rules for the take**

- Show only what the code does. Mock and simulated values keep their label in the frame.
- Receipt reading is in **mock mode** unless the founder has set `ANTHROPIC_API_KEY`. Say so on screen and in the voice-over (VO-2). The phone verdict card already says "MOCK MODE".
- Receipts are synthetic test receipts (each carries a "SYNTHETIC TEST RECEIPT" footer). Say "synthetic".
- The USDC is a local test mint, not real money. Say "test USDC".
- No keys, `web/.env.local`, wallet files under `keys/` or user-folder paths on screen.
- Do not open the "Submit + attest + payout tx" link. It points at a local validator and will not load.

## Timing and shot list (total 1:54)

| Time | Beat | Shot | What the viewer sees | Voice-over |
|---|---|---|---|---|
| 0:00 to 0:10 (10 s) | Problem | S1 (0:00 to 0:10) | Laptop: landing page at http://localhost:3000. The demo club "Dev3pack Build Station — Demo" is featured | VO-1 |
| 0:10 to 0:38 (28 s) | File a receipt on the phone, AI check, auto-pay | S2 (0:10 to 0:16) | Phone, Claim tab: pick `snack-box.jpg` with "Browse files instead", category Food, amount 6.80 USDC. Zoom on the category chips and "Left in this budget" | VO-2 |
| | | S3 (0:16 to 0:24) | Submit. The pipeline steps stream in order. Zoom on the step list | |
| | | S4 (0:24 to 0:33) | Verdict card: Approve, risk 7/100, reasons, "MOCK MODE" text, "Paid automatically". Hold on the "MOCK MODE" and "Mock AI" lines | |
| | | S5 (0:33 to 0:38) | Laptop: club dashboard. The feed updated, the budget moved, the claim shows Paid. Hold on the transaction link text, do not open it | |
| 0:38 to 0:56 (18 s) | Two flagged claims | S6 (0:38 to 0:47) | Phone, Approvals tab: the 18.00 USDC bar bill, "AI flagged", reason "blocked keyword" (beer) | VO-3 |
| | | S7 (0:47 to 0:56) | The AI-forged dinner receipt: reason "ai generated image", risk 92. Hold on the reason and the score | |
| 0:56 to 1:24 (28 s) | 120 USDC, 2-of-2 approval | S8 (0:56 to 1:02) | Phone, Approvals tab: the 120.00 USDC hall hire claim (Venue), reason "above auto pay limit", "Approvals: 0 of 2" | VO-4 |
| | | S9 (1:02 to 1:09) | Laptop terminal, command already typed: `npm run demo:approve -- <claimId> approver1`. Press Enter. Show the terminal output, then the claim at 1 of 2 on the phone or dashboard | |
| | | S10 (1:09 to 1:17) | Phone: tap "Approve and sign". The fake wallet's SIGN TRANSACTION screen appears. Tap AUTHORIZE. Zoom on the wallet screen | |
| | | S11 (1:17 to 1:24) | Phone: the card flips to Paid with a "Payout tx" link. Laptop dashboard: 2 of 2, Paid | |
| 1:24 to 1:44 (20 s) | Public proof page and hash check | S12 (1:24 to 1:30) | Laptop: proof page at `/c/<clubId>/proof`: budgets, totals, claims list | VO-5 |
| | | S13 (1:30 to 1:40) | Click Verify on the 120 USDC claim. Zoom on the result line and the hash row | |
| | | S14 (1:40 to 1:44) | Hold on the verified row. If a row shows "simulated", leave its badge in the frame | |
| 1:44 to 1:54 (10 s) | Close | S15 (1:44 to 1:49) | README top on the laptop: the status line and the test-results table (48 of 48 program tests, 341 agent tests, 19 of 19 end to end) | VO-6 |
| | | S16 (1:49 to 1:54) | End card: repo `[TBD: GitHub URL]`, MIT licence. No live link `[TBD: pending founder go-ahead]` | |

Cut order if a take runs long: S14, then S5, then S3.

## Voice-over

About 225 words, which fits 1:54 at a normal speaking pace. VO-1 and VO-6 are the tightest, at about 2.3 words per second: trim a clause if a rehearsal runs long. Re-time it aloud before recording.

- **VO-1 (0:00 to 0:10).** Club treasurers reimburse receipts from chat photos and spreadsheets. When a sponsor asks where the money went, the answer is a folder.
- **VO-2 (0:10 to 0:38).** A member files a claim on the phone: a synthetic test receipt, a category, an amount in test USDC. Receipt reading is in mock mode here, because no Claude key is set, and the screen says so. The checks and the chain are real. Code decides, the agent attests on Solana, and this small, clean claim is paid straight away.
- **VO-3 (0:38 to 0:56).** Two other claims wait for a person. A bar bill hits the blocked keyword, beer. This synthetic receipt carries an AI-generator content credential, risk 92. The agent can flag them, but it can never pay them.
- **VO-4 (0:56 to 1:24).** A 120 USDC claim is above the auto-pay limit, so it needs two of two approvers. Approver one signs from the laptop. The second approver signs on the phone with one Mobile Wallet Adapter signature. The program counts both, and only then pays, to the address the admin fixed for this member. Nobody can approve their own claim.
- **VO-5 (1:24 to 1:44).** Anyone can open the public proof page. It recomputes each verdict hash in the browser and compares it with the hash on chain. Receipt files stay private.
- **VO-6 (1:44 to 1:54).** This ran on one laptop, with a local validator and test USDC. Nothing is deployed yet. Kitty is open source under MIT.

**Voice-over wording changes by fallback.** If an Anthropic key is set and a live run has been checked, VO-2 says "Claude reads the receipt" and the "MOCK MODE" holds are dropped. If the Verify row shows "simulated", VO-5 says so. Change the wording to match what is on screen.

## Pre-demo checklist

Run these in order, in Git Bash from the repo root. Everything is local.

### 1. Bring the stack up

- [ ] Program built: `target/deploy/kitty.so` exists. If not: `bash docker/run.sh "anchor build"`.
- [ ] Chain: `bash scripts/localnet.sh up` (Agave test validator in Docker, fresh ledger).
- [ ] Database: `npx supabase start`.
- [ ] Web app: `cd web && npm run dev` (http://localhost:3000). First time on a fresh clone: `npm install`, `cp -n .env.example .env.local`, fill the Supabase keys and `FINGERPRINT_KEY`, then `npm run seed:local`.
- [ ] Keys: leave `ANTHROPIC_API_KEY` and `FIRECRAWL_API_KEY` unset for a mock-mode take. Never show `web/.env.local`.
- [ ] Demo state: `cd web && npm run demo:reset` (about 2 minutes, restarts the validator and resets the database). Note what it prints: the club id, the invite code and join link, the proof page URL, and the id of the pending 120 USDC claim.
- [ ] Check the demo state: 3 claims Paid (cafe 4.90, printing 10.50, cab 15.00), the 120 USDC claim at 0 of 2, the bar bill and the AI-forged dinner receipt flagged, the duplicate cafe receipt rejected, vault 1,500 USDC.

### 2. Phone

- [ ] Emulator running (Android 15, x86_64) with the Solana Mobile fake wallet installed, and `dist/kitty-x86_64.apk` installed (`ABIS=x86_64 bash scripts/build-apk.sh` builds it). For a USB phone: `dist/kitty-arm64-v8a.apk`, which has not been run on real hardware.
- [ ] `bash scripts/phone-setup.sh` (adb reverse for 3000, 8899, 8900). Run it again after replugging the phone or restarting adb.
- [ ] Open the app, connect, enter the invite code and tap "Request to join". Note the shortened wallet on the Activity tab (for example `hfkT..9E9v`). Then `cd web && npm run demo:phone -- hfkT..9E9v` (the short form is matched against the club's join requests; a full public key works too). The fake wallet issues a NEW account after Disconnect, so run `demo:phone` again whenever you reconnect. This makes the phone an approver (replacing approver 2) and a member. Run it after `demo:reset`, because a reset wipes the chain.
- [ ] In the app, join the demo club with the invite code (or the `kitty://join/<code>` link).
- [ ] Put `agent/fixtures/snack-box.jpg` on the phone, for example `MSYS_NO_PATHCONV=1 adb push agent/fixtures/snack-box.jpg /sdcard/Pictures/` (Git Bash rewrites paths without `MSYS_NO_PATHCONV=1`). In the app use "Browse files instead", not Gallery: the Gallery picker hides file names, and the mock reader keys on the file name.
- [ ] Do Not Disturb on. Record the phone with `adb shell screenrecord` or the emulator's own recorder `[TBD: choose the recording tool]`.

### 3. Laptop

- [ ] Browser at 1440 by 900, bookmarks bar hidden, notifications off. Tabs: the landing page, the club dashboard `/c/<clubId>`, the proof page `/c/<clubId>/proof`.
- [ ] Terminal with a large font, the prompt trimmed so the Windows user name does not show. The command is pre-typed in `web/`: `npm run demo:approve -- <claimId> approver1` (claim id from the `demo:reset` output). It must not be run before the take.
- [ ] Fallback for S9: on the web, wallet menu, Local dev wallet, approver1, then Approve on the claim.

### 4. Receipts and claims to use

- [ ] Live on the phone: `snack-box.jpg`, Food, 6.80 USDC. The fixtures README says it is clean and auto-approves (about 6.88 USD). The claim must not exceed the receipt total in USD.
- [ ] Already in the demo club, shown not filed: the bar bill (beer, 18.00 USDC), the AI-forged dinner receipt (30.00 USDC, risk 92) and the 120 USDC hall hire claim.
- [ ] Retakes: `snack-box.jpg` can be filed once per demo state, because its fingerprint is burned. For a retake, either run `demo:reset` again (the invite code changes, so run `demo:phone` and join again) or file a copy named `snack-box~take2.jpg`. The `~token` trick works only in mock mode.
- [ ] Receipt dates are printed on the images. If the take is days after the fixtures were made, regenerate them (`cd agent && npm run fixtures -- YYYY-MM-DD`), or the date-window check will flag them as stale.

### 5. What to zoom

- [ ] The pipeline step list and each step's status.
- [ ] The verdict card: reasons, risk bar, "MOCK MODE" and "Mock AI" lines.
- [ ] The flagged reasons: "blocked keyword", "ai generated image", risk 92.
- [ ] "Approvals: 0 of 2" before, Paid with "Payout tx" after.
- [ ] The fake wallet's SIGN TRANSACTION screen.
- [ ] The Verify result line and the hash row.

### 6. Timing and audio

- [ ] Rehearse the whole run with a stopwatch at least twice. Target 1:54, hard cap 2:00.
- [ ] Time `demo:approve` on this machine, and adjust S9 if it takes longer than 7 seconds.
- [ ] Record the voice-over in a quiet room, separate from the screen capture.
- [ ] Record three full takes. Keep one full-length safety recording.
- [ ] Check the exported file runs 2:00 or less in a media player.

### 7. Honesty check before export

- [ ] Every on-screen claim maps to a file named in `README.md` or `docs/SUBMISSION.md`.
- [ ] "MOCK MODE" is visible while the receipt is read, and VO-2 says it.
- [ ] Before the take, open the proof page and click Verify once. The proof page has not been screenshot-tested in a browser in this build `[TBD: web screenshots]`. The end-to-end run does check that the on-chain hash equals the hash of the stored verdict. Say only what the page shows.
- [ ] Say "test USDC" and "synthetic receipt". Say "local validator". Do not say devnet.
- [ ] "Claude", "Firecrawl" and "Verified on-chain" appear only if that path actually ran in the take. Claude and Firecrawl have not run live yet, so leave them out of the voice-over until they have.
- [ ] "Pollar" does not appear. It is not integrated.
- [ ] The Seeker badge does not appear. It is not verified on a Seeker wallet.

### 8. Fallbacks

- [ ] Phone fails live: play the recorded clip and show "recorded run" on screen.
- [ ] A wallet error on the phone shows inline with "Try again". Tap it, and keep the take if it works.
- [ ] Laptop approval fails: use the web fallback in S9.
- [ ] Validator or database stops: run `demo:reset` again (about 2 minutes) and redo the phone setup.
- [ ] An Anthropic key is set but untested: unset it for the take (the live path has not been run), or run a rehearsal first and change VO-2.
- [ ] Hosted link not ready: there is none. The close says "local" and "not deployed yet", as in VO-6.
