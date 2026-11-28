import type { ProvenanceResult } from '../provenance';
import type {
  CheckStatus,
  ClaimHistory,
  ClaimInput,
  ClubPolicy,
  ExtractedReceipt,
  FxSource,
  Reason,
  ReasonCode,
  Severity,
} from '../types';

export interface CheckContext {
  receipt: ExtractedReceipt;
  claim: ClaimInput;
  policy: ClubPolicy;
  fx: { rate: number; source: FxSource; total_usd: number };
  /** Server time when the pipeline ran. */
  now: Date;
  /** claim.submittedAt (falls back to `now`). */
  submittedAt: Date;
  receiptHash: string;
  fingerprint: string;
  phash?: string;
  /** Provenance of the ORIGINAL uploaded bytes (photos / PDFs only). */
  provenance?: ProvenanceResult;
  /** Club history for the anomaly signals; absent = those signals stay silent. */
  history?: ClaimHistory;
}

export interface CheckOutcome {
  /** Key in verdict.checks. */
  key: string;
  status: CheckStatus;
  reasons: Reason[];
}

export function reason(code: ReasonCode, severity: Severity, detail: string): Reason {
  return { code, severity, detail };
}

export function outcome(key: string, status: CheckStatus, reasons: Reason[] = []): CheckOutcome {
  return { key, status, reasons };
}

/** YYYY-MM-DD -> UTC midnight milliseconds. */
export function dayMs(date: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

export const DAY_MS = 86_400_000;

export function utcDayMs(d: Date): number {
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

export function usd(minor: number): string {
  return `$${(minor / 1_000_000).toFixed(2)}`;
}
