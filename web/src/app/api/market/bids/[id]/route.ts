import { authenticate } from "@/server/auth";
import { HttpError, json, readJson, route } from "@/server/http";
import { decideBid } from "@/server/market";

export const runtime = "nodejs";

/** A bid above the agent's solo limit: the bidding club's staff approves or declines it. */
export const POST = route(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const { raw, body } = await readJson<{ approve?: boolean }>(req);
  const caller = await authenticate(req, raw);
  if (!caller) throw new HttpError(401, "Connect your wallet and sign in first");
  if (typeof body.approve !== "boolean") throw new HttpError(400, "approve must be true or false");
  return json(await decideBid(caller.wallet, id, body.approve));
});
