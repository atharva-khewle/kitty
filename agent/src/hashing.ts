import { createHash, createHmac } from 'node:crypto';
import { canonicalJson } from './canonical';

export { canonicalJson };

/** SHA-256 as lowercase hex. Strings are hashed as UTF-8. */
export function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

/** HMAC-SHA256 as lowercase hex. */
export function hmacSha256Hex(key: Uint8Array | string, message: Uint8Array | string): string {
  return createHmac('sha256', key).update(message).digest('hex');
}

/** verdict_hash = SHA-256 of the canonical JSON of the verdict object (CONTRACT §2). */
export function verdictHash(verdict: unknown): string {
  return sha256Hex(canonicalJson(verdict));
}

/**
 * Lowercase, strip diacritics, keep only letters and digits (Unicode aware).
 * For plain ASCII input this is exactly "lowercase, alnum only" from CONTRACT §2.
 */
export function normalizeAlnum(s: string | null | undefined): string {
  if (!s) return '';
  return s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

export interface FingerprintFields {
  vendor: string;
  /** YYYY-MM-DD or null/'' when the receipt carries no readable date. */
  date: string | null;
  /** Receipt total in minor units of `currency` (integer). */
  totalMinor: number;
  currency: string;
  invoiceNo?: string | null;
}

/** `${vendorNorm}|${YYYY-MM-DD}|${totalMinor}|${currency}|${invoiceNoNorm}` (CONTRACT §2). */
export function fingerprintCanonical(f: FingerprintFields): string {
  if (!Number.isInteger(f.totalMinor)) throw new TypeError('fingerprint: totalMinor must be an integer');
  return [
    normalizeAlnum(f.vendor),
    f.date ?? '',
    String(f.totalMinor),
    f.currency.toUpperCase(),
    normalizeAlnum(f.invoiceNo),
  ].join('|');
}

/**
 * fingerprint = HMAC-SHA256(FINGERPRINT_KEY, canonical). Keyed so the value
 * committed on-chain (global ReceiptSeen PDA seed) cannot be brute-forced
 * from guessed vendor/date/total (research 08 §5).
 */
export function hmacFingerprint(key: Uint8Array | string, fields: FingerprintFields): string {
  if (key.length === 0) throw new Error('hmacFingerprint: key must not be empty');
  return hmacSha256Hex(key, fingerprintCanonical(fields));
}

/** 64 hex chars (optionally 0x-prefixed) -> 32 raw bytes, for on-chain `[u8; 32]` args. */
export function hexToBytes32(hex: string): Uint8Array {
  const h = hex.startsWith('0x') || hex.startsWith('0X') ? hex.slice(2) : hex;
  if (!/^[0-9a-fA-F]{64}$/.test(h)) throw new Error('hexToBytes32: expected 64 hex characters');
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}
