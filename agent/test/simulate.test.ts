import { describe, expect, it } from 'vitest';
import { simulatePolicy, type SimHistoryClaim, type SimPolicy } from '../src/simulate';

const usdc = (n: number) => Math.round(n * 1_000_000);
const current: SimPolicy = {
  autoPayLimitMinor: usdc(25),
  blockedKeywords: ['alcohol'],
  dateWindowDays: 60,
  categories: [
    { id: 0, name: 'Food', capMinor: usdc(300), periodSecs: 0 },
    { id: 1, name: 'Venue', capMinor: usdc(800), periodSecs: 0 },
  ],
};

let n = 0;
const claim = (over: Partial<SimHistoryClaim> & { amount: number }): SimHistoryClaim => {
  n++;
  return {
    id: `c${n}`,
    createdAt: new Date(Date.UTC(2026, 10, 1, n)).toISOString(),
    amountMinor: usdc(over.amount),
    categoryId: 0,
    status: 'paid',
    decision: 'approve',
    reasons: [{ code: 'MOCK_EXTRACTOR', severity: 'info', detail: '' }],
    extracted: { vendor: 'Chai Stall', date: '2026-10-30', currency: 'USD', total: over.amount, tax: 0, invoice_no: `i${n}`, line_items: [{ description: 'Masala chai', qty: 1, amount: over.amount }], gstin: null },
    ...over,
  };
};

describe('simulatePolicy', () => {
  const history = [
    claim({ amount: 5 }),
    claim({ amount: 20 }),
    claim({ amount: 24 }),
    claim({ amount: 40, status: 'agent_approved', reasons: [{ code: 'ABOVE_AUTO_PAY_LIMIT', severity: 'info', detail: '' }] }),
    claim({ amount: 12, status: 'agent_flagged', decision: 'flag', reasons: [{ code: 'BLOCKED_KEYWORD', severity: 'block', detail: '' }], extracted: { vendor: 'Wine Bar', date: '2026-10-30', currency: 'USD', total: 12, tax: 0, invoice_no: 'w', line_items: [{ description: 'Red wine', qty: 1, amount: 12 }], gstin: null } }),
    claim({ amount: 7, status: 'processing', reasons: null, extracted: null, decision: null }),
  ];

  it('an identical policy changes nothing and matches the stored decisions', () => {
    const r = simulatePolicy(history, current, current);
    expect(r.totals.claims).toBe(5);
    expect(r.totals.skipped).toBe(1);
    expect(r.totals.changed).toEqual({ count: 0, minor: 0 });
    expect(r.totals.autoPaidDeltaMinor).toBe(0);
    expect(r.totals.baselineDrift).toBe(0);
    expect(r.claims.map((c) => c.before.route)).toEqual(['auto_pay', 'auto_pay', 'auto_pay', 'needs_approval', 'flagged']);
    expect(r.note).toMatch(/AI extraction is not re-run/);
    expect(r.approximations.length).toBeGreaterThan(0);
  });

  it('a lower auto-pay limit moves auto-paid claims to needing approval', () => {
    const r = simulatePolicy(history, current, { ...current, autoPayLimitMinor: usdc(10) });
    const moved = r.claims.filter((c) => c.changed);
    expect(moved.map((c) => [c.amountMinor, c.transition])).toEqual([
      [usdc(20), 'auto_pay -> needs_approval'],
      [usdc(24), 'auto_pay -> needs_approval'],
    ]);
    expect(r.totals.changed).toEqual({ count: 2, minor: usdc(44) });
    expect(r.totals.autoPaidBefore).toEqual({ count: 3, minor: usdc(49) });
    expect(r.totals.autoPaidAfter).toEqual({ count: 1, minor: usdc(5) });
    expect(r.totals.autoPaidDeltaMinor).toBe(-usdc(44));
    expect(r.totals.byTransition['auto_pay -> needs_approval']).toEqual({ count: 2, minor: usdc(44) });
    expect(moved[0]!.reasonsAdded).toContain('ABOVE_AUTO_PAY_LIMIT');
  });

  it('a higher limit lets the $40 claim auto-pay', () => {
    const r = simulatePolicy(history, current, { ...current, autoPayLimitMinor: usdc(50) });
    expect(r.claims.filter((c) => c.changed).map((c) => c.transition)).toEqual(['needs_approval -> auto_pay']);
    expect(r.totals.autoPaidDeltaMinor).toBe(usdc(40));
  });

  it('a new blocked keyword flags past claims that mention it', () => {
    const r = simulatePolicy(history, current, { ...current, blockedKeywords: ['alcohol', 'chai'] });
    const moved = r.claims.filter((c) => c.changed);
    expect(moved).toHaveLength(4); // the 3 auto-paid chai claims + the $40 one
    expect(moved.every((c) => c.after.route === 'flagged' && c.after.reasonCodes.includes('BLOCKED_KEYWORD'))).toBe(true);
    expect(r.totals.flaggedAfter.count).toBe(5);
    expect(r.totals.autoPaidAfter.count).toBe(0);
  });

  it('removing a blocked keyword un-flags the bar bill', () => {
    const r = simulatePolicy(history, current, { ...current, blockedKeywords: [] });
    const wine = r.claims.find((c) => c.stored.decision === 'flag')!;
    expect(wine.before.route).toBe('flagged');
    expect(wine.after.route).toBe('auto_pay');
    expect(wine.reasonsRemoved).toContain('BLOCKED_KEYWORD');
  });

  it('a shorter date window flags old receipts; a lower cap flags once the running spend passes it', () => {
    const old = simulatePolicy(history, current, { ...current, dateWindowDays: 1 });
    expect(old.claims.every((c) => c.after.reasonCodes.includes('DATE_TOO_OLD'))).toBe(true);
    const cap = simulatePolicy(history, current, { ...current, categories: [{ id: 0, name: 'Food', capMinor: usdc(30), periodSecs: 0 }, current.categories[1]!] });
    // spent-before is rebuilt from earlier PAID claims: 0, 5, 25 -> 5+0 ok, 20+5 ok, 24+25 > 30
    expect(cap.claims.filter((c) => c.changed).map((c) => c.amountMinor)).toContain(usdc(24));
    expect(cap.claims.find((c) => c.amountMinor === usdc(5))!.changed).toBe(false);
  });

  it('keeps duplicates rejected and claims without extracted fields as stored', () => {
    const dup = claim({ amount: 4, status: 'rejected', decision: 'flag', reasons: [{ code: 'DUPLICATE_FINGERPRINT', severity: 'block', detail: '' }] });
    const failed = claim({ amount: 9, status: 'agent_flagged', decision: 'flag', extracted: null, reasons: [{ code: 'EXTRACTION_FAILED', severity: 'block', detail: '' }] });
    const r = simulatePolicy([dup, failed], current, { ...current, autoPayLimitMinor: 0, blockedKeywords: [] });
    expect(r.claims.map((c) => c.after.route)).toEqual(['rejected', 'flagged']);
    expect(r.totals.changed.count).toBe(0);
  });

  it('is pure: the input is not mutated', () => {
    const copy = JSON.stringify(history);
    simulatePolicy(history, current, { ...current, autoPayLimitMinor: 1 });
    expect(JSON.stringify(history)).toBe(copy);
  });
});
