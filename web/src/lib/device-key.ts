"use client";

/**
 * Device key: a throwaway ed25519 identity generated and kept in this browser (localStorage).
 *
 * Why it exists: a Pollar wallet is custodial and can only RECEIVE in Kitty's design (Pollar documents no way to
 * sign arbitrary messages with it), but Kitty must still authenticate who is filing a claim. Members without any
 * Solana wallet therefore get a device key as their Kitty identity (`Member.wallet`). It never holds funds: the
 * agent relays submit_claim (gasless) and payouts go to the separate payout address (the Pollar wallet).
 * Losing the key only means asking the admin to re-add you; there is nothing to steal.
 */
const KEY = "kitty:device-key";

function b64(bytes: Uint8Array): string {
  let s = "";
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s);
}

export function loadDeviceSeed(): Uint8Array | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const bin = atob(raw);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.length === 32 ? out : null;
  } catch {
    return null;
  }
}

export function loadOrCreateDeviceSeed(): Uint8Array {
  const existing = loadDeviceSeed();
  if (existing) return existing;
  const seed = crypto.getRandomValues(new Uint8Array(32));
  try {
    localStorage.setItem(KEY, b64(seed));
  } catch {
    /* storage blocked: the key lives for this tab only */
  }
  return seed;
}

export function forgetDeviceSeed() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
