import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * HMAC-signed, expiring links for receipt files served or accepted by our own API (mock mode, and the mobile
 * `via: "api"` path in Supabase mode). A link is bound to one purpose: a "get" link handed to an approver can never
 * be replayed as a "put" that overwrites the evidence, and vice versa.
 */
export type ReceiptLinkPurpose = "get" | "put";

function secret(): string {
  return process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.FINGERPRINT_KEY || "kitty-dev-url-signing-not-secret";
}

function mac(purpose: ReceiptLinkPurpose, path: string, exp: number): string {
  return createHmac("sha256", secret()).update(`${purpose}:${path}:${exp}`).digest("hex");
}

export function signedReceiptQuery(path: string, expiresInSecs: number, purpose: ReceiptLinkPurpose = "get"): string {
  const exp = Math.floor(Date.now() / 1000) + expiresInSecs;
  return `path=${encodeURIComponent(path)}&exp=${exp}&sig=${mac(purpose, path, exp)}`;
}

export function verifyReceiptQuery(path: string, exp: number, sig: string, purpose: ReceiptLinkPurpose = "get"): boolean {
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  const want = Buffer.from(mac(purpose, path, exp));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}
