import { authenticate } from "@/server/auth";
import { HttpError, json, readJson, route } from "@/server/http";
import { MandateIn, saveMandate } from "@/server/market";

export const runtime = "nodejs";

/** Club staff sets what its agent may do on the market: scopes, tags, cities, weekly budget, solo limit. */
export const POST = route(async (req: Request) => {
  const { raw, body } = await readJson<unknown>(req);
  const caller = await authenticate(req, raw);
  if (!caller) throw new HttpError(401, "Connect your wallet and sign in first");
  const parsed = MandateIn.safeParse(body);
  if (!parsed.success) throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  return json(await saveMandate(caller.wallet, parsed.data));
});
