import { authenticate } from "@/server/auth";
import { runClaimFlow, type ClaimRequest, type StreamLine } from "@/server/claim-flow";
import { HttpError, int, json, readJson, route, str } from "@/server/http";
import { getStore } from "@/server/store";
import { isHostAllowedForUrlSource } from "@/server/url-guard";

export const runtime = "nodejs";
export const maxDuration = 300;

interface Body {
  clubId?: string;
  amountMinor?: number;
  categoryId?: number;
  note?: string;
  source?: { type?: string; path?: string; url?: string; filename?: string; mimeType?: string };
}

/**
 * POST /api/claims: file a claim. Auth: wallet signature headers, web session, or Supabase JWT.
 * Send `Accept: application/x-ndjson` to stream pipeline steps live; otherwise the final JSON is returned.
 */
export const POST = route(async (req: Request) => {
  const { raw, body } = await readJson<Body>(req);
  const caller = await authenticate(req, raw);
  if (!caller) throw new HttpError(401, "Sign in with your wallet first");

  const store = getStore();
  const club = await store.getClub(str(body.clubId, "clubId"));
  if (!club) throw new HttpError(404, "Club not found");
  const member = await store.getMember(club.id, caller.wallet);
  if (member?.status !== "active") {
    throw new HttpError(403, "You are not an active member of this club. Join with the invite link and wait for the admin to approve you.");
  }

  const amountMinor = int(body.amountMinor, "amountMinor", { min: 1, max: 1_000_000_000_000 });
  const categoryId = int(body.categoryId, "categoryId", { min: 0, max: 255 });
  if (!club.policy_json.categories?.some((c) => c.id === categoryId)) throw new HttpError(400, "Unknown category for this club");

  const src = body.source;
  if (!src || (src.type !== "photo" && src.type !== "pdf" && src.type !== "url")) throw new HttpError(400, "source.type must be photo, pdf or url");
  let source: ClaimRequest["source"];
  if (src.type === "url") {
    const url = str(src.url, "source.url", { max: 2000 });
    if (!isHostAllowedForUrlSource(url)) throw new HttpError(400, "Receipt URL must be a public http(s) link");
    source = { type: "url", url };
  } else {
    const path = str(src.path, "source.path", { max: 300 });
    if (!path.startsWith(`${club.id}/`) || path.includes("..")) throw new HttpError(400, "Invalid upload path");
    source = { type: src.type, path, ...(src.filename ? { filename: src.filename.slice(0, 200) } : {}), ...(src.mimeType ? { mimeType: src.mimeType } : {}) };
  }

  const request: ClaimRequest = {
    club,
    wallet: caller.wallet,
    amountMinor,
    categoryId,
    note: body.note ? String(body.note).slice(0, 500) : null,
    source,
  };

  const wantsStream = (req.headers.get("accept") ?? "").includes("application/x-ndjson");
  if (!wantsStream) {
    return json(await runClaimFlow(store, request, () => undefined));
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (l: StreamLine) => {
        try {
          controller.enqueue(encoder.encode(JSON.stringify(l) + "\n"));
        } catch {
          /* client went away; the claim still completes server-side */
        }
      };
      try {
        const result = await runClaimFlow(store, request, emit);
        emit({ type: "result", result });
      } catch (e) {
        emit({ type: "error", message: e instanceof Error ? e.message : String(e) });
      } finally {
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" } });
});
