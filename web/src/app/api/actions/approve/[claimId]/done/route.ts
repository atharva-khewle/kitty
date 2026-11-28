import { actionPreflight, actionRoute } from "@/server/actions";
import { postApproveDone } from "@/server/approve-action";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Next action after the wallet sent the transaction: `{ account, signature }`. Verifies it on chain and records the decision once. */
export const POST = actionRoute(async (req: Request, ctx: { params: Promise<{ claimId: string }> }) => postApproveDone(req, (await ctx.params).claimId));

export const OPTIONS = actionPreflight;
