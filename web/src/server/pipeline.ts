/**
 * The ONLY module that imports @kitty/agent. Everything else talks to this wrapper, so the agent package can
 * evolve (or be swapped for a mock) without touching routes.
 */
import {
  compilePolicy,
  createDeps,
  runPipeline,
  type ClaimInput,
  type ClubPolicy,
  type CompiledPolicy,
  type DuplicateStore,
  type PipelineResult,
  type PipelineStep,
  type SourceInput,
} from "@kitty/agent";
import { agentEnv } from "./env";

export type { ClaimInput, ClubPolicy, CompiledPolicy, PipelineResult, PipelineStep, SourceInput };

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
}): Promise<PipelineResult> {
  const deps = createDeps(agentEnv(), args.store);
  if (args.onStep) deps.onStep = args.onStep;
  return runPipeline({ source: args.source, claim: args.claim, policy: args.policy }, deps);
}

export function compileClubPolicy(text: string): Promise<CompiledPolicy> {
  return compilePolicy(text, agentEnv());
}
