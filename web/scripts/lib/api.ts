/**
 * Talk to the running app the way a user does: signed-header auth with a local keypair, receipt upload to local
 * Supabase storage, then POST /api/claims. Shared by e2e-localnet.ts and demo-reset.ts.
 */
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Address } from "@solana/kit";
import type { ClubDetail } from "@/lib/types";
import { REPO_ROOT, ROLES, authHeaders, secretKeyOf, signerFor, usdc, type Role } from "./local";

export const BASE = (process.env.E2E_BASE_URL ?? process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
export const FIXTURES = path.join(REPO_ROOT, "agent", "fixtures");

export type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const pubs = {} as Record<Role, Address>;
export const signers = {} as Record<Role, Awaited<ReturnType<typeof signerFor>>>;

/** Load every seeded keypair (keys/local/*.json). */
export async function loadActors(): Promise<void> {
  for (const r of ROLES) {
    signers[r] = await signerFor(r);
    pubs[r] = signers[r].address;
  }
}

export async function http(method: "GET" | "POST", url: string, who: Role | null, body?: unknown, extra: Record<string, string> = {}) {
  const raw = body === undefined ? "" : JSON.stringify(body);
  const headers: Record<string, string> = { ...extra };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (who) Object.assign(headers, await authHeaders(secretKeyOf(who), pubs[who], raw));
  let res: Response;
  try {
    res = await fetch(`${BASE}${url}`, { method, headers, body: body === undefined ? undefined : raw });
  } catch (e) {
    throw new Error(`cannot reach the app at ${BASE} (${(e as Error).message}). Is \`npm run dev\` running?`);
  }
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* not json (ndjson) */
  }
  return { status: res.status, json: json as Json | null, text };
}

// ───────────────────────────── receipts ─────────────────────────────

export const fixtureBytes = (name: string) => new Uint8Array(fs.readFileSync(path.join(FIXTURES, name)));
export const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
/** the fixture plus a few trailing bytes after the JPEG end marker: decodes identically, hashes differently */
export const withNoise = (b: Uint8Array) => Uint8Array.from([...b, ...randomBytes(12)]);

/**
 * Mirror the image left-to-right (re-encoded, so EXIF / C2PA markers are dropped). Used where the same fixture is
 * filed by two different flows: the mirrored picture has a different perceptual hash, so it is not flagged as a
 * re-photographed duplicate of the other flow's claim.
 */
export async function mirrored(bytes: Uint8Array): Promise<Uint8Array> {
  // sharp is the agent package's dependency (it renders and reads the receipt images), not the web app's
  const sharp = createRequire(path.join(REPO_ROOT, "agent", "package.json"))("sharp") as (input: Buffer) => { flop(): { jpeg(o: { quality: number }): { toBuffer(): Promise<Buffer> } } };
  return new Uint8Array(await sharp(Buffer.from(bytes)).flop().jpeg({ quality: 90 }).toBuffer());
}

let supa: SupabaseClient | null = null;
export async function storageClient(): Promise<SupabaseClient> {
  if (supa) return supa;
  const cfg = await http("GET", "/api/config", null);
  const s = cfg.json?.supabase as { url: string; anonKey: string } | undefined;
  if (!s) throw new Error("the app has no Supabase configured (GET /api/config)");
  supa = createClient(s.url, s.anonKey, { auth: { persistSession: false } });
  return supa;
}

export async function uploadReceipt(clubDbId: string, who: Role, bytes: Uint8Array): Promise<string> {
  const t = await http("POST", "/api/upload-url", who, { clubId: clubDbId, contentType: "image/jpeg" });
  if (t.status !== 200 || !t.json) throw new Error(`upload-url -> ${t.status} ${t.text.slice(0, 200)}`);
  const { path: p, token, mode } = t.json as { path: string; token?: string; mode: string };
  if (mode !== "signed") throw new Error(`upload mode ${mode}, expected signed (local Supabase storage)`);
  const sb = await storageClient();
  const up = await sb.storage.from("receipts").uploadToSignedUrl(p, token!, new Blob([bytes as BlobPart], { type: "image/jpeg" }), { contentType: "image/jpeg" });
  if (up.error) throw new Error(`storage upload failed: ${up.error.message}`);
  return p;
}

export interface ClaimResp {
  status: number;
  result?: Json;
  error?: string;
  lines?: Json[];
}

export interface ClaimOpts {
  clubDbId: string;
  who: Role;
  bytes: Uint8Array;
  filename: string;
  amountUsdc: number;
  categoryId: number;
  note: string;
  stream?: boolean;
}

/** Upload the receipt, then file the claim through POST /api/claims (optionally streaming the NDJSON pipeline steps). */
export async function submitClaim(o: ClaimOpts): Promise<ClaimResp> {
  const p = await uploadReceipt(o.clubDbId, o.who, o.bytes);
  const body = { clubId: o.clubDbId, amountMinor: Number(usdc(o.amountUsdc)), categoryId: o.categoryId, note: o.note, source: { type: "photo", path: p, filename: o.filename, mimeType: "image/jpeg" } };
  const res = await http("POST", "/api/claims", o.who, body, o.stream ? { accept: "application/x-ndjson" } : {});
  if (!o.stream) return res.status === 200 ? { status: 200, result: res.json ?? undefined } : { status: res.status, error: (res.json?.error as string) ?? res.text.slice(0, 300) };
  const lines = res.text.split("\n").filter(Boolean).map((l) => JSON.parse(l) as Json);
  const result = lines.find((l) => l.type === "result")?.result;
  const err = lines.find((l) => l.type === "error")?.message as string | undefined;
  return { status: res.status, result, error: err, lines };
}

export async function clubDetail(clubDbId: string, who: Role | null = "admin"): Promise<ClubDetail> {
  const r = await http("GET", `/api/clubs/${clubDbId}`, who);
  if (r.status !== 200 || !r.json) throw new Error(`GET /api/clubs/${clubDbId} -> ${r.status}`);
  return r.json as unknown as ClubDetail;
}
