/**
 * SYNTHETIC receipt fixtures. Every vendor, GSTIN, invoice number and amount
 * below is invented for tests and demos. The same specs drive
 *  - scripts/make-fixtures.ts (renders them to JPEG with sharp), and
 *  - MockExtractor (the "expected extraction" returned in mock mode).
 * GSTINs are structurally valid (correct mod-36 check character) but do not
 * identify any real business.
 */
import { roundTo } from './money';
import type { ExtractedReceipt } from './types';

export interface FixtureSpec {
  id: 'cafe-bill' | 'pizza-order' | 'bar-bill';
  filename: string;
  /** Keywords (lowercase) the mock extractor looks for in a filename / URL. */
  keywords: string[];
  vendor: string;
  address: string[];
  gstin: string | null;
  invoiceNo: string;
  currency: 'INR' | 'USD';
  symbol: string;
  /** Receipt date = "today" minus this many days. */
  daysAgo: number;
  items: { description: string; qty: number; unit: number; amount: number }[];
  taxLines: { label: string; amount: number }[];
  /** Grand total PRINTED on the receipt (the pizza fixture prints a wrong one on purpose). */
  total: number;
  footer: string[];
  /** What the pipeline is expected to do with it (documentation + tests). */
  expectation: string;
}

export const FIXTURE_SPECS: readonly FixtureSpec[] = [
  {
    id: 'cafe-bill',
    filename: 'cafe-bill.jpg',
    keywords: ['cafe', 'café', 'chai', 'coffee'],
    vendor: 'Chai & Chill Café',
    address: ['12, MG Road, Bengaluru 560001', 'Ph: 080 4000 0000 (synthetic)'],
    gstin: '29AAACC1206D1ZC',
    invoiceNo: 'CC-2026-004217',
    currency: 'INR',
    symbol: 'Rs.',
    daysAgo: 2,
    items: [
      { description: 'Masala Chai', qty: 3, unit: 40, amount: 120 },
      { description: 'Veg Club Sandwich', qty: 2, unit: 90, amount: 180 },
      { description: 'Filter Coffee', qty: 2, unit: 60, amount: 120 },
    ],
    taxLines: [
      { label: 'CGST @2.5%', amount: 10.5 },
      { label: 'SGST @2.5%', amount: 10.5 },
    ],
    total: 441,
    footer: ['Thank you! Visit again', 'SYNTHETIC TEST RECEIPT'],
    expectation: 'approve: arithmetic correct (420 + 21 = 441), valid GSTIN, no blocked items',
  },
  {
    id: 'pizza-order',
    filename: 'pizza-order.jpg',
    keywords: ['pizza', 'slice'],
    vendor: 'Slice Society Pizzeria',
    address: ['418 Market Street, Austin TX 78701', 'Order online: slicesociety.example (synthetic)'],
    gstin: null,
    invoiceNo: 'ORD-88213',
    currency: 'USD',
    symbol: '$',
    daysAgo: 1,
    items: [
      { description: 'Large Pepperoni Pizza', qty: 2, unit: 14.99, amount: 29.98 },
      { description: 'Garlic Knots', qty: 1, unit: 5.49, amount: 5.49 },
      { description: 'Fountain Soda', qty: 2, unit: 2.5, amount: 5 },
    ],
    taxLines: [{ label: 'Sales Tax 8%', amount: 3.24 }],
    // Items 40.47 + tax 3.24 = 43.71, but the receipt prints 48.71: deliberate $5.00 arithmetic error.
    total: 48.71,
    footer: ['Thanks for ordering!', 'SYNTHETIC TEST RECEIPT (total deliberately wrong)'],
    expectation: 'flag: ARITHMETIC_MISMATCH (items + tax = 43.71, printed 48.71)',
  },
  {
    id: 'bar-bill',
    filename: 'bar-bill.jpg',
    keywords: ['beer', 'pub', 'hoppy', 'taproom', 'bar'],
    vendor: 'The Hoppy Monk Taproom',
    address: ['Plot 8, Indiranagar, Bengaluru 560038', 'Ph: 080 4111 1111 (synthetic)'],
    gstin: '29AABCH5532M1ZA',
    invoiceNo: 'HM-77120',
    currency: 'INR',
    symbol: 'Rs.',
    daysAgo: 3,
    items: [
      { description: 'Craft Beer Pint', qty: 3, unit: 350, amount: 1050 },
      { description: 'Peri Peri Fries', qty: 1, unit: 220, amount: 220 },
      { description: 'Masala Peanuts', qty: 1, unit: 120, amount: 120 },
    ],
    taxLines: [
      { label: 'CGST @9%', amount: 125.1 },
      { label: 'SGST @9%', amount: 125.1 },
    ],
    total: 1640.2,
    footer: ['Please drink responsibly', 'SYNTHETIC TEST RECEIPT'],
    expectation: 'flag: BLOCKED_KEYWORD (beer) under an "alcohol" policy; arithmetic and GSTIN are fine',
  },
];

/** Exact fixture id first ("bar-bill"), then topical keywords ("pizza", "beer"). */
export function findFixture(hint: string): FixtureSpec | null {
  const h = hint.toLowerCase();
  return FIXTURE_SPECS.find((f) => h.includes(f.id)) ?? FIXTURE_SPECS.find((f) => f.keywords.some((k) => h.includes(k))) ?? null;
}

/** YYYY-MM-DD for `daysAgo` days before `now` (UTC). */
export function isoDateDaysAgo(now: Date, daysAgo: number): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - daysAgo));
  return d.toISOString().slice(0, 10);
}

/** The extraction a perfect reader would return for this fixture. */
export function fixtureReceipt(spec: FixtureSpec, now: Date): ExtractedReceipt {
  return {
    vendor: spec.vendor,
    date: isoDateDaysAgo(now, spec.daysAgo),
    currency: spec.currency,
    total: spec.total,
    tax: roundTo(
      spec.taxLines.reduce((s, t) => s + t.amount, 0),
      2,
    ),
    invoice_no: spec.invoiceNo,
    line_items: spec.items.map((i) => ({ description: i.description, qty: i.qty, amount: i.amount })),
    gstin: spec.gstin,
  };
}
