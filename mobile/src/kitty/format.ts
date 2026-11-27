import { USDC_DECIMALS } from './config'

const SCALE = 10n ** BigInt(USDC_DECIMALS)

/** Base units (6 dp) -> "12.50". Accepts number | bigint | string; never loses precision for bigint input. */
export function formatUsdc(minor: number | bigint | string | null | undefined, opts?: { trim?: boolean }): string {
  if (minor === null || minor === undefined || minor === '') return '-'
  let v: bigint
  try {
    v = typeof minor === 'bigint' ? minor : BigInt(Math.trunc(Number(minor)))
  } catch {
    return '-'
  }
  const neg = v < 0n
  if (neg) v = -v
  const whole = v / SCALE
  const frac = (v % SCALE).toString().padStart(USDC_DECIMALS, '0')
  const shown = opts?.trim ? frac.replace(/0+$/, '').padEnd(2, '0') : frac.slice(0, 2)
  return `${neg ? '-' : ''}${whole.toString()}.${shown}`
}

/** "12.5" -> 12_500_000n. Returns null for empty / invalid / zero / too many decimals. */
export function parseUsdc(input: string): bigint | null {
  const s = input.trim().replace(/,/g, '.')
  if (!/^\d+(\.\d{1,6})?$/.test(s)) return null
  const [w, f = ''] = s.split('.')
  const v = BigInt(w) * SCALE + BigInt(f.padEnd(USDC_DECIMALS, '0'))
  return v > 0n ? v : null
}

export function shortAddress(a: string | undefined | null, n = 4): string {
  if (!a) return '-'
  return a.length <= n * 2 + 1 ? a : `${a.slice(0, n)}...${a.slice(-n)}`
}

export function timeAgo(iso: string | undefined | null, now = Date.now()): string {
  if (!iso) return ''
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return ''
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}
