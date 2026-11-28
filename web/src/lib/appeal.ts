// A member's appeal against an AI flag: one short plain-text note. Shared by the API route and the web form.

export const APPEAL_NOTE_MAX = 280;

function isControl(code: number): boolean {
  return code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029;
}

/** Plain text only: control characters (including newlines and tabs) become spaces, runs of spaces collapse, ends are trimmed. */
export function cleanAppealNote(raw: unknown): string {
  if (typeof raw !== "string") return "";
  let out = "";
  for (const ch of raw) out += isControl(ch.codePointAt(0)!) ? " " : ch;
  return out.replace(/ {2,}/g, " ").trim();
}

/** null when the cleaned note is acceptable, otherwise why not */
export function appealNoteProblem(raw: unknown): string | null {
  const t = cleanAppealNote(raw);
  if (!t) return "Write a short note for the approvers.";
  if (t.length > APPEAL_NOTE_MAX) return `Keep it under ${APPEAL_NOTE_MAX} characters.`;
  return null;
}

/** Where the appeal lives on the claim: the private `extracted` column (events are public, so the text never goes there). */
export function appealOf(extracted: Record<string, unknown> | null | undefined): { note: string; at: string } | null {
  const a = extracted?.appeal as { note?: unknown; at?: unknown } | undefined;
  return a && typeof a.note === "string" && typeof a.at === "string" ? { note: a.note, at: a.at } : null;
}
