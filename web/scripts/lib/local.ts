/**
 * Shared helpers for the LOCALNET scripts (seed-localnet.ts, e2e-localnet.ts). Nothing here talks to a public
 * cluster: the RPC defaults to the local validator and the keypairs live in the gitignored keys/local folder.
 */
import fs from "node:fs";
import path from "node:path";
import nacl from "tweetnacl";
import {
  AccountRole,
  address,
  createKeyPairSignerFromBytes,
  getBase58Decoder,
  getAddressEncoder,
  type Address,
  type Instruction,
  type KeyPairSigner,
  type TransactionSigner,
} from "@solana/kit";
import { ASSOCIATED_TOKEN_PROGRAM, SYSTEM_PROGRAM, TOKEN_PROGRAM, findAta } from "@/lib/kitty-program";
import { sha256Hex } from "@/lib/canonical";
import { requestMessage } from "@/lib/auth-message";
import { createRpc, sendInstructions, type Rpc } from "@/lib/tx";

// ───────────────────────────── paths + env ─────────────────────────────

const here = typeof __dirname !== "undefined" ? __dirname : process.cwd();
/** web/ */
export const WEB_ROOT = path.resolve(here, "..", "..");
/** repo root */
export const REPO_ROOT = path.resolve(WEB_ROOT, "..");
// KITTY_KEYS_DIR / KITTY_ENV_FILE let seed:devnet keep its own keys and env file (see seed-devnet.ts).
export const KEYS_DIR = process.env.KITTY_KEYS_DIR ? path.resolve(REPO_ROOT, process.env.KITTY_KEYS_DIR) : path.join(REPO_ROOT, "keys", "local");
export const ENV_LOCAL = process.env.KITTY_ENV_FILE ? path.resolve(WEB_ROOT, process.env.KITTY_ENV_FILE) : path.join(WEB_ROOT, ".env.local");
// The web app serves web/.dev-wallets.json on localnet only; a devnet seed keeps its copy next to its keys.
export const DEV_WALLETS = process.env.KITTY_KEYS_DIR ? path.join(KEYS_DIR, "dev-wallets.json") : path.join(WEB_ROOT, ".dev-wallets.json");

/** Load web/.env.local into process.env (does not override variables already set in the shell). */
export function loadEnvLocal(): void {
  if (fs.existsSync(ENV_LOCAL)) process.loadEnvFile(ENV_LOCAL);
}

export function rpcUrl(): string {
  return process.env.SOLANA_RPC_URL || process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "http://127.0.0.1:8899";
}

/** Hard guard: these scripts only ever talk to a validator on this machine (or devnet, when seed:devnet opts in). */
export function assertLocalRpc(url: string = rpcUrl()): void {
  const h = new URL(url).hostname;
  if (isDevnetOptIn(url)) return;
  if (!(h === "127.0.0.1" || h === "localhost" || h === "::1" || h === "[::1]")) {
    throw new Error(`Refusing to run against a non-local RPC (${url}). These scripts are localnet-only.`);
  }
}

export function programIdFromIdl(): string {
  const idl = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "idl", "kitty.json"), "utf8")) as { address: string };
  return idl.address;
}

// ───────────────────────────── keys ─────────────────────────────

export const ROLES = ["admin", "approver1", "approver2", "agent", "sponsor", "member1", "member2"] as const;
export type Role = (typeof ROLES)[number];

function keyFile(name: string): string {
  return path.join(KEYS_DIR, `${name}.json`);
}

/** solana-keygen style 64-byte secret key. Created on first use, reused afterwards. */
export function ensureSecretKey(name: string): number[] {
  const f = keyFile(name);
  if (fs.existsSync(f)) {
    const arr = JSON.parse(fs.readFileSync(f, "utf8")) as number[];
    if (Array.isArray(arr) && arr.length === 64) return arr;
  }
  fs.mkdirSync(KEYS_DIR, { recursive: true });
  const kp = nacl.sign.keyPair();
  const arr = Array.from(kp.secretKey);
  fs.writeFileSync(f, JSON.stringify(arr));
  return arr;
}

export async function signerFor(name: string): Promise<KeyPairSigner> {
  return createKeyPairSignerFromBytes(Uint8Array.from(ensureSecretKey(name)));
}

export function secretKeyOf(name: string): Uint8Array {
  return Uint8Array.from(ensureSecretKey(name));
}

// ───────────────────────────── chain helpers ─────────────────────────────

export { createRpc, sendInstructions };
export type { Rpc };

export async function waitForRpc(rpc: Rpc, timeoutMs = 30_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  let last: unknown;
  while (Date.now() < until) {
    try {
      await rpc.getHealth().send();
      return;
    } catch (e) {
      last = e;
      await sleep(500);
    }
  }
  throw new Error(`Local validator is not reachable at ${rpcUrl()} (${(last as Error)?.message ?? "no response"}). Start it with: bash scripts/localnet.sh up`);
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function solBalance(rpc: Rpc, addr: Address): Promise<number> {
  const { value } = await rpc.getBalance(addr, { commitment: "confirmed" }).send();
  return Number(value) / 1e9;
}

/** True only when KITTY_ALLOW_DEVNET=1 and the RPC is a devnet endpoint. Never mainnet. */
export function isDevnetOptIn(url: string = rpcUrl()): boolean {
  return process.env.KITTY_ALLOW_DEVNET === "1" && /devnet/i.test(url) && !/mainnet/i.test(url);
}

/** Top up `addr` to at least `targetSol` using the validator's faucet (localnet), or a transfer from KITTY_FUNDER_KEY (devnet). */
export async function ensureSol(rpc: Rpc, addr: Address, targetSol: number): Promise<void> {
  if (isDevnetOptIn()) targetSol *= Number(process.env.KITTY_SOL_SCALE ?? 0.02);
  const have = await solBalance(rpc, addr);
  if (have >= targetSol) return;
  if (isDevnetOptIn()) {
    const funderFile = process.env.KITTY_FUNDER_KEY;
    if (!funderFile) throw new Error("seed:devnet needs KITTY_FUNDER_KEY (a funded devnet keypair file)");
    const funder = await createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(fs.readFileSync(path.resolve(REPO_ROOT, funderFile), "utf8")) as number[]));
    const lamports = BigInt(Math.ceil((targetSol - have) * 1e9));
    // System program Transfer: tag 2 (u32 LE), lamports (u64 LE)
    const ix = { programAddress: SYSTEM_PROGRAM, accounts: [signerMeta(funder, true), meta(addr, true)], data: cat(Uint8Array.of(2, 0, 0, 0), u64(lamports)) } as unknown as Instruction;
    await sendInstructions({ rpc, payer: funder, instructions: [ix] });
    return;
  }
  const need = Math.ceil(targetSol - have);
  // the faucet caps a single request, so airdrop in chunks of at most 10 SOL
  for (let left = need; left > 0; left -= 10) {
    const sol = Math.min(10, left);
    const sig = await rpc.requestAirdrop(addr, BigInt(Math.round(sol * 1e9)) as never, { commitment: "confirmed" }).send();
    const deadline = Date.now() + 30_000;
    for (;;) {
      const { value } = await rpc.getSignatureStatuses([sig]).send();
      const st = value[0];
      if (st && !st.err && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) break;
      if (st?.err) throw new Error(`airdrop failed: ${JSON.stringify(st.err, (_k, v) => (typeof v === "bigint" ? v.toString() : v))}`);
      if (Date.now() > deadline) throw new Error("airdrop timed out");
      await sleep(300);
    }
  }
}

export async function accountExists(rpc: Rpc, addr: Address): Promise<boolean> {
  const { value } = await rpc.getAccountInfo(addr, { encoding: "base64", commitment: "confirmed" }).send();
  return value !== null;
}

/** SPL token balance (base units) of `owner`'s associated token account, 0n when the account does not exist. */
export async function tokenBalance(rpc: Rpc, owner: Address, mint: Address): Promise<bigint> {
  const ata = await findAta(owner, mint);
  try {
    const { value } = await rpc.getTokenAccountBalance(ata, { commitment: "confirmed" }).send();
    return BigInt(value.amount);
  } catch {
    return 0n;
  }
}

/** Balance of an arbitrary token account (e.g. a club vault). */
export async function tokenAccountBalance(rpc: Rpc, tokenAccount: Address): Promise<bigint> {
  try {
    const { value } = await rpc.getTokenAccountBalance(tokenAccount, { commitment: "confirmed" }).send();
    return BigInt(value.amount);
  } catch {
    return 0n;
  }
}

// ───────────────────────────── tiny SPL token / system encoders ─────────────────────────────
// (no @solana-program/* dependency: three instructions are all the seed needs)

const addrEnc = getAddressEncoder();
const signerMeta = (s: TransactionSigner, writable: boolean) => ({
  address: s.address,
  role: writable ? AccountRole.WRITABLE_SIGNER : AccountRole.READONLY_SIGNER,
  signer: s,
});
const meta = (a: Address, writable: boolean) => ({ address: a, role: writable ? AccountRole.WRITABLE : AccountRole.READONLY });

function u64(n: bigint): Uint8Array {
  const o = new Uint8Array(8);
  new DataView(o.buffer).setBigUint64(0, n, true);
  return o;
}
const cat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};

export async function createMintInstructions(rpc: Rpc, payer: TransactionSigner, mint: TransactionSigner, mintAuthority: Address, decimals: number): Promise<Instruction[]> {
  const space = 82n;
  const lamports = await rpc.getMinimumBalanceForRentExemption(space).send();
  const create = {
    programAddress: SYSTEM_PROGRAM,
    accounts: [signerMeta(payer, true), signerMeta(mint, true)],
    data: cat(Uint8Array.of(0, 0, 0, 0), u64(BigInt(lamports)), u64(space), new Uint8Array(addrEnc.encode(TOKEN_PROGRAM))),
  };
  // InitializeMint2 (no rent sysvar account): tag 20, decimals, mint authority, no freeze authority
  const init = {
    programAddress: TOKEN_PROGRAM,
    accounts: [meta(mint.address, true)],
    data: cat(Uint8Array.of(20, decimals), new Uint8Array(addrEnc.encode(mintAuthority)), Uint8Array.of(0)),
  };
  return [create, init] as unknown as Instruction[];
}

export async function createAtaIdempotentInstruction(payer: TransactionSigner, owner: Address, mint: Address): Promise<Instruction> {
  const ata = await findAta(owner, mint);
  return {
    programAddress: ASSOCIATED_TOKEN_PROGRAM,
    accounts: [signerMeta(payer, true), meta(ata, true), meta(owner, false), meta(mint, false), meta(SYSTEM_PROGRAM, false), meta(TOKEN_PROGRAM, false)],
    data: Uint8Array.of(1),
  } as unknown as Instruction;
}

export async function mintToInstruction(mint: Address, destinationOwner: Address, authority: TransactionSigner, amount: bigint): Promise<Instruction> {
  const dest = await findAta(destinationOwner, mint);
  return {
    programAddress: TOKEN_PROGRAM,
    accounts: [meta(mint, true), meta(dest, true), signerMeta(authority, false)],
    data: cat(Uint8Array.of(7), u64(amount)),
  } as unknown as Instruction;
}

// ───────────────────────────── signed API calls (what a user's wallet does) ─────────────────────────────

/** The same headers the mobile app and the web session send: ed25519 over `kitty:${ts}:${sha256hex(body)}`. */
export async function authHeaders(secretKey: Uint8Array, wallet: string, rawBody: string): Promise<Record<string, string>> {
  const ts = String(Date.now());
  const msg = requestMessage(ts, await sha256Hex(rawBody));
  const sig = nacl.sign.detached(new TextEncoder().encode(msg), secretKey);
  return {
    "x-kitty-wallet": wallet,
    "x-kitty-ts": ts,
    "x-kitty-sig": getBase58Decoder().decode(sig),
  };
}

export const toAddress = (s: string) => address(s);

export function usdc(n: number): bigint {
  return BigInt(Math.round(n * 1_000_000));
}
export function fmtUsdc(n: bigint | number): string {
  return (Number(n) / 1_000_000).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// ───────────────────────────── .env.local editing ─────────────────────────────

/**
 * Idempotently set KEY=VALUE lines in a dotenv file, preserving every other line. A commented placeholder
 * (`# KEY=...`) is replaced in place; a missing key is appended.
 */
export function upsertEnv(file: string, values: Record<string, string>): { changed: string[] } {
  const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.length ? text.split(/\r?\n/) : [];
  const changed: string[] = [];
  for (const [key, value] of Object.entries(values)) {
    const wanted = `${key}=${value}`;
    const active = lines.findIndex((l) => l.startsWith(`${key}=`));
    if (active >= 0) {
      if (lines[active] !== wanted) {
        lines[active] = wanted;
        changed.push(key);
      }
      continue;
    }
    const commented = lines.findIndex((l) => new RegExp(`^#\\s*${key}=`).test(l));
    if (commented >= 0) lines[commented] = wanted;
    else {
      if (lines.length && lines[lines.length - 1] === "") lines.splice(lines.length - 1, 0, wanted);
      else lines.push(wanted);
    }
    changed.push(key);
  }
  if (changed.length) {
    let out = lines.join(eol);
    if (!out.endsWith(eol)) out += eol;
    fs.writeFileSync(file, out);
  }
  return { changed };
}
