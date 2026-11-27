/**
 * Smoke test for the REAL pipeline. Loads ../.env.local (repo root) when present; with no keys it
 * runs in clearly-labelled MOCK mode instead of failing. Never prints secret values.
 *
 *   npm run smoke                                   # fixtures/cafe-bill.jpg
 *   npm run smoke -- fixtures/pizza-order.jpg
 *   npm run smoke -- path/to/receipt.pdf --amount 12.50 --category 2
 *   npm run smoke -- https://example.com/order/123
 *   npm run smoke -- compile "food max $5 per attendee, no alcohol, venue needs 2 approvals, auto-pay under $25"
 *   npm run smoke -- ask "what is our biggest claim?"
 *   npm run smoke -- event https://lu.ma/your-event
 *
 * Flags: --amount <usd> (requested USDC), --category <id>, --policy <text> (not used for rules, only labels)
 */
import { config } from 'dotenv';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  answerTreasuryQuestion,
  compilePolicy,
  createDeps,
  extractEventStats,
  InMemoryDuplicateStore,
  runPipeline,
  usdToUsdcMinor,
  type ClaimInput,
  type ClubPolicy,
  type SourceInput,
  type TreasuryData,
} from '../src/index';

const here = dirname(fileURLToPath(import.meta.url));
const agentRoot = join(here, '..');
config({ path: join(agentRoot, '..', '.env.local'), quiet: true });
config({ path: join(agentRoot, '.env.local'), quiet: true });

const env: Record<string, string | undefined> = { ...process.env };
const present = (k: string): string => (env[k]?.trim() ? 'set' : 'missing');

console.log('--- environment (values are never printed) ---');
for (const k of ['ANTHROPIC_API_KEY', 'FIRECRAWL_API_KEY', 'FINGERPRINT_KEY', 'KITTY_EXTRACT_MODEL']) console.log(`${k}: ${present(k)}`);

const anyKey = !!(env['ANTHROPIC_API_KEY']?.trim() || env['FIRECRAWL_API_KEY']?.trim());
if (anyKey && !env['FINGERPRINT_KEY']?.trim()) {
  env['FINGERPRINT_KEY'] = randomBytes(32).toString('hex');
  console.log('FINGERPRINT_KEY: using an EPHEMERAL random key for this smoke run (set a real one in .env.local)');
}

const args = process.argv.slice(2);
function flag(name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
}

async function main(): Promise<void> {
  const mode = args[0];

  if (mode === 'compile') {
    const text = args.slice(1).join(' ') || 'food max $5 per attendee, no alcohol, venue needs 2 approvals, auto-pay under $25';
    const out = await compilePolicy(text, env);
    console.log(`\nsource: ${out.source} (${out.model})`);
    console.log(JSON.stringify(out, null, 2));
    return;
  }

  if (mode === 'event') {
    const url = args[1];
    if (!url) throw new Error('usage: smoke event <url>');
    console.log(JSON.stringify(await extractEventStats(url, env), null, 2));
    return;
  }

  if (mode === 'ask') {
    const question = args.slice(1).join(' ') || 'What is our biggest claim?';
    const data: TreasuryData = {
      club: { name: 'Demo Club', balanceMinor: 480_000_000, autoPayLimitMinor: 25_000_000, threshold: 2 },
      budgets: [
        { name: 'Food', capMinor: 200_000_000, spentMinor: 40_000_000 },
        { name: 'Venue', capMinor: 500_000_000, spentMinor: 120_000_000 },
      ],
      claims: [
        { id: 'c1', vendor: 'Chai & Chill Cafe', amountMinor: 4_900_000, status: 'paid', category: 'Food', date: new Date().toISOString().slice(0, 10) },
        { id: 'c2', vendor: 'Hall Rentals', amountMinor: 120_000_000, status: 'paid', category: 'Venue', date: '2026-11-10' },
        { id: 'c3', vendor: 'Pizza Palace', amountMinor: 43_700_000, status: 'flagged', category: 'Food', date: '2026-11-27' },
      ],
    };
    console.log(JSON.stringify(await answerTreasuryQuestion(question, data, env), null, 2));
    return;
  }

  // --- receipt pipeline ---
  const target = args[0] ?? join(agentRoot, 'fixtures', 'cafe-bill.jpg');
  let source: SourceInput;
  if (/^https?:\/\//i.test(target)) {
    source = { kind: 'url', url: target };
  } else {
    const path = resolve(target);
    const bytes = new Uint8Array(readFileSync(path));
    const ext = extname(path).toLowerCase();
    source =
      ext === '.pdf'
        ? { kind: 'pdf', bytes, mimeType: 'application/pdf', filename: basename(path) }
        : { kind: 'photo', bytes, mimeType: ext === '.png' ? 'image/png' : 'image/jpeg', filename: basename(path) };
  }

  const name = target.toLowerCase();
  const defaultUsd = name.includes('pizza') ? 43.7 : name.includes('bar') ? 18 : 4.9;
  const amountUsd = Number(flag('amount') ?? defaultUsd);
  const categoryId = Number(flag('category') ?? 1);
  const claim: ClaimInput = {
    amountMinor: usdToUsdcMinor(amountUsd),
    categoryId,
    memberWallet: 'SmokeTestMemberWallet1111111111111111111111111',
    submittedAt: new Date().toISOString(),
  };
  const policy: ClubPolicy = {
    clubName: 'Smoke Test Club',
    categories: [
      { id: 1, name: 'Food', capMinor: 200_000_000, spentMinor: 0 },
      { id: 2, name: 'Venue', capMinor: 500_000_000, spentMinor: 0 },
    ],
    autoPayLimitMinor: 25_000_000,
    dateWindowDays: 30,
    blockedKeywords: ['alcohol'],
    homeCurrency: 'INR',
  };

  const deps = createDeps(env, new InMemoryDuplicateStore());
  console.log(`\n--- mode: ${deps.info?.mode === 'mock' ? 'MOCK MODE (no API keys: extraction is simulated)' : deps.info?.mode} ---`);
  console.log(`extractor: ${deps.info?.extractor}`);
  console.log(`fx:        ${deps.info?.fx}`);
  console.log(`sanctions: ${deps.info?.sanctions ?? 'none'}`);
  for (const w of deps.info?.warnings ?? []) console.log(`warning:   ${w}`);

  console.log(`\nclaim: $${amountUsd.toFixed(2)} USDC, category ${categoryId}, source ${source.kind}${source.kind === 'url' ? '' : ` (${source.filename})`}\n`);
  const started = Date.now();
  const result = await runPipeline(
    { source, claim, policy },
    {
      ...deps,
      onStep: (s) => console.log(`  [${s.status.padEnd(7)}] ${s.key}${s.detail ? `  ${s.detail}` : ''}`),
    },
  );

  console.log(`\n--- verdict (${((Date.now() - started) / 1000).toFixed(1)}s) ---`);
  console.log(JSON.stringify(result.verdict, null, 2));
  console.log('\nverdictHash:', result.verdictHash);
  console.log('receiptHash:', result.receiptHash);
  console.log('fingerprint:', result.fingerprint);
  if (result.phash) console.log('phash:      ', result.phash);
  console.log('\nsummary:', result.summary);
}

main().catch((err) => {
  console.error('\nsmoke failed:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
