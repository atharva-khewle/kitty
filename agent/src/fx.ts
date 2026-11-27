/**
 * FX providers. Interface lives in types.ts (FxProvider). Here: the fixed
 * fallback table (clearly labelled source "fixed-fallback"), a fallback
 * wrapper, and a helper that short-circuits USD.
 */
import type { FxProvider, FxQuote } from './types';

/**
 * APPROXIMATE static USD-per-unit rates, hand-set for the hackathon (Nov 2026).
 * They exist only so the pipeline still works when Alexandria is unreachable;
 * every verdict that uses them says so (source "fixed-fallback" + an info reason)
 * and the amount-vs-receipt tolerance is widened.
 */
export const FIXED_USD_RATES: Readonly<Record<string, number>> = {
  USD: 1,
  INR: 0.0113,
  EUR: 1.06,
  GBP: 1.27,
  AED: 0.2723,
  SAR: 0.2667,
  QAR: 0.2747,
  KWD: 3.25,
  BHD: 2.65,
  OMR: 2.6,
  SGD: 0.74,
  AUD: 0.65,
  CAD: 0.72,
  CHF: 1.12,
  JPY: 0.0066,
  CNY: 0.138,
  HKD: 0.128,
  NZD: 0.6,
  MYR: 0.22,
  THB: 0.028,
  IDR: 0.000062,
  PHP: 0.017,
  LKR: 0.0033,
  NPR: 0.0071,
  BDT: 0.0083,
  PKR: 0.0036,
  ZAR: 0.055,
  BRL: 0.18,
  MXN: 0.052,
  TRY: 0.029,
  SEK: 0.095,
  NOK: 0.093,
  DKK: 0.142,
};

export class FixedFxProvider implements FxProvider {
  readonly name = 'fixed-fallback';
  async getUsdRate(currency: string): Promise<FxQuote> {
    const rate = FIXED_USD_RATES[currency.toUpperCase()];
    if (rate === undefined) throw new Error(`no fixed fallback rate for ${currency}`);
    return { rate, source: 'fixed-fallback' };
  }
}

/** Try `primary`; on any failure use `fallback`. */
export class FallbackFxProvider implements FxProvider {
  readonly name: string;
  constructor(
    private readonly primary: FxProvider,
    private readonly fallback: FxProvider,
    private readonly onFallback?: (err: unknown) => void,
  ) {
    this.name = `${primary.name}+${fallback.name}`;
  }
  async getUsdRate(currency: string, date: string | null): Promise<FxQuote> {
    try {
      return await this.primary.getUsdRate(currency, date);
    } catch (err) {
      this.onFallback?.(err);
      return this.fallback.getUsdRate(currency, date);
    }
  }
}

/** Resolve a quote: USD never touches a provider. A provider failure yields source "none" (rate 0), never a throw. */
export async function resolveFx(
  provider: FxProvider,
  currency: string,
  date: string | null,
): Promise<{ quote: FxQuote; error?: string }> {
  if (currency.toUpperCase() === 'USD') return { quote: { rate: 1, source: 'identity' } };
  try {
    const quote = await provider.getUsdRate(currency, date);
    if (!Number.isFinite(quote.rate) || quote.rate <= 0) throw new Error('provider returned an invalid rate');
    return { quote };
  } catch (err) {
    return { quote: { rate: 0, source: 'none' }, error: err instanceof Error ? err.message : String(err) };
  }
}
