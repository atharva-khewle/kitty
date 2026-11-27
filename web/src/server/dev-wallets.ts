import fs from "node:fs";
import path from "node:path";
import { isLocalRpc } from "@/lib/config";
import { isProduction, rpcUrl } from "./env";

/** web/.dev-wallets.json is written by the localnet seed script and is gitignored. Dev only, localhost RPC only. */
export function devWalletsFile(): string {
  return path.join(process.cwd(), ".dev-wallets.json");
}

export function devWalletsEnabled(): boolean {
  return !isProduction() && isLocalRpc(rpcUrl()) && fs.existsSync(devWalletsFile());
}

export interface DevWallet {
  label: string;
  /** 64-byte secret key (ed25519 seed + public key) */
  secretKey: number[];
}

/** Accepts several shapes: { admin: [..64], member1: "base58"|[..], ... } or [{ name|label, secretKey|secret|keypair }] */
export async function loadDevWallets(): Promise<DevWallet[]> {
  const raw = JSON.parse(fs.readFileSync(devWalletsFile(), "utf8")) as unknown;
  const { getBase58Encoder } = await import("@solana/kit");
  const toBytes = (v: unknown): number[] | null => {
    if (Array.isArray(v) && v.every((n) => typeof n === "number")) return v as number[];
    if (typeof v === "string") {
      try {
        return Array.from(new Uint8Array(getBase58Encoder().encode(v)));
      } catch {
        return null;
      }
    }
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      return toBytes(o.secretKey ?? o.secret_key ?? o.secret ?? o.keypair ?? o.privateKey);
    }
    return null;
  };
  const out: DevWallet[] = [];
  if (Array.isArray(raw) && raw.every((x) => x && typeof x === "object" && !Array.isArray(x))) {
    for (const [i, item] of (raw as Record<string, unknown>[]).entries()) {
      const bytes = toBytes(item);
      if (bytes) out.push({ label: String(item.name ?? item.label ?? item.role ?? `wallet ${i + 1}`), secretKey: bytes });
    }
  } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [label, v] of Object.entries(raw as Record<string, unknown>)) {
      const bytes = toBytes(v);
      if (bytes) out.push({ label, secretKey: bytes });
    }
  }
  return out.filter((w) => w.secretKey.length === 64 || w.secretKey.length === 32);
}
