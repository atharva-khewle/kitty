import { describe, expect, it } from 'vitest'
import { APPEAL_NOTE_MAX, appealNoteProblem, canAppeal, cleanAppealNote, freshAppeals } from './appeal'
import type { ClaimView, EventView } from './types'

const claim = (over: Partial<ClaimView> = {}): ClaimView => ({
  id: 'c1',
  onchainClaimId: 1n,
  memberWallet: 'member',
  hasFile: true,
  amountMinor: 18_000_000,
  categoryId: 0,
  status: 'AgentFlagged',
  approvedBy: [],
  simulated: false,
  ...over,
})
const ev = (id: string, kind: string, claimId: string | null = 'c1'): EventView => ({
  id,
  kind,
  claimId,
  createdAt: '2026-01-01T00:00:00Z',
})

describe('appeal note validation', () => {
  it('strips control characters and collapses spaces', () => {
    expect(cleanAppealNote('  Team dinner\u0000 after the\nworkshop,\tOK   ')).toBe(
      'Team dinner after the workshop, OK',
    )
  })
  it('accepts 1..280 characters of plain text', () => {
    expect(appealNoteProblem('a')).toBeNull()
    expect(appealNoteProblem('x'.repeat(APPEAL_NOTE_MAX))).toBeNull()
  })
  it('rejects empty, blank-after-cleaning and too long notes', () => {
    expect(appealNoteProblem('')).toMatch(/short note/)
    expect(appealNoteProblem(' \n\t\u0007 ')).toMatch(/short note/)
    expect(appealNoteProblem('x'.repeat(APPEAL_NOTE_MAX + 1))).toMatch(/280/)
  })
  it('counts the cleaned length, not the typed length', () => {
    expect(appealNoteProblem(`${'x'.repeat(APPEAL_NOTE_MAX)}\n\n\n`)).toBeNull()
  })
})

describe('canAppeal', () => {
  it('is for the member, on their flagged claim, once', () => {
    expect(canAppeal(claim(), 'member')).toBe(true)
    expect(canAppeal(claim(), 'someone')).toBe(false)
    expect(canAppeal(claim(), null)).toBe(false)
    expect(canAppeal(claim({ appeal: { note: 'x', at: 't' } }), 'member')).toBe(false)
    expect(canAppeal(claim({ status: 'Paid' }), 'member')).toBe(false)
    expect(canAppeal(claim({ status: 'AgentApproved' }), 'member')).toBe(false)
    expect(canAppeal(claim({ status: 'Rejected' }), 'member')).toBe(false)
  })
})

describe('freshAppeals (approver alerts)', () => {
  const claims = [claim()]
  it('returns appealed events not seen yet for pending claims', () => {
    expect(freshAppeals([ev('1', 'appealed'), ev('2', 'verdict')], claims, new Set(), 'appr')).toEqual([
      { eventId: '1', claim: claims[0] },
    ])
  })
  it('skips seen events, decided claims, own claims and claims this wallet already approved', () => {
    expect(freshAppeals([ev('1', 'appealed')], claims, new Set(['1']), 'appr')).toEqual([])
    expect(freshAppeals([ev('1', 'appealed')], [claim({ status: 'Paid' })], new Set(), 'appr')).toEqual([])
    expect(freshAppeals([ev('1', 'appealed')], claims, new Set(), 'member')).toEqual([])
    expect(freshAppeals([ev('1', 'appealed')], [claim({ approvedBy: ['appr'] })], new Set(), 'appr')).toEqual([])
    expect(freshAppeals([ev('1', 'appealed', null), ev('2', 'appealed', 'nope')], claims, new Set(), 'appr')).toEqual(
      [],
    )
  })
})
