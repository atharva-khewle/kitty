import { describe, expect, it } from 'vitest';
import { decide, reasonWeight } from '../src/policy';
import type { Reason } from '../src/types';

const r = (code: string, severity: Reason['severity']): Reason => ({ code, severity, detail: 'x' });

describe('decision engine', () => {
  it('approves when there are no reasons', () => {
    expect(decide([])).toEqual({ decision: 'approve', risk_score: 0 });
  });
  it('approves with info-only reasons', () => {
    const d = decide([r('MOCK_EXTRACTOR', 'info'), r('ROUND_TOTAL', 'info'), r('ABOVE_AUTO_PAY_LIMIT', 'info')]);
    expect(d.decision).toBe('approve');
    expect(d.risk_score).toBe(3);
  });
  it('flags on any warn', () => {
    expect(decide([r('DATE_TOO_OLD', 'warn')])).toEqual({ decision: 'flag', risk_score: 20 });
  });
  it('flags on any block', () => {
    expect(decide([r('BLOCKED_KEYWORD', 'block')]).decision).toBe('flag');
  });
  it('flags even when everything else is clean', () => {
    expect(decide([r('NO_CAMERA_EXIF', 'info'), r('GSTIN_CHECKSUM_FAIL', 'warn')]).decision).toBe('flag');
  });
  it('sums weights and clamps to 100', () => {
    const d = decide([r('BLOCKED_KEYWORD', 'block'), r('AMOUNT_EXCEEDS_RECEIPT', 'block'), r('SPLIT_PURCHASE', 'warn')]);
    expect(d.risk_score).toBe(100);
  });
  it('treats a duplicate receipt as maximum risk', () => {
    expect(decide([r('DUPLICATE_RECEIPT_HASH', 'block')]).risk_score).toBe(100);
  });
  it('weighs arithmetic by severity and unknown codes by severity default', () => {
    expect(reasonWeight(r('ARITHMETIC_MISMATCH', 'warn'))).toBe(30);
    expect(reasonWeight(r('ARITHMETIC_MISMATCH', 'block'))).toBe(55);
    expect(reasonWeight(r('SOME_FUTURE_CODE', 'warn'))).toBe(20);
    expect(reasonWeight(r('SOME_FUTURE_CODE', 'info'))).toBe(0);
  });
  it('is deterministic and order independent', () => {
    const a = [r('DATE_TOO_OLD', 'warn'), r('GSTIN_MISSING', 'info')];
    expect(decide(a)).toEqual(decide([...a].reverse()));
  });
});
