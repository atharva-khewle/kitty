import { USDC_DECIMALS } from "./config";

const SCALE = 10 ** USDC_DECIMALS;

/** USDC base units (6 dp) -> display string like "12.50". */
export function formatUsdc(minor: number | bigint | null | undefined, opts?: { compact?: boolean }): string {
  const n = Number(minor ?? 0) / SCALE;
  if (opts?.compact && Math.abs(n) >= 10_000) {
    return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);
  }
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** User input "12.5" -> base units. Returns null for invalid / non-positive input. */
export function parseUsdc(input: string): number | null {
  const s = input.trim().replace(/,/g, "");
  if (!/^\d+(\.\d{1,6})?$/.test(s)) return null;
  const [whole, frac = ""] = s.split(".");
  const minor = Number(whole) * SCALE + Number((frac + "000000").slice(0, USDC_DECIMALS));
  return minor > 0 && Number.isSafeInteger(minor) ? minor : null;
}
