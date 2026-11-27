# Solana Mobile research: fastest path to an installable APK with MWA on devnet

Researched: 2026-11-28 (today). Sources were fetched or searched today unless noted.
Confidence: **High** = read from the primary page this session. **Medium** = search-result snippet of a primary page, or a secondary source. **Low** = general knowledge or inference, not verified this session.

---

## 1. TL;DR

- **Template exists.** `expo-kit-anchor` is in the official catalog (14 templates at templates.solanamobile.com). Run `npx solana-mobile@latest create --list-templates` first to confirm the CLI resolves it. If MWA signing is the main feature, also compare `expo-kit-wallet`, which the catalog describes as "Mobile Wallet Adapter actions" and which the CLI README uses as its own example.
- **Fastest APK without a Mac/Linux box:** EAS cloud build. Set `"android": {"buildType": "apk"}` in `eas.json`, then run `eas build -p android --profile preview`. Nothing needs installing on Windows. An Expo account is needed (Medium). Queue time is unverified.
- **Local Gradle or Docker are backups.** The Solana Mobile dApp Store doc describes `eas build --local` for macOS or Linux only. The Docker route (`reactnativecommunity/react-native-android`) is unverified for current tags and commands.
- **Expo Go cannot run MWA.** Use a dev build or a release APK on a real Android device.
- **Biggest risk is testing, not building.** No physical device is confirmed. Neither Solana Mobile emulator page states Windows support. The emulator route also needs the Android SDK and a device lock screen. A phone with Phantom or Solflare, or the `fakewallet` APK, is faster if one is available.
- **Signing pattern in the template:** `useMobileWallet()` (from `@wallet-ui/react-native-kit`) gives `client`, `account` and `signAndSendTransactionMessageWithSigners`. Build the message with `@solana/kit`, then call `signAndSendTransactionMessageWithSigners(message)`. The wallet's signer must be the only signer, so reuse the same signer instance.
- **Custom Anchor program:** put the IDL in `target/idl/`, run `npm run anchor:build`, then `npm run codama:js`. The generated client goes to `anchor/src/client/js`.
- **Push:** FCM V1 needs a Firebase service-account JSON, `google-services.json`, and an `eas credentials` upload. My estimate is 20 to 30 minutes (not sourced). The fallback is `expo-notifications` local notifications on a poll.
- **Camera:** `expo-camera` (docs for SDK 58) `takePictureAsync({quality, base64, exif})` returns `jpg` or `png`. HEIC is not mentioned, and the base64 docs say JPEG on Android. Verify on the device.
- **Seeker bonus:** the package is `@solana-mobile/skr-genesis-token`, not `skr-js`. Gate on the on-chain SGT check, not on the client-side device-model check.
- **Hackathons:** the relevant Solana Mobile events are Monolith (Apr 2026) and CLOCK IN (Sep to Oct 2026, Sprouts won $30k). "Radar" was not found. Breakout is a Colosseum event, not a mobile track. No written judge feedback was found.

---

## 2. Verified facts (source, date, confidence)

### 2.1 Template and CLI

- **CLI flags.** `npx solana-mobile@latest create` supports `--template <name>` (also accepts a directory path), `--list-templates`, `--list-template-ids`, `--minimal`, `--package-manager bun|npm|pnpm|yarn`, `--skip-git`, `--skip-init`, `--skip-install`, `--dry-run`. Source: https://github.com/solana-mobile/solana-mobile-cli (fetched 2026-11-28). **High.** The README names only `expo-kit-wallet` as an example, not a full list.
- **Template catalog.** 14 templates, with IDs taken from URL slugs. Relevant ones: `expo-kit-anchor` ("Expo mobile app using Solana Kit, Anchor, and Uniwind"), `expo-kit-wallet` ("Solana Kit, Mobile Wallet Adapter actions, and Uniwind"), `expo-kit-minimal`, `expo-kit-uniwind`, `kotlin-compose-minimal` (native Android, Jetpack Compose, Seeker Connect), `typescript-kit-minimal`, `react-kit-shadcn`, `expo-web3js-wallet`. Source: https://templates.solanamobile.com/templates (fetched 2026-11-28). **High** for the list. The template's Expo SDK version was **not found**.
- **Templates repo.** Its README example is `npx solana-mobile@latest create -t expo-kit-uniwind`. The full list lives in `TEMPLATES.md` and `templates.json`, which were not read. Source: https://github.com/solana-mobile/templates (fetched 2026-11-28). **Medium** (partial page).
- **Contents of `expo-kit-anchor`.** Source: https://docs.solanamobile.com/recipes/solana-development/anchor/react-native.md (fetched 2026-11-28). **High.**
  - Flow: Anchor program, then IDL (`target/idl/hello_world.json`), then Codama, then TypeScript client, then app.
  - Codama config at `anchor/codama.mjs`, using `@codama/renderers-js` with `kitImportStrategy: 'rootOnly'`. Output at `anchor/src/client/js`, re-exported from `anchor/src/index.ts`. Path alias `@project/anchor` maps to `./anchor/src`.
  - App files: `src/features/counter/data-access/use-counter-query.ts` (reads, uses `findCounterPda` and `fetchMaybeCounter`) and `src/features/counter/data-access/use-counter-program.ts` (writes, exposes `incrementMutation` and `initializeMutation`, using a generated builder such as `getIncrementInstructionAsync`).
  - Scripts: `npm run anchor:build`, `npm run codama:js`, `npm run anchor:deploy:devnet`, `npm run anchor:setup`.
  - The `hello_world` program is described as "already deployed on devnet."
- **Create entry point conflict.** The create doc says `npm create solana-dapp@latest`, then choose "Solana Mobile" as the framework. Run scripts are `npm run android` (or pnpm/bun equivalents). It does not name templates. Source: https://docs.solanamobile.com/get-started/react-native/create-solana-mobile-app.md (fetched 2026-11-28). **High** for the page, but it conflicts with the CLI entry point (see section 5).

### 2.2 MWA in Expo

- **Quickstart hook API.** `useMobileWallet()` returns `account`, `connect`, `disconnect`, `signMessages` (takes bytes), `signIn` (SIWS), and `sendTransactions` (@solana/kit, takes instructions and handles blockhash, compile, sign, send). The hook exposes `chain`, but the page never states the literal value `solana:devnet`. Source: https://docs.solanamobile.com/get-started/react-native/quickstart.md (fetched 2026-11-28). **High.**
- **Raw `transact` discouraged.** Solana Mobile docs advise a wrapper package matching your Solana library, not importing `transact` from `@solana-mobile/mobile-wallet-adapter-protocol` directly. Source: search snippet citing docs.solanamobile.com (2026-11-28). **Medium.**
- **Expo Go.** MWA needs a custom development build. Source: search snippet citing docs.solanamobile.com/react-native/expo.md (2026-11-28, not fetched). **Medium.**
- **Mock MWA wallet.** https://github.com/solana-mobile/mock-mwa-wallet (fetched 2026-11-28). **High** for content.
  - Android app, built from source with Android Studio and Gradle. Apache-2.0. The README says "Do not use with real funds or in production."
  - Supports `authorize`, `signIn`, `signAndSendTransactions`, `signMessage`.
  - Tap **Authenticate** in the wallet to enable signing for 15 minutes.
  - `local.properties` can set `privateKey=<base58 or base64>` and `walletName=...`. Rebuild after changes.
  - On emulators, device fingerprint or PIN authentication must be set up.
  - Windows is not addressed. The repo does contain `gradlew.bat`, which hints at Windows build support but does not confirm it.
- **fakewallet.** `npx solana-mobile@latest device install fakewallet` installs the catalog APK described as the "Mobile Wallet Adapter test wallet" on a connected device. `--all` targets every connected device. Source: https://github.com/solana-mobile/solana-mobile-cli (2026-11-28). **High** for the README, which does not state Windows support.
- **Emulator.** Source: https://docs.solanamobile.com/cli/emulator.md (fetched 2026-11-28). **High** for flags.
  - `npx solana-mobile@latest emulator create --start --device <id>` (also `--profile`, `--system-image`, `--sdk-root`, `--tune`).
  - Other subcommands: `delete`, `list`, `start`, `status`, `stop`, `images install`, `tune`.
  - Not covered: Windows support, required SDK or emulator installs, Google Play images, lock screen, WHPX/HAXM acceleration.
- **Device tune and lock screen.** `device tune` turns off the lock screen, but a device that rejects the change keeps its lock and the tweak is reported as skipped. Source: CLI README (2026-11-28). **Medium-high.**
- **Playground.** `npx solana-mobile@latest playground` is described as serving a wallet test page to a device. Fetch timed out, so **unverified**.

### 2.3 Building an APK

- **EAS APK.** Source: https://docs.expo.dev/build-reference/apk/ (fetched 2026-11-28). **High.**
  - Default Android output is AAB, which cannot be installed directly. To get an APK, set one of `developmentClient: true`, `distribution: "internal"`, `android.buildType: "apk"`, or `android.gradleCommand: ":app:assembleRelease"`.
  - Command: `eas build -p android --profile preview`.
  - Install by opening the build URL on the phone, or `adb install <file>.apk`.
  - Not stated on this page: free-tier limits, queue times, Expo account requirement. The account requirement is **Low** (general knowledge).
- **Solana dApp Store signing doc.** Source: https://docs.solanamobile.com/dapp-store/build-and-sign-an-apk.md (fetched on retry, 2026-11-28). **High.**
  - Keystore: `keytool -genkey -v -keystore <name>.keystore -alias <name> -keyalg RSA -keysize 2048 -validity 10000`.
  - Local build: "macOS or Linux, with Android SDK and NDK": `eas build --platform android --profile dapp-store --local`.
  - Verify: `apksigner verify --print-certs app-release.apk`.
  - Warns that losing the keystore locks you out of updates. Does not address debug keystores.
- **Docker.** Search results point to Docker Hub `reactnativecommunity/react-native-android` (claimed over 1M pulls) and its source at https://github.com/react-native-community/docker-android. Source: search snippets (2026-11-28). **Medium-low.** Current tags, bundled JDK, and run command were **not verified**. Several community images are 4 to 8 years stale. One newer third-party image lists OpenJDK 17, Node 20, android-34, build-tools 30.0.3.
- **Local Gradle on Windows.** Not researched in this session. Needs JDK 17 (or 21, to confirm against the template's RN version) plus Android SDK command-line tools, platform-tools, build-tools and possibly NDK. **Low** (general knowledge). The time estimate of 1 to 2 hours is also a guess.
- **Expo SDK version.** The docs cite SDK 54 and SDK 58 in various places. The current docs for `expo-camera` are SDK 58 (see 2.5). The template's own SDK is unknown. Check `package.json` after scaffolding.

### 2.4 Push notifications

- **FCM V1 setup.** Source: https://docs.expo.dev/push-notifications/fcm-credentials/ (fetched 2026-11-28). **High.**
  1. Firebase console: create or pick a project. Settings, then Service accounts, then Generate new private key. Store the JSON securely.
  2. Download `google-services.json` to the project root.
  3. `app.json`: set `expo.android.googleServicesFile` to `"./google-services.json"`.
  4. `eas credentials`, then Android, then production, then Google Service Account, then Manage your Google Service Account Key for Push Notifications (FCM V1), then Set up a Google Service Account Key, then upload the JSON. Add the JSON to `.gitignore`.
  5. Or upload on expo.dev under Credentials, then Service credentials, then FCM V1 service account key.
- Not covered on this page: Expo Go support, dev build requirement, legacy FCM key. **Low** on Expo Go (general knowledge: Android push does not work in Expo Go on recent SDKs, so use a dev build).

### 2.5 Camera

- Source: https://docs.expo.dev/versions/latest/sdk/camera/ (fetched 2026-11-28). This page documents **SDK 58**, `expo-camera` ~58.0.14. **High.**
  - Install: `npx expo install expo-camera`.
  - Use `CameraView` with a ref, and wait for `onCameraReady` before `takePictureAsync(options)`.
  - Options: `quality` (0 to 1, default 1; ignored with `skipProcessing`), `base64`, `exif`, `skipProcessing`. `imageType` is web-only.
  - Result: `uri`, `width`, `height`, `format` (`'jpg'` or `'png'`).
  - Expo Go: listed as included, but Android and iOS support applies to physical devices only.
- HEIC: not mentioned. The base64 option describes "the JPEG data of the image" (**Medium**). Verify on a device.
- Image picker (`expo-image-picker`) was **not researched**.

### 2.6 Seeker Genesis Token (bonus)

- Source: search snippets of https://docs.solanamobile.com/recipes/general/detecting-seeker-users (2026-11-28). The page fetch timed out twice. **Medium.**
  - Package: `@solana-mobile/skr-genesis-token`. Install with `npm install @solana-mobile/skr-genesis-token @solana/kit`. Backend function: `getSeekerGenesisTokens`. Works with any mainnet RPC.
  - Two checks are offered. A client-side device-model check via React Native's Platform API is lightweight but does not prove ownership. An on-chain check is needed for gating. The recipe uses Sign-In With Solana to prove wallet control, then checks the wallet for an SGT.
  - The SGT is a one-per-device NFT using Token Extensions, minted into the primary account of the Seed Vault Wallet.
- SKR docs exist at https://docs.solanamobile.com/solana-mobile-stack/skr.md (not read).

### 2.7 Hackathons

- **Monolith.** Winners announced Apr 30, 2026 after 400+ submissions. Ten grand prizes and five honorable mentions, with RadiantsDAO. Seek, an AI scavenger-hunt app, won the $SKR track. Prize pool reported as $125k (Solana Floor) and $135k to 16 projects (Startup Fortune). Sources: https://solanamobile.com/blog/solana-mobile-monolith-hackathon-winners-announced and https://solanafloor.com/news/solana-mobile-names-winners-monolith-hackathon-distributes-125k (search snippets, 2026-11-28). **Medium.** Judges' comments were not published.
- **CLOCK IN (Sep to Oct 2026, most recent).** Judges Anatoly Yakovenko and Mert Mumtaz. Four equal criteria: product-market fit and retention, UX, innovation, presentation. 438 submissions. Sprouts, a savings app for Seeker, won the $30k grand prize. A headline says 11 Seeker apps split $135k. Sources: https://solanamobile.com/blog/clock-in-the-solana-mobile-hackathon and https://solanacompass.com/news/solana-mobile-clock-in-hackathon-winners-sprouts-takes-30k-as-11-seeker-apps-split-135k (search snippets, 2026-11-28). **Medium.**
- **Radar.** Not found in any search result.
- **Breakout.** A Colosseum hackathon under the Solana Foundation, not Solana Mobile. 1,412 final projects. No Seeker-specific winners found. https://solana.com/news/solana-breakout-winners (search snippet). **Medium.**
- **Judge praise.** No written judge feedback was found. The CLOCK IN criteria are the best available proxy.

### 2.8 Community gotchas (search snippets, 2026-11-28)

- `crypto.getRandomValues() not supported` with `@solana/web3.js` in RN or Expo. Fix with a polyfill. Source: the Solana Mobile Expo template README (search snippet). **Medium.**
- Metro module-resolution errors when installing the Expo template with npm. One entry suggests a clean reinstall with yarn. Source: template README (search snippet). **Medium-low.**
- Wallet must be on the device to test (Phantom, Solflare, or fakewallet). Source: search snippet. **Medium.**

---

## 3. Exact commands and snippets

### 3.1 Scaffold

```bash
# confirm the catalog first
npx solana-mobile@latest create --list-templates
npx solana-mobile@latest create --list-template-ids

# scaffold (Anchor path)
npx solana-mobile@latest create kitty --template expo-kit-anchor --package-manager npm

# or the MWA-first path
npx solana-mobile@latest create kitty --template expo-kit-wallet --package-manager npm
```

### 3.2 EAS APK build

```json
// eas.json
{
  "build": {
    "preview": {
      "distribution": "internal",
      "android": { "buildType": "apk" }
    }
  }
}
```

```bash
npx eas-cli@latest login
npx eas-cli@latest build:configure
npx eas-cli@latest build -p android --profile preview
# install: open the build URL on the phone, or
adb install path\to\app.apk
```

### 3.3 Release signing (Solana dApp Store doc)

```bash
keytool -genkey -v -keystore kitty-release.keystore -alias kitty -keyalg RSA -keysize 2048 -validity 10000
apksigner verify --print-certs app-release.apk
```

### 3.4 Docker build (UNVERIFIED, use only if EAS fails)

```bash
# check tags at https://hub.docker.com/r/reactnativecommunity/react-native-android first
docker pull reactnativecommunity/react-native-android:<tag>
npm install                    # on the host, so Gradle can bundle JS
docker run --rm -v "C:\path\to\kitty:/app" -w /app/android reactnativecommunity/react-native-android:<tag> ./gradlew assembleRelease
# expected output: android/app/build/outputs/apk/release/app-release.apk
```

If `android/` is absent, run `npx expo prebuild -p android` first. Check `android/app/build.gradle` for the release signingConfig.

### 3.5 MWA sign-and-send (reconstructed from the template docs, not copied source)

The docs confirm the hook names and steps. The exact argument shapes below are a reconstruction. Copy the real code from `src/features/counter/data-access/use-counter-program.ts` after scaffolding.

```ts
import {
  pipe, createTransactionMessage, setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash, appendTransactionMessageInstruction,
  assertIsTransactionMessageWithSingleSendingSigner,
} from '@solana/kit';
import { useMobileWallet } from '@wallet-ui/react-native-kit';
import { getIncrementInstructionAsync } from '@project/anchor'; // Codama-generated

const { account, client, signAndSendTransactionMessageWithSigners } = useMobileWallet();

// 1. blockhash + context slot
const { value: latest, context } = await client.rpc.getLatestBlockhash().send();
// 2. ONE signer instance, used as fee payer and instruction signer
const signer = getTransactionSigner(account.address, context.slot); // exact signature per template
// 3. build message
const ix = await getIncrementInstructionAsync({ /* accounts from codama */ });
const message = pipe(
  createTransactionMessage({ version: 0 }),
  (m) => setTransactionMessageFeePayerSigner(signer, m),
  (m) => setTransactionMessageLifetimeUsingBlockhash(latest, m),
  (m) => appendTransactionMessageInstruction(ix, m),
);
assertIsTransactionMessageWithSingleSendingSigner(message);
// 4. wallet signs and submits; the app then polls for confirmation
const sig = await signAndSendTransactionMessageWithSigners(message);
```

Gotchas from the docs: the wallet's sending signer must be the only signer in the transaction, and the same signer instance must be reused.

### 3.6 Custom Anchor program to client

```bash
npm run anchor:build      # rebuilds target/idl/<program>.json
npm run codama:js         # regenerates anchor/src/client/js from anchor/codama.mjs
npm run anchor:deploy:devnet   # fund the deployer first, or deploy fails
solana balance --url devnet
```

After a redeploy, the PDA changes, so the app shows "not initialized" again. Rebuild and rerun `codama:js` after any program change, or you get "Invalid instruction data."

### 3.7 Push

```bash
npx expo install expo-notifications
# app.json: "expo": { "android": { "googleServicesFile": "./google-services.json" } }
eas credentials   # Android > production > Google Service Account > FCM V1 > upload JSON
```

### 3.8 Camera

```bash
npx expo install expo-camera
```

```ts
const photo = await cameraRef.current?.takePictureAsync({ quality: 0.6, exif: false });
// photo.uri, photo.width, photo.height, photo.format ('jpg' | 'png')
```

Quality 0.5 to 0.7 keeps uploads small. If HEIC appears on some devices, convert on the device before upload. Not verified this session.

### 3.9 Seeker check (bonus)

```bash
npm install @solana-mobile/skr-genesis-token @solana/kit
```

Use `getSeekerGenesisTokens` on the backend after SIWS, following the recipe. Do not gate on the client-side device-model check.

---

## 4. Gotchas

1. **Expo Go does not run MWA.** Use a dev build or APK from the start.
2. **Keystore loss locks out future updates.** Back up the release keystore and its password the moment you create it (dApp Store doc, High).
3. **Polyfills.** `@solana/web3.js` needs `crypto.getRandomValues` in RN. Use the template's polyfill setup, not ad hoc imports.
4. **Import `transact` from the wrapper package**, not the core protocol package (Medium).
5. **Metro resolution errors with npm.** If the template fails to resolve modules, reinstall cleanly, possibly with yarn or pnpm (Medium-low).
6. **Signer rule.** The wallet's sending signer must be the only signer. Reuse one signer instance (High).
7. **Rebuild Codama after every program change.** Stale clients produce "Invalid instruction data" (High).
8. **Redeploy changes the PDA.** The app then shows "not initialized" (High).
9. **Fund the deployer** before `anchor deploy`, or the deploy fails with a no-prior-credit error (High).
10. **Wallet must be installed** on the test device. Fakewallet or mock-mwa-wallet for dev; Phantom or Solflare for a realistic check (Medium).
11. **Hypotheses, not verified this session.** These could explain release-only `transact` failures. Check each before relying on it.
    - R8 or ProGuard stripping code that MWA needs.
    - Android 11+ package visibility. The manifest may need `<queries>` entries for wallet intents.
    - Release builds blocking cleartext HTTP. Use HTTPS endpoints only.
    - Calling MWA while the app is not in the foreground. Check AppState before signing.

---

## 5. Contradictions and unknowns

- **Create entry point.** CLI README says `npx solana-mobile@latest create`. The create doc says `npm create solana-dapp@latest`. Use the CLI, since it is what the brief specifies and it has `--list-templates`. Confirm by running it.
- **SKR package name.** The brief says `skr-js`. The docs say `@solana-mobile/skr-genesis-token`.
- **SGT transferability.** One Solana Mobile doc says the SGT moves only between a user's own accounts in Seed Vault. The Seeker product page and third-party summaries say non-transferable. Do not rely on a stable address for the token.
- **Monolith prize pool.** $125k (Solana Floor) vs $135k to 16 projects (Startup Fortune).
- **CLOCK IN reveal date.** Nov 9 in one source, Nov 10 in another.
- **Local build on Windows.** The dApp Store doc says `--local` is for macOS or Linux. Not verified for Windows.
- **Windows emulator support.** Not stated by either Solana Mobile emulator or CLI doc. Unknown.
- **Template SDK.** `expo-kit-anchor`'s Expo SDK and React Native versions were not found. The current Expo docs are SDK 58.
- **Template program name.** Docs say `hello_world`, but the feature folder is `counter`. Confirm after scaffolding.
- **Template chain value.** Whether the template uses `solana:devnet` was not confirmed. Check the hook.
- **`npm run android` needs the Android SDK locally.** Whether that is avoidable through EAS only was not confirmed.
- **Radar.** Not found. Ask the user which "Radar" track they meant.
- **Not verified:** EAS free-tier queue times and Expo account requirement; Docker tags and run command; local Gradle install size and time; `device install fakewallet` on Windows; the playground command (fetch timed out); Seeker detection recipe page (fetch timed out twice); `expo-image-picker` and HEIC behavior.
- **Fetch failures.** The Seeker recipe page timed out twice. The playground page timed out once. The dApp Store doc and Expo FCM page timed out once and succeeded on retry.

---

## 6. Recommended order of operations for the next 30 hours

1. Scaffold with `expo-kit-anchor` (or `expo-kit-wallet`) and run `npm install`. Check the Expo SDK and the chain value in the hook.
2. Add `eas.json` with `buildType: apk`. Start a cloud build early, since queue time is the unknown.
3. Get a test wallet on a real Android device, if one exists. If none exists, the emulator route is a time risk on Windows.
4. Build the signing flow against devnet with a deployed program, then add camera capture and claim upload.
5. Add push last, or as a poll-based local notification if FCM setup stalls.
6. Add the SGT check only after the core flow works.
