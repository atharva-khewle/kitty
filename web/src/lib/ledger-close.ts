/**
 * Tamper-evident books: the ledger of a CLOSED period as a Merkle tree, and the on-chain memo that anchors its root.
 *
 * Pure and isomorphic (Web Crypto + @solana/kit only): the server, the browser proof page and the offline verifier
 * script run exactly this code.
 *
 * Leaves (one per claim decided in the period, one per recorded deposit) are canonical JSON (keys sorted, no
 * whitespace, same helper as the verdict hash). Hashing is domain separated:
 *
 *   leaf = sha256(0x00 || utf8(canonicalJson(data)))
 *   node = sha256(0x01 || left || right)
 *
 * Leaves are sorted by a stable key (`claim:<id>` / `deposit:<id>`), so the root does not depend on the order the
 * database returns rows in. An odd node at the end of a level is promoted unchanged (no duplication). The empty
 * ledger has the fixed root EMPTY_ROOT. The root goes on chain in an SPL Memo:
 *
 *   kitty:close:v1:{"club":"<club pda>","from":"YYYY-MM-DD","to":"YYYY-MM-DD","root":"<hex>","claims":n,"deposits":n,
 *                   "paid":"<minor>","deposited":"<minor>"}
 */
import { getBase58Encoder } from "@solana/kit";
import { canonicalJson, hexToBytes, sha256Bytes, sha256Hex, toHex } from "./canonical";

// ───────────────────────────── leaves ─────────────────────────────

export interface ClaimLeafData {
  type: "claim";
  id: string;
  amount_minor: number;
  /** the club's mint (the currency the amount is denominated in) */
  currency: string;
  category_id: number;
  status: "paid" | "rejected";
  /** sha256(canonicalJson(verdict)) as hex, or null when the claim never got a verdict */
  verdict_hash: string | null;
  claim_pda: string | null;
  tx_pay: string | null;
  tx_attest: string | null;
  tx_submit: string | null;
  /** ISO timestamp (UTC) the claim was settled (paid) or decided (rejected) */
  decided_at: string;
}

export interface DepositLeafData {
  type: "deposit";
  /** the transaction signature, or `event-<n>` for a simulated deposit that has none */
  id: string;
  tx_sig: string | null;
  sponsor_slug: string;
  amount_minor: number;
  earmark: number[];
  currency: string;
}

export type LeafData = ClaimLeafData | DepositLeafData;

export interface Leaf {
  /** `<type>:<id>`: the stable sort key */
  key: string;
  data: LeafData;
  /** hex of sha256(0x00 || canonical) */
  hash: string;
}

export const LEAF_PREFIX = 0x00;
export const NODE_PREFIX = 0x01;

const utf8 = new TextEncoder();

const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};

/** The root of a ledger with no leaves. */
export const EMPTY_ROOT: Promise<string> = sha256Hex("kitty:close:v1:empty");

export const leafKey = (d: LeafData): string => `${d.type}:${d.id}`;
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** sha256(0x00 || canonicalJson(data)) as hex */
export async function leafHash(data: LeafData): Promise<string> {
  return toHex(await sha256Bytes(concat(Uint8Array.of(LEAF_PREFIX), utf8.encode(canonicalJson(data)))));
}

/** Hash and sort the leaf data. Throws on a duplicate key (two records with the same identity). */
export async function buildLeaves(items: readonly LeafData[]): Promise<Leaf[]> {
  const leaves = await Promise.all(items.map(async (data) => ({ key: leafKey(data), data, hash: await leafHash(data) })));
  leaves.sort((a, b) => cmp(a.key, b.key));
  for (let i = 1; i < leaves.length; i++) if (leaves[i].key === leaves[i - 1].key) throw new Error(`duplicate ledger record ${leaves[i].key}`);
  return leaves;
}

const sortedHashes = (leaves: readonly Leaf[]): Uint8Array[] => [...leaves].sort((a, b) => cmp(a.key, b.key)).map((l) => hexToBytes(l.hash));

async function nextLevel(level: Uint8Array[]): Promise<Uint8Array[]> {
  const out: Uint8Array[] = [];
  for (let i = 0; i < level.length; i += 2) {
    out.push(i + 1 < level.length ? await sha256Bytes(concat(Uint8Array.of(NODE_PREFIX), level[i], level[i + 1])) : level[i]);
  }
  return out;
}

/** The Merkle root (hex) over the leaves' hashes, sorted by key (so the input order does not matter). */
export async function merkleRoot(leaves: readonly Leaf[]): Promise<string> {
  if (leaves.length === 0) return EMPTY_ROOT;
  let level = sortedHashes(leaves);
  while (level.length > 1) level = await nextLevel(level);
  return toHex(level[0]);
}

export interface ProofStep {
  /** hex of the sibling hash */
  hash: string;
  /** which side the sibling is on */
  side: "left" | "right";
}
export interface MerkleProof {
  key: string;
  leaf: string;
  steps: ProofStep[];
}

/** The inclusion proof of the leaf with this key (or this leaf), or null when it is not in `leaves`. */
export async function proofFor(leaves: readonly Leaf[], which: string | Leaf): Promise<MerkleProof | null> {
  const key = typeof which === "string" ? which : which.key;
  const sorted = [...leaves].sort((a, b) => cmp(a.key, b.key));
  let idx = sorted.findIndex((l) => l.key === key);
  if (idx < 0) return null;
  const leaf = sorted[idx].hash;
  let level = sorted.map((l) => hexToBytes(l.hash));
  const steps: ProofStep[] = [];
  while (level.length > 1) {
    const sib = idx % 2 === 0 ? idx + 1 : idx - 1;
    if (sib < level.length) steps.push({ hash: toHex(level[sib]), side: idx % 2 === 0 ? "right" : "left" });
    level = await nextLevel(level);
    idx = Math.floor(idx / 2);
  }
  return { key, leaf, steps };
}

/**
 * Does the proof lead from the leaf to `root`? With `data`, the leaf hash is first recomputed from the record itself
 * (so a proof cannot vouch for a record other than the one shown) and must equal the proof's leaf.
 */
export async function verifyProof(proof: MerkleProof, root: string, data?: LeafData): Promise<boolean> {
  try {
    if (data) {
      if (leafKey(data) !== proof.key || (await leafHash(data)) !== proof.leaf) return false;
    }
    let h = hexToBytes(proof.leaf);
    for (const s of proof.steps) {
      const sib = hexToBytes(s.hash);
      if (s.side !== "left" && s.side !== "right") return false;
      h = await sha256Bytes(s.side === "left" ? concat(Uint8Array.of(NODE_PREFIX), sib, h) : concat(Uint8Array.of(NODE_PREFIX), h, sib));
    }
    return toHex(h) === root.toLowerCase();
  } catch {
    return false;
  }
}

/** Re-derive every leaf hash from its data and the root from the hashes. `ok` = every stored hash is honest. */
export async function checkLeaves(leaves: readonly Leaf[]): Promise<{ ok: boolean; root: string; bad: string[] }> {
  const bad: string[] = [];
  for (const l of leaves) if (l.key !== leafKey(l.data) || l.hash !== (await leafHash(l.data))) bad.push(l.key);
  const rebuilt = await Promise.all(leaves.map(async (l) => ({ key: leafKey(l.data), data: l.data, hash: await leafHash(l.data) })));
  return { ok: bad.length === 0, root: await merkleRoot(rebuilt), bad };
}

export interface LeafDiff {
  /** records present in both whose content differs, with the fields that differ */
  changed: { key: string; fields: string[] }[];
  /** records that exist now but were not in the closed ledger */
  added: string[];
  /** records that were in the closed ledger and are gone now */
  removed: string[];
}

/** What differs between the ledger as closed (`stored`) and the ledger as it is now (`current`). */
export function diffLeaves(stored: readonly Leaf[], current: readonly Leaf[]): LeafDiff {
  const was = new Map(stored.map((l) => [l.key, l]));
  const now = new Map(current.map((l) => [l.key, l]));
  const diff: LeafDiff = { changed: [], added: [], removed: [] };
  for (const [key, c] of now) {
    const s = was.get(key);
    if (!s) diff.added.push(key);
    else if (s.hash !== c.hash) {
      const a = s.data as unknown as Record<string, unknown>;
      const b = c.data as unknown as Record<string, unknown>;
      const fields = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((f) => canonicalJson(a[f] ?? null) !== canonicalJson(b[f] ?? null)).sort();
      diff.changed.push({ key, fields });
    }
  }
  for (const key of was.keys()) if (!now.has(key)) diff.removed.push(key);
  return diff;
}

export const isDiffEmpty = (d: LeafDiff) => d.changed.length + d.added.length + d.removed.length === 0;

// ───────────────────────────── periods ─────────────────────────────

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A YYYY-MM-DD that is a real calendar date. */
export function isIsoDate(s: unknown): s is string {
  if (typeof s !== "string" || !DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** UTC bounds of an inclusive date range: [startMs, endMs) (the end is the start of the day after `to`). */
export function periodBounds(from: string, to: string): { startMs: number; endMs: number } {
  return { startMs: Date.parse(`${from}T00:00:00Z`), endMs: Date.parse(`${to}T00:00:00Z`) + 86_400_000 };
}

/** Validate a from/to range. Returns an error message, or null when fine. */
export function checkPeriod(from: unknown, to: unknown, now: number = Date.now()): string | null {
  if (!isIsoDate(from) || !isIsoDate(to)) return "from and to must be dates like 2026-01-31.";
  if (from > to) return "The period must start on or before its last day.";
  if (periodBounds(from, to).startMs > now) return "A period cannot start in the future.";
  if (to > new Date(now).toISOString().slice(0, 10)) return "A period cannot end in the future. Close it once its last day (UTC) has begun.";
  if (periodBounds(from, to).endMs - periodBounds(from, to).startMs > 366 * 86_400_000) return "A period can span at most one year.";
  return null;
}

/** "2026-02" -> {from: "2026-02-01", to: "2026-02-28"} */
export function monthRange(month: string): { from: string; to: string } | null {
  if (!/^\d{4}-\d{2}$/.test(month)) return null;
  const from = `${month}-01`;
  if (!isIsoDate(from)) return null;
  const d = new Date(`${from}T00:00:00Z`);
  const to = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  return { from, to };
}

export const periodsOverlap = (a: { from: string; to: string }, b: { from: string; to: string }) => a.from <= b.to && b.from <= a.to;

// ───────────────────────────── the memo ─────────────────────────────

export const CLOSE_MEMO_PREFIX = "kitty:close:v1:";
export const CLOSE_MEMO_MAX_BYTES = 400;

export interface CloseMemo {
  club: string;
  from: string;
  to: string;
  root: string;
  claims: number;
  deposits: number;
  /** minor units as decimal strings (u64-safe) */
  paid: string;
  deposited: string;
}

/** Render the memo text (fixed key order). */
export function encodeCloseMemo(m: CloseMemo): string {
  const text = `${CLOSE_MEMO_PREFIX}${JSON.stringify({ club: m.club, from: m.from, to: m.to, root: m.root, claims: m.claims, deposits: m.deposits, paid: m.paid, deposited: m.deposited })}`;
  if (utf8.encode(text).length > CLOSE_MEMO_MAX_BYTES) throw new Error("close memo too long");
  return text;
}

export type ParsedCloseMemo = { kind: "none" } | { kind: "ok"; memo: CloseMemo } | { kind: "invalid"; error: string };

const KEYS = ["club", "from", "to", "root", "claims", "deposits", "paid", "deposited"];

/** "none" = not a Kitty close memo; "invalid" = claims to be one but is malformed. */
export function parseCloseMemo(text: string): ParsedCloseMemo {
  if (!text.startsWith("kitty:close:")) return { kind: "none" };
  if (!text.startsWith(CLOSE_MEMO_PREFIX)) return { kind: "invalid", error: "The on-chain memo uses an unsupported close version." };
  if (utf8.encode(text).length > CLOSE_MEMO_MAX_BYTES) return { kind: "invalid", error: "The on-chain close memo is too long." };
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(CLOSE_MEMO_PREFIX.length));
  } catch {
    return { kind: "invalid", error: "The on-chain close memo is not valid JSON." };
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { kind: "invalid", error: "The on-chain close memo must be a JSON object." };
  const r = raw as Record<string, unknown>;
  const keys = Object.keys(r);
  if (keys.length !== KEYS.length || !KEYS.every((k) => keys.includes(k))) return { kind: "invalid", error: `The on-chain close memo must have exactly these fields: ${KEYS.join(", ")}.` };
  const count = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
  const minor = (v: unknown) => typeof v === "string" && /^(0|[1-9]\d{0,18})$/.test(v);
  if (typeof r.club !== "string" || !r.club) return { kind: "invalid", error: "The close memo has no club." };
  if (!isIsoDate(r.from) || !isIsoDate(r.to) || r.from > r.to) return { kind: "invalid", error: "The close memo has an invalid period." };
  if (typeof r.root !== "string" || !/^[0-9a-f]{64}$/.test(r.root)) return { kind: "invalid", error: "The close memo root must be 64 lowercase hex characters." };
  if (!count(r.claims) || !count(r.deposits)) return { kind: "invalid", error: "The close memo counts must be non-negative integers." };
  if (!minor(r.paid) || !minor(r.deposited)) return { kind: "invalid", error: "The close memo totals must be decimal strings of minor units." };
  return {
    kind: "ok",
    memo: { club: r.club, from: r.from, to: r.to, root: r.root, claims: r.claims as number, deposits: r.deposits as number, paid: r.paid as string, deposited: r.deposited as string },
  };
}

// ───────────────────────────── reading a close transaction (jsonParsed) ─────────────────────────────

export const MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";

interface LooseIx {
  programId?: string;
  parsed?: unknown;
  data?: string;
}
export interface LooseTx {
  meta?: { err?: unknown } | null;
  transaction: { message: { instructions: unknown[]; accountKeys?: unknown[] } };
}

function memoTextOf(ix: LooseIx): string | null {
  if (typeof ix.parsed === "string") return ix.parsed;
  if (typeof ix.data === "string") {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(getBase58Encoder().encode(ix.data)));
    } catch {
      return null;
    }
  }
  return null;
}

export interface CloseTxInfo {
  failed: boolean;
  /** every `kitty:close:` memo text in the transaction */
  closeMemos: string[];
  /** addresses that signed the transaction */
  signers: string[];
}

/** What a close transaction (getTransaction, jsonParsed) says: its close memos and who signed. */
export function readCloseTx(tx: LooseTx): CloseTxInfo {
  const msg = tx.transaction.message;
  const closeMemos: string[] = [];
  for (const ix of msg.instructions as LooseIx[]) {
    if (ix.programId !== MEMO_PROGRAM_ID) continue;
    const t = memoTextOf(ix);
    if (t !== null && t.startsWith("kitty:close:")) closeMemos.push(t);
  }
  const signers = ((msg.accountKeys ?? []) as unknown[])
    .map((k) => (typeof k === "object" && k !== null ? (k as { pubkey?: unknown; signer?: unknown }) : null))
    .filter((k): k is { pubkey: string; signer: boolean } => k !== null && typeof k.pubkey === "string" && k.signer === true)
    .map((k) => k.pubkey);
  return { failed: Boolean(tx.meta?.err), closeMemos, signers };
}
