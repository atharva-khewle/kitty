/**
 * runPipeline: ingest -> extract -> validate -> fx -> checks -> decide -> hash.
 *
 * The LLM (or Firecrawl) only EXTRACTS fields. Everything after `extract` is
 * deterministic code, and the decision is a pure function of the reasons. The
 * verdict is hashed (SHA-256 of its canonical JSON) and the hash is what gets
 * attested on-chain.
 *
 * Failure policy:
 *  - the document/URL cannot be processed (unreadable, refused, malformed model
 *    output, SSRF-rejected URL, injection scan tripped) -> a FLAGGED verdict
 *    with reason EXTRACTION_FAILED, so a human reviews it;
 *  - infrastructure problems (provider down, bad credentials) -> the error is
 *    rethrown so the caller can retry instead of recording a bogus verdict.
 */
import { canonicalJson } from './canonical';
import {
  amountVsReceiptCheck,
  anomalyCheck,
  arithmeticCheck,
  autoPayLimitCheck,
  blockedKeywordsCheck,
  categoryCapCheck,
  dateWindowCheck,
  duplicateCheck,
  futureDateCheck,
  gstinCheck,
  perceptualDuplicateCheck,
  provenanceCheck,
  roundNumberCheck,
  sanctionsCheck,
  splitPurchaseCheck,
  reason,
  type CheckContext,
  type CheckOutcome,
} from './checks';
import { CONTENT_FAILURE_CODES, ExtractionError, UnsafeUrlError } from './errors';
import { resolveFx } from './fx';
import { hmacFingerprint, hmacSha256Hex, sha256Hex } from './hashing';
import { MAX_UPLOAD_BYTES, prepareImage, sniffMime } from './image';
import { roundTo, toMinor } from './money';
import { dHash } from './phash';
import { decide } from './policy';
import { checkProvenance, type ProvenanceResult } from './provenance';
import { assertSafeUrl } from './ssrf';
import { summarizeVerdict } from './summary';
import { safeText } from './text';
import {
  ClaimInputSchema,
  ClubPolicySchema,
  ExtractedReceiptSchema,
  VerdictSchema,
  type CheckStatus,
  type ClaimHistory,
  type ClaimInput,
  type ClubPolicy,
  type ExtractedReceipt,
  type ExtractionResult,
  type ExtractorKind,
  type PipelineDeps,
  type PipelineResult,
  type PipelineStep,
  type Reason,
  type SourceInput,
  type Verdict,
} from './types';

export interface PipelineInput {
  source: SourceInput;
  claim: ClaimInput;
  policy: ClubPolicy;
  /** extension: club history for the anomaly checks. Omitted = no `history_anomaly` check at all (verdicts unchanged). */
  history?: ClaimHistory;
}

type StepKey = PipelineStep['key'];

/** Order in which check keys appear in verdict.checks (stable for hashing readability). */
const CHECK_ORDER = [
  'extraction',
  'provenance',
  'arithmetic',
  'date_window',
  'future_date',
  'amount_vs_receipt',
  'category_cap',
  'auto_pay_limit',
  'blocked_keywords',
  'gstin',
  'duplicate',
  'perceptual_dup',
  'split_purchase',
  'history_anomaly',
  'round_number',
  'sanctions',
] as const;

const PLACEHOLDER_RECEIPT: ExtractedReceipt = {
  vendor: '',
  date: null,
  currency: 'XXX',
  total: 0,
  tax: 0,
  invoice_no: '',
  line_items: [],
  gstin: null,
};

/**
 * Defence in depth: whatever extractor produced the receipt, text that ends up in the
 * verdict (and therefore in the UI and the hash) is sanitised and length-capped here too.
 * Idempotent on output that already went through normalizeExtraction.
 */
export function sanitizeReceipt(r: ExtractedReceipt): ExtractedReceipt {
  return {
    ...r,
    vendor: safeText(r.vendor, 120),
    invoice_no: safeText(r.invoice_no, 64),
    gstin: r.gstin ? safeText(r.gstin.replace(/s+/g, '').toUpperCase(), 20) || null : null,
    line_items: r.line_items.slice(0, 100).map((li) => ({ ...li, description: safeText(li.description, 100) })),
  };
}

function errMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function guessExtractorKind(source: SourceInput, deps: PipelineDeps): ExtractorKind {
  if (deps.info?.mode === 'mock' || deps.extractor.name === 'mock') return 'mock';
  const gemini = deps.extractor.name.includes('gemini') && !deps.extractor.name.includes('claude');
  if (source.kind === 'photo') return gemini ? 'gemini-vision' : 'claude-vision';
  if (source.kind === 'url') return 'firecrawl-scrape';
  if (deps.extractor.name.startsWith('claude')) return 'claude-pdf';
  return deps.extractor.name.startsWith('gemini') ? 'gemini-pdf' : 'firecrawl-parse';
}

export async function runPipeline(input: PipelineInput, deps: PipelineDeps): Promise<PipelineResult> {
  const claim = ClaimInputSchema.parse(input.claim) as ClaimInput;
  const policy = ClubPolicySchema.parse(input.policy) as ClubPolicy;
  const source = input.source;
  const now = deps.now?.() ?? new Date();
  const submittedAt = new Date(claim.submittedAt);

  const emit = (key: StepKey, status: PipelineStep['status'], detail?: string): void => {
    try {
      deps.onStep?.({ key, status, ...(detail ? { detail } : {}) });
    } catch {
      /* a broken progress listener must never break the pipeline */
    }
  };
  async function run<T>(key: StepKey, fn: () => Promise<[T, string?]> | [T, string?]): Promise<T> {
    emit(key, 'running');
    try {
      const [value, detail] = await fn();
      emit(key, 'done', detail);
      return value;
    } catch (e) {
      emit(key, 'failed', safeText(errMessage(e), 200));
      throw e;
    }
  }

  let receiptHash = '';
  let phash: string | undefined;
  let provenance: ProvenanceResult | undefined;
  let extraction: ExtractionResult | undefined;

  try {
    /* ------------------------------ ingest ------------------------------ */
    const extractSource = await run('ingest', async (): Promise<[SourceInput, string?]> => {
      if (source.kind === 'url') {
        const { url } = await assertSafeUrl(source.url, deps.ssrf).catch((e: unknown) => {
          if (e instanceof UnsafeUrlError) throw new ExtractionError('unsafe_url', e.message, { cause: e });
          throw e;
        });
        return [{ kind: 'url', url: url.toString() }, `URL ${url.host} passed the SSRF guard`];
      }
      if (source.bytes.byteLength === 0) throw new ExtractionError('unsupported_file', 'the uploaded file is empty');
      if (source.bytes.byteLength > MAX_UPLOAD_BYTES) {
        throw new ExtractionError('too_large', `file is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB`);
      }
      receiptHash = sha256Hex(source.bytes); // hash of the ORIGINAL bytes (CONTRACT §2)
      const sniffed = sniffMime(source.bytes);
      if (!sniffed) throw new ExtractionError('unsupported_file', 'not a supported image or PDF');
      // Provenance reads the ORIGINAL bytes (re-encoding strips EXIF / C2PA).
      provenance = await checkProvenance(source.bytes, source.mimeType).catch(() => undefined);
      if (sniffed === 'application/pdf') {
        return [
          { ...source, kind: 'pdf', mimeType: 'application/pdf' },
          `sha256 ${receiptHash.slice(0, 12)}…, PDF ${(source.bytes.byteLength / 1024).toFixed(0)} KB`,
        ];
      }
      const img = await prepareImage(source.bytes);
      phash = await dHash(img.bytes).catch(() => undefined);
      return [
        { kind: 'photo', bytes: img.bytes, mimeType: img.mediaType, filename: source.filename },
        `sha256 ${receiptHash.slice(0, 12)}…, ${img.width}x${img.height} ${img.originalType}${img.transformed ? ' (normalised)' : ''}`,
      ];
    });

    /* ------------------------------ extract ----------------------------- */
    extraction = await run('extract', async (): Promise<[ExtractionResult, string?]> => {
      const res = await deps.extractor.extract(extractSource, { now });
      if (source.kind === 'url') {
        if (!res.markdown) throw new ExtractionError('invalid_output', 'no page content returned for the URL');
        receiptHash = sha256Hex(res.markdown); // CONTRACT §2: URL receipts hash the scraped markdown
      }
      return [res, `${res.extractor} via ${res.model}`];
    });

    /* ------------------------------ validate ---------------------------- */
    const { receipt, preReasons, fingerprint } = await run('validate', (): [
      { receipt: ExtractedReceipt; preReasons: Reason[]; fingerprint: string },
      string?,
    ] => {
      const parsed = ExtractedReceiptSchema.safeParse(extraction!.receipt);
      if (!parsed.success) throw new ExtractionError('invalid_output', 'extracted fields failed validation');
      const r = sanitizeReceipt(parsed.data);
      const reasons: Reason[] = [];
      const sig = extraction!.signals;
      if (extraction!.extractor === 'mock') {
        reasons.push(reason('MOCK_EXTRACTOR', 'info', 'MOCK MODE: receipt fields are simulated demo data, not read from the uploaded file.'));
      }
      if (sig.notAReceipt) reasons.push(reason('NOT_A_RECEIPT', 'block', 'The document does not look like a receipt, invoice or order confirmation.'));
      if (sig.injectionSuspected) {
        reasons.push(
          reason('PROMPT_INJECTION_SUSPECTED', 'warn', 'The document contains text addressed to an AI reviewer (possible prompt injection); it was ignored.'),
        );
      }
      if (sig.legibility === 'poor') reasons.push(reason('LOW_LEGIBILITY', 'warn', 'The document is hard to read; extracted values may be wrong.'));
      else if (sig.legibility === 'partial') reasons.push(reason('LOW_LEGIBILITY', 'info', 'The document is only partly legible.'));
      if (!r.vendor) reasons.push(reason('VENDOR_MISSING', 'warn', 'No vendor name could be read from the receipt.'));
      if (!(r.total > 0)) reasons.push(reason('INVALID_TOTAL', 'block', 'The receipt total is zero or negative.'));
      const fp = hmacFingerprint(deps.fingerprintKey, {
        vendor: r.vendor,
        date: r.date,
        totalMinor: toMinor(r.total, r.currency),
        currency: r.currency,
        invoiceNo: r.invoice_no,
      });
      return [{ receipt: r, preReasons: reasons, fingerprint: fp }, `${r.vendor || 'unknown vendor'}, ${r.currency} ${r.total}`];
    });

    /* -------------------------------- fx -------------------------------- */
    const fx = await run('fx', async (): Promise<[Verdict['fx'], string?]> => {
      const { quote, error } = await resolveFx(deps.fx, receipt.currency, receipt.date);
      const total_usd = quote.rate > 0 ? roundTo(receipt.total * quote.rate, 4) : 0;
      const detail =
        quote.source === 'identity'
          ? 'USD receipt, no conversion'
          : quote.source === 'none'
            ? `no rate: ${safeText(error ?? 'unavailable', 100)}`
            : `${receipt.currency}->USD ${quote.rate} (${quote.source})`;
      return [{ rate: quote.rate, source: quote.source, total_usd }, detail];
    });

    /* ------------------------------ checks ------------------------------ */
    const outcomes = await run('checks', async (): Promise<[CheckOutcome[], string?]> => {
      const ctx: CheckContext = {
        receipt,
        claim,
        policy,
        fx,
        now,
        submittedAt: Number.isNaN(submittedAt.getTime()) ? now : submittedAt,
        receiptHash,
        fingerprint,
        ...(phash ? { phash } : {}),
        ...(provenance ? { provenance } : {}),
        ...(input.history ? { history: input.history } : {}),
      };
      const [duplicate, perceptual, split, sanctions] = await Promise.all([
        duplicateCheck(ctx, deps.store),
        perceptualDuplicateCheck(ctx, deps.store),
        splitPurchaseCheck(ctx, deps.store),
        sanctionsCheck(ctx, deps.sanctions),
      ]);
      const list: CheckOutcome[] = [
        provenanceCheck(ctx),
        arithmeticCheck(ctx),
        dateWindowCheck(ctx),
        futureDateCheck(ctx),
        amountVsReceiptCheck(ctx),
        categoryCapCheck(ctx),
        autoPayLimitCheck(ctx),
        blockedKeywordsCheck(ctx),
        gstinCheck(ctx),
        duplicate,
        perceptual,
        split,
        ...(input.history ? [anomalyCheck(ctx)] : []),
        roundNumberCheck(ctx),
        sanctions,
      ];
      const failed = list.filter((o) => o.status === 'fail').length;
      return [list, `${list.length} checks, ${failed} failed`];
    });

    /* ------------------------------ decide ------------------------------ */
    const reasons: Reason[] = [...preReasons, ...outcomes.flatMap((o) => o.reasons)];
    const checks: Record<string, CheckStatus> = {
      extraction: preReasons.some((r) => r.severity !== 'info') ? 'fail' : 'pass',
    };
    for (const o of outcomes) checks[o.key] = o.status;
    const decision = await run('decide', (): [ReturnType<typeof decide>, string?] => {
      const d = decide(reasons);
      return [d, `${d.decision}, risk ${d.risk_score}`];
    });

    /* ------------------------------- hash ------------------------------- */
    return await run('hash', (): [PipelineResult, string?] => {
      const ordered: Record<string, CheckStatus> = {};
      for (const k of CHECK_ORDER) if (k in checks) ordered[k] = checks[k]!;
      const verdict = VerdictSchema.parse({
        version: 1,
        decision: decision.decision,
        risk_score: decision.risk_score,
        reasons,
        extracted: receipt,
        fx,
        checks: ordered,
        model: extraction!.model,
        extractor: extraction!.extractor,
        receipt_hash: receiptHash,
        fingerprint,
        created_at: now.toISOString(),
        claim: { amount_minor: claim.amountMinor, category_id: claim.categoryId },
        policy_hash: sha256Hex(canonicalJson(policy)),
        ...(phash ? { phash } : {}),
      });
      const verdictHash = sha256Hex(canonicalJson(verdict));
      const result: PipelineResult = {
        verdict,
        verdictHash,
        receiptHash,
        fingerprint,
        ...(phash ? { phash } : {}),
        summary: summarizeVerdict(verdict),
      };
      return [result, `verdict ${verdictHash.slice(0, 12)}…`];
    });
  } catch (e) {
    if (e instanceof ExtractionError && CONTENT_FAILURE_CODES.has(e.code)) {
      return failureResult(e, { source, claim, policy, deps, now, receiptHash, phash, emit });
    }
    throw e;
  }
}

/** A flagged verdict for a document that could not be processed. */
function failureResult(
  e: ExtractionError,
  ctx: {
    source: SourceInput;
    claim: ClaimInput;
    policy: ClubPolicy;
    deps: PipelineDeps;
    now: Date;
    receiptHash: string;
    phash: string | undefined;
    emit: (key: StepKey, status: PipelineStep['status'], detail?: string) => void;
  },
): PipelineResult {
  const { source, claim, policy, deps, now, emit } = ctx;
  const receiptHash = ctx.receiptHash || sha256Hex(source.kind === 'url' ? source.url : 'unreadable');
  const reasons: Reason[] = [
    reason('EXTRACTION_FAILED', 'block', `The receipt could not be processed automatically: ${safeText(e.message, 200)}. A human needs to review it.`),
  ];
  // Unique per file so failed claims never collide on the on-chain ReceiptSeen PDA.
  const fingerprint = hmacSha256Hex(deps.fingerprintKey, `unextracted|${receiptHash}`);
  const d = decide(reasons);
  emit('decide', 'running');
  emit('decide', 'done', `${d.decision}, risk ${d.risk_score}`);
  emit('hash', 'running');
  const checks: Record<string, CheckStatus> = { extraction: 'fail' };
  for (const k of CHECK_ORDER) if (k !== 'extraction') checks[k] = 'skip';
  const verdict = VerdictSchema.parse({
    version: 1,
    decision: d.decision,
    risk_score: d.risk_score,
    reasons,
    extracted: PLACEHOLDER_RECEIPT,
    fx: { rate: 0, source: 'none', total_usd: 0 },
    checks,
    model: 'none',
    extractor: guessExtractorKind(source, deps),
    receipt_hash: receiptHash,
    fingerprint,
    created_at: now.toISOString(),
    claim: { amount_minor: claim.amountMinor, category_id: claim.categoryId },
    policy_hash: sha256Hex(canonicalJson(policy)),
    ...(ctx.phash ? { phash: ctx.phash } : {}),
  });
  const verdictHash = sha256Hex(canonicalJson(verdict));
  emit('hash', 'done', `verdict ${verdictHash.slice(0, 12)}…`);
  return {
    verdict,
    verdictHash,
    receiptHash,
    fingerprint,
    ...(ctx.phash ? { phash: ctx.phash } : {}),
    summary: `Flagged for human review (risk ${d.risk_score}/100): ${reasons[0]!.detail}`.slice(0, 700),
  };
}
