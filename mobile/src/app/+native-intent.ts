import { parseKittyLink } from '../kitty/links'
import { requestApproval } from '../kitty/pending-approval'

// Incoming links (cold start and while running). Expo Router maps most of them straight to a route
// (kitty://join/<code> -> src/app/join/[code].tsx). kitty://approve/<claimId> is not a screen of its own: it opens the
// Approvals tab, scrolled to and highlighting that claim. The claim id travels in a small store because the link can
// arrive before the Approvals screen exists (cold start, wallet still connecting) and must survive the redirects.
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  const link = parseKittyLink(path)
  if (link?.type === 'approve') {
    requestApproval(link.claimId)
    return '/(tabs)/approvals'
  }
  return path
}
