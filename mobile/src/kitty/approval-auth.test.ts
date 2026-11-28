import { describe, expect, it, vi } from 'vitest'
import {
  DeviceAuthError,
  describeAuthFailure,
  gateState,
  parseAskSetting,
  runApprovalGate,
  type GateDeps,
} from './approval-auth'

const deps = (over: Partial<GateDeps> = {}): GateDeps => ({
  isEnabled: async () => true,
  getEnrolledLevel: async () => 3,
  authenticate: async () => ({ success: true }),
  ...over,
})

describe('approval gate decision', () => {
  it('is on by default and off only when stored as 0', () => {
    expect(parseAskSetting(null)).toBe(true)
    expect(parseAskSetting(undefined)).toBe(true)
    expect(parseAskSetting('1')).toBe(true)
    expect(parseAskSetting('0')).toBe(false)
  })
  it('asks when enabled and the phone has any lock; notes when it has none; stays silent when off', () => {
    expect(gateState(true, 3)).toBe('ask')
    expect(gateState(true, 2)).toBe('ask')
    expect(gateState(true, 1)).toBe('ask')
    expect(gateState(true, 0)).toBe('no_lock')
    expect(gateState(false, 3)).toBe('off')
    expect(gateState(false, 0)).toBe('off')
  })
})

describe('runApprovalGate', () => {
  it('lets the wallet open after a successful check', async () => {
    const authenticate = vi.fn(async () => ({ success: true }))
    await expect(runApprovalGate(deps({ authenticate }), 'Approve')).resolves.toEqual({ note: null })
    expect(authenticate).toHaveBeenCalledWith('Approve')
  })
  it('does not ask when the setting is off', async () => {
    const authenticate = vi.fn(async () => ({ success: false }))
    await expect(runApprovalGate(deps({ isEnabled: async () => false, authenticate }), 'x')).resolves.toEqual({
      note: null,
    })
    expect(authenticate).not.toHaveBeenCalled()
  })
  it('proceeds with a note when the device has no lock at all, without prompting', async () => {
    const authenticate = vi.fn(async () => ({ success: false }))
    await expect(runApprovalGate(deps({ getEnrolledLevel: async () => 0, authenticate }), 'x')).resolves.toEqual({
      note: 'no_lock',
    })
    expect(authenticate).not.toHaveBeenCalled()
  })
  it('blocks on a cancelled check', async () => {
    const p = runApprovalGate(deps({ authenticate: async () => ({ success: false, error: 'user_cancel' }) }), 'x')
    await expect(p).rejects.toBeInstanceOf(DeviceAuthError)
    await expect(p).rejects.toThrow(/cancelled/)
  })
  it('blocks on a failed check, a lockout and a thrown error', async () => {
    for (const error of ['authentication_failed', 'lockout', 'not_available', undefined]) {
      await expect(
        runApprovalGate(deps({ authenticate: async () => ({ success: false, error }) }), 'x'),
      ).rejects.toBeInstanceOf(DeviceAuthError)
    }
    await expect(
      runApprovalGate(
        deps({
          authenticate: async () => {
            throw new Error('native crash')
          },
        }),
        'x',
      ),
    ).rejects.toBeInstanceOf(DeviceAuthError)
  })
  it('asks (does not skip) when the device state cannot be read', async () => {
    const authenticate = vi.fn(async () => ({ success: false, error: 'user_cancel' }))
    await expect(
      runApprovalGate(
        deps({
          getEnrolledLevel: async () => {
            throw new Error('boom')
          },
          authenticate,
        }),
        'x',
      ),
    ).rejects.toBeInstanceOf(DeviceAuthError)
    expect(authenticate).toHaveBeenCalled()
  })
  it('explains each outcome in plain words', () => {
    expect(describeAuthFailure('user_cancel')).toMatch(/not opened/)
    expect(describeAuthFailure('lockout')).toMatch(/locked/)
    expect(describeAuthFailure('anything')).toMatch(/could not confirm/)
  })
})
