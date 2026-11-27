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

| Route               | What it does                                                                                                                                                                                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/` Connect         | MWA `connect()` (authorize), then one sign-in signature. Shows the cluster (Devnet / Localnet switch from the template), API and RPC URLs, and whether the web app runs a live chain or a simulation.                                                                     |
| `/club`             | Enter an invite code, a pasted `kitty://join/CODE` link, or a club id. Invite codes show the club's rules and let you **request to join** (the admin activates you).                                                                                                      |
| `/join/[code]`      | Deep link `kitty://join/<code>` (works from a cold start).                                                                                                                                                                                                                |
| `/(tabs)/claim`     | Camera (`expo-camera`) or gallery (`expo-image-picker`), category chips from the club's budgets (with remaining budget), USDC amount, note. Submit shows the live pipeline steps, then the verdict card: decision, risk bar, reasons, summary, status and Explorer links. |
| `/(tabs)/approvals` | Claims awaiting a decision, with AI check, receipt photo (on demand), approval progress. **Approve** builds `approve_claim`, signs and sends it with MWA. **Reject** builds `reject_claim(reason_code)`.                                                                  |
| `/(tabs)/activity`  | Feed from the API's `events`. Polls every 5 s, or Supabase realtime when the API advertises credentials. "In-app alerts (local notifications)" card. Wallet, cluster, club and Seeker status.                                                                             |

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

Local APK without any cloud service (not run in this session, see "Not verified"):

```bash
npx expo prebuild -p android          # generates android/ (git-ignored)
cd android && ./gradlew assembleRelease   # app/build/outputs/apk/release/app-release.apk (debug-signed, fine for sideloading)
```

### Environment variables (all optional, read at bundle time)

| Variable                                                    | Default                | Meaning                                                                         |
| ----------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------- |
| `EXPO_PUBLIC_API_URL`                                       | `http://10.0.2.2:3000` | The web app (Next.js). `10.0.2.2` is the Android emulator's alias for the host. |
| `EXPO_PUBLIC_SOLANA_RPC_URL`                                | `http://10.0.2.2:8899` | Cluster RPC. A URL containing `devnet` selects Devnet, anything else Localnet.  |
| `EXPO_PUBLIC_KITTY_PROGRAM_ID`                              | from `GET /api/config` | Override the program id. Normally not needed: the web app advertises it.        |
| `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` | from `GET /api/config` | Override the realtime credentials. Without any, the app polls every 5 s.        |
| `EXPO_PUBLIC_AUTH_MODE`                                     | `session`              | `request` makes the wallet sign every API request (see below).                  |
| `EXPO_PUBLIC_SEEKER_RPC_URL`                                | public mainnet RPC     | Mainnet RPC used for the Seeker Genesis Token check.                            |

Physical phone on USB with a validator on the PC: `adb reverse tcp:8899 tcp:8899 && adb reverse tcp:3000 tcp:3000`, then
`EXPO_PUBLIC_API_URL=http://localhost:3000 EXPO_PUBLIC_SOLANA_RPC_URL=http://localhost:8899 npm run dev`.
Release builds allow cleartext HTTP (`expo-build-properties`, `usesCleartextTraffic`) so local `http://` backends work;
use HTTPS for anything public.

## The MWA flow

1. **Connect**: `useMobileWallet().connect()` opens the wallet; the user authorizes Kitty for the selected cluster
   (`solana:localnet` or `solana:devnet`). We get the wallet address.
2. **Sign in** (one `signMessages` request, no funds move): the wallet signs the fixed text
   `Sign in to Kitty ... Valid until ...`. The API verifies it and the app keeps the result as a session (about 1 h,
   memory only) sent as `x-kitty-session`. This also unlocks the private claim fields (member, note, receipt) for
   members and approvers. If declined, the app asks again the first time it needs it.
   `EXPO_PUBLIC_AUTH_MODE=request` switches writes to the stricter scheme: every request is signed with
   `x-kitty-wallet / x-kitty-ts / x-kitty-sig` = ed25519 over `kitty:${ts}:${sha256hex(body)}`.
3. **File a claim**: `POST /api/upload-url` -> PUT the photo to the signed URL -> `POST /api/claims` (NDJSON stream of
   the AI pipeline steps, ending with the verdict). The server relays `submit_claim` + `agent_attest` (the member
   needs no SOL). No wallet prompt after sign-in.
4. **Approve / reject**: `buildApproveClaimInstruction` (in `src/kitty/program.ts`) reads the on-chain Club and Claim
   accounts, derives the budget PDA and the payee ATA (payee comes from the Claim, fixed at submission), then
   `signAndSendTransactionMessageWithSigners` hands the transaction to the wallet. The wallet signs **and submits**;
   the app waits until it is foregrounded again, confirms the signature, then `POST /api/claims/[id]/decision` with the
   tx signature so the dashboard syncs. When enough approvers have signed, the same transaction pays out of the vault.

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

## Verification done here (no device, no Gradle)

- `npx tsc --noEmit`: passes. `npx expo lint`: clean. `npx prettier --check .`: clean.
- `npm test` (vitest, 14 tests): wallet auth formats (session token and per-request signature verified with ed25519),
  Club / Claim decoding, `approve_claim` / `reject_claim` accounts and data, error mapping, API normalisation.
- `npx expo export --platform android`: bundles to a Hermes bytecode bundle (JS only, no APK).
- `npx expo prebuild -p android --no-install`: succeeds; the manifest has CAMERA, POST_NOTIFICATIONS, cleartext
  traffic and the `kitty://` scheme. The generated `android/` was deleted again.

## Not verified

Everything that needs a device: the MWA prompts, camera capture, upload of a real photo, notification display, the
visual layout (Uniwind classes were not rendered), the Gradle build, and the end-to-end flow against the running
backend. The cleartext HTTP, wallet-intent visibility and R8 points in `docs/research/03-solana-mobile.md` section 4
apply to the first APK.
