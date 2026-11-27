/**
 * The ONLY module that imports @kitty/agent. Everything else talks to this wrapper, so the agent package can
 * evolve (or be swapped for a mock) without touching routes.
 */
import {
  answerTreasuryQuestion,
  compilePolicy,
  createDeps,
  extractEventStats,
  runPipeline,
  type ClaimInput,
  type ClubPolicy,
  type CompiledPolicy,
  type DuplicateStore,
  type EventStats,
  type PipelineResult,
  type PipelineStep,
  type SourceInput,
  type TreasuryAnswer,
  type TreasuryData,
} from "@kitty/agent";
import { agentEnv } from "./env";

export type { ClaimInput, ClubPolicy, CompiledPolicy, EventStats, PipelineResult, PipelineStep, SourceInput, TreasuryAnswer, TreasuryData };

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

export async function runClaimPipeline(args: {
  source: SourceInput;
  claim: ClaimInput;
  policy: ClubPolicy;
  store: DuplicateStore;
  onStep?: (s: PipelineStep) => void;
  /** demo seeding: ignore any API keys and use the labelled mock providers (no network, no cost) */
  forceMock?: boolean;
}): Promise<PipelineResult> {
  const deps = createDeps(args.forceMock ? {} : agentEnv(), args.store);
  if (args.onStep) deps.onStep = args.onStep;
  return runPipeline({ source: args.source, claim: args.claim, policy: args.policy }, deps);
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
