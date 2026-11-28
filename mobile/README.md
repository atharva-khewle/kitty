# Kitty mobile

Android app for **Kitty** (AI-checked treasury and reimbursements for student clubs).

- **Members**: snap a paper receipt with the camera, pick a category, enter the USDC amount, submit. The AI
  agent checks it and the verdict (decision, risk, reasons, tx links) shows up live on the phone.
- **Approvers**: get an in-app alert when a claim needs them, review the AI check and the receipt, then
  approve with one tap and one Mobile Wallet Adapter (MWA) signature, or reject.

Native Expo / React Native (no webview). Started from the official Solana Mobile template:

```bash
npx solana-mobile@latest create mobile --template expo-kit-anchor --package-manager npm --skip-git
```

(`solana-mobile` CLI 0.6.0, template `gh:solana-mobile/templates/mobile/expo-kit-anchor`.)
Stack from the template: Expo SDK 58, React Native 0.88, React 19.3, expo-router, Uniwind (Tailwind), `@solana/kit` 8,
`@wallet-ui/react-native-kit` 4.4 (MWA), Codama client generation, `react-native-quick-crypto` polyfill. The template's
`anchor/` folder, `metro.config.js`, `polyfill.js`, `src/features/{account,network}` and `src/components/app-address-link.tsx`
are kept; the counter demo was replaced by the Kitty screens.

## Screens

| Route               | What it does                                                                                                                                                                                                                                                                                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/` Connect         | MWA `connect()` (authorize), then one sign-in signature. Shows the cluster (Devnet / Localnet switch from the template), API and RPC URLs, and whether the web app runs a live chain or a simulation.                                                                                                                                                              |
| `/club`             | Enter an invite code, a pasted `kitty://join/CODE` link, or a club id. Invite codes show the club's rules and let you **request to join** (the admin activates you).                                                                                                                                                                                               |
| `/join/[code]`      | Deep link `kitty://join/<code>` (works from a cold start).                                                                                                                                                                                                                                                                                                         |
| `/(tabs)/claim`     | Camera (`expo-camera`) or gallery (`expo-image-picker`), category chips from the club's budgets (with remaining budget), USDC amount, note. Submit shows the live pipeline steps, then the verdict card: decision, risk bar, reasons, summary, status and Explorer links. A claim that cannot be sent yet waits in an **offline queue** with a banner (see below). |
| `/(tabs)/approvals` | Claims awaiting a decision, with AI check, receipt photo (on demand), approval progress. **Approve** builds `approve_claim`, signs and sends it with MWA. **Reject** builds `reject_claim(reason_code)`. Pull to refresh. `kitty://approve/<claimId>` or a tapped alert scrolls to and highlights a claim.                                                         |
| `/(tabs)/activity`  | Feed from the API's `events`. Polls every 5 s, or Supabase realtime when the API advertises credentials. Pull to refresh. "In-app alerts (local notifications)" card. Wallet, cluster, club and Seeker status; **tap the wallet address to see it in full and copy it** (for `npm run demo:phone`).                                                                |

## Run it (development build)

Expo Go **cannot** run MWA. Use a dev build (`expo-dev-client`) or an APK on a real device or an emulator that has an
MWA wallet (Seed Vault on a Seeker, Phantom, Solflare, or the Solana Mobile fake wallet:
`npx solana-mobile@latest device install fakewallet`).

Prerequisites for the native build (not needed for `tsc`, tests or `expo export`): JDK 17+, Android SDK
platform 37, build-tools 37.0.0, NDK 27.1.12297006 (these come from React Native 0.88; Gradle 9.4.1 and AGP 9.2.1 are
downloaded by the wrapper).

```bash
cd mobile
npm install
# backend first (repo root): local validator + program (docker), then the web app on :3000 (see root docs)
npm run android      # expo run:android: prebuild + Gradle + install the dev build, starts Metro
npm run dev          # Metro only (dev client already installed): expo start --dev-client
```

Local APK without any cloud service (no EAS, nothing leaves the machine), from the repo root:

```bash
bash scripts/build-apk.sh                 # dist/kitty-arm64-v8a.apk (real phones, judges)
ABIS=x86_64 bash scripts/build-apk.sh     # dist/kitty-x86_64.apk (Android emulator)
adb install -r -g dist/kitty-arm64-v8a.apk
```

(It runs `expo prebuild` once, then `gradlew assembleRelease` with a capped worker count; the APK is debug-signed, fine for
sideloading. See the script header for the Windows short-path trick.)

### Pointing the phone at the PC (`adb reverse`)

The app talks to `http://localhost:3000` (API) and `http://localhost:8899` (RPC) by default. `adb reverse` makes
"localhost" on the phone mean "this PC", for the emulator and for a USB phone alike:

```bash
scripts/phone-setup.sh              # adb reverse tcp:3000, 8899, 8900 and prints the next steps
scripts/phone-setup.sh --supabase   # also 54321: only for live Activity updates (otherwise it polls every 5 s)
```

The phone needs **only the API host** for uploads and receipts: the photo is `PUT` to `/api/upload-url` (the API writes it
to the private Supabase bucket with the service role) and receipt links come from `/api/receipt-file`. 8899 and 8900 are
needed by the app (RPC + websocket) **and by the wallet**, which submits the transactions itself (the Solana Mobile fake
wallet does it from the phone's `localhost`). Re-run the script after replugging the phone or restarting adb.

### Environment variables (all optional, read at bundle time)

| Variable                                                    | Default                 | Meaning                                                                                         |
| ----------------------------------------------------------- | ----------------------- | ----------------------------------------------------------------------------------------------- |
| `EXPO_PUBLIC_API_URL`                                       | `http://localhost:3000` | The web app (Next.js). For a phone on Wi-Fi use the PC's LAN address or a public host.          |
| `EXPO_PUBLIC_SOLANA_RPC_URL`                                | `http://localhost:8899` | Cluster RPC. A URL containing `devnet` selects Devnet, anything else Localnet (ws = port 8900). |
| `EXPO_PUBLIC_APP_URI`                                       | the API URL             | `identity.uri` shown by the wallet; the icon is `favicon.ico` relative to it.                   |
| `EXPO_PUBLIC_KITTY_PROGRAM_ID`                              | from `GET /api/config`  | Override the program id. Normally not needed: the web app advertises it.                        |
| `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` | from `GET /api/config`  | Override the realtime credentials. Without any (or unreachable), the app polls every 5 s.       |
| `EXPO_PUBLIC_AUTH_MODE`                                     | `session`               | `request` makes the wallet sign every API request (see below).                                  |
| `EXPO_PUBLIC_SEEKER_RPC_URL`                                | public mainnet RPC      | Mainnet RPC used for the Seeker Genesis Token check.                                            |

Release builds allow cleartext HTTP (`expo-build-properties`, `usesCleartextTraffic`) so local `http://` backends work;
use HTTPS for anything public. Development build instead of an APK: `npm run android` / `npm run dev` with the same
variables.

## Offline-safe claims (the queue)

Filing a claim is: wallet sign-in, upload the photo (`upload-url` + PUT), then `POST /api/claims` (the only step that creates the
claim and sends the transactions). What happens when something fails depends on how far the request got
(`src/kitty/send-errors.ts`, `classifyFailure`):

| Failure                                                                                                                                                          | What the app does                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Before the claim request reached the server: photo unreadable, upload failed, API unreachable (connect phase of the claim POST), upload answered 5xx / 408 / 429 | The claim is **queued**: the photo is copied into the app's document directory (`expo-file-system`), the fields go to AsyncStorage (key `kitty.claimQueue.v1`), one entry per claim with a client id and `createdAt`. The Claim tab shows "1 claim waiting to send" with **Send now** and **Discard**.                                                                                                                                                      |
| The claim request went out but no answer came back (timeout, connection dropped, stream cut)                                                                     | **Never resent automatically** (the server would see a duplicate receipt). The entry shows "Sent — not confirmed" with **Check Activity** (looks for a claim with the same amount and category, same member, created after the attempt) and **Discard**; after a check that found nothing, **Send again anyway** (with a warning). If the app dies while the request is in flight, the next start turns the entry into "Sent — not confirmed" the same way. |
| The server answered with an error (400 / 401 / 403 ..., or "claim failed"), or the wallet declined to sign                                                       | The existing red card with **Try again** / **Dismiss**. Inside the queue such an entry is marked "not accepted": it is not retried by the timer, only by **Send now**.                                                                                                                                                                                                                                                                                      |

Retries (`src/kitty/claim-queue.ts`, wired in `src/features/claims/claim-queue-provider.tsx`): when the app returns to the foreground
and every 30 s while it is open, per-claim backoff (0, 30 s, 1 min, 2 min, 4 min, then 5 min between automatic attempts; the foreground
retry ignores the backoff). An entry is never sent twice at once. The timer never opens a wallet prompt: without a live session it
waits, and **Send now** may ask the wallet to sign in. Entries belong to the wallet that filed them. The logic is unit-tested
(`src/kitty/claim-queue.test.ts`: state transitions, no double send, "not confirmed" never auto-resent, crash recovery, backoff,
matching).

## Deep links

| Link                        | Opens                                                                                                                                                                                                                                                    |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kitty://join/<code>`       | the join screen for that invite code (file route `src/app/join/[code].tsx`)                                                                                                                                                                              |
| `kitty://approve/<claimId>` | the Approvals tab, scrolled to that claim with an amber highlight (`src/app/+native-intent.ts` rewrites it to the tab; the claim id travels in `src/kitty/pending-approval.ts`, so it also works from a cold start while the wallet is still connecting) |

Tapping the local "Claim needs your approval" notification does the same as the approve link (the notification carries the claim
id and the link in its `data`). The Activity tab's "Send test alert" posts such a notification for the first claim waiting for a
decision. Try a link on a device:

```bash
adb shell am start -a android.intent.action.VIEW -d "kitty://approve/<claimId>" app.kitty.club
adb shell am start -a android.intent.action.VIEW -d "kitty://join/<code>" app.kitty.club
```

## The MWA flow

1. **Connect**: `useMobileWallet().connect()` opens the wallet; the user authorizes Kitty for the selected cluster
   (`solana:localnet` or `solana:devnet`). We get the wallet address.
2. **Sign in** (one `signMessages` request, no funds move): the wallet signs the fixed text
   `Sign in to Kitty ... Valid until ...`. The API verifies it and the app keeps the result as a session (about 1 h)
   sent as `x-kitty-session`. The session is stored in `expo-secure-store` (Android Keystore) for that wallet and
   reused after a cold start until it expires, so the wallet is not asked to sign again. This also unlocks the private
   claim fields (member, note, receipt) for members and approvers. If declined, the app asks again the first time it
   needs it. The app presents itself to the wallet as `{ name: 'Kitty', uri: <API url>, icon: 'favicon.ico' }`.
   `EXPO_PUBLIC_AUTH_MODE=request` switches writes to the stricter scheme: every request is signed with
   `x-kitty-wallet / x-kitty-ts / x-kitty-sig` = ed25519 over `kitty:${ts}:${sha256hex(body)}`.
3. **File a claim**: `POST /api/upload-url` with `via: "api"` -> `PUT` the photo to the returned API URL (the server
   streams it into the private bucket) -> `POST /api/claims` (NDJSON stream of the AI pipeline steps, ending with the
   verdict). The server relays `submit_claim` + `agent_attest` (the member needs no SOL). No wallet prompt after
   sign-in. If a step fails the form keeps its photo and values and shows the error with a **Try again** button.
4. **Approve / reject**: `buildApproveClaimInstruction` (in `src/kitty/program.ts`) reads the on-chain Club and Claim
   accounts, derives the budget PDA and the payee ATA (payee comes from the Claim, fixed at submission), then
   `signAndSendTransactionMessageWithSigners` hands the transaction to the wallet. The wallet signs **and submits**;
   the app waits until it is foregrounded again, confirms the signature, then `POST /api/claims/[id]/decision` with the
   tx signature so the dashboard syncs. When enough approvers have signed, the same transaction pays out of the vault.
   A wallet failure (declined, or `CancellationException` when the wallet cannot submit) shows a readable message on the
   claim with **Try again** / **Dismiss**.

## Real vs simulated

|                                                                                   | Real                                                                | Simulated / depends on the backend                                                                                                                                  |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Wallet connect, `signMessages`, sign-and-send of `approve_claim` / `reject_claim` | yes (needs an MWA wallet)                                           |                                                                                                                                                                     |
| PDA derivation, account decoding, instruction layout                              | yes, unit-tested against the program source                         |                                                                                                                                                                     |
| Camera capture, upload, AI verdict, activity feed                                 | yes                                                                 | The verdict is only as real as the web agent: `GET /api/config` says `agent: mock` or `real`; the app labels a mock extractor on the verdict and in Settings.       |
| On-chain submit / attest / payout                                                 | yes when the web app reports `chain: live`                          | When it reports `simulated` the server mirrors the rules off-chain: the app skips the wallet transaction, only records the decision, and labels claims "Simulated". |
| Notifications                                                                     | local only (see below)                                              | Remote push (FCM) is not implemented: needs a Firebase project and `google-services.json`.                                                                          |
| Seeker badge                                                                      | real on-chain check on mainnet (`@solana-mobile/skr-genesis-token`) | Needs a Seeker wallet; fails soft to "no badge". Shown as "Verified Seeker approver" only for approvers of the club.                                                |

## Notifications

"In-app alerts (local notifications)": while the app is alive it polls the club; when a claim that needs this
wallet's approval appears (approver, not yet approved) it posts a local `expo-notifications` notification once per
claim. The first load for a club only records a baseline, so old claims never flood the phone. Android 13+ asks for
the notification permission on first use (Activity tab has Enable / Send test alert).

## Appeals and fingerprint-gated approvals

**Appeals.** When the AI flags a member's claim, the member can appeal once with a short plain-text note (1-280
characters, control characters stripped; `src/kitty/appeal.ts`, same rule as the server). The Claim tab's result screen
and the Activity tab ("Your flagged claims") show **Appeal this flag** on the member's own flagged claim
(`POST /api/claims/<id>/appeal`, once, only while the claim waits for approvers). Approvers see "Member's appeal" on the
claim card in Approvals, the feed shows "Member appealed the AI flag", and approvers get a local notification
("A member appealed an AI flag", tapping it opens kitty://approve/<claimId>). The appeal text is private (kept on the
claim, not in the public event); decisions go through the normal approve / reject flow.

**Fingerprint before approving.** Before the app opens the wallet to sign `approve_claim` or `reject_claim`, it asks the
device (`expo-local-authentication`: fingerprint, with the screen lock as the fallback). Activity > Security has the switch
"Ask for fingerprint before approving" (default on, stored in AsyncStorage under `kitty.settings.askFingerprint`). A failed
or cancelled check throws before anything else runs, so the wallet never opens (not even for the sign-in). A phone with no
screen lock at all proceeds and the result card says so. The decision logic is pure and unit-tested
(`src/kitty/approval-auth.ts`, `approval-auth.test.ts`). `expo-haptics` is not installed, so there is no haptic feedback.

## Program client (Codama)

`src/kitty/program.ts` holds all on-chain code. It is hand-written with `@solana/kit` codecs against
`programs/kitty/src` and cross-checked with `web/src/lib/kitty-program.ts`; `src/kitty/kitty.test.ts` pins layouts,
accounts, discriminators and the auth formats (`npm test`). To also generate the template-style client once the Anchor
build has written `idl/kitty.json`:

```bash
npm run kitty:idl     # copies ../idl/kitty.json -> anchor/target/idl/kitty.json, runs the template's `codama:js`
```

`anchor/codama.mjs` picks `kitty.json` automatically when present. Swapping `program.ts` to the generated builders
(`getApproveClaimInstructionAsync`, `fetchMaybeClub`, ...) is optional; the `TODO(codama)` markers show where.
`anchor/programs/hello_world` is template residue and unused: the real program lives in the repo root `programs/kitty`.

## Verification

Static: `npx tsc --noEmit`, `npx expo lint` and `npx prettier --check .` are clean; `npm test` (vitest, 73 tests) covers the
wallet auth formats (session token and per-request signature verified with ed25519), Club / Claim decoding,
`approve_claim` / `reject_claim` accounts and data, error mapping (including empty native MWA errors), session persistence
rules and API normalisation, plus the offline queue (`claim-queue.test.ts`) and deep links (`links.test.ts`).

On a device (Android 15 x86_64 emulator, 1080x2400, Solana Mobile fake wallet, local validator + Next.js API + local
Supabase, `adb reverse` for 3000 / 8899 / 8900 only, **not** 54321): cold start with a stored session (no wallet prompt),
receipt upload through the API, AI verdict, automatic payout with the tx link, a failed submit with the retry card, the
Approvals tab with the receipt photo (served by the API), `approve_claim` signed and sent through MWA (including a wallet
error with Try again, then success and payout) and the Activity feed. See "Device checks of the offline queue and deep links" below. The layout was also checked at 720x1600 (360 dp).

### Device checks of the offline queue and deep links

Android 15 x86_64 emulator, fake wallet, local stack, `adb reverse` for 3000 / 8899 / 8900:

- **Camera path**: "Snap receipt" with the emulator's emulated camera -> preview -> form -> submit -> AI verdict ("Paid automatically",
  mock extractor labelled). The emulated camera's still frame is black with a time stamp; the mock reader ignores the image anyway.
- **Offline**: `adb reverse --remove tcp:3000`, file a claim -> "1 claim waiting to send" (Send now / Discard) with the connect error;
  the banner survives `am force-stop` + relaunch; after `scripts/phone-setup.sh` the claim is sent by itself (within the first
  retry after the restore) and a "Queued claim sent" note appears.
- **Sent, not confirmed**: a local test proxy that forwards `POST /api/claims` to the API and cuts the phone's connection ->
  "Sent — not confirmed"; **Check Activity** finds the claim ("Found it"). A proxy that drops the request without forwarding ->
  "No matching claim in Activity yet" + **Send again anyway** (confirm dialog) -> sent.
- **Deep links**: `adb shell am start -a android.intent.action.VIEW -d "kitty://approve/<claimId>" app.kitty.club` from a running
  app and from a cold start, the notification from the Activity tab's "Send test alert" tapped while the app runs and after the
  process was killed (all scroll to the claim and pulse an amber ring); `kitty://join/<code>` still opens the join screen.
- **Wallet address**: Activity -> Wallet and club -> tap "Wallet: hfkT..9E9v" shows all 44 characters and copies them.
- 720x1600 at 320 dpi (`adb shell wm size 720x1600; wm density 320`): banners, the full address, Activity and Approvals wrap, nothing is cut.

Things to know when testing against the **mock** agent (`GET /api/config` says `agent: mock`):

- The mock extractor never reads the image: it picks a canned receipt from the **file name** (`snack-box`, `cab-ride`,
  `cafe`, ...) and falls back to the cafe bill. The Android photo picker (**Gallery**) hides real file names (it reports
  `1000000020.jpg`), so every Gallery photo reads as the cafe bill (INR 441, about 4.98 USD) and only the first such claim
  passes the duplicate check; later ones are flagged `duplicate fingerprint`. **Browse files instead** uses the system file
  browser (Photo picker menu, "Browse...", Images, Pictures), keeps the real name and so also gives the matching canned
  receipt: filing `snack-box*.jpg` for 6.80 USDC is approved and auto-paid.
- With a real extractor (API keys on the web app) none of this applies; the picked photo is read for real.

## Not verified

Physical phone hardware (camera capture on a real sensor, Seed Vault / Phantom / Solflare prompts, remote push), the
arm64 build on real arm64 hardware (it was built, not run), and notification display on Android 13+. The R8 and
wallet-intent visibility points in `docs/research/03-solana-mobile.md` section 4 apply to the first run on a real phone.
