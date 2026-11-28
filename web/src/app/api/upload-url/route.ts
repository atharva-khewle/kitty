import { authenticate } from "@/server/auth";
import { HttpError, json, readJson, route, str } from "@/server/http";
import { signedReceiptQuery, verifyReceiptQuery } from "@/server/signing";
import { getStore } from "@/server/store";

export const runtime = "nodejs";

const TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "application/pdf": "pdf",
};
const MAX_BYTES = 10 * 1024 * 1024;

/**
 * Step 1 of filing a claim: mint an upload target for the private `receipts` bucket.
 *  - default (web): a Supabase signed upload (the browser talks to Storage directly) or, in mock mode, our own PUT below.
 *  - `via: "api"` (mobile): always our own PUT below, whatever the store. The phone only ever needs the API host: the
 *    bytes go phone -> API -> Storage (service role), so a Supabase URL that points at the PC's localhost never reaches it.
 */
export const POST = route(async (req: Request) => {
  const { raw, body } = await readJson<{ clubId?: string; contentType?: string; via?: string }>(req);
  const caller = await authenticate(req, raw);
  if (!caller) throw new HttpError(401, "Sign in with your wallet first");
  const store = getStore();
  const club = await store.getClub(str(body.clubId, "clubId"));
  if (!club) throw new HttpError(404, "Club not found");
  const member = await store.getMember(club.id, caller.wallet);
  if (caller.wallet !== club.admin_wallet && member?.status !== "active") {
    throw new HttpError(403, "Only active members can upload receipts");
  }
  const contentType = str(body.contentType, "contentType");
  const ext = TYPES[contentType];
  if (!ext) throw new HttpError(400, "Unsupported file type. Use a photo (JPG, PNG, WebP, HEIC) or a PDF.");
  const path = `${club.id}/${crypto.randomUUID()}.${ext}`;
  if (body.via === "api") {
    return json({ mode: "api", path, url: `/api/upload-url?${signedReceiptQuery(path, 600, "put")}`, maxBytes: MAX_BYTES });
  }
  const target = await store.createUpload(path);
  return json({ ...target, maxBytes: MAX_BYTES });
});

/**
 * Upload through the API (mock-mode web client and `via: "api"` clients): raw bytes in the body, link signed by POST above
 * (HMAC over path + expiry, ten minutes, minted only for active members). The bytes are written to the active store, i.e.
 * the private Supabase bucket with the service role in real mode.
 */
export const PUT = route(async (req: Request) => {
  const u = new URL(req.url);
  const p = u.searchParams.get("path") ?? "";
  if (!verifyReceiptQuery(p, Number(u.searchParams.get("exp")), u.searchParams.get("sig") ?? "", "put")) throw new HttpError(403, "Upload link expired or invalid");
  // The signed path ends in the extension chosen from the declared type; the body must claim that same type.
  const contentType = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!TYPES[contentType] || !p.endsWith(`.${TYPES[contentType]}`)) throw new HttpError(400, "Content-Type does not match the requested upload");
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > MAX_BYTES) throw new HttpError(413, "File must be between 1 byte and 10 MB");
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length === 0 || bytes.length > MAX_BYTES) throw new HttpError(400, "File must be between 1 byte and 10 MB");
  // Write-once: once filed, the evidence behind a receipt hash must not be swapped. Re-sending identical bytes is fine.
  const store = getStore();
  const existing = await store.getReceipt(p);
  if (existing) {
    if (Buffer.compare(Buffer.from(existing.bytes), Buffer.from(bytes)) === 0) return json({ ok: true, path: p });
    throw new HttpError(409, "This upload link was already used. Start a new upload.");
  }
  await store.putReceipt(p, bytes, contentType);
  return json({ ok: true, path: p });
});
