"use client";

import { ChevronDown, FlaskConical, LogOut, Wallet } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useWalletUi, useWalletUiWallet, type UiWallet } from "@wallet-ui/react";
import { useAppConfig } from "@/lib/api";
import { explorerAddress, shortAddr } from "@/lib/explorer";
import { useKittyWallet, type DevWalletInfo } from "@/lib/wallet/context";
import { CopyButton } from "./bits";
import { Badge, Button } from "./ui";

function WalletOption({ wallet, onDone }: { wallet: UiWallet; onDone: () => void }) {
  const ui = useWalletUi();
  const { connect, isConnecting } = useWalletUiWallet({ wallet });
  return (
    <button
      type="button"
      disabled={isConnecting}
      onClick={async () => {
        try {
          const accounts = await connect();
          if (accounts[0]) ui.connect(accounts[0]);
          onDone();
        } catch (e) {
          toast.error(e instanceof Error ? e.message : "Could not connect");
        }
      }}
      className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium hover:bg-card2 disabled:opacity-60"
    >
      {wallet.icon ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={wallet.icon} alt="" className="size-5 rounded" />
      ) : (
        <Wallet className="size-5" aria-hidden />
      )}
      <span className="flex-1">{wallet.name}</span>
      {isConnecting ? <span className="text-xs text-muted">connecting…</span> : null}
    </button>
  );
}

export function WalletMenu({ compact = false }: { compact?: boolean }) {
  const ui = useWalletUi();
  const w = useKittyWallet();
  const cfg = useAppConfig();
  const [open, setOpen] = useState(false);
  const [devWallets, setDevWallets] = useState<DevWalletInfo[]>([]);
  const wantSignIn = useRef(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  useEffect(() => {
    if (!cfg?.devWalletsAvailable) return;
    fetch("/api/dev-wallets", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { wallets: DevWalletInfo[] } | null) => d && setDevWallets(d.wallets))
      .catch(() => undefined);
  }, [cfg?.devWalletsAvailable]);

  // sign in once (one wallet prompt) right after the user connects a wallet
  useEffect(() => {
    if (wantSignIn.current && w.address && w.canSign) {
      wantSignIn.current = false;
      w.authHeaders().catch((e) => toast.error(e instanceof Error ? e.message : "Sign-in was cancelled"));
    }
  }, [w]);

  const wallets = ui.wallets;

  if (w.address) {
    return (
      <div className="relative" ref={ref}>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="flex h-10 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium hover:bg-card2"
        >
          <span className={`size-2 rounded-full ${w.signedIn ? "bg-ok" : "bg-warn"}`} aria-hidden />
          {!compact && w.label ? <span className="hidden text-muted sm:inline">{w.label}</span> : null}
          <span className="font-mono text-xs">{shortAddr(w.address, 4)}</span>
          <ChevronDown className="size-4 text-muted" aria-hidden />
        </button>
        {open ? (
          <div className="absolute right-0 top-full z-50 mt-2 w-72 rounded-xl border border-border bg-card p-4 shadow-lg">
            <div className="mb-2 flex items-center gap-2">
              <Badge tone={w.kind === "demo" ? "warn" : w.kind === "dev" || w.kind === "device" ? "info" : "ok"}>
                {w.kind === "demo" ? "Demo identity (simulated)" : w.kind === "dev" ? "Local dev wallet" : w.kind === "device" ? "Device key (holds no funds)" : w.label}
              </Badge>
            </div>
            <p className="break-all rounded-lg bg-card2 px-3 py-2 font-mono text-xs">{w.address}</p>
            <div className="mt-2 flex items-center gap-1">
              <CopyButton text={w.address} label="Copy address" />
              {w.kind !== "demo" ? (
                <a href={explorerAddress(w.address)} target="_blank" rel="noopener noreferrer" className="rounded-md px-1.5 py-0.5 text-xs text-muted hover:bg-card2 hover:text-fg">
                  Explorer
                </a>
              ) : null}
            </div>
            {w.kind === "demo" ? (
              <p className="mt-2 text-xs text-muted">This identity cannot sign anything. Chain steps are simulated and labelled as such.</p>
            ) : !w.signedIn ? (
              <Button
                size="sm"
                className="mt-3 w-full"
                onClick={() => w.authHeaders().catch((e) => toast.error(e instanceof Error ? e.message : "Sign-in was cancelled"))}
              >
                Sign in (free, no transaction)
              </Button>
            ) : (
              <p className="mt-2 text-xs text-ok">Signed in for this session.</p>
            )}
            <Button
              size="sm"
              variant="secondary"
              className="mt-3 w-full"
              onClick={() => {
                w.disconnect();
                setOpen(false);
              }}
            >
              <LogOut className="size-3.5" aria-hidden /> Disconnect
            </Button>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="relative" ref={ref}>
      <Button onClick={() => setOpen((o) => !o)}>
        <Wallet className="size-4" aria-hidden /> Connect wallet
      </Button>
      {open ? (
        <div className="absolute right-0 top-full z-50 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-card p-3 shadow-lg">
          <p className="px-2 pb-1 text-xs font-medium uppercase tracking-wide text-muted">Choose a wallet</p>
          {wallets.length ? (
            wallets.map((wl) => (
              <WalletOption
                key={wl.name}
                wallet={wl}
                onDone={() => {
                  setOpen(false);
                  wantSignIn.current = true;
                }}
              />
            ))
          ) : (
            <p className="px-2 py-2 text-sm text-muted">No Solana browser wallet detected. Install Phantom, Solflare or Backpack{cfg?.devWalletsAvailable ? ", or use a local dev wallet below" : ""}.</p>
          )}

          {cfg?.devWalletsAvailable && devWallets.length ? (
            <div className="mt-2 border-t border-border pt-2">
              <p className="flex items-center gap-1.5 px-2 pb-1 text-xs font-medium uppercase tracking-wide text-info">
                <FlaskConical className="size-3.5" aria-hidden /> Local dev wallet: localnet only
              </p>
              <p className="px-2 pb-1 text-xs text-muted">Demo keypairs from the seed script. Signs in the browser, no extension needed.</p>
              {devWallets.map((d) => (
                <button
                  key={d.label}
                  type="button"
                  onClick={async () => {
                    try {
                      await w.connectDev(d);
                      setOpen(false);
                      wantSignIn.current = true;
                    } catch (e) {
                      toast.error(e instanceof Error ? e.message : "Could not load the dev wallet");
                    }
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm hover:bg-card2"
                >
                  <span className="font-medium capitalize">{d.label}</span>
                  <Badge tone="info">dev</Badge>
                </button>
              ))}
            </div>
          ) : null}

          {cfg?.demoIdentitiesAvailable ? (
            <div className="mt-2 border-t border-border pt-2">
              <p className="px-2 pb-1 text-xs font-medium uppercase tracking-wide text-warn">Demo identities: simulated, no signing</p>
              {cfg.demoIdentities.map((d) => (
                <button
                  key={d.wallet}
                  type="button"
                  onClick={() => {
                    w.connectDemo({ label: d.label, wallet: d.wallet });
                    setOpen(false);
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm hover:bg-card2"
                >
                  <span className="font-medium">{d.label}</span>
                  <Badge tone="warn">simulated</Badge>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
