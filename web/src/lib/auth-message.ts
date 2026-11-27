// Message formats shared by the browser (signs) and the server (verifies).

/** Mobile / programmatic callers: ed25519 over `kitty:${ts}:${sha256(body)}` (headers x-kitty-wallet / -ts / -sig). */
export function requestMessage(ts: number | string, bodySha256Hex: string): string {
  return `kitty:${ts}:${bodySha256Hex}`;
}

/** Web sessions: sign once, reuse for up to an hour (header x-kitty-session). Human readable for wallet prompts. */
export function sessionMessage(wallet: string, expiresAtMs: number): string {
  return `Sign in to Kitty\n\nWallet: ${wallet}\nValid until: ${new Date(expiresAtMs).toISOString()}\n\nThis signature does not move funds or cost anything.`;
}

export interface SessionToken {
  w: string;
  exp: number;
  sig: string; // base64
}

export function encodeSession(t: SessionToken): string {
  return btoa(JSON.stringify(t)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeSession(s: string): SessionToken | null {
  try {
    const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
    const json = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
    const t = JSON.parse(json) as SessionToken;
    return typeof t.w === "string" && typeof t.exp === "number" && typeof t.sig === "string" ? t : null;
  } catch {
    return null;
  }
}
