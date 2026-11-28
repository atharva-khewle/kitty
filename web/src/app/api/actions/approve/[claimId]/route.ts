import { actionPreflight, actionRoute } from "@/server/actions";
import { getApproveAction, postApproveAction } from "@/server/approve-action";

export const runtime = "nodejs";
export const maxDuration = 60;

type Ctx = { params: Promise<{ claimId: string }> };

/** Solana Action metadata for approving (or rejecting) one pending claim. See server/approve-action.ts. */
export const GET = actionRoute(async (req: Request, ctx: Ctx) => getApproveAction(req, (await ctx.params).claimId));

/** `{ account }` in, an unsigned approve_claim (or, with `?decision=reject`, reject_claim) transaction out. */
export const POST = actionRoute(async (req: Request, ctx: Ctx) => postApproveAction(req, (await ctx.params).claimId));

export const OPTIONS = actionPreflight;
