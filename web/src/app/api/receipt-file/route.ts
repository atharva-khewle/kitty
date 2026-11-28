import { fail, route } from "@/server/http";
import { verifyReceiptQuery } from "@/server/signing";
import { getStore } from "@/server/store";

export const runtime = "nodejs";

/** Serves a receipt from the active store (memory, or the private Supabase bucket) behind an HMAC-signed, expiring link. */
export const GET = route(async (req: Request) => {
  const u = new URL(req.url);
  const p = u.searchParams.get("path") ?? "";
  if (!verifyReceiptQuery(p, Number(u.searchParams.get("exp")), u.searchParams.get("sig") ?? "")) return fail(403, "Link expired or invalid");
  const file = await getStore().getReceipt(p);
  if (!file) return fail(404, "Not found");
  return new Response(file.bytes as BodyInit, { headers: { "content-type": file.mimeType, "cache-control": "private, no-store" } });
});
