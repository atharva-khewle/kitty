import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CheckContext } from '../src/checks';
import type { ClaimInput, ClubPolicy, ExtractedReceipt } from '../src/types';

export const NOW = new Date('2026-11-28T08:00:00Z');
export const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');

export function fixtureBytes(name: string): Uint8Array {
  return new Uint8Array(readFileSync(join(FIXTURES, name)));
}

export function makePolicy(over: Partial<ClubPolicy> = {}): ClubPolicy {
  return {
    clubName: 'Test Club',
    categories: [
      { id: 1, name: 'Food', capMinor: 200_000_000, spentMinor: 0 },
      { id: 2, name: 'Venue', capMinor: 500_000_000, spentMinor: 0 },
    ],
    autoPayLimitMinor: 25_000_000,
    dateWindowDays: 30,
    blockedKeywords: ['alcohol'],
    homeCurrency: 'INR',
    ...over,
  };
}

export function makeClaim(over: Partial<ClaimInput> = {}): ClaimInput {
  return {
    amountMinor: 4_900_000, // $4.90
    categoryId: 1,
    memberWallet: 'MemberWallet111',
    submittedAt: NOW.toISOString(),
    ...over,
  };
}

/** The synthetic cafe bill: 420 + 21 tax = 441 INR. */
export function makeReceipt(over: Partial<ExtractedReceipt> = {}): ExtractedReceipt {
  return {
    vendor: 'Chai & Chill Café',
    date: '2026-11-26',
    currency: 'INR',
    total: 441,
    tax: 21,
    invoice_no: 'CC-2026-004217',
    line_items: [
      { description: 'Masala Chai', qty: 3, amount: 120 },
      { description: 'Veg Club Sandwich', qty: 2, amount: 180 },
      { description: 'Filter Coffee', qty: 2, amount: 120 },
    ],
    gstin: '29AAACC1206D1ZC',
    ...over,
  };
}

export function makeCtx(over: Partial<CheckContext> = {}): CheckContext {
  return {
    receipt: makeReceipt(),
    claim: makeClaim(),
    policy: makePolicy(),
    fx: { rate: 0.0113, source: 'ecb', total_usd: 4.9833 },
    now: NOW,
    submittedAt: NOW,
    receiptHash: 'a'.repeat(64),
    fingerprint: 'b'.repeat(64),
    ...over,
  };
}
