/**
 * The sponsor tag of a deposit: an SPL Memo instruction in the SAME transaction as the deposit.
 *
 *   kitty:sponsor:v1:{"name":"Alumni Circle","earmark":[0]}
 *
 * `earmark` lists the category ids the deposit may pay for; an empty list means "any category". The memo is public
 * and permanent (it is part of the deposit transaction), which is the point: a sponsor can point at it.
 *
 * Isomorphic and dependency-free beyond @solana/kit: the Memo instruction is built by hand (program address + UTF-8
 * data, the depositor as read-only signer so the memo is bound to who deposited).
 */
import { AccountRole, address, type Instruction, type TransactionSigner } from "@solana/kit";
import { checkEarmark, checkSponsorName } from "./sponsors";

export const MEMO_PROGRAM = address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
export const SPONSOR_MEMO_PREFIX = "kitty:sponsor:v1:";
/** Hard cap on the memo text (UTF-8 bytes). A normal tag is about 60 to 120. */
export const SPONSOR_MEMO_MAX_BYTES = 200;

export interface SponsorTag {
  name: string;
  /** category ids; empty = any category */
  earmark: number[];
}

export class SponsorTagError extends Error {}

const utf8 = new TextEncoder();
export const byteLength = (s: string) => utf8.encode(s).length;

/** Validate a tag (trimmed name, sorted distinct earmark) and render the memo text. Throws SponsorTagError. */
export function encodeSponsorMemo(input: { name?: unknown; earmark?: unknown }, knownCategoryIds?: readonly number[]): { memo: string; tag: SponsorTag } {
  const name = checkSponsorName(input.name);
  if (!name.ok) throw new SponsorTagError(name.error);
  const earmark = checkEarmark(input.earmark, knownCategoryIds);
  if (!earmark.ok) throw new SponsorTagError(earmark.error);
  const tag: SponsorTag = { name: name.value, earmark: earmark.value };
  const memo = `${SPONSOR_MEMO_PREFIX}${JSON.stringify({ name: tag.name, earmark: tag.earmark })}`;
  if (byteLength(memo) > SPONSOR_MEMO_MAX_BYTES) throw new SponsorTagError("The sponsor tag is too long once encoded. Use a shorter name.");
  return { memo, tag };
}

export type ParsedMemo = { kind: "none" } | { kind: "ok"; tag: SponsorTag } | { kind: "invalid"; error: string };

/**
 * Read a memo's text. "none" = not a Kitty sponsor memo at all (any other memo is ignored); "invalid" = it claims to
 * be one but is malformed (the server rejects the deposit rather than guess).
 */
export function parseSponsorMemo(text: string, knownCategoryIds?: readonly number[]): ParsedMemo {
  if (!text.startsWith("kitty:sponsor:")) return { kind: "none" };
  if (!text.startsWith(SPONSOR_MEMO_PREFIX)) return { kind: "invalid", error: "The on-chain memo uses an unsupported sponsor tag version." };
  if (byteLength(text) > SPONSOR_MEMO_MAX_BYTES) return { kind: "invalid", error: "The on-chain sponsor memo is too long." };
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(SPONSOR_MEMO_PREFIX.length));
  } catch {
    return { kind: "invalid", error: "The on-chain sponsor memo is not valid JSON." };
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { kind: "invalid", error: "The on-chain sponsor memo must be a JSON object." };
  const rec = raw as Record<string, unknown>;
  const extra = Object.keys(rec).filter((k) => k !== "name" && k !== "earmark");
  if (extra.length) return { kind: "invalid", error: `The on-chain sponsor memo has unexpected fields (${extra.join(", ")}).` };
  const name = checkSponsorName(rec.name);
  if (!name.ok) return { kind: "invalid", error: `On-chain sponsor memo: ${name.error}` };
  const earmark = checkEarmark(rec.earmark, knownCategoryIds);
  if (!earmark.ok) return { kind: "invalid", error: `On-chain sponsor memo: ${earmark.error}` };
  return { kind: "ok", tag: { name: name.value, earmark: earmark.value } };
}

/** The SPL Memo instruction. With `signer`, the memo is bound to that signer (the depositor). */
export function memoInstruction(text: string, signer?: TransactionSigner): Instruction {
  return {
    programAddress: MEMO_PROGRAM,
    accounts: signer ? [{ address: signer.address, role: AccountRole.READONLY_SIGNER, signer }] : [],
    data: utf8.encode(text),
  } as unknown as Instruction;
}
