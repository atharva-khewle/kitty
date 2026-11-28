/**
 * Solana Actions ("blinks") plumbing shared by every action route: CORS + protocol headers, the ActionError shape,
 * and a route wrapper. Spec: https://solana.com/docs/advanced/actions
 *
 *  - every response (success, error and OPTIONS) carries the CORS headers the spec asks for, so any wallet or
 *    unfurler in a browser can call the endpoint;
 *  - X-Action-Version / X-Blockchain-Ids tell the client which protocol version and chain this server speaks. The
 *    chain id is the CAIP-2 form `solana:<first 32 chars of the genesis hash>` (what the spec's own constants use),
 *    read from the cluster once and cached for a while;
 *  - errors are `{ message }` (the spec's ActionError), not the `{ error }` the dashboard API uses.
 */
import { HttpError, json } from "./http";
import { serverRpc } from "./solana";

export const ACTION_VERSION = "2.1.3";

export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Accept-Action-Version, X-Accept-Blockchain-Ids",
  "Access-Control-Expose-Headers": "X-Action-Version, X-Blockchain-Ids",
};

// A cluster's genesis hash never changes, but a local validator that is wiped and restarted gets a new one, so the
// cache expires instead of living for the whole process.
const CHAIN_ID_TTL_MS = 10 * 60 * 1000;
let chainIdCache: { at: number; id: string } | null = null;

/** CAIP-2 chain id of the RPC cluster (`solana:<first 32 chars of the genesis hash>`), or null if the RPC is unreachable. */
export async function blockchainId(): Promise<string | null> {
  if (chainIdCache && Date.now() - chainIdCache.at < CHAIN_ID_TTL_MS) return chainIdCache.id;
  try {
    const hash = await serverRpc().getGenesisHash().send();
    chainIdCache = { at: Date.now(), id: `solana:${hash.slice(0, 32)}` };
    return chainIdCache.id;
  } catch {
    return chainIdCache?.id ?? null;
  }
}

async function decorate(res: Response, opts: { protocol: boolean }): Promise<Response> {
  for (const [k, v] of Object.entries(CORS_HEADERS)) res.headers.set(k, v);
  if (opts.protocol) {
    res.headers.set("X-Action-Version", ACTION_VERSION);
    const chain = await blockchainId();
    if (chain) res.headers.set("X-Blockchain-Ids", chain);
  }
  return res;
}

/** ActionError body: `{ message }` with a 4xx / 5xx status. */
export function actionError(status: number, message: string): Response {
  return json({ message }, { status });
}

/** Wrap a handler: HttpError -> ActionError with its status, anything else -> 500; CORS + protocol headers on all of it. */
export function actionRoute<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    let res: Response;
    try {
      res = await fn(...args);
    } catch (e) {
      if (e instanceof HttpError) res = actionError(e.status, e.message);
      else {
        const msg = e instanceof Error ? e.message : String(e);
        console.error("[action error]", msg);
        res = actionError(500, "Something went wrong on the server. Try again in a moment.");
      }
    }
    return decorate(res, { protocol: true });
  };
}

/** OPTIONS preflight: no body, CORS headers only (no RPC call). */
export async function actionPreflight(): Promise<Response> {
  return decorate(new Response(null, { status: 200 }), { protocol: false });
}

/** The public origin of this request (honours a reverse proxy's forwarded headers), used to build absolute URLs. */
export function originOf(req: Request): string {
  const url = new URL(req.url);
  const host = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  return `${proto || url.protocol.replace(":", "")}://${host || url.host}`;
}
