import { ExtractionError, type ExtractionErrorCode } from '../errors';
import type { ExtractContext, Extractor, ExtractionResult, SourceInput } from '../types';

/** Errors after which the next extractor in a chain is worth trying. */
const FALLBACK_CODES: ReadonlySet<ExtractionErrorCode> = new Set<ExtractionErrorCode>([
  'provider_error',
  'invalid_output',
  'truncated',
  'unsupported_source',
]);

export interface Routes {
  photo?: Extractor;
  /** Tried in order (e.g. Firecrawl parse, then Claude document block). */
  pdf?: Extractor[];
  url?: Extractor;
}

/** Sends each source kind to the right extractor and falls back along the PDF chain. */
export class RoutingExtractor implements Extractor {
  readonly name: string;
  constructor(
    private readonly routes: Routes,
    name?: string,
  ) {
    const parts = [
      routes.photo ? `photo=${routes.photo.name}` : null,
      routes.pdf?.length ? `pdf=${routes.pdf.map((e) => e.name).join('>')}` : null,
      routes.url ? `url=${routes.url.name}` : null,
    ].filter(Boolean);
    this.name = name ?? `router(${parts.join(', ')})`;
  }

  async extract(source: SourceInput, ctx: ExtractContext): Promise<ExtractionResult> {
    if (source.kind === 'photo') return this.single(this.routes.photo, 'photo receipts need ANTHROPIC_API_KEY (Claude vision) or GEMINI_API_KEY (Gemini vision)', source, ctx);
    if (source.kind === 'url') return this.single(this.routes.url, 'URL receipts need FIRECRAWL_API_KEY', source, ctx);

    const chain = this.routes.pdf ?? [];
    if (chain.length === 0) {
      throw new ExtractionError('unsupported_source', 'PDF receipts need ANTHROPIC_API_KEY or FIRECRAWL_API_KEY');
    }
    let lastErr: unknown;
    for (const ex of chain) {
      try {
        return await ex.extract(source, ctx);
      } catch (err) {
        lastErr = err;
        if (!(err instanceof ExtractionError) || !FALLBACK_CODES.has(err.code)) throw err;
      }
    }
    throw lastErr;
  }

  private single(ex: Extractor | undefined, missing: string, source: SourceInput, ctx: ExtractContext): Promise<ExtractionResult> {
    if (!ex) return Promise.reject(new ExtractionError('unsupported_source', missing));
    return ex.extract(source, ctx);
  }
}
