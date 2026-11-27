import { CLUSTER, RPC_URL } from "./config";

function withCluster(url: string): string {
  if (CLUSTER === "mainnet") return url;
  const sep = url.includes("?") ? "&" : "?";
  if (CLUSTER === "localnet") {
    return `${url}${sep}cluster=custom&customUrl=${encodeURIComponent(RPC_URL)}`;
  }
  return `${url}${sep}cluster=${CLUSTER}`;
}

export function explorerTx(sig: string): string {
  return withCluster(`https://explorer.solana.com/tx/${sig}`);
}

export function explorerAddress(addr: string): string {
  return withCluster(`https://explorer.solana.com/address/${addr}`);
}

export function shortAddr(addr?: string | null, n = 4): string {
  if (!addr) return "";
  return addr.length <= n * 2 + 1 ? addr : `${addr.slice(0, n)}…${addr.slice(-n)}`;
}
