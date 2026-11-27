// Anchor custom error codes for the kitty program (declaration order in programs/kitty/src/errors.rs, base 6000).
const KITTY_ERRORS = [
  "Signer is not allowed to perform this action",
  "Signer is not one of the club's approvers",
  "Threshold must be between 1 and the number of approvers",
  "A club can have at most 5 approvers",
  "Approver list contains a duplicate key",
  "Name is too long",
  "Club is paused",
  "Amount must be greater than zero",
  "Member is not active",
  "Claim is not in a valid status for this action",
  "This approver already approved the claim",
  "Payment would exceed the category budget",
  "Arithmetic overflow",
  "Agent decision must be 0 (approve) or 1 (flag)",
  "Risk score must be 0..=100",
  "Token mint does not match the club mint",
  "An approver cannot approve a claim filed for themselves",
];

export function kittyErrorMessage(code: number): string | null {
  const i = code - 6000;
  return i >= 0 && i < KITTY_ERRORS.length ? KITTY_ERRORS[i] : null;
}

/** Best-effort human message from a kit / RPC / wallet error. */
export function describeTxError(err: unknown): string {
  const seen = new Set<unknown>();
  let cur: unknown = err;
  let deepest = err instanceof Error ? err.message : String(err);
  let code: number | undefined;
  let logs: string[] | undefined;
  while (cur && typeof cur === "object" && !seen.has(cur)) {
    seen.add(cur);
    const o = cur as { message?: string; cause?: unknown; context?: { code?: number; logs?: string[] } };
    if (o.message) deepest = o.message;
    if (typeof o.context?.code === "number") code = o.context.code;
    if (Array.isArray(o.context?.logs)) logs = o.context.logs;
    cur = o.cause;
  }
  if (/user rejected|rejected the request|denied/i.test(deepest)) return "Signature request was rejected in the wallet.";
  if (code !== undefined) {
    const m = kittyErrorMessage(code);
    if (m) return m;
  }
  const logHit = logs?.find((l) => /Error Message:|already in use|insufficient/i.test(l));
  if (logHit) {
    const msg = logHit.replace(/^Program log: /, "").replace(/.*Error Message: /, "");
    return msg.length > 200 ? msg.slice(0, 200) + "..." : msg;
  }
  const m2 = /custom program error: 0x([0-9a-f]+)/i.exec(deepest);
  if (m2) {
    const m = kittyErrorMessage(parseInt(m2[1], 16));
    if (m) return m;
  }
  return deepest.length > 240 ? deepest.slice(0, 240) + "..." : deepest;
}
