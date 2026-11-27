/**
 * SYNTHETIC receipt fixtures. Every vendor, GSTIN, invoice number and amount
 * below is invented for tests and demos. The same specs drive
 *  - scripts/make-fixtures.ts (renders them to JPEG with sharp), and
 *  - MockExtractor (the "expected extraction" returned in mock mode).
 * GSTINs are structurally valid (correct mod-36 check character) but do not
 * identify any real business.
 */
import { roundTo } from './money';
import type { PhotoFrame } from './testing/photoFrame';
import type { ExtractedReceipt } from './types';

export interface FixtureSpec {
  id: 'cafe-bill' | 'pizza-order' | 'bar-bill' | 'print-shop' | 'cab-ride' | 'venue-invoice' | 'dinner-bill' | 'snack-box';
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
  /** Optional "photo" framing (shift + tilt on the desk) so same-template receipts differ perceptually. Rendering only. */
  photo?: PhotoFrame;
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
    photo: { padLeft: 109, padRight: 126, padTop: 20, padBottom: 136, tilt: -5 },
  },
  // --- demo set: Bengaluru build-station expenses (INR + GST), each a clean receipt unless noted ---
  {
    id: 'print-shop',
    filename: 'print-shop.jpg',
    keywords: ['print', 'xerox', 'photocopy', 'poster'],
    vendor: 'Sri Lakshmi Xerox & Print Hub',
    address: ['27, 1st Cross, Jayanagar 4th Block, Bengaluru 560011', 'Ph: 080 4200 0000 (synthetic)'],
    gstin: '29AAFCS6642K1ZU',
    invoiceNo: 'SL-23871',
    currency: 'INR',
    symbol: 'Rs.',
    daysAgo: 1,
    items: [
      { description: 'A3 Colour Poster', qty: 8, unit: 75, amount: 600 },
      { description: 'Spiral Binding', qty: 2, unit: 40, amount: 80 },
      { description: 'Lamination A4', qty: 10, unit: 12, amount: 120 },
    ],
    taxLines: [
      { label: 'CGST @9%', amount: 72 },
      { label: 'SGST @9%', amount: 72 },
    ],
    total: 944,
    footer: ['Thank you, visit again', 'SYNTHETIC TEST RECEIPT'],
    expectation: 'approve: arithmetic correct (800 + 144 = 944), valid GSTIN, about $10.67',
    photo: { padLeft: 12, padRight: 234, padTop: 16, padBottom: 104, tilt: 5.2 },
  },
  {
    id: 'cab-ride',
    filename: 'cab-ride.jpg',
    keywords: ['cab', 'taxi', 'airport'],
    vendor: 'Lalbagh Cab Services',
    address: ['Plot 5, Domlur, Bengaluru 560071', 'Ph: 080 4300 0000 (synthetic)'],
    gstin: '29AAGFK5120M1Z4',
    invoiceNo: 'LC-TRIP-558204',
    currency: 'INR',
    symbol: 'Rs.',
    daysAgo: 4,
    items: [
      { description: 'Airport drop (BLR)', qty: 1, unit: 1180, amount: 1180 },
      { description: 'Toll + parking', qty: 1, unit: 120, amount: 120 },
    ],
    taxLines: [
      { label: 'CGST @2.5%', amount: 32.5 },
      { label: 'SGST @2.5%', amount: 32.5 },
    ],
    total: 1365,
    footer: ['Safe travels', 'SYNTHETIC TEST RECEIPT'],
    expectation: 'approve: arithmetic correct (1300 + 65 = 1365), valid GSTIN, about $15.42',
    photo: { padLeft: 241, padRight: 74, padTop: 60, padBottom: 33, tilt: -5.5 },
  },
  {
    id: 'venue-invoice',
    filename: 'venue-invoice.jpg',
    keywords: ['venue', 'hall', 'coworking', 'loft'],
    vendor: 'Brew & Build Co-working Loft',
    address: ['3rd Floor, 80 Feet Road, Indiranagar, Bengaluru 560038', 'Ph: 080 4400 0000 (synthetic)'],
    gstin: '29AAHCB7731Q1ZX',
    invoiceNo: 'BB-INV-2026-0192',
    currency: 'INR',
    symbol: 'Rs.',
    daysAgo: 6,
    items: [
      { description: 'Event hall hire (4 hrs)', qty: 1, unit: 8420, amount: 8420 },
      { description: 'Projector + mics', qty: 1, unit: 1480, amount: 1480 },
    ],
    taxLines: [
      { label: 'CGST @9%', amount: 891 },
      { label: 'SGST @9%', amount: 891 },
    ],
    total: 11682,
    footer: ['Payment received with thanks', 'SYNTHETIC TEST RECEIPT'],
    expectation: 'approve: arithmetic correct (9900 + 1782 = 11682), valid GSTIN, about $132; a 120 USDC claim is above the auto-pay limit so it waits for approvers',
    photo: { padLeft: 62, padRight: 39, padTop: 157, padBottom: 164, tilt: -4.6 },
  },
  {
    id: 'dinner-bill',
    filename: 'dinner-bill.jpg',
    keywords: ['dinner', 'restaurant', 'biryani'],
    vendor: 'Spice Route Family Restaurant',
    address: ['44, 5th Block, Koramangala, Bengaluru 560095', 'Ph: 080 4500 0000 (synthetic)'],
    gstin: '29AAJFS2208R1ZK',
    invoiceNo: 'SR-90417',
    currency: 'INR',
    symbol: 'Rs.',
    daysAgo: 3,
    items: [
      { description: 'Veg Biryani', qty: 6, unit: 220, amount: 1320 },
      { description: 'Paneer Butter Masala', qty: 3, unit: 280, amount: 840 },
      { description: 'Butter Naan', qty: 12, unit: 45, amount: 540 },
    ],
    taxLines: [
      { label: 'CGST @2.5%', amount: 67.5 },
      { label: 'SGST @2.5%', amount: 67.5 },
    ],
    total: 2835,
    footer: ['Thank you for dining with us', 'SYNTHETIC TEST RECEIPT'],
    expectation: 'approve when clean (2700 + 135 = 2835); the demo files dinner-bill-synthetic-c2pa-ai.jpg, a copy carrying a synthetic AI marker, which is flagged AI_GENERATED_IMAGE',
    photo: { padLeft: 82, padRight: 178, padTop: 10, padBottom: 12, tilt: -5.4 },
  },
  {
    id: 'snack-box',
    filename: 'snack-box.jpg',
    keywords: ['snack', 'juice', 'samosa'],
    vendor: 'Bangalore Bites Snacks & Juice',
    address: ['19, Church Street, Bengaluru 560001', 'Ph: 080 4600 0000 (synthetic)'],
    gstin: '29AAKCB1883L1Z3',
    invoiceNo: 'BB-55208',
    currency: 'INR',
    symbol: 'Rs.',
    daysAgo: 1,
    items: [
      { description: 'Samosa Plate', qty: 6, unit: 30, amount: 180 },
      { description: 'Mango Lassi', qty: 4, unit: 70, amount: 280 },
      { description: 'Veg Puff', qty: 4, unit: 30, amount: 120 },
    ],
    taxLines: [
      { label: 'CGST @2.5%', amount: 14.5 },
      { label: 'SGST @2.5%', amount: 14.5 },
    ],
    total: 609,
    footer: ['Thank you, visit again', 'SYNTHETIC TEST RECEIPT'],
    expectation: 'approve: arithmetic correct (580 + 29 = 609), valid GSTIN, about $6.88. Kept OUT of the demo reset so it can be filed live',
    photo: { padLeft: 23, padRight: 175, padTop: 188, padBottom: 38, tilt: 1.5 },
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
