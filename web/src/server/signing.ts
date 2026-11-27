import { createHmac, timingSafeEqual } from "node:crypto";

/** HMAC-signed, expiring links for receipt files in mock mode (Supabase mode uses native signed URLs). */
function secret(): string {
  return process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.FINGERPRINT_KEY || "kitty-dev-url-signing-not-secret";
}

function mac(path: string, exp: number): string {
  return createHmac("sha256", secret()).update(`${path}:${exp}`).digest("hex");
}

export function signedReceiptQuery(path: string, expiresInSecs: number): string {
  const exp = Math.floor(Date.now() / 1000) + expiresInSecs;
  return `path=${encodeURIComponent(path)}&exp=${exp}&sig=${mac(path, exp)}`;
}

export function verifyReceiptQuery(path: string, exp: number, sig: string): boolean {
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  const want = Buffer.from(mac(path, exp));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}
