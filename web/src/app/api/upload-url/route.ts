import { authenticate } from "@/server/auth";
import { HttpError, json, readJson, route, str } from "@/server/http";
import { verifyReceiptQuery } from "@/server/signing";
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

/** Step 1 of filing a claim: mint a signed upload target in the private `receipts` bucket (bytes never pass through the claim route). */
export const POST = route(async (req: Request) => {
  const { raw, body } = await readJson<{ clubId?: string; contentType?: string }>(req);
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
  const target = await store.createUpload(path);
  return json({ ...target, maxBytes: MAX_BYTES });
});

/** Memory-mode upload target (mock mode only): raw bytes in the body, link signed by POST above. */
export const PUT = route(async (req: Request) => {
  const store = getStore();
  if (store.kind !== "memory") throw new HttpError(404, "Not found");
  const u = new URL(req.url);
  const p = u.searchParams.get("path") ?? "";
  if (!verifyReceiptQuery(p, Number(u.searchParams.get("exp")), u.searchParams.get("sig") ?? "")) throw new HttpError(403, "Upload link expired or invalid");
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length === 0 || bytes.length > MAX_BYTES) throw new HttpError(400, "File must be between 1 byte and 10 MB");
  await store.putReceipt(p, bytes, req.headers.get("content-type") ?? "application/octet-stream");
  return json({ ok: true, path: p });
});
