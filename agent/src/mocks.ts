/**
 * Mock providers. EVERYTHING here is simulated and says so: MockExtractor
 * returns extractor "mock" / model "mock" (the pipeline adds a MOCK_EXTRACTOR
 * reason and the summary says "MOCK MODE"), and the in-memory duplicate store is
 * for tests and local demos only.
 */
import { canonicalJson } from './canonical';
import { ExtractionError } from './errors';
import { hammingDistance } from './phash';
import { findFixture, fixtureReceipt, FIXTURE_SPECS } from './mockData';
import type {
  ClaimInput,
  DuplicateStore,
  ExtractContext,
  ExtractionResult,
  Extractor,
  PipelineResult,
  SanctionsMatch,
  SanctionsProvider,
  SanctionsResult,
  SourceInput,
} from './types';

/**
 * Returns the expected extraction of the matching synthetic fixture (matched by
 * file name / URL keywords: cafe, pizza, bar), falling back to the café bill.
 * Never reads the file. Add "injection" to the file name to simulate a document
 * that tried to instruct the AI (the signal the real extractors report).
 */
export class MockExtractor implements Extractor {
  readonly name = 'mock';

  async extract(source: SourceInput, ctx: ExtractContext): Promise<ExtractionResult> {
    const hint = source.kind === 'url' ? source.url : source.filename;
    const spec = findFixture(hint ?? '') ?? FIXTURE_SPECS[0];
    if (!spec) throw new ExtractionError('invalid_output', 'no mock fixtures available');
    const receipt = fixtureReceipt(spec, ctx.now);
    return {
      receipt,
      extractor: 'mock',
      model: 'mock',
      // URL sources hash their "page"; deterministic so tests can assert on it.
      markdown: source.kind === 'url' ? `MOCK PAGE for ${source.url}\n${canonicalJson(receipt)}` : undefined,
      signals: {
        injectionSuspected: /inject/i.test(hint ?? ''),
        notAReceipt: false,
        legibility: 'clear',
        dateUnreadable: false,
      },
    };
  }
}

export interface StoredClaim {
  claimId: string;
  receiptHash: string;
  fingerprint: string;
  phash?: string;
  memberWallet: string;
  amountMinor: number;
  vendor?: string;
  date?: string;
  createdAt: string;
}

/** In-memory DuplicateStore for tests and local demos. */
export class InMemoryDuplicateStore implements DuplicateStore {
  readonly rows: StoredClaim[] = [];

  record(c: Omit<StoredClaim, 'createdAt'> & { createdAt?: string }): void {
    this.rows.push({ ...c, createdAt: c.createdAt ?? new Date().toISOString() });
  }

  /** Register a finished pipeline result as a stored claim (what the web app does after submit). */
  recordResult(claimId: string, result: PipelineResult, claim: ClaimInput): void {
    this.record({
      claimId,
      receiptHash: result.receiptHash,
      fingerprint: result.fingerprint,
      ...(result.phash ? { phash: result.phash } : {}),
      memberWallet: claim.memberWallet,
      amountMinor: claim.amountMinor,
      vendor: result.verdict.extracted.vendor,
      ...(result.verdict.extracted.date ? { date: result.verdict.extracted.date } : {}),
      createdAt: claim.submittedAt,
    });
  }

  async findByReceiptHash(hash: string): Promise<{ claimId: string } | null> {
    const hit = this.rows.find((r) => r.receiptHash === hash);
    return hit ? { claimId: hit.claimId } : null;
  }

  async findByFingerprint(fp: string): Promise<{ claimId: string } | null> {
    const hit = this.rows.find((r) => r.fingerprint === fp);
    return hit ? { claimId: hit.claimId } : null;
  }

  async findSimilarPhash(phash: string, maxDistance: number): Promise<{ claimId: string; distance: number }[]> {
    return this.rows
      .filter((r) => r.phash)
      .map((r) => ({ claimId: r.claimId, distance: hammingDistance(phash, r.phash as string) }))
      .filter((r) => r.distance <= maxDistance)
      .sort((a, b) => a.distance - b.distance);
  }

  async recentClaimsByMember(
    wallet: string,
    sinceIso: string,
  ): Promise<{ amountMinor: number; vendor?: string; date?: string }[]> {
    return this.rows
      .filter((r) => r.memberWallet === wallet && r.createdAt >= sinceIso)
      .map((r) => ({
        amountMinor: r.amountMinor,
        ...(r.vendor ? { vendor: r.vendor } : {}),
        ...(r.date ? { date: r.date } : {}),
      }));
  }
}

/** Sanctions provider over a static list. For tests only: it is NOT a real screening source. */
export class StaticSanctionsProvider implements SanctionsProvider {
  readonly name: string;
  constructor(
    private readonly list: readonly string[],
    private readonly label = 'static-test-list (NOT a real sanctions source)',
  ) {
    this.name = 'static-sanctions';
  }
  async checkVendor(vendor: string): Promise<SanctionsResult> {
    const v = vendor.toLowerCase();
    const matches: SanctionsMatch[] = this.list.filter((n) => v.includes(n.toLowerCase())).map((name) => ({ name, score: 1 }));
    return { status: matches.length ? 'match' : 'clear', matches, source: this.label };
  }
}
