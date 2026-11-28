/**
 * The ONLY module that imports @kitty/agent. Everything else talks to this wrapper, so the agent package can
 * evolve (or be swapped for a mock) without touching routes.
 */
import {
  answerTreasuryQuestion,
  simulatePolicy,
  compilePolicy,
  createDeps,
  extractEventStats,
  runPipeline,
  type ClaimHistory,
  type ClaimInput,
  type ClubPolicy,
  type CompiledPolicy,
  type DuplicateStore,
  type EventStats,
  type PipelineResult,
  type PipelineStep,
  type SimHistoryClaim,
  type SimPolicy,
  type SimulationResult,
  type SourceInput,
  type TreasuryAnswer,
  type TreasuryData,
} from "@kitty/agent";
import { agentEnv, isProduction } from "./env";

export type { ClaimHistory, SimHistoryClaim, SimPolicy, SimulationResult, ClaimInput, ClubPolicy, CompiledPolicy, EventStats, PipelineResult, PipelineStep, SourceInput, TreasuryAnswer, TreasuryData };

const emptyStore: DuplicateStore = {
  async findByReceiptHash() {
    return null;
  },
  async findByFingerprint() {
    return null;
  },
  async findSimilarPhash() {
    return [];
  },
  async recentClaimsByMember() {
    return [];
  },
};

/** "mock" when no Anthropic/Firecrawl keys are configured: receipt reading is then SIMULATED by the agent package. */
export function agentMode(): "real" | "mock" {
  try {
    return createDeps(agentEnv(), emptyStore).info?.mode === "mock" ? "mock" : "real";
  } catch {
    return "real";
  }
}

type Extractor = ReturnType<typeof createDeps>["extractor"];

/**
 * Mock mode only (dev/e2e): the mock extractor returns the same invoice for the same fixture name, so the keyed
 * fingerprint is identical every time. A `~token` in the file name (e.g. `cafe-bill~a1b2.jpg`) is appended to
 * the invoice number, which gives every run its own fingerprint (and its own on-chain ReceiptSeen account).
 */
function withMockNonce(inner: Extractor): Extractor {
  return {
    name: inner.name,
    async extract(source, ctx) {
      const res = await inner.extract(source, ctx);
      const hint = source.kind === "url" ? source.url : source.filename;
      const nonce = /~([a-z0-9]{2,24})/i.exec(hint ?? "")?.[1];
      return nonce ? { ...res, receipt: { ...res.receipt, invoice_no: `${res.receipt.invoice_no ?? ""}-${nonce}` } } : res;
    },
  };
}

export async function runClaimPipeline(args: {
  source: SourceInput;
  claim: ClaimInput;
  policy: ClubPolicy;
  store: DuplicateStore;
  /** the club's history for the anomaly signals (AMOUNT_OUTLIER, NEW_VENDOR_HIGH_AMOUNT, CLAIM_BURST); see claim-history.ts */
  history?: ClaimHistory;
  onStep?: (s: PipelineStep) => void;
  /** demo seeding: ignore any API keys and use the labelled mock providers (no network, no cost) */
  forceMock?: boolean;
}): Promise<PipelineResult> {
  const deps = createDeps(args.forceMock ? {} : agentEnv(), args.store);
  if (deps.extractor.name === "mock" && !isProduction()) deps.extractor = withMockNonce(deps.extractor);
  if (args.onStep) deps.onStep = args.onStep;
  return runPipeline({ source: args.source, claim: args.claim, policy: args.policy, ...(args.history ? { history: args.history } : {}) }, deps);
}

export function compileClubPolicy(text: string): Promise<CompiledPolicy> {
  return compilePolicy(text, agentEnv());
}

/** Ask the treasury (read-only Q&A over a compact snapshot). Mock answers say so; real ones need ANTHROPIC_API_KEY. */
export function askTreasury(question: string, data: TreasuryData): Promise<TreasuryAnswer> {
  return answerTreasuryQuestion(question, data, agentEnv());
}

/** Scrape an event page (Luma / Eventbrite / Devfolio ...) for attendee numbers. SSRF-guarded; labelled mock without a Firecrawl key. */
export function fetchEventStats(url: string): Promise<EventStats> {
  return extractEventStats(url, agentEnv());
}

/** Policy what-if: replay the deterministic rules over stored claims under a proposed policy (no AI call, no writes). */
export function simulateClubPolicy(history: SimHistoryClaim[], current: SimPolicy, proposed: SimPolicy): SimulationResult {
  return simulatePolicy(history, current, proposed);
}
