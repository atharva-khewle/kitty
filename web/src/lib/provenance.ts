import type { Tone } from "@/components/ui";
import type { Verdict } from "./types";

export interface ProvenanceInfo {
  tone: Tone;
  label: string;
  /** one-line explainer for the tooltip */
  explain: string;
  kind: "ai" | "edited" | "camera" | "nometa";
}

const EXPLAIN =
  "The agent checks image metadata: C2PA content credentials (used by ChatGPT, Firefly and others) and EXIF. It only ever raises flags: a missing manifest proves nothing, because platforms strip metadata.";

function parens(detail: string): string | null {
  const m = /\(([^()]+)\)/.exec(detail);
  const v = m?.[1]?.trim();
  return v && !/signature|signed content|signer trust/i.test(v) ? v : null;
}

/**
 * Turn the agent's provenance check into a short badge. Works from the stored verdict only (reason codes and
 * details are part of the hashed verdict), so it needs no extra data and is identical in the browser and server.
 */
export function provenanceInfo(verdict: Verdict | null | undefined): ProvenanceInfo | null {
  if (!verdict) return null;
  const status = verdict.checks?.provenance;
  const reasons = verdict.reasons ?? [];
  const ai = reasons.find((r) => r.code === "AI_GENERATED_IMAGE");
  if (ai) {
    const gen = parens(ai.detail);
    const unsigned = /not validated/i.test(ai.detail);
    return {
      kind: "ai",
      tone: "bad",
      label: `AI-generated image${gen ? ` (C2PA: ${gen})` : ""}`,
      explain: `${ai.detail} ${unsigned ? "" : "The embedded credentials were cryptographically intact. "}${EXPLAIN}`.replace(/\s+/g, " ").trim(),
    };
  }
  const ed = reasons.find((r) => r.code === "EDITING_SOFTWARE");
  if (ed) {
    const sw = parens(ed.detail);
    return { kind: "edited", tone: "warn", label: `Edited with ${sw ?? "image editing software"}`, explain: `${ed.detail} ${EXPLAIN}` };
  }
  if (reasons.some((r) => r.code === "NO_CAMERA_EXIF")) {
    return { kind: "nometa", tone: "neutral", label: "No camera metadata", explain: `Screenshots and chat apps strip metadata, so this is a weak signal on its own. ${EXPLAIN}` };
  }
  if (status === "pass") {
    return { kind: "camera", tone: "ok", label: "Camera photo ✓", explain: `Camera metadata is present and there are no AI or editing markers. This does not prove authenticity. ${EXPLAIN}` };
  }
  return null;
}
