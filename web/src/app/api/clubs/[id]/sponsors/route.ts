import { HttpError, json, route } from "@/server/http";
import { loadSponsorView } from "@/server/sponsor-view";
import { getStore } from "@/server/store";

export const runtime = "nodejs";

/**
 * Public sponsor view: recorded deposits with their sponsor tags (memo text, tx), paid claims, and the attribution of
 * paid spend to sponsors by the published rule (lib/sponsors.ts). Same public data as the proof page: no notes, no
 * member identity, no receipt files.
 */
export const GET = route(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const view = await loadSponsorView(getStore(), id);
  if (!view) throw new HttpError(404, "Club not found");
  return json(view);
});
