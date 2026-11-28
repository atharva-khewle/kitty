"use client";

/**
 * Kitty wallet layer. One context, three kinds of identity:
 *  - "standard": a real Wallet Standard wallet connected through @wallet-ui/react (Phantom, Solflare, Backpack...).
 *                SIGN-ONLY: the wallet signs, the app sends via its own RPC (works on localnet).
 *  - "dev":      a local demo keypair from web/.dev-wallets.json. Localnet + dev server only. Signs in-browser.
 *  - "demo":     a simulated identity with NO signing power. Only offered in mock mode (nothing real can move).
 *
 * Authentication to our API: sign ONE message per hour (a "session"), sent as x-kitty-session on every request.
 * Demo identities send x-kitty-wallet only (the server only honours that in mock mode).
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createKeyPairSignerFromBytes, createKeyPairSignerFromPrivateKeyBytes, signBytes, type TransactionSigner } from "@solana/kit";
import {
  createSolanaDevnet,
  createSolanaLocalnet,
  createWalletUiConfig,
  useSignMessage,
  useWalletAccountTransactionSigner,
  useWalletUi,
  WalletUi,
  type UiWalletAccount,
} from "@wallet-ui/react";
import { CLUSTER, RPC_URL, WALLET_CHAIN } from "../config";
import { encodeSession, sessionMessage } from "../auth-message";
import { loadDeviceSeed, loadOrCreateDeviceSeed } from "../device-key";
import { getBrowserSupabase, loadConfig } from "../runtime-config";

/** standard = Wallet Standard wallet; dev = localnet keypair; device = browser-held identity key (no funds, Pollar members); demo = simulated */
export type WalletKind = "standard" | "dev" | "device" | "demo";

export interface DevWalletInfo {
  label: string;
  secretKey: number[];
}

export interface KittyWallet {
  ready: boolean;
  address: string | null;
  kind: WalletKind | null;
  label: string | null;
  /** can produce real signatures for transactions (false for demo identities) */
  canSign: boolean;
  signer: TransactionSigner | null;
  signedIn: boolean;
  connectDev(w: DevWalletInfo): Promise<void>;
  /** Create (or reuse) this browser's device key and use it as the Kitty identity. */
  connectDevice(): Promise<string>;
  connectDemo(id: { label: string; wallet: string }): void;
  disconnect(): void;
  /** Sign in once (one wallet prompt per hour) and return the auth headers for API calls. */
  authHeaders(): Promise<Record<string, string>>;
  /** headers without prompting: only if a session already exists (or a demo identity) */
  peekHeaders(): Record<string, string>;
}

const Ctx = createContext<KittyWallet | null>(null);

export function useKittyWallet(): KittyWallet {
  const v = useContext(Ctx);
  if (!v) throw new Error("useKittyWallet must be used inside <KittyWalletProvider>");
  return v;
}

const SESSION_MS = 55 * 60 * 1000;
const SESSION_KEY = (w: string) => `kitty:session:${w}`;
const IDENTITY_KEY = "kitty:identity";

interface SessionRec {
  token: string;
  exp: number;
  /** "jwt" = Supabase signInWithWeb3 access token (Authorization: Bearer); "session" = our signed session header */
  kind: "jwt" | "session";
}

function headersFor(address: string, rec: SessionRec): Record<string, string> {
  return rec.kind === "jwt"
    ? { "x-kitty-wallet": address, authorization: `Bearer ${rec.token}` }
    : { "x-kitty-wallet": address, "x-kitty-session": rec.token };
}

/** Best-effort Supabase signInWithWeb3 (Solana). One wallet prompt. Returns null if Supabase is off or sign-in fails. */
async function supabaseWeb3SignIn(address: string, signMessage: (m: Uint8Array) => Promise<Uint8Array>): Promise<SessionRec | null> {
  try {
    const cfg = await loadConfig();
    const sb = getBrowserSupabase(cfg);
    if (!sb) return null;
    const adapter = { publicKey: { toBase58: () => address }, signMessage: (m: Uint8Array) => signMessage(m) };
    const { data, error } = await sb.auth.signInWithWeb3({ chain: "solana", statement: "Sign in to Kitty", wallet: adapter as never });
    if (error || !data.session) return null;
    const exp = (data.session.expires_at ?? Math.floor(Date.now() / 1000) + 3000) * 1000;
    return { token: data.session.access_token, exp, kind: "jwt" };
  } catch {
    return null;
  }
}

function loadSession(wallet: string): SessionRec | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY(wallet));
    if (!raw) return null;
    const s = JSON.parse(raw) as SessionRec;
    return s.exp > Date.now() + 60_000 && (s.kind === "jwt" || s.kind === "session") ? s : null;
  } catch {
    return null;
  }
}

function b64(bytes: Uint8Array): string {
  let s = "";
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s);
}

const walletUiConfig = createWalletUiConfig({
  clusters: [CLUSTER === "localnet" ? createSolanaLocalnet({ url: RPC_URL }) : createSolanaDevnet(RPC_URL.includes("devnet") ? { url: RPC_URL } : undefined)],
});

interface StdBridge {
  address: string;
  label: string;
  signer: TransactionSigner;
  signMessage: (m: Uint8Array) => Promise<Uint8Array>;
}

/** Calls the wallet-standard hooks for the connected account and hands the results up. Renders nothing. */
function StandardBridge({ account, onReady }: { account: UiWalletAccount; onReady: (b: StdBridge | null) => void }) {
  const chain = (account.chains as readonly string[]).includes(WALLET_CHAIN)
    ? WALLET_CHAIN
    : ((account.chains as readonly string[]).find((c) => c.startsWith("solana:")) as `solana:${string}` | undefined) ?? WALLET_CHAIN;
  const signer = useWalletAccountTransactionSigner(account, chain as `solana:${string}`);
  const signMsg = useSignMessage(account);
  const { wallet } = useWalletUi();
  // The wallet hooks return new objects on every render. Keep the latest ones in refs and hand up a stable
  // bridge, otherwise onReady -> parent re-render -> new signer -> onReady loops forever and freezes the page.
  const signerRef = useRef(signer);
  const signMsgRef = useRef(signMsg);
  useEffect(() => {
    signerRef.current = signer;
    signMsgRef.current = signMsg;
  }, [signer, signMsg]);
  const walletName = wallet?.name ?? "Wallet";
  useEffect(() => {
    const stableSigner = new Proxy({} as object, {
      get: (_t, prop) => {
        const v = (signerRef.current as unknown as Record<PropertyKey, unknown>)[prop];
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(signerRef.current) : v;
      },
      has: (_t, prop) => prop in (signerRef.current as object),
    }) as unknown as TransactionSigner;
    onReady({
      address: account.address,
      label: walletName,
      signer: stableSigner,
      signMessage: async (m) => (await signMsgRef.current({ message: m })).signature as Uint8Array,
    });
    return () => onReady(null);
  }, [account.address, walletName, onReady]);
  return null;
}

function Inner({ children }: { children: ReactNode }) {
  const ui = useWalletUi();
  const [std, setStd] = useState<StdBridge | null>(null);
  const [dev, setDev] = useState<{ kind: "dev" | "device"; label: string; signer: TransactionSigner; keyPair: CryptoKeyPair } | null>(null);
  const [demo, setDemo] = useState<{ label: string; wallet: string } | null>(null);
  const [sess, setSess] = useState<{ address: string; rec: SessionRec } | null>(null);
  const [ready, setReady] = useState(false);

  // A connected Wallet Standard account always wins over a remembered dev / demo identity.
  const stdActive = Boolean(ui.account && std);
  const kind: WalletKind | null = stdActive ? "standard" : dev ? dev.kind : demo ? "demo" : null;
  const address = stdActive ? std!.address : (dev?.signer.address ?? demo?.wallet ?? null);
  const label = stdActive ? std!.label : (dev?.label ?? demo?.label ?? null);
  const signer = stdActive ? std!.signer : (dev?.signer ?? null);

  // session for the current wallet: freshly signed one, else whatever is still valid in sessionStorage
  const current: SessionRec | null = !address || kind === "demo" ? null : sess?.address === address ? sess.rec : loadSession(address);

  const connectDev = useCallback(
    async (w: DevWalletInfo) => {
      const signer = await createKeyPairSignerFromBytes(Uint8Array.from(w.secretKey));
      ui.disconnect();
      setDemo(null);
      setSess(null);
      setDev({ kind: "dev", label: w.label, signer, keyPair: signer.keyPair });
      try {
        localStorage.setItem(IDENTITY_KEY, JSON.stringify({ kind: "dev", label: w.label }));
      } catch {
        /* ignore */
      }
    },
    [ui],
  );

  const connectDevice = useCallback(async (): Promise<string> => {
    const signer = await createKeyPairSignerFromPrivateKeyBytes(loadOrCreateDeviceSeed());
    ui.disconnect();
    setDemo(null);
    setSess(null);
    setDev({ kind: "device", label: "Device key", signer, keyPair: signer.keyPair });
    try {
      localStorage.setItem(IDENTITY_KEY, JSON.stringify({ kind: "device", label: "Device key" }));
    } catch {
      /* ignore */
    }
    return signer.address;
  }, [ui]);

  const connectDemo = useCallback(
    (id: { label: string; wallet: string }) => {
      ui.disconnect();
      setDev(null);
      setSess(null);
      setDemo(id);
      try {
        localStorage.setItem(IDENTITY_KEY, JSON.stringify({ kind: "demo", label: id.label, wallet: id.wallet }));
      } catch {
        /* ignore */
      }
    },
    [ui],
  );

  const disconnect = useCallback(() => {
    ui.disconnect();
    setDev(null);
    setDemo(null);
    setSess(null);
    try {
      localStorage.removeItem(IDENTITY_KEY);
    } catch {
      /* ignore */
    }
  }, [ui]);

  // restore a remembered dev / demo identity after reload (runs once)
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    (async () => {
      try {
        const raw = localStorage.getItem(IDENTITY_KEY);
        if (raw) {
          const id = JSON.parse(raw) as { kind: WalletKind; label: string; wallet?: string };
          if (id.kind === "demo" && id.wallet) setDemo({ label: id.label, wallet: id.wallet });
          if (id.kind === "device" && loadDeviceSeed()) await connectDevice();
          if (id.kind === "dev") {
            const r = await fetch("/api/dev-wallets", { cache: "no-store" });
            if (r.ok) {
              const { wallets } = (await r.json()) as { wallets: DevWalletInfo[] };
              const w = wallets.find((x) => x.label === id.label);
              if (w) await connectDev(w);
            }
          }
        }
      } catch {
        /* ignore */
      } finally {
        setReady(true);
      }
    })();
  }, [connectDev, connectDevice]);

  const peekHeaders = useCallback((): Record<string, string> => {
    if (!address) return {};
    if (kind === "demo") return { "x-kitty-wallet": address };
    return current ? headersFor(address, current) : {};
  }, [address, kind, current]);

  const authHeaders = useCallback(async (): Promise<Record<string, string>> => {
    if (!address) return {};
    if (kind === "demo") return { "x-kitty-wallet": address };
    if (current) return headersFor(address, current);
    const signMsg = async (msg: Uint8Array): Promise<Uint8Array> => {
      if ((kind === "dev" || kind === "device") && dev) return new Uint8Array(await signBytes(dev.keyPair.privateKey, msg));
      if (kind === "standard" && std) return std.signMessage(msg);
      throw new Error("No wallet connected");
    };
    // Prefer a Supabase web3 session when Supabase is configured (fills the profiles table); else our signed session.
    let rec: SessionRec | null = await supabaseWeb3SignIn(address, signMsg);
    if (!rec) {
      const exp = Date.now() + SESSION_MS;
      const sig = await signMsg(new TextEncoder().encode(sessionMessage(address, exp)));
      rec = { token: encodeSession({ w: address, exp, sig: b64(sig) }), exp, kind: "session" };
    }
    try {
      sessionStorage.setItem(SESSION_KEY(address), JSON.stringify(rec));
    } catch {
      /* ignore */
    }
    setSess({ address, rec });
    return headersFor(address, rec);
  }, [address, kind, current, dev, std]);

  const value = useMemo<KittyWallet>(
    () => ({
      ready,
      address,
      kind,
      label,
      canSign: Boolean(signer),
      signer,
      signedIn: kind === "demo" ? true : Boolean(current),
      connectDev,
      connectDevice,
      connectDemo,
      disconnect,
      authHeaders,
      peekHeaders,
    }),
    [ready, address, kind, label, signer, current, connectDev, connectDevice, connectDemo, disconnect, authHeaders, peekHeaders],
  );

  return (
    <Ctx.Provider value={value}>
      {ui.account ? <StandardBridge key={ui.account.address} account={ui.account} onReady={setStd} /> : null}
      {children}
    </Ctx.Provider>
  );
}

export function KittyWalletProvider({ children }: { children: ReactNode }) {
  return (
    <WalletUi config={walletUiConfig}>
      <Inner>{children}</Inner>
    </WalletUi>
  );
}
