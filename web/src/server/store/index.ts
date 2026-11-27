import { hasSupabase } from "../env";
import { createMemoryStore } from "./memory";
import { createSupabaseStore } from "./supabase";
import type { Store } from "./types";

export type { Store, DuplicateStore } from "./types";

const g = globalThis as unknown as { __kittyStore?: Store };

/** Supabase when configured, otherwise the in-memory mock store (seeded with demo data). */
export function getStore(): Store {
  if (!g.__kittyStore) g.__kittyStore = hasSupabase() ? createSupabaseStore() : createMemoryStore();
  return g.__kittyStore;
}
