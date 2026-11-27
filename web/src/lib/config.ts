// Public (browser-safe) configuration. Everything is optional; defaults point at a LOCAL validator.

export const RPC_URL = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "http://127.0.0.1:8899";
export const PROGRAM_ID = process.env.NEXT_PUBLIC_KITTY_PROGRAM_ID || "";
export const USDC_MINT = process.env.NEXT_PUBLIC_USDC_MINT || "";
export const USDC_DECIMALS = 6;

export type ClusterName = "localnet" | "devnet" | "testnet" | "mainnet";

export function isLocalRpc(url: string = RPC_URL): boolean {
  try {
    const h = new URL(url).hostname;
    return h === "localhost" || h === "127.0.0.1" || h === "[::1]" || h === "::1" || h.endsWith(".localhost");
  } catch {
    return false;
  }
}

export function clusterFromRpc(url: string = RPC_URL): ClusterName {
  if (isLocalRpc(url)) return "localnet";
  if (/devnet/i.test(url)) return "devnet";
  if (/testnet/i.test(url)) return "testnet";
  if (/mainnet/i.test(url)) return "mainnet";
  return "devnet";
}

export const CLUSTER: ClusterName = clusterFromRpc();

/** Wallet Standard chain id for the configured cluster. */
export const WALLET_CHAIN = `solana:${CLUSTER}` as const;

/** True when the browser can build real transactions (program + mint configured). */
export const CHAIN_CONFIGURED = Boolean(PROGRAM_ID && USDC_MINT);
