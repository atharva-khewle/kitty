// Deep links (scheme "kitty", see app.json) and the data carried by approval notifications. Pure logic, unit-tested.
//
//   kitty://join/<code>        a club invite (route src/app/join/[code].tsx)
//   kitty://approve/<claimId>  open the Approvals tab scrolled to, and highlighting, that claim
//                              (rewritten to the tab in src/app/+native-intent.ts)
//
// Tapping the local "Claim needs your approval" notification does the same as the approve link.

export type KittyLink = { type: 'join'; code: string } | { type: 'approve'; claimId: string }

// Claim ids are uuids; accept a conservative superset so a malformed link can never inject anything odd.
const ID = /^[A-Za-z0-9_-]{1,80}$/

/** Parses `kitty://approve/<id>`, `kitty://join/<code>` and the bare path forms (`/approve/<id>`). */
export function parseKittyLink(url: string | null | undefined): KittyLink | null {
  if (!url || typeof url !== 'string') return null
  let rest = url.trim()
  const scheme = /^kitty:\/\//i.exec(rest)
  if (scheme) rest = rest.slice(scheme[0].length)
  else if (!rest.startsWith('/')) return null
  rest = rest.split(/[?#]/)[0].replace(/^\/+/, '').replace(/\/+$/, '')
  const [kind, raw, ...extra] = rest.split('/')
  if (!kind || raw === undefined || extra.length > 0) return null
  let value: string
  try {
    value = decodeURIComponent(raw)
  } catch {
    return null
  }
  if (!ID.test(value)) return null
  const k = kind.toLowerCase()
  if (k === 'approve') return { type: 'approve', claimId: value }
  if (k === 'join') return { type: 'join', code: value }
  return null
}

export const approveLink = (claimId: string) => `kitty://approve/${encodeURIComponent(claimId)}`

/** `data` of the local notification posted for a claim that needs this wallet's signature. */
export function approvalNotificationData(claimId: string, clubId?: string): Record<string, unknown> {
  return { type: 'approval', claimId, clubId, url: approveLink(claimId) }
}

/** The claim a tapped notification points at (its `claimId`, or the approve link in `url`), if any. */
export function claimIdFromNotificationData(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null
  const d = data as Record<string, unknown>
  if (typeof d.claimId === 'string' && ID.test(d.claimId)) return d.claimId
  const link = typeof d.url === 'string' ? parseKittyLink(d.url) : null
  return link?.type === 'approve' ? link.claimId : null
}
