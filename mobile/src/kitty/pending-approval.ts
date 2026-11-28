// "Open this claim in Approvals": a tiny store shared by the places that receive the request (the kitty://approve
// deep link, a tapped notification) and the Approvals screen, which scrolls to and highlights the claim.
// A store instead of a route param because the request can arrive before the Approvals screen exists (cold start,
// wallet still connecting) and must survive the redirects in between.
//
//   pending  asked for, not handled yet (the Approvals screen has not found / scrolled to the card)
//   shown    the card was found: scrolled to, highlight running
//   missing  the claim is not in the lists (decided long ago, or not loaded): the screen says so

export interface ApprovalTarget {
  claimId: string
  /** Distinguishes two requests for the same claim, and lets the consumer touch only what it handled. */
  nonce: number
  state: 'pending' | 'shown' | 'missing'
}

let current: ApprovalTarget | null = null
let counter = 0
const listeners = new Set<() => void>()

const emit = () => listeners.forEach((l) => l())

export const getPendingApproval = (): ApprovalTarget | null => current

/** Is there a request nobody has handled yet? (The connect screen uses it to land on Approvals.) */
export const hasPendingApproval = (): boolean => current?.state === 'pending'

export function requestApproval(claimId: string): ApprovalTarget {
  current = { claimId, nonce: ++counter, state: 'pending' }
  emit()
  return current
}

/** Moves request `nonce` to `state`. A newer request (different nonce) is left alone. */
export function resolveApproval(nonce: number, state: 'shown' | 'missing'): void {
  if (!current || current.nonce !== nonce || current.state === state) return
  current = { ...current, state }
  emit()
}

/** Clears the request; if `nonce` is given only that request (a newer one stays). */
export function clearPendingApproval(nonce?: number): void {
  if (!current || (nonce !== undefined && current.nonce !== nonce)) return
  current = null
  emit()
}

/** Clears the request unless nobody has handled it yet (a request that is still waiting for its screen stays). */
export function clearHandledApproval(): void {
  if (current && current.state !== 'pending') clearPendingApproval(current.nonce)
}

export function subscribePendingApproval(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
