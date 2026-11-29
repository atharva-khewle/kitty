/**
 * Shared schemas and types for @kitty/agent. Verdict / ExtractedReceipt match
 * docs/CONTRACT.md §3; interfaces match §6. Anything beyond the contract is
 * marked "extension".
 */
import { z } from 'zod';
import type { SafeUrlOptions } from './ssrf';

/* ------------------------------------------------------------------ */
/* Source + claim + policy inputs (CONTRACT §6)                        */
/* ------------------------------------------------------------------ */

export type SourceInput =
  | { kind: 'photo' | 'pdf'; bytes: Uint8Array; mimeType: string; filename: string; publicUrl?: string }
  | { kind: 'url'; url: string };

export interface ClubPolicy {
  clubName: string;
  categories: {
    id: number;
    name: string;
    /** Budget cap, USDC base units (6 dp). */
    capMinor: number;
    /** Already spent in the current period, USDC base units. */
    spentMinor: number;
    rules?: string;
    /** extension: per-claim maximum in USDC base units (e.g. "food max $5"). */
    maxPerClaimMinor?: number;
  }[];
  /** USDC base units (6 dp). */
  autoPayLimitMinor: number;
  /** Receipts older than this many days (vs submission date) are flagged. */
  dateWindowDays: number;
  /** e.g. ["alcohol","beer","wine"]. The word "alcohol" expands to a built-in vocabulary. */
  blockedKeywords?: string[];
  /** e.g. "INR" (enables GSTIN expectations). */
  homeCurrency?: string;
}

export interface ClaimInput {
  /** Requested payout in USDC base units (6 dp). */
  amountMinor: number;
  categoryId: number;
  note?: string;
  memberWallet: string;
  /** ISO timestamp of submission. */
  submittedAt: string;
}

/** Runtime validation of the pipeline inputs (extension; useful at API edges). */
export const ClaimInputSchema = z.object({
  amountMinor: z.number().int().positive(),
  categoryId: z.number().int().min(0).max(255),
  note: z.string().max(1000).optional(),
  memberWallet: z.string().min(1).max(100),
  submittedAt: z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'submittedAt must be an ISO timestamp'),
});

export const ClubPolicySchema = z.object({
  clubName: z.string(),
  categories: z.array(
    z.object({
      id: z.number().int().min(0).max(255),
      name: z.string(),
      capMinor: z.number().int().nonnegative(),
      spentMinor: z.number().int().nonnegative(),
      rules: z.string().optional(),
      maxPerClaimMinor: z.number().int().nonnegative().optional(),
    }),
  ),
  autoPayLimitMinor: z.number().int().nonnegative(),
  dateWindowDays: z.number().int().min(1).max(3650),
  blockedKeywords: z.array(z.string()).optional(),
  homeCurrency: z.string().optional(),
});

export interface PipelineStep {
  key: 'ingest' | 'extract' | 'validate' | 'fx' | 'checks' | 'decide' | 'hash';
  status: 'running' | 'done' | 'failed';
  detail?: string;
}

/* ------------------------------------------------------------------ */
/* Extracted receipt (CONTRACT §3 `extracted`)                         */
/* ------------------------------------------------------------------ */

export const LineItemSchema = z.object({
  description: z.string(),
  qty: z.number(),
  /** Line total as printed (qty x unit price), MAJOR units; negative for discounts. */
  amount: z.number(),
});

export const ExtractedReceiptSchema = z.object({
  vendor: z.string(),
  /** YYYY-MM-DD, or null when the receipt shows no readable date (contract extension: nullable). */
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  /** ISO 4217 code, e.g. INR. "XXX" only appears on extraction-failure verdicts. */
  currency: z.string().regex(/^[A-Z]{3}$/),
  /** Printed grand total, MAJOR units (e.g. 441.00 rupees). */
  total: z.number(),
  /** Printed total tax (GST/VAT/sales tax), MAJOR units; 0 when none. */
  tax: z.number(),
  invoice_no: z.string(),
  line_items: z.array(LineItemSchema),
  gstin: z.string().nullable(),
});
export type ExtractedReceipt = z.infer<typeof ExtractedReceiptSchema>;
export type LineItem = z.infer<typeof LineItemSchema>;

/* ------------------------------------------------------------------ */
/* Extractors                                                          */
/* ------------------------------------------------------------------ */

export const EXTRACTOR_KINDS = ['claude-vision', 'claude-pdf', 'gemini-vision', 'gemini-pdf', 'firecrawl-scrape', 'firecrawl-parse', 'mock'] as const;
export const ExtractorKindSchema = z.enum(EXTRACTOR_KINDS);
export type ExtractorKind = z.infer<typeof ExtractorKindSchema>;

/** Self-reported signals from the extractor. They can only ADD flags, never remove them. */
export interface ExtractionSignals {
  /** The model/provider saw text addressed to an AI inside the document. */
  injectionSuspected: boolean;
  /** The document does not look like a receipt / invoice / order confirmation. */
  notAReceipt: boolean;
  legibility: 'clear' | 'partial' | 'poor';
  /** A date was visible but could not be turned into a valid YYYY-MM-DD. */
  dateUnreadable: boolean;
}

export interface ExtractionResult {
  receipt: ExtractedReceipt;
  extractor: ExtractorKind;
  /** Model or provider id, e.g. "claude-sonnet-5-5", "firecrawl", "mock". */
  model: string;
  /** Raw page / document markdown (URL and Firecrawl sources). receipt_hash of URL sources = sha256(markdown). */
  markdown?: string;
  signals: ExtractionSignals;
}

export interface ExtractContext {
  now: Date;
  signal?: AbortSignal;
}

export interface Extractor {
  readonly name: string;
  extract(source: SourceInput, ctx: ExtractContext): Promise<ExtractionResult>;
}

/* ------------------------------------------------------------------ */
/* FX + sanctions provider interfaces                                  */
/* ------------------------------------------------------------------ */

export const FX_SOURCES = ['ecb', 'xe', 'fixed-fallback', 'identity', 'none'] as const;
export const FxSourceSchema = z.enum(FX_SOURCES);
export type FxSource = z.infer<typeof FxSourceSchema>;

export interface FxQuote {
  /** USD per 1 unit of the receipt currency. */
  rate: number;
  source: FxSource;
  /** Date the rate applies to, when known. */
  asOf?: string;
}

export interface FxProvider {
  readonly name: string;
  /** Returns the USD value of one unit of `currency`, or throws. `date` is the receipt date (YYYY-MM-DD) if known. */
  getUsdRate(currency: string, date: string | null): Promise<FxQuote>;
}

export interface SanctionsMatch {
  name: string;
  /** 0..1 when the provider reports a score. */
  score?: number;
  list?: string;
}

export interface SanctionsResult {
  status: 'clear' | 'match';
  matches: SanctionsMatch[];
  /** Human-readable source, e.g. "alexandria:sanctionssearch-ofac-treas-gov". */
  source: string;
}

export interface SanctionsProvider {
  readonly name: string;
  /** Throws when the provider is unavailable (the pipeline records a skip, never a pass). */
  checkVendor(vendor: string): Promise<SanctionsResult>;
}

/* ------------------------------------------------------------------ */
/* Duplicate store (injected by the web app)                           */
/* ------------------------------------------------------------------ */

export interface DuplicateStore {
  findByReceiptHash(hash: string): Promise<{ claimId: string } | null>;
  findByFingerprint(fp: string): Promise<{ claimId: string } | null>;
  findSimilarPhash(phash: string, maxDistance: number): Promise<{ claimId: string; distance: number }[]>;
  recentClaimsByMember(
    wallet: string,
    sinceIso: string,
  ): Promise<{ amountMinor: number; vendor?: string; date?: string }[]>;
}

/**
 * extension: club history for the anomaly checks (AMOUNT_OUTLIER, NEW_VENDOR_HIGH_AMOUNT, CLAIM_BURST), passed by the
 * caller (the web app builds it from the club's stored claims). Everything is optional; without enough history the
 * signals stay silent.
 */
export interface ClaimHistory {
  /** The club's PAID claims. `amountUsd` = payout in USD (USDC); `vendor` as extracted (the check normalises it). */
  paid: { categoryId: number; amountUsd: number; vendor?: string; paidAt?: string }[];
  /** Vendors of ANY earlier claim in the club (paid or not); the vendors of `paid` are always included. */
  knownVendors?: string[];
  /** Claims this member already filed in this club in the 24 h before this one (this claim not counted). */
  memberClaimsLast24h?: number;
}

/* ------------------------------------------------------------------ */
/* Reasons + Verdict (CONTRACT §3)                                     */
/* ------------------------------------------------------------------ */

export const SEVERITIES = ['info', 'warn', 'block'] as const;
export type Severity = (typeof SEVERITIES)[number];

export const REASON_CODES = [
  'ARITHMETIC_MISMATCH',
  'NO_LINE_ITEMS',
  'DATE_MISSING',
  'DATE_TOO_OLD',
  'DATE_IN_FUTURE',
  'AMOUNT_EXCEEDS_RECEIPT',
  'FX_UNAVAILABLE',
  'FX_FALLBACK_RATE',
  'UNKNOWN_CATEGORY',
  'CATEGORY_CAP_EXCEEDED',
  'PER_CLAIM_LIMIT_EXCEEDED',
  'ABOVE_AUTO_PAY_LIMIT',
  'BLOCKED_KEYWORD',
  'GSTIN_INVALID_FORMAT',
  'GSTIN_CHECKSUM_FAIL',
  'GSTIN_MISSING',
  'DUPLICATE_RECEIPT_HASH',
  'DUPLICATE_FINGERPRINT',
  'PERCEPTUAL_DUPLICATE',
  'DUPLICATE_CHECK_UNAVAILABLE',
  'SPLIT_PURCHASE',
  'ROUND_TOTAL',
  'SANCTIONS_MATCH',
  'SANCTIONS_UNAVAILABLE',
  'VENDOR_MISSING',
  'INVALID_TOTAL',
  'NOT_A_RECEIPT',
  'LOW_LEGIBILITY',
  'PROMPT_INJECTION_SUSPECTED',
  'EXTRACTION_FAILED',
  'MOCK_EXTRACTOR',
  'AI_GENERATED_IMAGE',
  'EDITING_SOFTWARE',
  'NO_CAMERA_EXIF',
  'AMOUNT_OUTLIER',
  'NEW_VENDOR_HIGH_AMOUNT',
  'CLAIM_BURST',
] as const;
export type ReasonCode = (typeof REASON_CODES)[number];

export const ReasonSchema = z.object({
  /** Open string so verdicts written by newer agents still validate; use REASON_CODES for known ones. */
  code: z.string(),
  severity: z.enum(SEVERITIES),
  detail: z.string(),
});
export type Reason = z.infer<typeof ReasonSchema>;

export const CheckStatusSchema = z.enum(['pass', 'fail', 'skip']);
export type CheckStatus = z.infer<typeof CheckStatusSchema>;

const hex64 = z.string().regex(/^[0-9a-f]{64}$/);

export const VerdictSchema = z.object({
  version: z.literal(1),
  decision: z.enum(['approve', 'flag']),
  risk_score: z.number().int().min(0).max(100),
  reasons: z.array(ReasonSchema),
  extracted: ExtractedReceiptSchema,
  fx: z.object({
    /** USD per 1 unit of receipt currency (0 when unknown). */
    rate: z.number(),
    source: FxSourceSchema,
    total_usd: z.number(),
  }),
  /** Keys: arithmetic, date_window, future_date, amount_vs_receipt, category_cap, auto_pay_limit, blocked_keywords, gstin, duplicate, perceptual_dup, split_purchase, round_number, sanctions (extension keys beyond the contract's seven). */
  checks: z.record(z.string(), CheckStatusSchema),
  model: z.string(),
  extractor: ExtractorKindSchema,
  receipt_hash: hex64,
  fingerprint: hex64,
  created_at: z.string(),
  /** extension: what was requested, so the hashed verdict is self-describing. */
  claim: z.object({ amount_minor: z.number().int(), category_id: z.number().int() }),
  /** extension: sha256(canonicalJson(policy snapshot)) the checks ran against. */
  policy_hash: hex64,
  /** extension: 64-bit dHash (hex) of the prepared image; absent for PDFs / URLs. */
  phash: z
    .string()
    .regex(/^[0-9a-f]{16}$/)
    .optional(),
});
export type Verdict = z.infer<typeof VerdictSchema>;

/* ------------------------------------------------------------------ */
/* Pipeline deps + result (CONTRACT §6)                                */
/* ------------------------------------------------------------------ */

export interface DepsInfo {
  /** "mock" = no API keys, extraction is simulated. "partial" = some real providers. */
  mode: 'live' | 'partial' | 'mock';
  extractor: string;
  fx: string;
  sanctions: string | null;
  warnings: string[];
}

export interface PipelineDeps {
  extractor: Extractor;
  fx: FxProvider;
  sanctions?: SanctionsProvider;
  store: DuplicateStore;
  fingerprintKey: string;
  now?: () => Date;
  onStep?: (s: PipelineStep) => void;
  /** extension: describes which providers are real vs mocked (set by createDeps). */
  info?: DepsInfo;
  /** extension: SSRF guard options for URL sources (DNS resolver override in tests). */
  ssrf?: SafeUrlOptions;
}

export interface PipelineResult {
  verdict: Verdict;
  verdictHash: string;
  receiptHash: string;
  fingerprint: string;
  phash?: string;
  summary: string;
}

/* ------------------------------------------------------------------ */
/* Compiled policy (plain English -> rules)                            */
/* ------------------------------------------------------------------ */

export const CompiledCategorySchema = z.object({
  name: z.string(),
  /** Budget cap, USDC base units. */
  capMinor: z.number().int().nonnegative(),
  /** 0 = never resets. */
  periodSecs: z.number().int().nonnegative(),
  /** extension: per-claim maximum, USDC base units. Enforced off-chain by the agent. */
  maxPerClaimMinor: z.number().int().nonnegative().optional(),
  rules: z.string().optional(),
});

export const CompiledPolicySchema = z.object({
  autoPayLimitMinor: z.number().int().nonnegative(),
  /** Approvals required on-chain (1..5). */
  threshold: z.number().int().min(1).max(5),
  categories: z.array(CompiledCategorySchema),
  blockedKeywords: z.array(z.string()),
  dateWindowDays: z.number().int().min(1).max(365),
  /** Deterministic rendering of the VALIDATED rules (what will actually be enforced). */
  explanation: z.string(),
  /** extension: things the compiler defaulted, clamped or could not express. Show these to the admin. */
  warnings: z.array(z.string()),
  /** extension */
  source: z.enum(['claude', 'gemini', 'mock-heuristic']),
  /** extension */
  model: z.string(),
});
export type CompiledPolicy = z.infer<typeof CompiledPolicySchema>;
export type CompiledCategory = z.infer<typeof CompiledCategorySchema>;
