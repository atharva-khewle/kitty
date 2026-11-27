import type { AskResponse } from "@/lib/types";
import { buildTreasurySnapshot, rateLimited } from "@/server/ask";
import { buildClubDetail } from "@/server/club-view";
import { HttpError, json, readJson, route, str } from "@/server/http";
import { askTreasury } from "@/server/pipeline";
import { getStore } from "@/server/store";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * "Ask the treasury": read-only Q&A over the PUBLIC data of a club (the same fields the proof page shows).
 * Open to sponsors, so it is rate limited per client. Never sees notes, emails or member identities.
 */
export const POST = route(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const { body } = await readJson<{ question?: string }>(req);
  const question = str(body.question, "question", { max: 500 }).trim();
  if (question.length < 3) throw new HttpError(400, "Ask a full question.");

  const ip = (req.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
  if (rateLimited(`ask:${ip}`, 12, 10 * 60_000)) throw new HttpError(429, "That's a lot of questions. Try again in a few minutes.");

  const store = getStore();
  const club = await store.getClub(id);
  if (!club) throw new HttpError(404, "Club not found");
  // viewer = null on purpose: the snapshot must only ever contain public data
  const detail = await buildClubDetail(store, club, null);
  const events = await store.listEvents(club.id, 1000);
  const res = await askTreasury(question, buildTreasurySnapshot(detail, events));
  const out: AskResponse = { answer: res.answer, citedClaimIds: res.citedClaimIds, model: res.model, mock: res.model === "mock" };
  return json(out);
});
