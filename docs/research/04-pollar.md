# Pollar research for Kitty (Solana)

Researched 2026-11-28 from docs.pollar.xyz pages and GitHub `examples/solana-web`. Pages were read through a summarizing fetcher, so quoted text is close to the docs but not guaranteed verbatim. Items marked "inferred" are not stated on the pages read. Pollar SDK is 0.12.0, API v3.

## 1. TL;DR

- Solana is supported. Test mode maps to Solana devnet; live maps to mainnet-beta. Confidence: high.
- Documented flow: login (email, Google, GitHub) creates a Pollar-managed Solana wallet, and `sendPayment({ chain: 'SOLANA', destination, amount, mint })` pays SOL or SPL tokens. Confidence: high on docs. Not run by us.
- A new Solana wallet cannot sign until the app's GAS wallet exists and holds SOL. Create and fund it in the dashboard before the demo.
- Ramps reach Solana only through a Circle CCTP bridge leg. No provider settles natively on Solana. Do not promise a fiat on-ramp in the demo.
- The sandbox anchor is Stellar testnet (ARS, PEN, COP) and has no Solana path.
- Swaps are unavailable on Solana in test mode.
- Allowed origins: localhost must be added explicitly (`http://localhost:3000`). Wildcards and `*.vercel.app` are not supported, so add each exact preview URL.
- A Pollar-managed Solana wallet works as a payment destination. The docs do not show it signing arbitrary Anchor transactions or messages. Design Kitty so the program treasury signs and members only receive.
- Webhooks are "Upcoming". Poll `getTxStatus(hash)` or `fetchTxHistory` instead.
- `examples/solana-web` is Vite + React, not Next.js. It demos SIWS login with Phantom, Solflare and Backpack, not payments.

## 2. Verified facts

### 2a. Prior notes (verdicts)

| # | Prior note | Verdict | Source | Confidence |
|---|---|---|---|---|
| 1 | Test mode = Solana devnet | CONFIRMED. "A Test mode app uses devnet." | chain-support; operator-guide/wallets/settings | High |
| 2 | Login creates a Pollar wallet | CONFIRMED. Default mode: "every user gets a wallet the first time they sign in." Alternatives: on-demand via `createWallet()`, or never. | wallet-creation; chain-support | High |
| 3 | `sendPayment({ chain: 'SOLANA' })` works | CONFIRMED in docs. Not run by us. | payments-ui ("On Solana"); pollar-core | High (docs) |
| 4 | Ramps reach Solana only via CCTP leg, OFF in test mode | PARTIAL. The CCTP leg into Solana is documented. The "off in test mode" claim is NOT stated. chain-support marks CCTP USDC transfers "Live only." | ramps; chain-support | Medium |
| 5 | Rails LatAm only | UNKNOWN. The pages read show only LatAm examples (BRL over Pix; sandbox ARS, PEN, COP). No full country list was found. | ramps; sandbox-anchor | Low-medium |
| 6 | India/INR not listed | NOT FOUND on pages read (quickstart, ramps, sandbox-anchor, chain-support). The providers page was not read. | ramps | Medium |
| 7 | Webhooks not live | CONFIRMED "Upcoming" for operator-guide webhooks. chain-support says outbound webhooks are upcoming on all three chains. The SDK-reference webhooks page was not read. | llms.txt; chain-support | Medium-high |
| 8 | Solana GAS wallet must be created and funded in the dashboard | CONFIRMED. Create and fund it under Sponsored fees, funded with SOL. The settings page says new wallets "cannot sign anything until the GAS wallet exists and holds the native token." | operator-guide/wallets/settings | Medium-high (UI path from summary) |
| 9 | `@pollar/react` and `@pollar/react-native` on `@pollar/core` 0.12.x | CONFIRMED for react and core 0.12.0. react requires `@pollar/core@^0.12.0`, and the docs say matching versions are required. react-native page not read. | pollar-react; pollar-core | High |
| 10 | API v3; v1 retires 30 Nov 2026 | CONFIRMED. The api-versions page is titled "moving off v1 before its 2026-11-30 retirement." SDK appends `/v3`. | llms.txt; pollar-core | High |

### 2b. Q1: install, provider, login, address, payment, balance, history

- Install: `npm install @pollar/react @pollar/core`. The quickstart shows only `@pollar/react` and says `@pollar/core` is a peer. Requires Node 20+ and React 18+. pnpm and yarn commands are not documented.
- Login methods: `google`, `github`, `email` (with `email`), and wallet adapter ids (for example Phantom via `walletAdapters`). Phone login is not documented. Passkeys are for wallet recovery and smart wallets, not login.
- Solana address: `wallet` and `wallets` from `usePollar()`. Core has `pollar.getWallets()`, which returns one wallet per chain with a `chain` field. The quickstart uses `wallet.address`. The Solana filter and the `WalletInfo` type are inferred.
- Payment: see section 3.
- Balance: `walletBalance` and `refreshWalletBalance()` from `usePollar()`. Core has `refreshBalance()`, `getWalletBalanceState()` (on `loaded`, read `state.data.balances`) and `getWalletBalance(publicKey)` for any key. There is no `getBalance` method.
- History: `fetchTxHistory({ chain: 'SOLANA', limit, offset })`. Limit is 1 to 50, default 20. Only transactions submitted through Pollar appear.

### 2c. Q3: ramps

- A ramp is an order of legs that Pollar runs server-side: provider on/off-ramp, swap, or bridge. The bridge uses Circle CCTP across Stellar, Polygon and Solana.
- Providers: Abroad, Anclap, Etherfuse (Stellar); Stereum (Polygon). Bridge and PagFinance are "not offered on any route yet."
- No provider settles natively on Solana. Solana routes exist only if the app serves Solana.
- Sandbox anchor: Stellar testnet only, SEP-1, SEP-10 and SEP-24, for ARS, PEN and COP. No Solana.
- Realistic demo: a sendPayment on devnet with USDC from the Circle devnet faucet (chain-support mentions it), plus the login-created wallet. Show the fiat ramp as a labeled mock or roadmap item only.

### 2d. Q4: examples/solana-web and Next.js

- The README calls it a "Minimal Vite + React app." It is not Next.js. It exercises `@pollar/solana-wallet-standard-adapter`, passed as `client={{ apiKey, walletAdapters }}`.
- Login is Sign In With Solana through Phantom, Solflare or Backpack (`solana:signIn`, with a `signMessage` fallback). The challenge comes from `/auth/wallet/solana/challenge`.
- Env vars: `VITE_POLLAR_API_KEY`, `VITE_POLLAR_BASE_URL`. Run steps: copy `.env.example` to `.env.local`; run `npm run build` at the repo root; run `npm run dev -w @pollar-examples/solana-web`; open http://localhost:5174.
- It does not show `sendPayment`.
- Next.js App Router: the quickstart says `PollarProvider` "already includes 'use client' internally." Hook examples start with `'use client'`. No App Router guide was found. Standard pattern (inferred): a `'use client'` `providers.tsx` wrapper imported into `layout.tsx`.
- SSR: the client is fixed at first render. `onStorageDegrade` fires when storage falls back to memory. SSR safety is not documented, so test with `next build`.
- Next.js env var: `NEXT_PUBLIC_POLLAR_PUBLISHABLE_KEY`. Never prefix the secret key.

### 2e. Q5: allowed origins

- Every request with an `Origin` header is checked against the list. The list gates CORS, publishable-key use and passkey login. Enter entries with protocol, for example `https://yourapp.com`. Changes apply immediately.
- Localhost is not allowed by default. Add `http://localhost:3000` explicitly. The dashboard flags localhost and plain-HTTP entries but does not block them.
- "Wildcard subdomains and wildcard ports are not supported." So `*.vercel.app` is not supported. Add each exact preview URL and the production URL separately.

### 2f. Q6: is the Solana wallet a normal key that can sign?

- The Pollar-managed Solana wallet is custodial. The docs say: "A Pollar-managed (custodial) Solana wallet cannot swap."
- Destinations are base58 Solana addresses (the docs use the placeholder `7xKX...`). The wallet is probably a standard ed25519 public key (inferred). The docs do not state this or say whether the key can be exported.
- Any program or wallet can pay USDC to it as a recipient (inferred). The sponsored-transfer path creates the recipient's token account.
- Arbitrary signing is NOT documented for Pollar-managed wallets. `signSolanaTransaction(base64)` "throws if the session has no external Solana wallet that can sign." There is no top-level `signMessage`; SEP-53 message signing is Stellar only. Do not plan on a Pollar wallet signing custom Anchor calls.

## 3. Code and signatures

Install:

```bash
npm install @pollar/react @pollar/core
```

Provider (react reference, quickstart):

```tsx
'use client';
import { PollarProvider, usePollar } from '@pollar/react';

<PollarProvider
  client={{ apiKey: process.env.NEXT_PUBLIC_POLLAR_PUBLISHABLE_KEY! }} // pub_testnet_... = Test mode (devnet for Solana)
  // appConfig?: PollarConfig        optional; omit to stay synced with the dashboard
  // adapters?: PollarAdapters       transaction builders, not login
  // onStorageDegrade?: (...) => void
  // language?: string               BCP 47; since 0.12.1
>
  {children}
</PollarProvider>
```

`client` (`PollarClientConfig`) options, per pollar-core:
- `apiKey: string` (required)
- `stellarNetwork: 'testnet' | 'mainnet'` (default `'testnet'`). The name is Stellar-specific. Solana follows the key environment (inferred).
- `baseUrl` (default `'https://sdk.api.pollar.xyz'`; `/v3` is appended)
- `confirmation: 'auto' | 'prompt' | { window: { seconds, maxUsd } }`
- `locale`
- `walletAdapters` (used in examples/solana-web; not in the react reference)

Login (react reference):

```ts
const { login } = usePollar();     // login: (options: PollarLoginOptions) => void
login({ provider: 'google' });     // or 'github'
login({ provider: 'email', email }); // one-time code
login({ provider: '<wallet adapter id>' }); // e.g. Phantom via walletAdapters
```

Solana address (shape inferred):

```ts
const { wallets, wallet } = usePollar();
const solWallet = wallets.find((w) => w.chain === 'SOLANA');
const address = solWallet?.address;   // quickstart uses wallet.address
// core: pollar.getWallets(): WalletInfo[]
```

Payment (payments-ui "On Solana"; pollar-core):

```ts
const { sendPayment } = usePollar();
const out = await sendPayment({
  chain: 'SOLANA',
  destination: '<recipient base58 address>',
  amount: '10000000',        // integer base units as a string: 10 USDC (6 decimals)
  mint: '<SPL mint address>', // omit for native SOL (amount in lamports)
});
// SubmitOutcome.status: 'success' | 'pending' | 'cosign_pending' | 'error'
// On Solana the transaction signature is in `hash`.
```

- The doc example uses mint `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`, which is mainnet USDC. The devnet USDC mint is not on the pages read. From general Solana knowledge it is Circle's devnet mint `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`. Verify this before the demo.
- Core `SendPaymentParams` for Solana: `{ chain: 'SOLANA'; destination: string; amount: string; mint?: string }`.

Balance and history:

```ts
const { walletBalance, refreshWalletBalance, getClient, openTxHistoryModal, txHistory } = usePollar();
await refreshWalletBalance();                                          // core: refreshBalance(): Promise<void>
await getClient().fetchTxHistory({ chain: 'SOLANA', limit: 20 });      // core: fetchTxHistory({ limit?, offset?, chain? })
openTxHistoryModal();                                                  // built-in list UI
// core: getTxStatus(hash) -> { hash, status: 'PENDING' | 'SUCCESS' | 'FAILED', ... }
```

- Core `getWalletBalance(publicKey: string, network?)` returns `{ balances }`. The network type and balance shape are not stated.
- History record fields: `id`, `hash`, `chain`, `network`, `status`, `operation`, `summary`, `details`, `fee`, `resultCode`, `createdAt`.

## 4. Gotchas

1. GAS wallet first. Wallets are created but cannot sign until the GAS wallet exists and holds SOL. An unfunded demo will fail on the first payment.
2. Wallet not ready. `wallet` can be null. A payment during activation returns `SDK_WALLET_NOT_READY`. Retry once `wallet.provisioning` reaches `READY`.
3. Amounts are integer base units as strings. Lamports for SOL, 1e6 for USDC. Stellar uses decimal strings, so do not copy that.
4. Sponsorship conflict. payments-ui says a token must be marked "sponsor transfers" under Wallets > Sponsored fees so the GAS wallet pays fees and creates the recipient's token account. The settings page lists Solana fees as "Not sponsored." Test a non-sponsored devnet transfer to see which applies.
5. Solana has no memo field. Put the reimbursement reference on-chain in Kitty's own program, or in a separate database.
6. Swaps are unavailable in Solana test mode. Custodial wallets cannot swap at all.
7. Webhooks are upcoming. Do not rely on them to confirm payouts. Poll `getTxStatus` or `fetchTxHistory`.
8. Origins: add localhost explicitly. Wildcards are not supported, so list each Vercel preview URL.
9. Version lock: `@pollar/react` and `@pollar/core` must both be 0.12.x. The `language` prop needs 0.12.1 or later.
10. `stellarNetwork` is a misleading name here. Solana test mode follows the `pub_testnet_` key.
11. History shows only transactions submitted through Pollar.
12. API v1 retires 30 Nov 2026. SDK 0.12 uses v3, so keep the default `baseUrl`.
13. Not a fit for a "demo a Solana ramp" story. Ramps into Solana are CCTP-bridged and cannot be shown end to end on devnet from these docs.

## 5. Unknowns

- Exact `WalletInfo` type and the Solana address field. Settle it by installing `@pollar/core@0.12.0` and reading the `.d.ts` files.
- Full `SendPaymentParams` and `SubmitOutcome` declarations, plus Solana error codes.
- Whether a Pollar-managed Solana key is an exportable ed25519 keypair, and whether it can sign arbitrary transactions or messages outside sendPayment. The docs suggest not.
- GAS wallet funding amounts and the exact dashboard path under Sponsored fees.
- Whether non-sponsored Solana transfers work, given the conflicting text.
- Whether the ramp CCTP leg is disabled in test mode. The docs do not say.
- The full ramp country list and whether India is excluded. The providers page was not read.
- The devnet USDC mint that Pollar test apps use.
- Whether the SDK-reference webhooks page is live, and the react-native reference details.
- SSR safety of `PollarProvider` and any App Router guide.
- pnpm and yarn install commands.
- Whether the sendPayment "On Solana" section shows a devnet USDC faucet flow, or only chain-support mentions it.

## Sources

- https://docs.pollar.xyz/llms.txt
- https://docs.pollar.xyz/docs/getting-started/quickstart
- https://docs.pollar.xyz/docs/getting-started/api-keys
- https://docs.pollar.xyz/docs/core-concepts/chain-support
- https://docs.pollar.xyz/docs/core-concepts/wallet-creation
- https://docs.pollar.xyz/docs/guides/payments-ui
- https://docs.pollar.xyz/docs/sdk-reference/pollar-core
- https://docs.pollar.xyz/docs/sdk-reference/pollar-react
- https://docs.pollar.xyz/docs/core-concepts/ramps
- https://docs.pollar.xyz/docs/guides/sandbox-anchor
- https://docs.pollar.xyz/docs/operator-guide/developers/domains
- https://docs.pollar.xyz/docs/operator-guide/wallets/settings
- https://github.com/pollar-xyz/pollar/tree/main/examples/solana-web
