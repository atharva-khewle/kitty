/**
 * Pollar (custodial email/Google wallets for members who have no Solana wallet) - see web/POLLAR.md.
 *
 * Everything Pollar is behind NEXT_PUBLIC_POLLAR_PUBLISHABLE_KEY. When it is absent the UI says "Pollar not
 * configured" and offers no login (no fake sign-in). The publishable key is public by design; POLLAR_SECRET_KEY is
 * server-only and not used by this build.
 */
export const POLLAR_KEY = process.env.NEXT_PUBLIC_POLLAR_PUBLISHABLE_KEY ?? "";
export const POLLAR_KEY_PRESENT = POLLAR_KEY.length > 0;
