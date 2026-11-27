"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { AppConfig } from "./types";

let cfgPromise: Promise<AppConfig> | null = null;

/** Server-computed runtime config (store mode, chain mode, Supabase public keys, demo identities...). Cached. */
export function loadConfig(): Promise<AppConfig> {
  if (!cfgPromise) {
    cfgPromise = fetch("/api/config", { cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw new Error(`config ${r.status}`);
        return (await r.json()) as AppConfig;
      })
      .catch((e) => {
        cfgPromise = null;
        throw e;
      });
  }
  return cfgPromise;
}

let browserSb: SupabaseClient | null = null;

/** Anon-key Supabase client for realtime + public reads + signInWithWeb3. Null when Supabase is not configured. */
export function getBrowserSupabase(cfg: AppConfig | null): SupabaseClient | null {
  if (!cfg?.supabase) return null;
  if (!browserSb) browserSb = createClient(cfg.supabase.url, cfg.supabase.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  return browserSb;
}
