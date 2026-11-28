import { CORS_HEADERS } from "@/server/actions";

export const runtime = "nodejs";

/**
 * Solana Actions discovery file: maps a shareable site URL (https://<host>/approve/<claimId>) to the action API, so a
 * wallet or unfurler that finds a normal link can learn it is a blink. The second rule keeps the API paths themselves valid.
 */
const RULES = {
  rules: [
    { pathPattern: "/approve/*", apiPath: "/api/actions/approve/*" },
    { pathPattern: "/api/actions/**", apiPath: "/api/actions/**" },
  ],
};

export const GET = () => Response.json(RULES, { headers: { ...CORS_HEADERS, "cache-control": "no-store" } });

export const OPTIONS = () => new Response(null, { status: 200, headers: CORS_HEADERS });
