/**
 * Caller authentication for server routes. Four ways to prove "I am wallet X":
 *
 *  1. Mobile / programmatic signed-message headers (stateless, per request):
 *       x-kitty-wallet: <base58 address>
 *       x-kitty-ts:     <unix ms (or s)>, must be within 5 minutes
 *       x-kitty-sig:    ed25519 signature (base58 or base64) over `kitty:${ts}:${sha256hex(rawBody)}`
 *  2. Web session (sign once in the browser, valid <= 1 h): header x-kitty-session (see lib/auth-message.ts)
 *  3. Supabase JWT from signInWithWeb3 (Solana): `Authorization: Bearer <jwt>` -> wallet from the web3 identity
 *  4. Demo identity (NO signature): header x-kitty-wallet alone. Only honoured in mock mode (no Supabase AND
 *     no live chain), i.e. when nothing real can move. Marked via = "demo" so the UI says so.
 */
import nacl from "tweetnacl";
import { address, getAddressEncoder, getBase58Encoder, getBase64Encoder } from "@solana/kit";
import { decodeSession, requestMessage, sessionMessage } from "@/lib/auth-message";
import { sha256Hex } from "@/lib/canonical";
import { chainLive, hasSupabase } from "./env";
import { getServiceClient } from "./supabase";

export interface Caller {
  wallet: string;
  via: "signature" | "session" | "jwt" | "demo";
}

const MAX_SKEW_MS = 5 * 60 * 1000;

function walletBytes(wallet: string): Uint8Array | null {
  try {
    return new Uint8Array(getAddressEncoder().encode(address(wallet)));
  } catch {
    return null;
  }
}

function sigBytes(sig: string): Uint8Array | null {
  for (const dec of [() => getBase58Encoder().encode(sig), () => getBase64Encoder().encode(sig)]) {
    try {
      const b = new Uint8Array(dec());
      if (b.length === 64) return b;
    } catch {
      /* try next encoding */
    }
  }
  return null;
}

function verify(message: string, sig: Uint8Array, pub: Uint8Array): boolean {
  return nacl.sign.detached.verify(new TextEncoder().encode(message), sig, pub);
}

const jwtCache = new Map<string, { wallet: string; until: number }>();

async function walletFromJwt(token: string): Promise<string | null> {
  if (!hasSupabase()) return null;
  const hit = jwtCache.get(token);
  if (hit && hit.until > Date.now()) return hit.wallet;
  const db = getServiceClient();
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) return null;
  const ident = data.user.identities?.find((i) => i.provider === "web3");
  const d = (ident?.identity_data ?? {}) as Record<string, unknown>;
  const claims = (d.custom_claims ?? {}) as Record<string, unknown>;
  const provider = ident?.id ?? "";
  let wallet: string | null =
    (claims.address as string | undefined) ??
    (d.address as string | undefined) ??
    (d.sub as string | undefined) ??
    provider.split(":").pop() ??
    null;
  if (!wallet || !walletBytes(wallet)) {
    // fall back to the profiles row (filled by the DB trigger on first web3 login)
    const prof = await db.from("profiles").select("wallet").eq("user_id", data.user.id).maybeSingle();
    wallet = (prof.data as { wallet?: string } | null)?.wallet ?? null;
  }
  if (!wallet || !walletBytes(wallet)) return null;
  // Fallback for projects where the DB trigger on auth.identities could not be created.
  await db.from("profiles").upsert({ user_id: data.user.id, wallet }, { onConflict: "user_id" });
  jwtCache.set(token, { wallet, until: Date.now() + 60_000 });
  if (jwtCache.size > 500) jwtCache.clear();
  return wallet;
}

/** Returns the authenticated caller, or null. `rawBody` is the exact request body text ("" for GET). */
export async function authenticate(req: Request, rawBody: string): Promise<Caller | null> {
  const h = req.headers;

  const bearer = h.get("authorization");
  if (bearer?.toLowerCase().startsWith("bearer ")) {
    const wallet = await walletFromJwt(bearer.slice(7).trim());
    if (wallet) return { wallet, via: "jwt" };
  }

  const session = h.get("x-kitty-session");
  if (session) {
    const t = decodeSession(session);
    const pub = t && walletBytes(t.w);
    const sig = t && sigBytes(t.sig);
    if (t && pub && sig && t.exp > Date.now() && t.exp - Date.now() <= 61 * 60 * 1000 && verify(sessionMessage(t.w, t.exp), sig, pub)) {
      return { wallet: t.w, via: "session" };
    }
  }

  const wallet = h.get("x-kitty-wallet");
  if (wallet) {
    const tsRaw = h.get("x-kitty-ts");
    const sigRaw = h.get("x-kitty-sig");
    if (tsRaw && sigRaw) {
      const ts = Number(tsRaw);
      const tsMs = ts < 1e12 ? ts * 1000 : ts;
      const pub = walletBytes(wallet);
      const sig = sigBytes(sigRaw);
      if (pub && sig && Number.isFinite(tsMs) && Math.abs(Date.now() - tsMs) <= MAX_SKEW_MS) {
        const msg = requestMessage(tsRaw, await sha256Hex(rawBody));
        if (verify(msg, sig, pub)) return { wallet, via: "signature" };
      }
      return null;
    }
    // unsigned: demo identity, only in mock mode (in-memory store AND no live chain), i.e. nothing real can move
    if (!chainLive() && !hasSupabase() && walletBytes(wallet)) return { wallet, via: "demo" };
  }
  return null;
}
