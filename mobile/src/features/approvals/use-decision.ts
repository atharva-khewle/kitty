import { useMutation, useQueryClient } from '@tanstack/react-query'
import { recordDecision } from '../../kitty/api'
import { DeviceAuthError } from '../../kitty/approval-auth'
import { describeKittyError, isProgramConfigured, useKittyProgram } from '../../kitty/program'
import type { ClaimView } from '../../kitty/types'
import { useKittyConfig } from '../config/config-provider'
import { requireDeviceAuth } from '../security/approval-auth'
import { useSession } from '../session/session-provider'

/** Live = a real on-chain approve/reject through the wallet; otherwise the server records it (simulated mode). */
export function isLiveClaim(chainLive: boolean, claim: ClaimView, clubOnchainId: bigint | null | undefined): boolean {
  return (
    chainLive && isProgramConfigured() && !claim.simulated && claim.onchainClaimId !== null && clubOnchainId != null
  )
}

export interface DecisionInput {
  claim: ClaimView
  clubOnchainId: bigint | null
  action: 'approve' | 'reject'
  reasonCode?: number
}

export interface DecisionResult {
  /** The approve_claim / reject_claim signature (null in simulated mode). */
  txSig: string | null
  /** Did the web app record the decision (it syncs the dashboard from the chain)? */
  synced: boolean
  live: boolean
  /** 'no_lock': the fingerprint check is on but this phone has no screen lock, so nothing could be asked. */
  authNote: 'no_lock' | null
}

/**
 * An approver's decision.
 *  live      : build approve_claim / reject_claim -> sign + send with MWA -> confirm -> tell the API (txSig)
 *  simulated : the web relayer runs in simulated mode (no on-chain claim) -> just record the decision
 * Sign-in comes first, so no extra wallet prompt appears after the transaction.
 */
export function useDecision() {
  const { approveClaim, rejectClaim, refresh } = useKittyProgram()
  const { getAuth } = useSession()
  const { chainLive } = useKittyConfig()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({ claim, clubOnchainId, action, reasonCode }: DecisionInput): Promise<DecisionResult> => {
      const live = isLiveClaim(chainLive, claim, clubOnchainId)
      // Device check (fingerprint / screen lock) BEFORE anything can open the wallet. A failed or cancelled check throws
      // here, so neither the sign-in nor the transaction prompt appears. Simulated decisions never open a wallet.
      let authNote: DecisionResult['authNote'] = null
      if (live) {
        try {
          authNote = (await requireDeviceAuth(action)).note
        } catch (e) {
          if (e instanceof DeviceAuthError) throw e
          throw new Error(describeKittyError(e))
        }
      }
      try {
        const auth = await getAuth()
        let txSig: string | null = null
        if (live) {
          const ids = { clubId: clubOnchainId as bigint, claimId: claim.onchainClaimId as bigint }
          txSig =
            action === 'approve' ? await approveClaim(ids) : await rejectClaim({ ...ids, reasonCode: reasonCode ?? 0 })
        }
        let synced = true
        try {
          await recordDecision(auth, claim.id, action, txSig)
        } catch (e) {
          // On-chain truth already moved; only the dashboard sync failed.
          if (!live) throw e
          synced = false
        }
        return { txSig, synced, live, authNote }
      } catch (e) {
        // MWA / native errors can be non-Error values or have an empty message (e.g. CancellationException).
        // Always surface something readable so the screen can show it with a retry.
        console.warn('[kitty] decision failed', e)
        throw new Error(describeKittyError(e))
      }
    },
    onSettled: async () => {
      await Promise.all([refresh(), queryClient.invalidateQueries({ queryKey: ['club'] })])
    },
  })
}
