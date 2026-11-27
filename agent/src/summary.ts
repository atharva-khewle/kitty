/**
 * Human summary of a verdict: a template over the validated verdict, never an
 * LLM output and never used for the decision. Reason details are already
 * sanitised (safeText); render as plain text only.
 */
import { formatMoney } from './money';
import { reasonWeight } from './policy';
import type { Verdict } from './types';

export function summarizeVerdict(v: Verdict): string {
  const e = v.extracted;
  const vendor = e.vendor || 'an unknown vendor';
  const usd = v.fx.total_usd > 0 ? ` (about $${v.fx.total_usd.toFixed(2)})` : '';
  const what = `${vendor}, ${formatMoney(e.total, e.currency)}${usd}${e.date ? `, dated ${e.date}` : ''}`;
  const mock = v.extractor === 'mock' ? ' MOCK MODE: the receipt data is simulated demo data, not a real read of the file.' : '';

  if (v.decision === 'approve') {
    const needsHumans = v.reasons.some((r) => r.code === 'ABOVE_AUTO_PAY_LIMIT');
    return (
      `Approved: ${what}. All automated checks passed` +
      (needsHumans ? ', but the amount is above the auto-pay limit so it still needs human approval.' : '.') +
      mock
    ).slice(0, 500);
  }

  const top = v.reasons
    .filter((r) => r.severity !== 'info')
    .sort((a, b) => reasonWeight(b) - reasonWeight(a))
    .slice(0, 2)
    .map((r) => r.detail.replace(/\s+/g, ' ').replace(/\.$/, ''));
  return `Flagged for human review (risk ${v.risk_score}/100): ${what}. ${top.join('. ')}.${mock}`.slice(0, 700);
}
