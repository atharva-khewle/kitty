/**
 * Generates the SYNTHETIC receipt fixtures with sharp (SVG -> JPEG).
 *   npm run fixtures            # dates are "today minus N days"
 *   npm run fixtures -- 2026-11-28   # pretend today is this date
 *   npm run fixtures -- --only=print-shop,cab-ride   # render just these specs (leaves every other file untouched)
 * Writes fixtures/*.jpg, fixtures/expected/*.json (the expected extraction, used
 * as the mock-mode answer) and fixtures/manifest.json. Everything is invented.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { sha256Hex } from '../src/hashing';
import { fixtureReceipt, isoDateDaysAgo, FIXTURE_SPECS, type FixtureSpec } from '../src/mockData';
import { frameReceipt } from '../src/testing/photoFrame';
import { injectSyntheticC2pa } from '../src/testing/syntheticC2pa';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const args = process.argv.slice(2);
const dateArg = args.find((a) => !a.startsWith('--'));
const only = args.find((a) => a.startsWith('--only='))?.slice('--only='.length).split(',').filter(Boolean);
const selected = (id: string): boolean => !only || only.includes(id);
const today = dateArg ? new Date(`${dateArg}T12:00:00Z`) : new Date();
if (Number.isNaN(today.getTime())) throw new Error('pass today as YYYY-MM-DD');

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const money = (n: number): string => n.toFixed(2);

/** Print dates the way each locale does: dd/mm/yyyy for INR, mm/dd/yyyy for USD (exercises date parsing). */
function printedDate(iso: string, currency: string): string {
  const [y, m, d] = iso.split('-') as [string, string, string];
  return currency === 'INR' ? `${d}/${m}/${y}` : `${m}/${d}/${y}`;
}

function renderSvg(spec: FixtureSpec): string {
  const W = 640;
  const left = 40;
  const right = W - 40;
  const font = `font-family="Courier New, Courier, monospace"`;
  const rows: string[] = [];
  let y = 70;
  const text = (s: string, x: number, size = 20, opts: { anchor?: 'start' | 'middle' | 'end'; bold?: boolean } = {}): void => {
    rows.push(
      `<text x="${x}" y="${y}" ${font} font-size="${size}" font-weight="${opts.bold ? 700 : 400}" text-anchor="${opts.anchor ?? 'start'}" fill="#111">${esc(s)}</text>`,
    );
  };
  const rule = (dash = true): void => {
    rows.push(`<line x1="${left}" y1="${y - 8}" x2="${right}" y2="${y - 8}" stroke="#222" stroke-width="1.5" ${dash ? 'stroke-dasharray="6 5"' : ''}/>`);
  };

  text(spec.vendor, W / 2, 30, { anchor: 'middle', bold: true });
  y += 34;
  for (const line of spec.address) {
    text(line, W / 2, 17, { anchor: 'middle' });
    y += 24;
  }
  if (spec.gstin) {
    text(`GSTIN: ${spec.gstin}`, W / 2, 19, { anchor: 'middle', bold: true });
    y += 28;
  }
  y += 6;
  rule();
  y += 22;
  const iso = isoDateDaysAgo(today, spec.daysAgo);
  text(`Bill No: ${spec.invoiceNo}`, left, 19);
  y += 26;
  text(`Date: ${printedDate(iso, spec.currency)}   19:42`, left, 19);
  y += 30;
  rule();
  y += 22;
  text('Item', left, 19, { bold: true });
  text('Qty', 410, 19, { anchor: 'end', bold: true });
  text(`Amount (${spec.symbol})`, right, 19, { anchor: 'end', bold: true });
  y += 28;
  for (const it of spec.items) {
    text(it.description.slice(0, 24), left, 19);
    text(String(it.qty), 410, 19, { anchor: 'end' });
    text(money(it.amount), right, 19, { anchor: 'end' });
    y += 28;
  }
  rule();
  y += 22;
  const subtotal = spec.items.reduce((s, i) => s + i.amount, 0);
  text('Sub Total', left, 19);
  text(money(subtotal), right, 19, { anchor: 'end' });
  y += 28;
  for (const t of spec.taxLines) {
    text(t.label, left, 19);
    text(money(t.amount), right, 19, { anchor: 'end' });
    y += 28;
  }
  rule(false);
  y += 26;
  text('TOTAL', left, 26, { bold: true });
  text(`${spec.symbol} ${money(spec.total)}`, right, 26, { anchor: 'end', bold: true });
  y += 40;
  rule();
  y += 20;
  for (const f of spec.footer) {
    text(f, W / 2, 16, { anchor: 'middle' });
    y += 24;
  }
  const H = y + 30;
  // Paper on a grey desk, slightly off-white, thin shadow.
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W + 80}" height="${H + 60}" viewBox="-40 -30 ${W + 80} ${H + 60}">
<rect x="-40" y="-30" width="${W + 80}" height="${H + 60}" fill="#c9c6bf"/>
<rect x="6" y="6" width="${W}" height="${H}" fill="#00000030"/>
<rect x="0" y="0" width="${W}" height="${H}" fill="#fbfaf6"/>
${rows.join('\n')}
</svg>`;
}

/** SVG -> JPEG, then (for specs that define one) the desk framing. */
async function renderJpeg(spec: FixtureSpec): Promise<Buffer> {
  const jpg = await sharp(Buffer.from(renderSvg(spec))).jpeg({ quality: 90 }).toBuffer();
  return spec.photo ? frameReceipt(jpg, spec.photo) : jpg;
}

mkdirSync(join(root, 'expected'), { recursive: true });
const manifestPath = join(root, 'manifest.json');
// Keep entries owned by other scripts (e.g. the signed C2PA fixture from make-c2pa-fixture.ts).
const previous = existsSync(manifestPath) ? (JSON.parse(readFileSync(manifestPath, 'utf8')) as { files?: Record<string, unknown> }) : {};
const manifest: Record<string, unknown> = { generatedFor: today.toISOString().slice(0, 10), synthetic: true, files: { ...(previous.files ?? {}) } as Record<string, unknown> };

for (const spec of FIXTURE_SPECS.filter((s) => selected(s.id))) {
  const jpg = await renderJpeg(spec);
  writeFileSync(join(root, spec.filename), jpg);
  writeFileSync(join(root, 'expected', `${spec.id}.json`), JSON.stringify({ synthetic: true, expectation: spec.expectation, extracted: fixtureReceipt(spec, today) }, null, 2) + '\n');
  (manifest['files'] as Record<string, unknown>)[spec.filename] = { sha256: sha256Hex(jpg), bytes: jpg.length, expectation: spec.expectation };
  console.log(`wrote fixtures/${spec.filename} (${jpg.length} bytes)`);
}

// Copies of a receipt carrying a SYNTHETIC C2PA-like AI marker (unsigned, not a real manifest).
for (const id of ['cafe-bill', 'dinner-bill'] as const) {
  if (!selected(id)) continue;
  const spec = FIXTURE_SPECS.find((s) => s.id === id)!;
  const jpg = await renderJpeg(spec);
  const flagged = injectSyntheticC2pa(jpg, { generator: 'SYNTHETIC-TEST ChatGPT-style image generator', aiGenerated: true });
  const name = `${id}-synthetic-c2pa-ai.jpg`;
  writeFileSync(join(root, name), flagged);
  (manifest['files'] as Record<string, unknown>)[name] = {
    sha256: sha256Hex(flagged),
    bytes: flagged.length,
    expectation: 'flag: AI_GENERATED_IMAGE (synthetic unsigned C2PA-like marker; manifest detected, signature not validated)',
  };
  console.log(`wrote fixtures/${name}`);
}

writeFileSync(join(root, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log('wrote fixtures/manifest.json');
