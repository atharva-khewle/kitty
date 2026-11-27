# Pollar in Kitty

## The product idea

Kitty reimburses club members in USDC. Most student-club members have never used a crypto wallet, and asking them to
install one to get paid back for a pizza is a non-starter. [Pollar](https://pollar.xyz) gives a person an email (or
Google) login and a managed Solana wallet. In Kitty, that wallet is where their **payouts land**. The member never
needs to know what a seed phrase is.

Pollar wallets are **custodial and receive-only in our design**. Pollar documents no way to sign arbitrary messages or
Anchor transactions with a Pollar-managed Solana wallet, and Kitty does not need one:

- submitting a claim is relayed by the agent key (gasless, `submit_claim` with `submitter = agent`),
- approvals are signed by approvers (who use normal wallets),
- the program pays to `Member.payout`, an address the **admin** fixes with `add_member`.

## User flow (member with no wallet)

1. Open the invite link `/join/<code>`. No wallet is connected, so the page offers two routes: "I have a Solana wallet"
   and "I don't have a wallet".
2. **Continue with email (Pollar)** opens Pollar's own login modal (email code, Google or GitHub, whatever the Pollar
   app has enabled). Pollar creates the user's wallets on first sign-in.
3. Kitty reads the user's **SOLANA** address from `usePollar().wallets` and shows it labelled "Pollar wallet".
4. **Request to join with my Pollar wallet** does two things:
   - creates a **device key** in this browser (`src/lib/device-key.ts`): a throwaway ed25519 key, kept in
     localStorage, used only to sign in to Kitty (`Member.wallet`). It holds no funds and has no SOL,
   - posts `{ wallet: <device key>, payout: <Pollar address>, payoutKind: "pollar", email }` to `/api/join`.
5. The admin sees "payout: Pollar wallet <address>" on the join request and approves. That signs `add_member(wallet,
   payout)`, which fixes the payout address on-chain.
6. The member files claims like anyone else (signing in with the device key, no popups) and gets paid to the Pollar
   address. `/me` shows their payout history and balance.

Why a device key at all: Kitty must authenticate who files a claim, and the Pollar wallet cannot sign for that. Losing
the device key only means asking the admin to add the member again. There is nothing on it to steal.

## Exactly how Pollar is integrated

| Piece | File |
|---|---|
| Key check (publishable key is public; secret key is server-only and unused in this build) | `src/lib/pollar.ts` |
| Honest "not configured" state, lazy client-only loading | `src/components/pollar-gate.tsx` |
| `PollarProvider` + `usePollar()`: login modal, read Solana address, create wallet if missing, sign out | `src/components/pollar-section.tsx` |
| Join flow, device key hand-off | `src/app/join/[code]/page.tsx` |
| Device-key identity (`kind: "device"`) in the wallet context | `src/lib/wallet/context.tsx`, `src/lib/device-key.ts` |
| Payout kind recorded as `payout_kind: "pollar"` on the `member_requested` event | `src/app/api/join/route.ts` |
| Member view: payouts, balance, simulated cash-out | `src/app/me/page.tsx`, `src/app/api/me/route.ts` |

SDK: `@pollar/react` and `@pollar/core` 0.12.0 (both must stay on the same version). The provider is mounted **only** on
the join page and only when `NEXT_PUBLIC_POLLAR_PUBLISHABLE_KEY` is set, through `next/dynamic` with `ssr: false`, so the
SDK is never rendered on the server and costs nothing elsewhere.

We use Pollar for exactly three things: login, creating the wallet, and reading its Solana address. We do **not** use
Pollar's payments, balance, history, swap or ramp APIs.

## Why `/me` does not use Pollar's balance or history

Kitty runs on a **local validator** (and later devnet). Pollar test mode maps Solana to **devnet**. Payouts on our
cluster are invisible to Pollar's balance and history screens, and `fetchTxHistory` only lists transactions submitted
through Pollar anyway. So `/me` reads:

- **payout history** from Kitty's own `claims` and `events` tables,
- **USDC balance** from our own RPC (the payout address's associated token account for the club's mint). When the chain is
  not live it shows the sum of simulated payouts and says so.

## Live vs simulated

| Feature | Status |
|---|---|
| Pollar login modal, Solana address read, create wallet | **Live** when `NEXT_PUBLIC_POLLAR_PUBLISHABLE_KEY` is set. The SDK mounts and calls Pollar's API (a fake key was rejected with HTTP 401 and the UI reported it). **Not verified with a real Pollar app**: no key was available while building |
| Without the key | The join page says "Pollar not configured". There is no fake login |
| Payout to the Pollar address | Real on-chain `Member.payout` once the chain is live; otherwise the usual labelled simulation |
| `/me` payout history | Real (Kitty's records) |
| `/me` balance | Real (our RPC) when the chain is live, labelled simulated otherwise |
| **Cash-out** | **Simulated, labelled in the UI**: "Cash-out (simulated: Pollar off-ramps to Solana are not available in test mode)". Pollar ramps settle on Stellar and reach Solana only through a Circle CCTP bridge leg that is not available in test mode. The screen previews the flow with made-up rates and moves nothing |

## Turning it on

1. In the Pollar dashboard create an app in **test mode** and copy the publishable key (`pub_testnet_...`).
2. Enable **Solana** as a chain for the app and enable the login methods you want (email, Google).
3. Add the exact origins that will load the app (for example `http://localhost:3000`). Wildcards are not supported, so
   each preview URL must be listed separately.
4. Create and fund the app's **GAS wallet** in the dashboard (wallets cannot sign until it exists and holds SOL).
5. Put the key in `web/.env.local`:

   ```
   NEXT_PUBLIC_POLLAR_PUBLISHABLE_KEY=pub_testnet_...
   ```

   `POLLAR_SECRET_KEY` is listed in `.env.example` but nothing in this build reads it. Never prefix it with `NEXT_PUBLIC_`.

## Known limits

- Custody: a Pollar wallet is held by Pollar, not by the member. Fine for reimbursements; say so to members.
- The Pollar identity is **not verified by our server**: the join request is a pending request that an admin approves
  after reading the name and email, and the member's Kitty identity is the device key, not the Pollar session.
  Verifying a Pollar session server-side would need `POLLAR_SECRET_KEY` and a server API we have not integrated.
- One device key per browser. A member who wants a second device asks the admin to add that device as well.
- A Pollar wallet only works as a payout destination for USDC if the associated token account can be created. The
  program's `agent_attest` / `approve_claim` create it (`init_if_needed`, paid by the agent or approver), so the
  recipient needs no SOL.
