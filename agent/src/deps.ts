/**
 * createDeps(env, store): real providers when keys exist, clearly-labelled mocks otherwise.
 *
 *  ANTHROPIC_API_KEY  -> Claude vision for photos (and PDF fallback)
 *  FIRECRAWL_API_KEY  -> Firecrawl scrape/parse for URLs + PDFs, and Alexandria
 *                        FX (non-USD) + vendor sanctions screening on EVERY claim
 *  neither            -> MockExtractor (extractor "mock"), fixed FX table, no sanctions
 *
 * Optional env: FINGERPRINT_KEY (required when any real key is set),
 * KITTY_EXTRACT_MODEL (default claude-sonnet-5-5), KITTY_EXTRACT_EFFORT (low|medium|high, default low),
 * KITTY_PDF_EXTRACTOR (claude|firecrawl, default firecrawl), KITTY_FIRECRAWL_PI_CHECK=1,
 * KITTY_SANCTIONS=off.
 */
import { Firecrawl } from 'firecrawl';
import { AlexandriaFx, AlexandriaSanctions, type AlexandriaClient } from './alexandria';
import { ClaudeExtractor, DEFAULT_EXTRACT_MODEL, type Effort } from './extract/claude';
import { FirecrawlExtractor, type FirecrawlLike } from './extract/firecrawl';
import { DEFAULT_GEMINI_MODEL, GeminiExtractor } from './extract/gemini';
import { RoutingExtractor } from './extract/router';
import { FallbackFxProvider, FixedFxProvider } from './fx';
import { MockExtractor } from './mocks';
import type { DepsInfo, DuplicateStore, Extractor, FxProvider, PipelineDeps, SanctionsProvider } from './types';

/** Only ever used in mock mode. Anyone can recompute fingerprints made with it. */
export const INSECURE_DEV_FINGERPRINT_KEY = 'kitty-INSECURE-dev-fingerprint-key-do-not-use-in-production';

function nonEmpty(v: string | undefined): string | undefined {
  const t = v?.trim();
  return t ? t : undefined;
}

export function createDeps(env: Record<string, string | undefined>, store: DuplicateStore): PipelineDeps {
  const anthropicKey = nonEmpty(env['ANTHROPIC_API_KEY']);
  const firecrawlKey = nonEmpty(env['FIRECRAWL_API_KEY']);
  const geminiKey = nonEmpty(env['GEMINI_API_KEY']);
  const warnings: string[] = [];
  const anyReal = !!(anthropicKey || firecrawlKey || geminiKey);

  let fingerprintKey = nonEmpty(env['FINGERPRINT_KEY']);
  if (!fingerprintKey) {
    if (anyReal) {
      throw new Error('FINGERPRINT_KEY is required when ANTHROPIC_API_KEY / FIRECRAWL_API_KEY are set (it keys the on-chain receipt fingerprint)');
    }
    fingerprintKey = INSECURE_DEV_FINGERPRINT_KEY;
    warnings.push('FINGERPRINT_KEY not set: using an INSECURE built-in dev key (mock mode only).');
  } else if (fingerprintKey.length < 16) {
    warnings.push('FINGERPRINT_KEY is shorter than 16 characters; use a long random secret.');
  }

  const effortRaw = nonEmpty(env['KITTY_EXTRACT_EFFORT']);
  const effort: Effort = effortRaw === 'medium' || effortRaw === 'high' || effortRaw === 'low' ? effortRaw : 'low';
  const model = nonEmpty(env['KITTY_EXTRACT_MODEL']) ?? DEFAULT_EXTRACT_MODEL;

  const firecrawl = firecrawlKey ? new Firecrawl({ apiKey: firecrawlKey }) : undefined;

  let extractor: Extractor;
  let extractorInfo: string;
  if (!anyReal) {
    extractor = new MockExtractor();
    extractorInfo = 'mock (no ANTHROPIC_API_KEY / FIRECRAWL_API_KEY: receipt reading is SIMULATED)';
    warnings.push('MOCK MODE: no API keys found. Extraction returns canned fixture data and says so in every verdict.');
  } else {
    // Claude is preferred for vision when both keys are set; Gemini covers photos/PDFs when only GEMINI_API_KEY is.
    const claude = anthropicKey
      ? new ClaudeExtractor({ apiKey: anthropicKey, model, effort })
      : geminiKey
        ? new GeminiExtractor({ apiKey: geminiKey, model: nonEmpty(env['GEMINI_MODEL']) ?? DEFAULT_GEMINI_MODEL })
        : undefined;
    const fc = firecrawl
      ? new FirecrawlExtractor({
          client: firecrawl as unknown as FirecrawlLike,
          checkPromptInjection: env['KITTY_FIRECRAWL_PI_CHECK'] === '1',
        })
      : undefined;
    const claudeFirst = nonEmpty(env['KITTY_PDF_EXTRACTOR']) === 'claude';
    const pdf = (claudeFirst ? [claude, fc] : [fc, claude]).filter((e): e is ClaudeExtractor | GeminiExtractor | FirecrawlExtractor => !!e);
    extractor = new RoutingExtractor({ ...(claude ? { photo: claude } : {}), pdf, ...(fc ? { url: fc } : {}) });
    extractorInfo = extractor.name;
    if (!claude) warnings.push('ANTHROPIC_API_KEY / GEMINI_API_KEY not set: photo receipts are unsupported (Firecrawl documents no image OCR).');
    if (!fc) warnings.push('FIRECRAWL_API_KEY not set: URL receipts are unsupported; FX uses the static fallback table; no sanctions screening.');
  }

  let fx: FxProvider = new FixedFxProvider();
  let fxInfo = 'fixed-fallback table (approximate, static)';
  let sanctions: SanctionsProvider | undefined;
  let sanctionsInfo: string | null = null;
  if (firecrawl) {
    const client = firecrawl as unknown as AlexandriaClient;
    fx = new FallbackFxProvider(new AlexandriaFx({ client }), new FixedFxProvider());
    fxInfo = 'alexandria (ecb, xe) with fixed-fallback table';
    if (nonEmpty(env['KITTY_SANCTIONS']) !== 'off') {
      sanctions = new AlexandriaSanctions({ client });
      sanctionsInfo = 'alexandria (ofac, opensanctions)';
    }
  }

  const info: DepsInfo = {
    mode: anthropicKey && firecrawlKey ? 'live' : anyReal ? 'partial' : 'mock',
    extractor: extractorInfo,
    fx: fxInfo,
    sanctions: sanctionsInfo,
    warnings,
  };

  return { extractor, fx, ...(sanctions ? { sanctions } : {}), store, fingerprintKey, info };
}
