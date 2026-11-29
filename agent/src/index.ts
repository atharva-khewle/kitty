/**
 * @kitty/agent public API (docs/CONTRACT.md §6 + §7).
 *
 * Contract exports: SourceInput, ClubPolicy, ClaimInput, PipelineStep, DuplicateStore,
 * PipelineDeps, PipelineResult, runPipeline, createDeps, compilePolicy,
 * canonicalJson, sha256Hex, hexToBytes32, and the Verdict / ExtractedReceipt /
 * CompiledPolicy zod schemas + types.
 * §7 extras: checkProvenance, extractEventStats, answerTreasuryQuestion.
 */
export * from './types';
export { runPipeline, type PipelineInput } from './pipeline';
export { createDeps, INSECURE_DEV_FINGERPRINT_KEY } from './deps';
export { compilePolicy, finalizePolicy, heuristicParse, LlmPolicySchema, LIMITS as POLICY_LIMITS } from './compilePolicy';
export { checkProvenance, scanForC2pa, isC2paNativeAvailable, isManifestValidated, type ProvenanceResult } from './provenance';
export { extractEventStats, type EventStats } from './events';
export {
  answerTreasuryQuestion,
  type TreasuryAnswer,
  type TreasuryClaim,
  type TreasuryData,
} from './treasury';

// hashing
export {
  canonicalJson,
  sha256Hex,
  hexToBytes32,
  hmacSha256Hex,
  hmacFingerprint,
  fingerprintCanonical,
  normalizeAlnum,
  verdictHash,
  type FingerprintFields,
} from './hashing';
export { sha256HexAsync, verdictHashAsync, bytesToHex } from './canonical';

// extraction
export { ClaudeExtractor, DEFAULT_EXTRACT_MODEL, CHEAP_EXTRACT_MODEL, type ClaudeExtractorOptions } from './extract/claude';
export { FirecrawlExtractor, type FirecrawlExtractorOptions } from './extract/firecrawl';
export { RoutingExtractor } from './extract/router';
export { GeminiExtractor, DEFAULT_GEMINI_MODEL, geminiJson } from './extract/gemini';
export { LlmReceiptSchema, normalizeExtraction, normalizeDate, parseLenient } from './extract/schema';

// providers
export { FixedFxProvider, FallbackFxProvider, FIXED_USD_RATES, resolveFx } from './fx';
export { AlexandriaFx, AlexandriaSanctions, extractUsdRate, parseSanctionsMatches } from './alexandria';
export { MockExtractor, InMemoryDuplicateStore, StaticSanctionsProvider } from './mocks';
export { FIXTURE_SPECS, fixtureReceipt, findFixture } from './mockData';

// engine pieces
export { decide, reasonWeight, REASON_WEIGHTS } from './policy';
export { simulatePolicy, SIM_NOTE, SIM_APPROXIMATIONS } from './simulate';
export type { SimPolicy, SimHistoryClaim, SimClaimResult, SimOutcome, SimRoute, SimTotals, SimBucket, SimulationResult } from './simulate';
export { summarizeVerdict } from './summary';
export * as checks from './checks';
export { validateGstin, gstinCheckChar } from './checks/gstin';

// utilities
export { dHash, hammingDistance, PHASH_MAX_DISTANCE } from './phash';
export { prepareImage, sniffMime, MAX_UPLOAD_BYTES } from './image';
export { assertSafeUrl, isPrivateIp, blockedIpReason } from './ssrf';
export { ExtractionError, UnsafeUrlError, CONTENT_FAILURE_CODES } from './errors';
export { safeText } from './text';
export { toMinor, usdToUsdcMinor, usdcMinorToUsd, currencyExponent } from './money';
