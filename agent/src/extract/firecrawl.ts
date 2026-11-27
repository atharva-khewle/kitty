/**
 * Firecrawl extraction for URL receipts (order confirmations, invoice links,
 * event pages) and PDFs.
 *
 * - URL:  scrape(url, { formats: [json+schema, markdown] }) after the SSRF guard.
 * - PDF:  parse({data, filename}) (file upload); if that fails and the web app
 *         gave a short-lived signed `publicUrl`, scrape that instead.
 * - Returns the same ExtractedReceipt shape plus the raw markdown: for URL
 *   sources receipt_hash = sha256(markdown) (CONTRACT §2).
 *
 * Firecrawl's own LLM extracts the JSON, so the same defences as the Claude path
 * apply: strict lenient-parse + code-side normalisation, injection self-report
 * can only add flags, and all decisions are made by deterministic checks.
 * Optional: `checkPromptInjection` turns on Firecrawl's page scan (+4 credits).
 */
import { Firecrawl, SdkError } from 'firecrawl';
import { canonicalJson } from '../canonical';
import { ExtractionError, UnsafeUrlError } from '../errors';
import { MAX_UPLOAD_BYTES, sniffMime } from '../image';
import { assertSafeUrl, type SafeUrlOptions } from '../ssrf';
import type { ExtractContext, Extractor, ExtractionResult, ExtractorKind, SourceInput } from '../types';
import { EXTRACTION_RULES, llmReceiptJsonSchema, normalizeExtraction, parseLenient } from './schema';

/** The slice of the Firecrawl SDK we use; lets tests inject a fake. */
export interface FirecrawlLike {
  scrape(url: string, options?: Record<string, unknown>): Promise<FirecrawlDoc>;
  parse(
    file: { data: Uint8Array | Buffer; filename: string; contentType?: string },
    options?: Record<string, unknown>,
  ): Promise<FirecrawlDoc>;
}

export interface FirecrawlDoc {
  markdown?: string;
  json?: unknown;
  metadata?: { statusCode?: number; [k: string]: unknown };
}

export interface FirecrawlExtractorOptions {
  apiKey?: string;
  client?: FirecrawlLike;
  /** Turn on Firecrawl's prompt-injection scan of the page (+4 credits/page). */
  checkPromptInjection?: boolean;
  ssrf?: SafeUrlOptions;
  scrapeTimeoutMs?: number;
  parseTimeoutMs?: number;
}

export function mapFirecrawlError(err: unknown, what: string): ExtractionError {
  if (err instanceof ExtractionError) return err;
  if (err instanceof UnsafeUrlError) return new ExtractionError('unsafe_url', err.message, { cause: err });
  const e = err as { status?: number; code?: string; message?: string } | null;
  const code = e?.code ?? '';
  const status = e?.status;
  const msg = e?.message ?? String(err);
  if (/PROMPT_INJECTION/i.test(code) || /prompt injection/i.test(msg)) {
    return new ExtractionError('prompt_injection_detected', `${what}: Firecrawl flagged the page as a prompt-injection attempt`, {
      cause: err,
    });
  }
  if (err instanceof SdkError || (typeof status === 'number' && status >= 400)) {
    if (status === 401 || status === 402 || status === 403) {
      return new ExtractionError('provider_error', `${what}: Firecrawl credentials/credits rejected (HTTP ${status})`, { cause: err });
    }
    if (status === undefined || status === 429 || status === 408 || status >= 500) {
      return new ExtractionError('provider_error', `${what}: Firecrawl temporarily unavailable${status ? ` (HTTP ${status})` : ''}`, {
        retryable: true,
        cause: err,
      });
    }
    return new ExtractionError('invalid_output', `${what}: Firecrawl could not read the document (HTTP ${status})`, { cause: err });
  }
  return new ExtractionError('provider_error', `${what}: ${msg}`, { retryable: true, cause: err });
}

export class FirecrawlExtractor implements Extractor {
  readonly name = 'firecrawl';
  private readonly client: FirecrawlLike;
  private readonly opts: FirecrawlExtractorOptions;

  constructor(opts: FirecrawlExtractorOptions = {}) {
    this.opts = opts;
    if (opts.client) {
      this.client = opts.client;
    } else {
      if (!opts.apiKey) throw new Error('FirecrawlExtractor: apiKey is required');
      this.client = new Firecrawl({ apiKey: opts.apiKey }) as unknown as FirecrawlLike;
    }
  }

  private jsonFormat() {
    return { type: 'json', schema: llmReceiptJsonSchema(), prompt: EXTRACTION_RULES };
  }

  async extract(source: SourceInput, _ctx: ExtractContext): Promise<ExtractionResult> {
    if (source.kind === 'photo') {
      throw new ExtractionError(
        'unsupported_source',
        'FirecrawlExtractor does not read photos (Firecrawl documents no image OCR); use the Claude extractor',
      );
    }
    if (source.kind === 'url') {
      const { url } = await assertSafeUrl(source.url, this.opts.ssrf).catch((e: unknown) => {
        throw mapFirecrawlError(e, 'url');
      });
      return this.scrapeToResult(url.toString(), 'firecrawl-scrape', 'scrape');
    }

    // PDF
    if (source.bytes.byteLength > MAX_UPLOAD_BYTES) {
      throw new ExtractionError('too_large', `file is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB`);
    }
    if (sniffMime(source.bytes) !== 'application/pdf') {
      throw new ExtractionError('unsupported_file', 'file does not look like a PDF');
    }
    try {
      const doc = await this.client.parse(
        { data: Buffer.from(source.bytes), filename: source.filename || 'receipt.pdf', contentType: 'application/pdf' },
        {
          formats: [this.jsonFormat(), 'markdown'],
          timeout: this.opts.parseTimeoutMs ?? 120_000,
          ...(this.opts.checkPromptInjection ? { checkPromptInjection: true } : {}),
        },
      );
      return this.docToResult(doc, 'firecrawl-parse', 'pdf parse');
    } catch (err) {
      const mapped = mapFirecrawlError(err, 'pdf parse');
      if (source.publicUrl && mapped.code !== 'prompt_injection_detected') {
        // Fall back to scraping the short-lived signed URL.
        return this.scrapeToResult(source.publicUrl, 'firecrawl-scrape', 'pdf scrape');
      }
      throw mapped;
    }
  }

  private async scrapeToResult(url: string, kind: ExtractorKind, what: string): Promise<ExtractionResult> {
    let doc: FirecrawlDoc;
    try {
      doc = await this.client.scrape(url, {
        formats: [this.jsonFormat(), 'markdown'],
        timeout: this.opts.scrapeTimeoutMs ?? 90_000,
        storeInCache: false,
        ...(this.opts.checkPromptInjection ? { checkPromptInjection: true } : {}),
      });
    } catch (err) {
      throw mapFirecrawlError(err, what);
    }
    return this.docToResult(doc, kind, what);
  }

  private docToResult(doc: FirecrawlDoc, kind: ExtractorKind, what: string): ExtractionResult {
    const status = doc.metadata?.statusCode;
    if (typeof status === 'number' && status >= 400) {
      throw new ExtractionError('invalid_output', `${what}: the page returned HTTP ${status}`);
    }
    const raw = parseLenient(doc.json);
    const { receipt, signals } = normalizeExtraction(raw);
    // receipt_hash for URL sources = sha256(markdown); fall back to the canonical JSON if no markdown came back.
    const markdown = doc.markdown && doc.markdown.length > 0 ? doc.markdown : canonicalJson(doc.json);
    return { receipt, signals, extractor: kind, model: 'firecrawl', markdown };
  }
}
