// The "ask for the fingerprint before approving" gate. Pure decision logic; the device calls are injected so it can be
// unit-tested (the real ones live in src/features/security/approval-auth.ts).
//
// A failed or cancelled check must never open the wallet: runApprovalGate throws, and the caller signs only after it returns.

/** expo-local-authentication SecurityLevel: 0 NONE, 1 SECRET (PIN / pattern / password), 2 BIOMETRIC_WEAK, 3 BIOMETRIC_STRONG */
export const SECURITY_LEVEL_NONE = 0

/** The stored setting: on unless the user switched it off. */
export function parseAskSetting(raw: string | null | undefined): boolean {
  return raw !== '0'
}

export type GateState =
  /** ask the device (fingerprint, or the screen lock as the fallback) */
  | 'ask'
  /** the user turned the check off */
  | 'off'
  /** the check is on but the phone has no screen lock at all: proceed, with a note */
  | 'no_lock'

export function gateState(enabled: boolean, enrolledLevel: number): GateState {
  if (!enabled) return 'off'
  return enrolledLevel > SECURITY_LEVEL_NONE ? 'ask' : 'no_lock'
}

export interface AuthOutcome {
  success: boolean
  /** expo-local-authentication error code: user_cancel, system_cancel, app_cancel, lockout, authentication_failed ... */
  error?: string
}

export interface GateDeps {
  isEnabled(): Promise<boolean>
  getEnrolledLevel(): Promise<number>
  authenticate(promptMessage: string): Promise<AuthOutcome>
}

export class DeviceAuthError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message)
    this.name = 'DeviceAuthError'
  }
}

const CANCELLED = new Set(['user_cancel', 'system_cancel', 'app_cancel', 'user_fallback'])

export function describeAuthFailure(code: string | undefined): string {
  if (code && CANCELLED.has(code))
    return 'Fingerprint check cancelled. Nothing was signed and the wallet was not opened.'
  if (code === 'lockout' || code === 'lockout_permanent') {
    return 'Too many wrong attempts: the fingerprint is locked for a moment. Nothing was signed.'
  }
  return 'The phone could not confirm it is you. Nothing was signed and the wallet was not opened.'
}

/** Resolves when the wallet may be opened; throws DeviceAuthError when it must not. `note` is set when the check was impossible. */
export async function runApprovalGate(deps: GateDeps, promptMessage: string): Promise<{ note: 'no_lock' | null }> {
  let state: GateState
  try {
    state = gateState(await deps.isEnabled(), await deps.getEnrolledLevel())
  } catch {
    // Could not read the device state: ask anyway (the user wanted the check unless they turned it off).
    state = 'ask'
  }
  if (state === 'off') return { note: null }
  if (state === 'no_lock') return { note: 'no_lock' }
  let outcome: AuthOutcome
  try {
    outcome = await deps.authenticate(promptMessage)
  } catch (e) {
    throw new DeviceAuthError(describeAuthFailure(undefined), String((e as Error)?.message ?? 'error'))
  }
  if (!outcome.success) throw new DeviceAuthError(describeAuthFailure(outcome.error), outcome.error ?? 'failed')
  return { note: null }
}
