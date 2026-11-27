import type { AppConfig } from "@/lib/types";
import { devWalletsEnabled } from "@/server/dev-wallets";
import { chainLive, hasSupabase, programId, rpcUrl, usdcMint } from "@/server/env";
import { json, route } from "@/server/http";
import { agentMode } from "@/server/pipeline";
import { agentWalletAddress } from "@/server/solana";
import { clusterFromRpc } from "@/lib/config";
import { DEMO_CLUB_ID, DEMO_IDENTITIES } from "@/server/store/memory";

export const runtime = "nodejs";

export const GET = route(async () => {
  const live = chainLive();
  const mock = !hasSupabase();
  const devWalletsAvailable = devWalletsEnabled();
  const cfg: AppConfig = {
    store: mock ? "memory" : "supabase",
    chain: live ? "live" : "simulated",
    agent: agentMode(),
    rpcUrl: process.env.NEXT_PUBLIC_SOLANA_RPC_URL || rpcUrl(),
    cluster: clusterFromRpc(rpcUrl()),
    programId: programId(),
    usdcMint: usdcMint(),
    agentWallet: await agentWalletAddress(),
    supabase:
      process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
        ? { url: process.env.NEXT_PUBLIC_SUPABASE_URL, anonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY }
        : null,
    devWalletsAvailable,
    demoIdentitiesAvailable: mock && !live,
    demoIdentities: mock && !live ? DEMO_IDENTITIES : [],
    demoClubId: mock ? DEMO_CLUB_ID : null,
    pollar: Boolean(process.env.NEXT_PUBLIC_POLLAR_PUBLISHABLE_KEY),
  };
  return json(cfg);
});
