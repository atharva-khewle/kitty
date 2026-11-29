import { json, route } from "@/server/http";
import { listMarket } from "@/server/market";

export const runtime = "nodejs";

/** Public: every listed event, every agent bid (with its on-chain memo), every club's mandate. No PII. */
export const GET = route(async () => json(await listMarket()));
