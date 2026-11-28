// A member's appeal against an AI flag (web: POST /api/claims/<id>/appeal). Pure logic, unit-tested.

import type { ClaimView, EventView } from './types'

export const APPEAL_NOTE_MAX = 280

function isControl(code: number): boolean {
  return code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029
}

/** Plain text only (the same rule as the server): control characters become spaces, runs of spaces collapse, ends are trimmed. */
export function cleanAppealNote(raw: string): string {
  let out = ''
  for (const ch of String(raw ?? '')) out += isControl(ch.codePointAt(0) as number) ? ' ' : ch
  return out.replace(/ {2,}/g, ' ').trim()
}

/** null when the (cleaned) note can be sent, otherwise what to tell the member. */
export function appealNoteProblem(raw: string): string | null {
  const t = cleanAppealNote(raw)
  if (!t) return 'Write a short note for the approvers.'
  if (t.length > APPEAL_NOTE_MAX) return `Keep it under ${APPEAL_NOTE_MAX} characters.`
  return null
}

/** The member's own claim, flagged by the AI, still waiting for approvers, not appealed yet. */
export function canAppeal(
  claim: Pick<ClaimView, 'status' | 'memberWallet' | 'appeal'>,
  wallet: string | null | undefined,
): boolean {
  return !!wallet && claim.memberWallet === wallet && claim.status === 'AgentFlagged' && !claim.appeal
}

/**
 * `appealed` events this device has not alerted about yet, for claims an approver could still decide.
 * `seen` holds event ids already handled (the caller persists it). The claim must still be pending, must not be the
 * wallet's own claim and must not already be approved by `wallet`.
 */
export function freshAppeals(
  events: EventView[],
  claims: ClaimView[],
  seen: ReadonlySet<string>,
  wallet: string,
): { eventId: string; claim: ClaimView }[] {
  const out: { eventId: string; claim: ClaimView }[] = []
  for (const e of events) {
    if (e.kind !== 'appealed' || !e.claimId || seen.has(e.id)) continue
    const claim = claims.find((c) => c.id === e.claimId)
    if (!claim) continue
    if (claim.status !== 'AgentFlagged' && claim.status !== 'AgentApproved') continue
    if (claim.memberWallet === wallet || claim.approvedBy.includes(wallet)) continue
    out.push({ eventId: e.id, claim })
  }
  return out
}
