import { describe, expect, it } from 'vitest';
import { anomalyCheck, median, percentile, robustZ, BURST_MAX } from '../src/checks';
import { createDeps } from '../src/deps';
import { InMemoryDuplicateStore } from '../src/mocks';
import { decide, REASON_WEIGHTS } from '../src/policy';
import { runPipeline } from '../src/pipeline';
import type { ClaimHistory } from '../src/types';
import { NOW, fixtureBytes, makeClaim, makeCtx, makePolicy, makeReceipt } from './helpers';

const usdc = (n: number) => Math.round(n * 1_000_000);
const paid = (amounts: number[], vendor = 'Old Vendor', categoryId = 1) => amounts.map((amountUsd) => ({ categoryId, amountUsd, vendor }));
// 12 Food claims, median $16
const FOOD12 = [12, 13, 14, 15, 15, 16, 16, 17, 17, 18, 19, 20];
const hist = (over: Partial<ClaimHistory> = {}): ClaimHistory => ({ paid: paid(FOOD12), ...over });
const run = (amountUsd: number, history: ClaimHistory | undefined, receipt = {}) =>
  anomalyCheck(
    makeCtx({
      claim: makeClaim({ amountMinor: usdc(amountUsd) }),
      receipt: makeReceipt({ vendor: 'Old Vendor', ...receipt }),
      ...(history ? { history } : {}),
    }),
  );
const codes = (o: { reasons: { code: string }[] }) => o.reasons.map((r) => r.code);

describe('stats helpers', () => {
  it('median, percentile, robust z', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(percentile([1, 2, 3, 4, 5], 0.75)).toBe(4);
    const r = robustZ(40, FOOD12);
    expect(r.median).toBe(16);
    expect(r.z).toBeGreaterThan(3.5);
    // identical history: MAD is floored, so z stays finite
    expect(Number.isFinite(robustZ(30, [10, 10, 10, 10, 10]).z)).toBe(true);
  });
});

describe('AMOUNT_OUTLIER', () => {
  it('fires for a large amount with the numbers in the reason', () => {
    const o = run(54, hist(), { currency: 'INR', total: 4800 });
    expect(codes(o)).toContain('AMOUNT_OUTLIER');
    const r = o.reasons.find((x) => x.code === 'AMOUNT_OUTLIER')!;
    expect(r.severity).toBe('info');
    expect(r.detail.startsWith("INR 4,800 (about $54) is 3.4x the Food median of $16 over 12 paid claims")).toBe(true);
  });
  it('does not fire below 5 samples, below the z threshold, or below 2x median', () => {
    expect(codes(run(54, { paid: paid(FOOD12.slice(0, 4)) }))).not.toContain('AMOUNT_OUTLIER');
    expect(codes(run(30, hist()))).not.toContain('AMOUNT_OUTLIER'); // z < 3.5
    // tight history: z is huge but 1.8x is under the 2x ratio
    expect(codes(run(18, { paid: paid([10, 10, 10, 10, 10, 10]) }))).not.toContain('AMOUNT_OUTLIER');
    expect(codes(run(21, { paid: paid([10, 10, 10, 10, 10, 10]) }))).toContain('AMOUNT_OUTLIER');
  });
  it('only looks at the same category and ignores junk samples', () => {
    expect(codes(run(54, { paid: paid(FOOD12, 'x', 2) }))).not.toContain('AMOUNT_OUTLIER');
    const junk = { paid: [...paid(FOOD12.slice(0, 4)), { categoryId: 1, amountUsd: NaN }, { categoryId: 1, amountUsd: -3 }] };
    expect(codes(run(54, junk))).not.toContain('AMOUNT_OUTLIER');
  });
  it('compares the FX-converted USD payout, not the receipt currency amount', () => {
    // a 4,800 INR receipt is only about $54: 4800 is never compared to dollar history
    expect(codes(run(15, hist(), { currency: 'INR', total: 4800 }))).not.toContain('AMOUNT_OUTLIER');
  });
});

describe('NEW_VENDOR_HIGH_AMOUNT', () => {
  it('fires for a brand-new vendor above the 75th percentile', () => {
    const o = run(25, hist(), { vendor: 'Totally New Cafe' });
    expect(codes(o)).toContain('NEW_VENDOR_HIGH_AMOUNT');
    expect(o.reasons.find((r) => r.code === 'NEW_VENDOR_HIGH_AMOUNT')!.severity).toBe('info');
  });
  it('is silent for a known vendor (normalised), a low amount, <5 samples or a missing vendor', () => {
    expect(codes(run(25, hist(), { vendor: 'OLD  vendor!' }))).not.toContain('NEW_VENDOR_HIGH_AMOUNT');
    expect(codes(run(25, hist({ knownVendors: ['Totally New Cafe'] }), { vendor: 'totally-new-cafe' }))).not.toContain('NEW_VENDOR_HIGH_AMOUNT');
    expect(codes(run(15, hist(), { vendor: 'Totally New Cafe' }))).not.toContain('NEW_VENDOR_HIGH_AMOUNT');
    expect(codes(run(25, { paid: paid(FOOD12.slice(0, 4)) }, { vendor: 'Totally New Cafe' }))).not.toContain('NEW_VENDOR_HIGH_AMOUNT');
    expect(codes(run(25, hist(), { vendor: '' }))).not.toContain('NEW_VENDOR_HIGH_AMOUNT');
  });
});

describe('CLAIM_BURST', () => {
  it('fires from the 5th claim in 24h', () => {
    expect(codes(run(5, { paid: [], memberClaimsLast24h: BURST_MAX }))).toContain('CLAIM_BURST');
    expect(codes(run(5, { paid: [], memberClaimsLast24h: BURST_MAX - 1 }))).not.toContain('CLAIM_BURST');
    expect(codes(run(5, { paid: [] }))).not.toContain('CLAIM_BURST');
  });
});

describe('no history, no signal', () => {
  it('skips without history and passes on an empty (new) club', () => {
    expect(run(500, undefined).status).toBe('skip');
    const o = run(500, { paid: [], memberClaimsLast24h: 0 });
    expect(o.status).toBe('pass');
    expect(o.reasons).toEqual([]);
  });
  it('is robust to missing fields', () => {
    const o = anomalyCheck(makeCtx({ history: { paid: undefined as never } }));
    expect(o.reasons).toEqual([]);
  });
});

describe('weights', () => {
  const info = (code: string) => ({ code, severity: 'info' as const, detail: '' });
  it('a single new signal never flags a clean claim, but adds risk', () => {
    for (const code of ['AMOUNT_OUTLIER', 'NEW_VENDOR_HIGH_AMOUNT', 'CLAIM_BURST'] as const) {
      const d = decide([info('MOCK_EXTRACTOR'), info(code)]);
      expect(d.decision).toBe('approve');
      expect(d.risk_score).toBe(REASON_WEIGHTS[code]);
      expect(d.risk_score).toBeGreaterThan(0);
    }
  });
  it('combined signals raise risk more, and add to other reasons', () => {
    const all = decide(['AMOUNT_OUTLIER', 'NEW_VENDOR_HIGH_AMOUNT', 'CLAIM_BURST'].map(info));
    expect(all).toEqual({ decision: 'approve', risk_score: 26 });
    const withWarn = decide([{ code: 'SPLIT_PURCHASE', severity: 'warn', detail: '' }, info('AMOUNT_OUTLIER')]);
    expect(withWarn).toEqual({ decision: 'flag', risk_score: 47 });
  });
});

describe('pipeline wiring', () => {
  const deps = () => ({ ...createDeps({}, new InMemoryDuplicateStore()), now: () => NOW });
  const src = { kind: 'photo' as const, bytes: fixtureBytes('cafe-bill.jpg'), mimeType: 'image/jpeg', filename: 'cafe-bill.jpg' };
  it('without history the verdict has no history_anomaly check (unchanged hash format)', async () => {
    const res = await runPipeline({ source: src, claim: makeClaim(), policy: makePolicy() }, deps());
    expect('history_anomaly' in res.verdict.checks).toBe(false);
  });
  it('a young club (little history) stays silent and the claim stays approved', async () => {
    const res = await runPipeline(
      { source: src, claim: makeClaim(), policy: makePolicy(), history: { paid: paid([5, 6, 7]), memberClaimsLast24h: 1 } },
      deps(),
    );
    expect(res.verdict.checks.history_anomaly).toBe('pass');
    expect(res.verdict.decision).toBe('approve');
    expect(res.verdict.reasons.map((r) => r.code)).not.toContain('AMOUNT_OUTLIER');
  });
  it('signals ride along: an outlier stays approved but its risk goes up', async () => {
    const base = await runPipeline({ source: src, claim: makeClaim(), policy: makePolicy(), history: { paid: [] } }, deps());
    const res = await runPipeline(
      { source: src, claim: makeClaim(), policy: makePolicy(), history: { paid: paid([1, 1.1, 1.2, 1.3, 1.4, 1.5]), memberClaimsLast24h: 4 } },
      deps(),
    );
    const c = res.verdict.reasons.map((r) => r.code);
    expect(c).toEqual(expect.arrayContaining(['AMOUNT_OUTLIER', 'CLAIM_BURST']));
    expect(res.verdict.decision).toBe(base.verdict.decision);
    expect(res.verdict.risk_score).toBeGreaterThan(base.verdict.risk_score);
    expect(res.verdict.checks.history_anomaly).toBe('fail');
  });
});
