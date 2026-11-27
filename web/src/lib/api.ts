"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { getBrowserSupabase, loadConfig } from "./runtime-config";
import type { AppConfig, ClubDetail, Stats } from "./types";
import { useKittyWallet, type KittyWallet } from "./wallet/context";

export { getBrowserSupabase, loadConfig };

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function parse<T>(r: Response): Promise<T> {
  const text = await r.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* non-json */
  }
  if (!r.ok) {
    const msg = (data as { error?: string } | null)?.error ?? `Request failed (${r.status})`;
    throw new ApiError(r.status, msg);
  }
  return data as T;
}

export interface ApiClient {
  get<T>(path: string, opts?: { auth?: boolean | "peek" }): Promise<T>;
  post<T>(path: string, body: unknown, opts?: { auth?: boolean }): Promise<T>;
  /** POST that streams NDJSON lines (pipeline steps) and resolves with every parsed line */
  stream(path: string, body: unknown, onLine: (l: Record<string, unknown>) => void): Promise<void>;
}

export function makeApi(wallet: Pick<KittyWallet, "authHeaders" | "peekHeaders">): ApiClient {
  return {
    async get(path, opts) {
      const headers: Record<string, string> = {};
      if (opts?.auth === true) Object.assign(headers, await wallet.authHeaders());
      else if (opts?.auth === "peek") Object.assign(headers, wallet.peekHeaders());
      return parse(await fetch(path, { headers, cache: "no-store" }));
    },
    async post(path, body, opts) {
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (opts?.auth !== false) Object.assign(headers, await wallet.authHeaders());
      return parse(await fetch(path, { method: "POST", headers, body: JSON.stringify(body) }));
    },
    async stream(path, body, onLine) {
      const headers: Record<string, string> = { "content-type": "application/json", accept: "application/x-ndjson", ...(await wallet.authHeaders()) };
      const r = await fetch(path, { method: "POST", headers, body: JSON.stringify(body) });
      if (!r.ok || !r.body) {
        await parse(r);
        return;
      }
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i: number;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (line) onLine(JSON.parse(line) as Record<string, unknown>);
        }
      }
      if (buf.trim()) onLine(JSON.parse(buf) as Record<string, unknown>);
    },
  };
}

export function useApi(): ApiClient {
  const { authHeaders, peekHeaders } = useKittyWallet();
  return useMemo(() => makeApi({ authHeaders, peekHeaders }), [authHeaders, peekHeaders]);
}

// ───────────────────────────── config ─────────────────────────────

export function useAppConfig(): AppConfig | null {
  const [cfg, setCfg] = useState<AppConfig | null>(null);
  useEffect(() => {
    let off = false;
    loadConfig()
      .then((c) => !off && setCfg(c))
      .catch(() => undefined);
    return () => {
      off = true;
    };
  }, []);
  return cfg;
}

export function useStats(): Stats | null {
  const [s, setS] = useState<Stats | null>(null);
  useEffect(() => {
    let off = false;
    const load = () =>
      fetch("/api/stats", { cache: "no-store" })
        .then((r) => parse<Stats>(r))
        .then((v) => !off && setS(v))
        .catch(() => undefined);
    load();
    const t = setInterval(load, 8000);
    return () => {
      off = true;
      clearInterval(t);
    };
  }, []);
  return s;
}

// ───────────────────────────── supabase (browser, anon) ─────────────────────────────

// ───────────────────────────── live club data ─────────────────────────────

export interface LiveClub {
  data: ClubDetail | null;
  error: string | null;
  loading: boolean;
  refresh: () => Promise<void>;
  /** "realtime" when a Supabase channel is subscribed, otherwise "polling" */
  mode: "realtime" | "polling";
}

/**
 * Club dashboard data: initial fetch, then refetch on Supabase realtime `events` inserts for this club
 * (public table by design), with a polling fallback so mock mode and flaky sockets still update.
 * `auth: true` attaches the viewer's session when one exists (never prompts), to unlock staff-only fields.
 */
export function useClubLive(clubId: string, opts?: { auth?: boolean; pollMs?: number }): LiveClub {
  const wallet = useKittyWallet();
  const cfg = useAppConfig();
  const [data, setData] = useState<ClubDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<"realtime" | "polling">("polling");
  const auth = opts?.auth ?? false;
  const { signedIn, address, peekHeaders } = wallet;

  const refresh = useCallback(async () => {
    try {
      const headers: Record<string, string> = auth ? peekHeaders() : {};
      const r = await fetch(`/api/clubs/${clubId}`, { headers, cache: "no-store" });
      setData(await parse<ClubDetail>(r));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [clubId, auth, peekHeaders]);

  useEffect(() => {
    // refresh() only sets state after the awaited fetch resolves, never synchronously
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, opts?.pollMs ?? 4000);
    return () => clearInterval(t);
  }, [refresh, opts?.pollMs, signedIn, address]);

  useEffect(() => {
    const sb = getBrowserSupabase(cfg);
    if (!sb) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const channel = sb
      .channel(`club-${clubId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "events", filter: `club_id=eq.${clubId}` }, () => {
        clearTimeout(timer);
        timer = setTimeout(() => void refresh(), 250);
      })
      .subscribe((status) => setMode(status === "SUBSCRIBED" ? "realtime" : "polling"));
    return () => {
      clearTimeout(timer);
      void sb.removeChannel(channel);
    };
  }, [cfg, clubId, refresh]);

  return { data, error, loading, refresh, mode };
}
