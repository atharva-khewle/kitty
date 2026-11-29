import { authenticate } from "@/server/auth";
import { HttpError, json, readJson, route } from "@/server/http";
import { createMarketEvent, EventIn } from "@/server/market";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Club staff lists an event; every other club's agent evaluates it right away. */
export const POST = route(async (req: Request) => {
  const { raw, body } = await readJson<unknown>(req);
  const caller = await authenticate(req, raw);
  if (!caller) throw new HttpError(401, "Connect your wallet and sign in first");
  const parsed = EventIn.safeParse(body);
  if (!parsed.success) throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  return json(await createMarketEvent(caller.wallet, parsed.data));
});
