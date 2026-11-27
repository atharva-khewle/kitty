"use client";

import { Cat } from "lucide-react";
import Link from "next/link";
import { useAppConfig, useStats } from "@/lib/api";
import { useKittyWallet } from "@/lib/wallet/context";
import { Badge } from "./ui";
import { WalletMenu } from "./wallet-menu";

export function ModeBadges() {
  const cfg = useAppConfig();
  if (!cfg) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {cfg.store === "memory" ? (
        <Badge tone="warn" title="No Supabase env vars: data lives in server memory and resets on restart.">
          demo data (no backend configured)
        </Badge>
      ) : null}
      {cfg.chain === "simulated" ? (
        <Badge tone="warn" title="Program id, USDC mint or agent key missing: chain steps are simulated and labelled.">
          chain: simulated
        </Badge>
      ) : (
        <Badge tone="ok" title={`RPC ${cfg.rpcUrl}`}>
          {cfg.cluster}
        </Badge>
      )}
      {cfg.agent === "mock" ? (
        <Badge tone="warn" title="No Anthropic/Firecrawl keys: receipt reading is simulated by the agent's mock extractor.">
          mock extractor
        </Badge>
      ) : null}
    </div>
  );
}

export function Header() {
  const stats = useStats();
  const cfg = useAppConfig();
  const demoId = stats?.featuredClubId ?? cfg?.demoClubId ?? null;
  const wallet = useKittyWallet();
  return (
    <header className="sticky top-0 z-40 border-b border-border bg-bg/85 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4">
        <div className="flex items-center gap-6">
          <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
            <span className="grid size-8 place-items-center rounded-lg bg-primary text-primary-fg">
              <Cat className="size-5" aria-hidden />
            </span>
            <span className="text-lg">Kitty</span>
          </Link>
          <nav className="hidden items-center gap-4 text-sm text-muted sm:flex">
            <Link href="/clubs/new" className="hover:text-fg">
              Create a club
            </Link>
            {demoId ? (
              <Link href={`/c/${demoId}/proof`} className="hover:text-fg">
                Proof of spend
              </Link>
            ) : null}
            {demoId ? (
              <Link href={`/c/${demoId}`} className="hover:text-fg">
                Dashboard
              </Link>
            ) : null}
            {wallet.address ? (
              <Link href="/me" className="hover:text-fg">
                My payouts
              </Link>
            ) : null}
          </nav>
        </div>
        <div className="flex items-center gap-3">
          <div className="hidden lg:block">
            <ModeBadges />
          </div>
          <WalletMenu />
        </div>
      </div>
      <div className="border-t border-border/60 px-4 py-1.5 lg:hidden">
        <ModeBadges />
      </div>
    </header>
  );
}
