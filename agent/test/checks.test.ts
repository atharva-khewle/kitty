import { describe, expect, it } from 'vitest';
import {
  amountVsReceiptCheck,
  arithmeticCheck,
  autoPayLimitCheck,
  blockedKeywordsCheck,
  categoryCapCheck,
  dateWindowCheck,
  duplicateCheck,
  expandKeywords,
  futureDateCheck,
  matchesTerm,
  perceptualDuplicateCheck,
  provenanceCheck,
  roundNumberCheck,
  sanctionsCheck,
  splitPurchaseCheck,
} from '../src/checks';
import { InMemoryDuplicateStore, StaticSanctionsProvider } from '../src/mocks';
import type { DuplicateStore, SanctionsProvider } from '../src/types';
import { makeClaim, makeCtx, makePolicy, makeReceipt } from './helpers';

describe('arithmetic', () => {
  it('passes when items + tax = total', () => {
    expect(arithmeticCheck(makeCtx()).status).toBe('pass');
  });
  it('flags a mismatch and reports the numbers', () => {
    const out = arithmeticCheck(makeCtx({ receipt: makeReceipt({ currency: 'USD', total: 48.71, tax: 3.24, line_items: [
      { description: 'Pizza', qty: 2, amount: 29.98 },
      { description: 'Knots', qty: 1, amount: 5.49 },
      { description: 'Soda', qty: 2, amount: 5 },
    ] }) }));
    expect(out.status).toBe('fail');
    expect(out.reasons[0]?.code).toBe('ARITHMETIC_MISMATCH');
    expect(out.reasons[0]?.detail).toContain('43.71');
    expect(out.reasons[0]?.detail).toContain('48.71');
  });
  it('is warn for small gaps and block for gaps over 10%', () => {
    const small = arithmeticCheck(makeCtx({ receipt: makeReceipt({ total: 450 }) }));
    expect(small.reasons[0]?.severity).toBe('warn');
    const big = arithmeticCheck(makeCtx({ receipt: makeReceipt({ total: 900 }) }));
    expect(big.reasons[0]?.severity).toBe('block');
  });
  it('tolerates a rupee round-off', () => {
    expect(arithmeticCheck(makeCtx({ receipt: makeReceipt({ total: 441.4 }) })).status).toBe('pass');
  });
  it('accepts tax-inclusive pricing (items already add up to the total)', () => {
    expect(arithmeticCheck(makeCtx({ receipt: makeReceipt({ total: 420, tax: 20 }) })).status).toBe('pass');
  });
  it('handles negative discount lines', () => {
    const r = makeReceipt({ total: 411, tax: 21, line_items: [{ description: 'Food', qty: 1, amount: 450 }, { description: 'Discount', qty: 1, amount: -60 }] });
    expect(arithmeticCheck(makeCtx({ receipt: r })).status).toBe('pass');
  });
  it('skips (info) when there are no line items', () => {
    const out = arithmeticCheck(makeCtx({ receipt: makeReceipt({ line_items: [] }) }));
    expect(out.status).toBe('skip');
    expect(out.reasons[0]).toMatchObject({ code: 'NO_LINE_ITEMS', severity: 'info' });
  });
});

describe('dateWindow / futureDate', () => {
  it('passes a recent receipt', () => {
    expect(dateWindowCheck(makeCtx()).status).toBe('pass');
  });
  it('flags a receipt older than the window', () => {
    const out = dateWindowCheck(makeCtx({ receipt: makeReceipt({ date: '2026-10-01' }) }));
    expect(out.status).toBe('fail');
    expect(out.reasons[0]).toMatchObject({ code: 'DATE_TOO_OLD', severity: 'warn' });
  });
  it('allows a receipt exactly at the window edge', () => {
    expect(dateWindowCheck(makeCtx({ receipt: makeReceipt({ date: '2026-10-29' }) })).status).toBe('pass');
  });
  it('flags a missing date', () => {
    const out = dateWindowCheck(makeCtx({ receipt: makeReceipt({ date: null }) }));
    expect(out.reasons[0]?.code).toBe('DATE_MISSING');
    expect(futureDateCheck(makeCtx({ receipt: makeReceipt({ date: null }) })).status).toBe('skip');
  });
  it('blocks a future-dated receipt but forgives one day of timezone skew', () => {
    const future = futureDateCheck(makeCtx({ receipt: makeReceipt({ date: '2026-12-15' }) }));
    expect(future.reasons[0]).toMatchObject({ code: 'DATE_IN_FUTURE', severity: 'block' });
    expect(futureDateCheck(makeCtx({ receipt: makeReceipt({ date: '2026-11-29' }) })).status).toBe('pass');
  });
});

describe('amountVsReceipt', () => {
  it('passes when the request is within the receipt total', () => {
    expect(amountVsReceiptCheck(makeCtx()).status).toBe('pass');
  });
  it('allows +2% FX tolerance', () => {
    expect(amountVsReceiptCheck(makeCtx({ claim: makeClaim({ amountMinor: 5_080_000 }) })).status).toBe('pass'); // 4.9833 * 1.02 = 5.083
  });
  it('blocks a request above the receipt', () => {
    const out = amountVsReceiptCheck(makeCtx({ claim: makeClaim({ amountMinor: 5_200_000 }) }));
    expect(out.status).toBe('fail');
    expect(out.reasons[0]).toMatchObject({ code: 'AMOUNT_EXCEEDS_RECEIPT', severity: 'block' });
  });
  it('widens tolerance and says so when only the fixed table was available', () => {
    const out = amountVsReceiptCheck(makeCtx({ fx: { rate: 0.0113, source: 'fixed-fallback', total_usd: 4.9833 }, claim: makeClaim({ amountMinor: 5_300_000 }) }));
    expect(out.status).toBe('pass');
    expect(out.reasons.map((r) => r.code)).toEqual(['FX_FALLBACK_RATE']);
  });
  it('warns and skips when no rate is available', () => {
    const out = amountVsReceiptCheck(makeCtx({ fx: { rate: 0, source: 'none', total_usd: 0 } }));
    expect(out.status).toBe('skip');
    expect(out.reasons[0]).toMatchObject({ code: 'FX_UNAVAILABLE', severity: 'warn' });
  });
});

describe('categoryCap / autoPayLimit / roundNumber', () => {
  it('passes under the cap', () => {
    expect(categoryCapCheck(makeCtx()).status).toBe('pass');
  });
  it('flags spent + amount over the cap', () => {
    const policy = makePolicy({ categories: [{ id: 1, name: 'Food', capMinor: 10_000_000, spentMinor: 6_000_000 }] });
    const out = categoryCapCheck(makeCtx({ policy }));
    expect(out.reasons[0]).toMatchObject({ code: 'CATEGORY_CAP_EXCEEDED', severity: 'warn' });
  });
  it('accepts a claim that lands exactly on the cap', () => {
    const policy = makePolicy({ categories: [{ id: 1, name: 'Food', capMinor: 9_900_000, spentMinor: 5_000_000 }] });
    expect(categoryCapCheck(makeCtx({ policy })).status).toBe('pass');
  });
  it('enforces the per-claim maximum', () => {
    const policy = makePolicy({ categories: [{ id: 1, name: 'Food', capMinor: 100_000_000, spentMinor: 0, maxPerClaimMinor: 3_000_000 }] });
    expect(categoryCapCheck(makeCtx({ policy })).reasons[0]?.code).toBe('PER_CLAIM_LIMIT_EXCEEDED');
  });
  it('blocks an unknown category', () => {
    const out = categoryCapCheck(makeCtx({ claim: makeClaim({ categoryId: 9 }) }));
    expect(out.reasons[0]).toMatchObject({ code: 'UNKNOWN_CATEGORY', severity: 'block' });
  });
  it('autoPayLimit: pass under, info (not a flag) above', () => {
    expect(autoPayLimitCheck(makeCtx()).status).toBe('pass');
    const over = autoPayLimitCheck(makeCtx({ claim: makeClaim({ amountMinor: 30_000_000 }) }));
    expect(over.reasons[0]).toMatchObject({ code: 'ABOVE_AUTO_PAY_LIMIT', severity: 'info' });
  });
  it('roundNumber is informational only', () => {
    const out = roundNumberCheck(makeCtx({ receipt: makeReceipt({ total: 500 }) }));
    expect(out.status).toBe('pass');
    expect(out.reasons[0]).toMatchObject({ code: 'ROUND_TOTAL', severity: 'info' });
    expect(roundNumberCheck(makeCtx()).reasons).toEqual([]);
  });
});

describe('blockedKeywords', () => {
  const bar = makeReceipt({ vendor: 'The Hoppy Monk Taproom', line_items: [{ description: 'Craft Beer Pint', qty: 3, amount: 1050 }] });
  it('expands "alcohol" to a vocabulary and finds beer in a line item', () => {
    const out = blockedKeywordsCheck(makeCtx({ receipt: bar }));
    expect(out.status).toBe('fail');
    expect(out.reasons[0]).toMatchObject({ code: 'BLOCKED_KEYWORD', severity: 'block' });
    expect(out.reasons[0]?.detail).toContain('beer');
  });
  it('passes a clean receipt', () => {
    expect(blockedKeywordsCheck(makeCtx()).status).toBe('pass');
  });
  it('skips when the club blocks nothing', () => {
    expect(blockedKeywordsCheck(makeCtx({ receipt: bar, policy: makePolicy({ blockedKeywords: [] }) })).status).toBe('skip');
  });
  it('matches whole words only ("gin" is not "ginger")', () => {
    expect(matchesTerm('Ginger Tea', 'gin')).toBe(false);
    expect(matchesTerm('Gin & Tonic', 'gin')).toBe(true);
    expect(matchesTerm('3 Beers', 'beer')).toBe(true);
    expect(matchesTerm('Rumble Bar', 'rum')).toBe(false);
  });
  it('supports custom keywords and checks the member note', () => {
    const out = blockedKeywordsCheck(makeCtx({ policy: makePolicy({ blockedKeywords: ['souvenir'] }), claim: makeClaim({ note: 'souvenirs for the team' }) }));
    expect(out.reasons[0]?.detail).toContain('claim note');
  });
  it('expandKeywords de-duplicates', () => {
    const terms = expandKeywords(['alcohol', 'beer']).map((t) => t.term);
    expect(terms.filter((t) => t === 'beer')).toHaveLength(1);
  });
});

describe('duplicates', () => {
  const stored = (over: Record<string, unknown> = {}) => ({
    claimId: 'claim-1',
    receiptHash: 'h1',
    fingerprint: 'f1',
    memberWallet: 'MemberWallet111',
    amountMinor: 1_000_000,
    ...over,
  });

  it('passes when nothing matches', async () => {
    expect((await duplicateCheck(makeCtx(), new InMemoryDuplicateStore())).status).toBe('pass');
  });
  it('blocks an identical file', async () => {
    const store = new InMemoryDuplicateStore();
    store.record(stored({ receiptHash: 'a'.repeat(64) }));
    const out = await duplicateCheck(makeCtx(), store);
    expect(out.reasons.map((r) => r.code)).toEqual(['DUPLICATE_RECEIPT_HASH']);
    expect(out.reasons[0]?.severity).toBe('block');
  });
  it('blocks the same canonical fields even if the file differs', async () => {
    const store = new InMemoryDuplicateStore();
    store.record(stored({ fingerprint: 'b'.repeat(64) }));
    const out = await duplicateCheck(makeCtx(), store);
    expect(out.reasons.map((r) => r.code)).toEqual(['DUPLICATE_FINGERPRINT']);
  });
  it('fails safe (warn) when the store is down', async () => {
    const broken: DuplicateStore = {
      findByReceiptHash: async () => { throw new Error('db down'); },
      findByFingerprint: async () => null,
      findSimilarPhash: async () => [],
      recentClaimsByMember: async () => [],
    };
    const out = await duplicateCheck(makeCtx(), broken);
    expect(out.status).toBe('skip');
    expect(out.reasons[0]).toMatchObject({ code: 'DUPLICATE_CHECK_UNAVAILABLE', severity: 'warn' });
  });
  it('flags a similar perceptual hash within distance and ignores far ones', async () => {
    const store = new InMemoryDuplicateStore();
    store.record(stored({ claimId: 'near', phash: 'ffffffffffffff00' })); // distance 8? compare below
    store.record(stored({ claimId: 'close', phash: '0f0f0f0f0f0f0f0e' }));
    const out = await perceptualDuplicateCheck(makeCtx({ phash: '0f0f0f0f0f0f0f0f' }), store);
    expect(out.status).toBe('fail');
    expect(out.reasons[0]).toMatchObject({ code: 'PERCEPTUAL_DUPLICATE', severity: 'warn' });
    expect(out.reasons[0]?.detail).toContain('close');
    expect((await perceptualDuplicateCheck(makeCtx(), store)).status).toBe('skip'); // no phash
    const far = new InMemoryDuplicateStore();
    far.record(stored({ phash: 'f0f0f0f0f0f0f0f0' }));
    expect((await perceptualDuplicateCheck(makeCtx({ phash: '0f0f0f0f0f0f0f0f' }), far)).status).toBe('pass');
  });
});

describe('splitPurchase', () => {
  const recent = (amountMinor: number, over = {}) => ({
    claimId: 'c' + amountMinor,
    receiptHash: 'r' + amountMinor,
    fingerprint: 'f' + amountMinor,
    memberWallet: 'MemberWallet111',
    amountMinor,
    vendor: 'Chai & Chill Cafe',
    date: '2026-11-26',
    createdAt: '2026-11-27T10:00:00Z',
    ...over,
  });

  it('flags two sub-limit claims that together exceed the auto-pay limit', async () => {
    const store = new InMemoryDuplicateStore();
    store.record(recent(20_000_000));
    const out = await splitPurchaseCheck(makeCtx({ claim: makeClaim({ amountMinor: 20_000_000 }) }), store);
    expect(out.status).toBe('fail');
    expect(out.reasons[0]).toMatchObject({ code: 'SPLIT_PURCHASE', severity: 'warn' });
  });
  it('passes when the sum stays under the limit', async () => {
    const store = new InMemoryDuplicateStore();
    store.record(recent(5_000_000));
    expect((await splitPurchaseCheck(makeCtx(), store)).status).toBe('pass');
  });
  it('ignores other vendors, other days and other members', async () => {
    const store = new InMemoryDuplicateStore();
    store.record(recent(20_000_000, { vendor: 'Someone Else' }));
    store.record(recent(20_000_000, { date: '2026-11-20' }));
    store.record(recent(20_000_000, { memberWallet: 'Other' }));
    expect((await splitPurchaseCheck(makeCtx({ claim: makeClaim({ amountMinor: 20_000_000 }) }), store)).status).toBe('pass');
  });
  it('skips when there is no auto-pay limit', async () => {
    expect((await splitPurchaseCheck(makeCtx({ policy: makePolicy({ autoPayLimitMinor: 0 }) }), new InMemoryDuplicateStore())).status).toBe('skip');
  });
});

describe('sanctions', () => {
  it('skips when no provider is configured (never "pass")', async () => {
    expect((await sanctionsCheck(makeCtx())).status).toBe('skip');
  });
  it('passes a clear vendor', async () => {
    expect((await sanctionsCheck(makeCtx(), new StaticSanctionsProvider(['evil corp']))).status).toBe('pass');
  });
  it('warns (manual review) on a match', async () => {
    const out = await sanctionsCheck(makeCtx({ receipt: makeReceipt({ vendor: 'Evil Corp Trading' }) }), new StaticSanctionsProvider(['evil corp']));
    expect(out.status).toBe('fail');
    expect(out.reasons[0]).toMatchObject({ code: 'SANCTIONS_MATCH', severity: 'warn' });
  });
  it('records a skip with an info reason when the provider throws', async () => {
    const down: SanctionsProvider = { name: 'down', checkVendor: async () => { throw new Error('boom'); } };
    const out = await sanctionsCheck(makeCtx(), down);
    expect(out.status).toBe('skip');
    expect(out.reasons[0]).toMatchObject({ code: 'SANCTIONS_UNAVAILABLE', severity: 'info' });
  });
});

describe('provenance check', () => {
  const photo = { container: 'jpeg' as const, exif: { present: true, make: 'Apple', model: 'iPhone 15' }, c2pa: { present: false, aiGenerated: false, validated: false } };

  it('skips when provenance was not computed (URL sources)', () => {
    expect(provenanceCheck(makeCtx()).status).toBe('skip');
  });
  it('passes a camera photo', () => {
    expect(provenanceCheck(makeCtx({ provenance: photo })).status).toBe('pass');
  });
  it('blocks an AI-generated C2PA manifest and states the signature caveat', () => {
    const out = provenanceCheck(
      makeCtx({ provenance: { ...photo, exif: { present: false }, c2pa: { present: true, aiGenerated: true, validated: false, generator: 'ChatGPT' } } }),
    );
    expect(out.status).toBe('fail');
    expect(out.reasons[0]).toMatchObject({ code: 'AI_GENERATED_IMAGE', severity: 'block' });
    expect(out.reasons[0]?.detail).toContain('signature not validated');
  });
  it('warns on editing software in EXIF', () => {
    const out = provenanceCheck(makeCtx({ provenance: { ...photo, exif: { ...photo.exif, software: 'Adobe Photoshop 25.1' } } }));
    expect(out.reasons[0]).toMatchObject({ code: 'EDITING_SOFTWARE', severity: 'warn' });
  });
  it('warns on Canva in a PDF producer string', () => {
    const out = provenanceCheck(makeCtx({ provenance: { container: 'pdf', exif: { present: true, software: 'Canva' }, c2pa: { present: false, aiGenerated: false, validated: false } } }));
    expect(out.reasons[0]?.code).toBe('EDITING_SOFTWARE');
  });
  it('treats an IPTC AI marker as AI-generated', () => {
    const out = provenanceCheck(makeCtx({ provenance: { ...photo, aiMetadataMarker: 'IPTC DigitalSourceType trainedAlgorithmicMedia' } }));
    expect(out.reasons[0]?.code).toBe('AI_GENERATED_IMAGE');
  });
  it('gives info only when a photo has no camera metadata', () => {
    const out = provenanceCheck(makeCtx({ provenance: { ...photo, exif: { present: false } } }));
    expect(out.status).toBe('pass');
    expect(out.reasons[0]).toMatchObject({ code: 'NO_CAMERA_EXIF', severity: 'info' });
  });
  it('does not complain about missing EXIF on a PDF', () => {
    const out = provenanceCheck(makeCtx({ provenance: { container: 'pdf', exif: { present: false }, c2pa: { present: false, aiGenerated: false, validated: false } } }));
    expect(out.reasons).toEqual([]);
  });
});
