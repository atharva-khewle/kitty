import { safeText } from '../text';
import type { SanctionsProvider } from '../types';
import { outcome, reason, type CheckContext, type CheckOutcome } from './types';

/**
 * Vendor sanctions screening via the injected provider (Alexandria OFAC /
 * OpenSanctions). Fuzzy name matches are a WARN for human review, never an
 * automatic accusation. If the provider is missing or fails the check is
 * "skip" (never "pass").
 */
export async function sanctionsCheck(ctx: CheckContext, provider?: SanctionsProvider): Promise<CheckOutcome> {
  if (!provider) return outcome('sanctions', 'skip');
  const vendor = ctx.receipt.vendor;
  if (!vendor || vendor.length < 3) return outcome('sanctions', 'skip');
  try {
    const res = await provider.checkVendor(vendor);
    if (res.status === 'clear') return outcome('sanctions', 'pass');
    const names = res.matches
      .slice(0, 3)
      .map((m) => `${safeText(m.name, 60)}${m.list ? ` [${safeText(m.list, 30)}]` : ''}`)
      .join('; ');
    return outcome('sanctions', 'fail', [
      reason('SANCTIONS_MATCH', 'warn', `Vendor "${safeText(vendor, 60)}" resembles a sanctions-list entry (${names}) via ${safeText(res.source, 60)}. Needs manual review.`),
    ]);
  } catch (err) {
    return outcome('sanctions', 'skip', [
      reason('SANCTIONS_UNAVAILABLE', 'info', `Sanctions screening was unavailable (${safeText(err instanceof Error ? err.message : 'error', 100)}); not treated as clear.`),
    ]);
  }
}
