/**
 * Pollar seam (non-crypto members get a managed Solana wallet at login).
 *
 * NOT implemented in this build. The rest of the app only needs one thing from a wallet provider:
 * a Solana address to use as `wallet` / `payout` when joining a club (members never sign anything: the
 * agent relays submit_claim and the program pays the admin-fixed payout address). To wire Pollar later:
 *   1. npm i @pollar/react @pollar/core (0.12.x), wrap <PollarProvider> in components/providers.tsx
 *   2. implement `usePollarAddress()` below with usePollar().wallets.find(w => w.chain === "SOLANA")?.address
 *   3. flip POLLAR_AVAILABLE to true so the join page offers "Continue with email / Google".
 * Keep NEXT_PUBLIC_POLLAR_PUBLISHABLE_KEY public and POLLAR_SECRET_KEY server-only.
 */
export const POLLAR_KEY_PRESENT = Boolean(process.env.NEXT_PUBLIC_POLLAR_PUBLISHABLE_KEY);

/** True only once the Pollar SDK is actually wired in. */
export const POLLAR_AVAILABLE = false;

export function usePollarAddress(): { address: string | null; login: (() => void) | null } {
  return { address: null, login: null };
}
