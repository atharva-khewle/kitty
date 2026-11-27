import { hasSeekerGenesisToken } from '@solana-mobile/skr-genesis-token'
import { address, createSolanaRpc } from '@solana/kit'
import { useQuery } from '@tanstack/react-query'
import { SEEKER_RPC_URL } from '../../kitty/config'
import { Badge } from '../../components/ui'

// Seeker Genesis Token (SGT) check, per docs.solanamobile.com "Detecting Seeker users": an on-chain
// check of the wallet's Token-2022 accounts (mainnet), not the spoofable device-model check. We have
// the wallet address from MWA authorize, which is what the connected wallet proved control of.
// It fails soft: any RPC problem simply means "no badge".

const rpc = createSolanaRpc(SEEKER_RPC_URL)

export function useSeekerStatus(wallet: string | undefined) {
  return useQuery({
    enabled: !!wallet,
    queryKey: ['seeker', wallet],
    staleTime: 10 * 60 * 1000,
    retry: false,
    queryFn: async () => {
      try {
        return await hasSeekerGenesisToken(rpc, address(wallet as string))
      } catch {
        return false // soft fail: never block the app on this bonus check
      }
    },
  })
}

/** "Verified Seeker approver" only when the wallet holds an SGT AND is an approver of the club. */
export function SeekerBadge({ wallet, isApprover }: { wallet: string | undefined; isApprover: boolean }) {
  const { data } = useSeekerStatus(wallet)
  if (!data) return null
  return <Badge tone="blue" label={isApprover ? 'Verified Seeker approver' : 'Seeker holder'} />
}
