/**
 * Verify a deposit against the chain: fetch the transaction and read what is REALLY in it (the deposit instruction
 * for this club, its amount and depositor, and the sponsor memo). The server stores what the chain says, never what
 * the client claims.
 */
import { getBase58Encoder } from "@solana/kit";
import { DEPOSIT_DISCRIMINATOR } from "@/generated/kitty/src/generated";
import { MEMO_PROGRAM, parseSponsorMemo, type SponsorTag } from "@/lib/sponsor-memo";
import { HttpError } from "./http";
import { serverRpc } from "./solana";

export interface VerifiedDeposit {
  depositor: string;
  amountMinor: number;
  /** the sponsor tag found in the transaction's memo, or null for an untagged deposit */
  tag: SponsorTag | null;
  /** the memo text exactly as recorded on chain (null when untagged) */
  memo: string | null;
}

interface LooseIx {
  programId?: string;
  parsed?: unknown;
  accounts?: string[];
  data?: string;
}

interface LooseTx {
  meta?: { err?: unknown } | null;
  transaction: { message: { instructions: unknown[] } };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const utf8 = new TextDecoder("utf-8", { fatal: true });

function isDepositData(bytes: Uint8Array): boolean {
  return bytes.length === 16 && DEPOSIT_DISCRIMINATOR.every((b, i) => bytes[i] === b);
}

function memoText(ix: LooseIx): string | null {
  if (typeof ix.parsed === "string") return ix.parsed;
  if (typeof ix.data === "string") {
    try {
      return utf8.decode(new Uint8Array(getBase58Encoder().encode(ix.data)));
    } catch {
      return null;
    }
  }
  return null;
}

export async function verifyDepositTx(a: { sig: string; clubAddress: string; programId: string; knownCategoryIds: number[] }): Promise<VerifiedDeposit> {
  const rpc = serverRpc();
  let tx: LooseTx | null = null;
  try {
    // the client waited for "confirmed"; give the RPC node a moment to serve the body of the transaction
    for (let i = 0; i < 6 && !tx; i++) {
      tx = (await rpc.getTransaction(a.sig as never, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }).send()) as unknown as LooseTx | null;
      if (!tx) await sleep(400);
    }
  } catch (e) {
    throw new HttpError(502, `Could not read the deposit transaction from the cluster (${e instanceof Error ? e.message : "RPC error"}).`);
  }
  if (!tx) throw new HttpError(409, "The deposit transaction was not found on the cluster.");
  if (tx.meta?.err) throw new HttpError(409, "The deposit transaction failed on-chain.");

  const ixs = tx.transaction.message.instructions as unknown as LooseIx[];

  const deposits = ixs.filter((ix) => {
    if (ix.programId !== a.programId || typeof ix.data !== "string") return false;
    try {
      return isDepositData(new Uint8Array(getBase58Encoder().encode(ix.data))) && ix.accounts?.[1] === a.clubAddress;
    } catch {
      return false;
    }
  });
  if (deposits.length === 0) throw new HttpError(409, "That transaction does not contain a deposit into this club.");
  if (deposits.length > 1) throw new HttpError(409, "That transaction contains more than one deposit; deposit once per transaction so the sponsor tag is unambiguous.");
  const dep = deposits[0];
  const data = new Uint8Array(getBase58Encoder().encode(dep.data!));
  const amount = new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(8, true);
  if (amount > BigInt(Number.MAX_SAFE_INTEGER)) throw new HttpError(409, "The deposit amount is out of range.");
  const depositor = dep.accounts?.[0];
  if (!depositor) throw new HttpError(409, "The deposit instruction has no depositor account.");

  const tags: { tag: SponsorTag; memo: string }[] = [];
  for (const ix of ixs) {
    if (ix.programId !== MEMO_PROGRAM) continue;
    const text = memoText(ix);
    if (text === null) continue;
    const parsed = parseSponsorMemo(text, a.knownCategoryIds);
    if (parsed.kind === "invalid") throw new HttpError(409, parsed.error);
    if (parsed.kind === "ok") tags.push({ tag: parsed.tag, memo: text });
  }
  if (tags.length > 1) throw new HttpError(409, "That transaction carries more than one sponsor memo; the sponsor tag must be unambiguous.");
  return { depositor, amountMinor: Number(amount), tag: tags[0]?.tag ?? null, memo: tags[0]?.memo ?? null };
}
