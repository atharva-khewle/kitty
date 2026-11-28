/** Server-side environment access. Everything is optional; missing pieces switch the app to mock/simulated mode. */

export function hasSupabase(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

export function rpcUrl(): string {
  return process.env.SOLANA_RPC_URL || process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "http://127.0.0.1:8899";
}

export function programId(): string | null {
  return process.env.NEXT_PUBLIC_KITTY_PROGRAM_ID || null;
}

export function usdcMint(): string | null {
  return process.env.NEXT_PUBLIC_USDC_MINT || null;
}

export function hasAgentKey(): boolean {
  return Boolean(process.env.AGENT_SECRET_KEY);
}

/** Env record handed to @kitty/agent (createDeps / compilePolicy). */
export function agentEnv(): Record<string, string | undefined> {
  return {
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    FIRECRAWL_API_KEY: process.env.FIRECRAWL_API_KEY,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    GEMINI_MODEL: process.env.GEMINI_MODEL,
    FINGERPRINT_KEY: process.env.FINGERPRINT_KEY,
    NODE_ENV: process.env.NODE_ENV,
  };
}

export function fingerprintKey(): string {
  // A fixed dev default keeps mock mode working; set a real secret for any shared deployment.
  return process.env.FINGERPRINT_KEY || "kitty-dev-fingerprint-key-not-secret";
}

export function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

/** Relayer can build + send real transactions: agent key, program id and mint are all configured. */
export function chainLive(): boolean {
  return hasAgentKey() && Boolean(programId()) && Boolean(usdcMint());
}
