import { hasSupabase } from "../env";
import { createMemoryStore } from "./memory";
import { createSupabaseStore } from "./supabase";
import type { Store } from "./types";

export type { Store, DuplicateStore } from "./types";

const g = globalThis as unknown as { __kittyStore?: Store };
// The Supabase store holds no data of its own, so it lives in this module (a dev hot-reload then picks up edits to
// it). Only the in-memory mock store must survive a hot reload, because it IS the data.
let supabaseStore: Store | undefined;

/** Supabase when configured, otherwise the in-memory mock store (seeded with demo data). */
export function getStore(): Store {
  if (hasSupabase()) return (supabaseStore ??= createSupabaseStore());
  if (!g.__kittyStore) g.__kittyStore = createMemoryStore();
  return g.__kittyStore;
}
