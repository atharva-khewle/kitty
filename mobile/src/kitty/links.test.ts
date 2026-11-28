// Deep links and the "open this claim in Approvals" request. No device. Run: npx vitest run src/kitty
import { describe, expect, it, vi } from 'vitest'
import { approvalNotificationData, approveLink, claimIdFromNotificationData, parseKittyLink } from './links'
import {
  clearHandledApproval,
  clearPendingApproval,
  getPendingApproval,
  hasPendingApproval,
  requestApproval,
  resolveApproval,
  subscribePendingApproval,
} from './pending-approval'

const uuid = '3f2b8c1e-9a4d-4e0b-8f6a-1c2d3e4f5a6b'

describe('parseKittyLink', () => {
  it('parses kitty://approve/<claimId>', () => {
    expect(parseKittyLink(`kitty://approve/${uuid}`)).toEqual({ type: 'approve', claimId: uuid })
    expect(parseKittyLink(`KITTY://Approve/${uuid}`)).toEqual({ type: 'approve', claimId: uuid })
    expect(parseKittyLink(`kitty://approve/${uuid}/`)).toEqual({ type: 'approve', claimId: uuid })
    expect(parseKittyLink(`kitty://approve/${uuid}?from=notification#x`)).toEqual({ type: 'approve', claimId: uuid })
  })

  it('still parses kitty://join/<code>', () => {
    expect(parseKittyLink('kitty://join/uytmkq4u')).toEqual({ type: 'join', code: 'uytmkq4u' })
    expect(parseKittyLink('kitty://join/uytmkq4u/')).toEqual({ type: 'join', code: 'uytmkq4u' })
  })

  it('accepts the bare path form the router hands around', () => {
    expect(parseKittyLink(`/approve/${uuid}`)).toEqual({ type: 'approve', claimId: uuid })
    expect(parseKittyLink('/join/abc123')).toEqual({ type: 'join', code: 'abc123' })
  })

  it('rejects anything else', () => {
    for (const bad of [
      null,
      undefined,
      '',
      'kitty://',
      'kitty://approve',
      'kitty://approve/',
      'kitty://approve/a/b',
      'kitty://approve/has space',
      'kitty://approve/..%2F..',
      'kitty://approve/%E0%A4%A',
      'kitty://settings/1',
      'https://example.com/approve/abc',
      'approve/abc',
      '/(tabs)/approvals',
    ]) {
      expect(parseKittyLink(bad as string)).toBeNull()
    }
  })

  it('round-trips approveLink', () => {
    expect(approveLink(uuid)).toBe(`kitty://approve/${uuid}`)
    expect(parseKittyLink(approveLink(uuid))).toEqual({ type: 'approve', claimId: uuid })
  })
})

describe('notification data', () => {
  it('carries the claim id and the approve link', () => {
    expect(approvalNotificationData(uuid, 'club-1')).toEqual({
      type: 'approval',
      claimId: uuid,
      clubId: 'club-1',
      url: `kitty://approve/${uuid}`,
    })
  })

  it('reads the claim id back from a tapped notification', () => {
    expect(claimIdFromNotificationData(approvalNotificationData(uuid))).toBe(uuid)
    expect(claimIdFromNotificationData({ claimId: uuid })).toBe(uuid)
    expect(claimIdFromNotificationData({ url: `kitty://approve/${uuid}` })).toBe(uuid)
    // older alerts only had { claimId }
    expect(claimIdFromNotificationData({ claimId: 'abc' })).toBe('abc')
  })

  it('ignores notifications that are not about a claim', () => {
    for (const d of [undefined, null, {}, 'x', 42, { claimId: 5 }, { claimId: 'a b' }, { url: 'kitty://join/abc' }]) {
      expect(claimIdFromNotificationData(d)).toBeNull()
    }
  })
})

describe('pending approval request', () => {
  it('moves pending -> shown / missing, and only for the request it was asked about', () => {
    clearPendingApproval()
    const seen = vi.fn()
    const off = subscribePendingApproval(seen)
    expect(getPendingApproval()).toBeNull()
    expect(hasPendingApproval()).toBe(false)

    const first = requestApproval('claim-a')
    expect(getPendingApproval()).toEqual({ claimId: 'claim-a', nonce: first.nonce, state: 'pending' })
    expect(hasPendingApproval()).toBe(true)
    expect(seen).toHaveBeenCalledTimes(1)

    resolveApproval(first.nonce, 'shown')
    expect(getPendingApproval()?.state).toBe('shown')
    expect(hasPendingApproval()).toBe(false) // handled: the connect screen must not bounce to Approvals again

    // a newer request (e.g. a second notification tap) replaces it...
    const second = requestApproval('claim-b')
    expect(second.nonce).not.toBe(first.nonce)
    expect(hasPendingApproval()).toBe(true)
    // ...and the consumer that handled the first one must not touch the second
    resolveApproval(first.nonce, 'missing')
    clearPendingApproval(first.nonce)
    expect(getPendingApproval()).toEqual({ claimId: 'claim-b', nonce: second.nonce, state: 'pending' })

    resolveApproval(second.nonce, 'missing')
    expect(getPendingApproval()?.state).toBe('missing')
    clearPendingApproval(second.nonce)
    expect(getPendingApproval()).toBeNull()
    off()
  })

  it('asking for the same claim twice is two requests (the highlight runs again)', () => {
    clearPendingApproval()
    const a1 = requestApproval('claim-a')
    clearPendingApproval(a1.nonce)
    const a2 = requestApproval('claim-a')
    expect(a2.nonce).not.toBe(a1.nonce)
    clearPendingApproval()
  })

  it('clearHandledApproval keeps a request that still waits for its screen', () => {
    clearPendingApproval()
    const r = requestApproval('claim-a')
    clearHandledApproval()
    expect(getPendingApproval()?.nonce).toBe(r.nonce)
    resolveApproval(r.nonce, 'shown')
    clearHandledApproval()
    expect(getPendingApproval()).toBeNull()
  })

  it('stops notifying after unsubscribe', () => {
    clearPendingApproval()
    const seen = vi.fn()
    const off = subscribePendingApproval(seen)
    off()
    requestApproval('claim-z')
    expect(seen).not.toHaveBeenCalled()
    clearPendingApproval()
  })
})
