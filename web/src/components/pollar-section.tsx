"use client";

import { isAddress } from "@solana/kit";
import { LogOut, Mail } from "lucide-react";
import { useEffect } from "react";
import { PollarProvider, usePollar } from "@pollar/react";
import "@pollar/react/styles.css";
import { POLLAR_KEY } from "@/lib/pollar";
import { Badge, Button, Notice } from "./ui";

export interface PollarIdentity {
  /** the user's Pollar-managed SOLANA address: used ONLY as the payout address */
  address: string;
  email: string | null;
}

function Flow({ onChange }: { onChange: (v: PollarIdentity | null) => void }) {
  const { isAuthenticated, openLoginModal, logout, wallets, hasWallet, createWallet, getClient, configStatus } = usePollar();
  const solana = wallets.find((w) => (w.chain === "SOLANA" || !w.chain) && isAddress(w.address));
  const address = solana?.address ?? null;
  const email = isAuthenticated ? (getClient().getUserProfile()?.mail ?? null) : null;

  useEffect(() => {
    onChange(address ? { address, email } : null);
  }, [address, email, onChange]);

  if (configStatus === "error") return <Notice tone="bad">Pollar could not load its app configuration. Check the publishable key and the allowed origins in the Pollar dashboard.</Notice>;

  if (!isAuthenticated) {
    return (
      <Button variant="secondary" onClick={openLoginModal} className="w-full">
        <Mail className="size-4" aria-hidden /> Continue with email (Pollar)
      </Button>
    );
  }
  if (!address) {
    return (
      <div className="space-y-2">
        <Notice tone="warn">
          You are signed in with Pollar, but there is no Solana wallet on your account yet. {hasWallet ? "Solana may not be enabled for this Pollar app (Pollar dashboard, chains)." : "Create one to receive reimbursements."}
        </Notice>
        {!hasWallet ? (
          <Button size="sm" onClick={() => void createWallet().catch(() => undefined)}>
            Create my wallet
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" onClick={logout}>
          <LogOut className="size-3.5" aria-hidden /> Sign out of Pollar
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-2 rounded-lg bg-card2 p-3 text-sm">
      <div className="flex items-center gap-2">
        <Badge tone="ok">Pollar wallet</Badge>
        {email ? <span className="text-xs text-muted">{email}</span> : null}
      </div>
      <p className="break-all font-mono text-xs">{address}</p>
      <button type="button" onClick={logout} className="inline-flex items-center gap-1 text-xs text-muted hover:text-fg">
        <LogOut className="size-3" aria-hidden /> Sign out of Pollar
      </button>
    </div>
  );
}

/** Mounts the Pollar provider (built-in login modal included) and reports the user's Solana address upward. */
export default function PollarSection({ onChange }: { onChange: (v: PollarIdentity | null) => void }) {
  return (
    <PollarProvider client={{ apiKey: POLLAR_KEY }}>
      <Flow onChange={onChange} />
    </PollarProvider>
  );
}
