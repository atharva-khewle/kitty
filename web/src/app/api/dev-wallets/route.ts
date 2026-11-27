import { devWalletsEnabled, loadDevWallets } from "@/server/dev-wallets";
import { fail, json, route } from "@/server/http";

export const runtime = "nodejs";

/** Dev only: serves the localnet demo keypairs written by the seed script. 404s in production / non-local RPC. */
export const GET = route(async () => {
  if (!devWalletsEnabled()) return fail(404, "Not found");
  return json({ wallets: await loadDevWallets() });
});
