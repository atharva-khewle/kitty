import { NextResponse } from "next/server";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export function json<T>(data: T, init?: ResponseInit) {
  return NextResponse.json(data, { ...init, headers: { "cache-control": "no-store", ...(init?.headers ?? {}) } });
}

export function fail(status: number, message: string) {
  return json({ error: message }, { status });
}

/** Wrap a route handler: HttpError -> proper status, anything else -> 500 with the message (no stack, no secrets). */
export function route<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (e) {
      if (e instanceof HttpError) return fail(e.status, e.message);
      const msg = e instanceof Error ? e.message : String(e);
      console.error("[route error]", msg);
      return fail(500, msg.length > 300 ? msg.slice(0, 300) + "..." : msg);
    }
  };
}

/** Read the raw body once (needed for signature verification) and parse it as JSON. */
export async function readJson<T>(req: Request): Promise<{ raw: string; body: T }> {
  const raw = await req.text();
  if (!raw) return { raw, body: {} as T };
  try {
    return { raw, body: JSON.parse(raw) as T };
  } catch {
    throw new HttpError(400, "Body must be valid JSON");
  }
}

export function str(v: unknown, field: string, opts?: { max?: number; optional?: boolean }): string {
  if (v === undefined || v === null || v === "") {
    if (opts?.optional) return "";
    throw new HttpError(400, `${field} is required`);
  }
  if (typeof v !== "string") throw new HttpError(400, `${field} must be a string`);
  if (opts?.max && v.length > opts.max) throw new HttpError(400, `${field} is too long`);
  return v;
}

export function int(v: unknown, field: string, opts?: { min?: number; max?: number }): number {
  const n = typeof v === "string" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n) || !Number.isInteger(n)) throw new HttpError(400, `${field} must be an integer`);
  if (opts?.min !== undefined && n < opts.min) throw new HttpError(400, `${field} must be >= ${opts.min}`);
  if (opts?.max !== undefined && n > opts.max) throw new HttpError(400, `${field} must be <= ${opts.max}`);
  return n;
}
