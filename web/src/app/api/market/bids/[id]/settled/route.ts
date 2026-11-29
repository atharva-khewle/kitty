import { authenticate } from "@/server/auth";
import { HttpError, json, readJson, route, str } from "@/server/http";
import { recordSettlement } from "@/server/market";

export const runtime = "nodejs";

/** After an approver signs settle_deal in their wallet: verify the transaction on chain and record it on the bid. */
export const POST = route(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const { raw, body } = await readJson<{ tx?: string }>(req);
  const caller = await authenticate(req, raw);
  if (!caller) throw new HttpError(401, "Connect your wallet and sign in first");
  return json(await recordSettlement(caller.wallet, id, str(body.tx, "tx", { max: 120 })));
});
