import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { fetchClubView } from '../../kitty/api'
import { POLL_INTERVAL_MS } from '../../kitty/config'
import { approverIndex, useOnchainClub } from '../../kitty/program'
import { useSession } from '../session/session-provider'
import { useClub } from './club-provider'

/**
 * The club (budgets, claims, events) from the web API, refreshed every POLL_INTERVAL_MS. While the
 * wallet is signed in the session token rides along, so members / approvers also get the private claim
 * fields (member, note, receipt availability) and `viewerRole`.
 */
export function useClubQuery() {
  const { clubRef } = useClub()
  const { sessionToken } = useSession()
  return useQuery({
    enabled: !!clubRef,
    queryKey: ['club', clubRef, !!sessionToken],
    queryFn: () => fetchClubView(clubRef as string, sessionToken),
    refetchInterval: POLL_INTERVAL_MS,
    placeholderData: keepPreviousData,
    retry: 1,
  })
}

/**
 * Who is the connected wallet in this club? The on-chain Club account is the source of truth for the
 * approver set (that is what approve_claim checks); the API's copy is the fallback (simulated mode).
 */
export function useClubRole() {
  const { account } = useMobileWallet()
  const clubQuery = useClubQuery()
  const club = clubQuery.data
  const onchain = useOnchainClub(club?.onchainId)
  const wallet = account?.address.toString()

  const onchainClub = onchain.data?.club
  const approvers = onchainClub ? onchainClub.approvers.map(String) : (club?.approvers ?? [])
  const isApprover = !!wallet && (approvers.includes(wallet) || club?.viewerRole === 'approver')
  const isAdmin =
    !!wallet && (club?.adminWallet === wallet || onchainClub?.admin === wallet || club?.viewerRole === 'admin')

  return {
    wallet,
    club,
    clubQuery,
    onchain, // query: { address, club } | null
    approvers,
    threshold: onchainClub?.threshold ?? club?.threshold,
    paused: onchainClub?.paused ?? club?.paused ?? false,
    isApprover,
    isAdmin,
    /** Is the wallet an active member (or the admin)? Only known once signed in. */
    isMember: club?.viewerRole === 'member' || club?.viewerRole === 'admin' || club?.viewerRole === 'approver',
    approverSlot: onchainClub && wallet ? approverIndex(onchainClub, wallet) : -1,
  }
}
