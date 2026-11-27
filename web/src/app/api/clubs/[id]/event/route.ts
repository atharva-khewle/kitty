import { authenticate } from "@/server/auth";
import { HttpError, json, readJson, route } from "@/server/http";
import { fetchEventStats } from "@/server/pipeline";
import { getStore } from "@/server/store";
import { isHostAllowedForUrlSource } from "@/server/url-guard";

export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * Admin links the club to an event page (Luma / Eventbrite / Devfolio ...). We scrape the headline numbers once
 * (Firecrawl through the agent, SSRF-guarded; labelled mock without a key) and store them on the club so the
 * dashboard and proof page can show cost per attendee. An empty url unlinks the event.
 */
export const POST = route(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const { raw, body } = await readJson<{ url?: string }>(req);
  const caller = await authenticate(req, raw);
  if (!caller) throw new HttpError(401, "Sign in with your wallet first");
  const store = getStore();
  const club = await store.getClub(id);
  if (!club) throw new HttpError(404, "Club not found");
  if (caller.wallet !== club.admin_wallet) throw new HttpError(403, "Only the club admin can link an event page");

  const url = (body.url ?? "").trim();
  if (!url) {
    await store.updateClubEvent(club.id, { url: null, stats: null, at: null });
    return json({ event: null });
  }
  if (url.length > 500 || !isHostAllowedForUrlSource(url)) throw new HttpError(400, "Enter a public http(s) link to the event page.");

  let stats;
  try {
    stats = await fetchEventStats(url);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Could not read the event page";
    // UnsafeUrlError / bad input are the caller's fault; everything else is the provider
    throw new HttpError(/unsafe|not allowed|blocked|invalid url|private/i.test(msg) ? 400 : 502, msg.slice(0, 300));
  }
  const at = new Date().toISOString();
  await store.updateClubEvent(club.id, { url, stats, at });
  await store.addEvent({ club_id: club.id, kind: "event_linked", data: { attendees: stats.attendees, source: stats.source, simulated: stats.source === "mock" } });
  return json({ event: { url, stats, fetchedAt: at } });
});
