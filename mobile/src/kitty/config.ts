// Runtime configuration. Expo inlines `process.env.EXPO_PUBLIC_*` at bundle time, and only for
// direct property reads, so every variable is read explicitly here (no dynamic `process.env[x]`).
//
// Defaults assume an Android EMULATOR talking to services on the host machine
// (10.0.2.2 is the emulator's alias for the host's localhost). On a physical phone either use
// `adb reverse tcp:8899 tcp:8899` + `adb reverse tcp:3000 tcp:3000` and set the URLs to
// http://localhost:..., or point them at the host's LAN IP.

export const SOLANA_RPC_URL: string = process.env.EXPO_PUBLIC_SOLANA_RPC_URL || 'http://10.0.2.2:8899'

export const API_URL: string = (process.env.EXPO_PUBLIC_API_URL || 'http://10.0.2.2:3000').replace(/\/+$/, '')

/** Optional override. Normally learnt from GET {API}/api/config (programId). */
export const KITTY_PROGRAM_ID: string | undefined = process.env.EXPO_PUBLIC_KITTY_PROGRAM_ID || undefined

/** Optional overrides. Normally learnt from GET {API}/api/config (supabase). When present, Activity uses Supabase realtime. */
export const SUPABASE_URL: string | undefined = process.env.EXPO_PUBLIC_SUPABASE_URL || undefined
export const SUPABASE_ANON_KEY: string | undefined = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || undefined

/** The Seeker Genesis Token lives on mainnet, whatever cluster the app itself talks to. */
export const SEEKER_RPC_URL: string = process.env.EXPO_PUBLIC_SEEKER_RPC_URL || 'https://api.mainnet-beta.solana.com'

/** The cluster is inferred from the RPC URL: anything that mentions "devnet" is devnet, else localnet. */
export const CLUSTER_IS_DEVNET: boolean = /devnet/i.test(SOLANA_RPC_URL)

/** How often club data (claims, verdicts, approvals) is refreshed. */
export const POLL_INTERVAL_MS = 5000

/** USDC (and the test mint used on localnet) has 6 decimals. */
export const USDC_DECIMALS = 6

/**
 * Wallet-signed request auth (see docs/CONTRACT + web API):
 *   x-kitty-wallet = base58 wallet address
 *   x-kitty-ts     = unix time, in AUTH_TS_UNIT
 *   x-kitty-sig    = ed25519 signature (AUTH_SIG_ENCODING) over the UTF-8 string
 *                    `kitty:${ts}:${sha256hex(body)}`  (body = the exact request body string)
 * Verified against web/src/server/auth.ts (accepts ms or s, base58 or base64).
 */
export const AUTH_TS_UNIT: 'ms' | 's' = 'ms'
export const AUTH_SIG_ENCODING: 'base58' | 'base64' = 'base58'

/**
 * How write requests (join, upload-url, claims, decisions) authenticate:
 *   'session' (default): ONE wallet signature at sign-in gives a 1 h x-kitty-session; no further prompts.
 *   'request'          : sign `kitty:${ts}:${sha256hex(body)}` with MWA for EVERY request (strictest).
 */
export const AUTH_MODE: 'session' | 'request' = process.env.EXPO_PUBLIC_AUTH_MODE === 'request' ? 'request' : 'session'
