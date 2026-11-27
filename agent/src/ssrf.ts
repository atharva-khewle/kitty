/**
 * SSRF guard for user-supplied receipt URLs (OWASP SSRF cheat sheet, research 08 §5).
 *
 * We hand URLs to Firecrawl, which fetches from ITS servers, so this guard is
 * defence in depth: it stops users from pointing the pipeline at internal
 * hostnames / metadata endpoints / private ranges, and from smuggling
 * credentials or odd schemes. It cannot pin the connect-time IP (we do not
 * make the request ourselves), so DNS rebinding remains Firecrawl's problem —
 * recorded in docs/OBSTACLES.md.
 *
 * Checks: http/https only, no credentials, length cap, ports 80/443 only, no
 * single-label / internal-TLD hostnames, then resolve DNS (A + AAAA) and reject
 * if ANY address is loopback / private / link-local / CGNAT / multicast /
 * documentation / metadata / non-global IPv6 (IPv4-mapped, NAT64 and 6to4 are
 * unwrapped and re-checked).
 */
import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { UnsafeUrlError } from './errors';

export const MAX_URL_LENGTH = 2048;

export interface SafeUrlOptions {
  /** Resolve a hostname to all of its addresses. Injected in tests. */
  lookup?: (hostname: string) => Promise<string[]>;
  maxLength?: number;
  allowedPorts?: number[];
}

export interface SafeUrl {
  url: URL;
  addresses: string[];
}

/* ---------------------------- IP classification ---------------------------- */

function parseIPv4(s: string): [number, number, number, number] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return null;
  const parts = [m[1], m[2], m[3], m[4]].map((x) => Number(x));
  if (parts.some((p) => p > 255)) return null;
  return parts as [number, number, number, number];
}

/** Returns a reason string if the IPv4 address is not publicly routable, else null. */
export function blockedIPv4Reason(addr: string): string | null {
  const p = parseIPv4(addr);
  if (!p) return 'invalid IPv4 address';
  const [a, b, c] = p;
  if (a === 0) return 'this-network (0.0.0.0/8)';
  if (a === 10) return 'private (10.0.0.0/8)';
  if (a === 100 && b >= 64 && b <= 127) return 'carrier-grade NAT (100.64.0.0/10)';
  if (a === 127) return 'loopback (127.0.0.0/8)';
  if (a === 169 && b === 254) return 'link-local / cloud metadata (169.254.0.0/16)';
  if (a === 172 && b >= 16 && b <= 31) return 'private (172.16.0.0/12)';
  if (a === 192 && b === 0 && c === 0) return 'IETF protocol assignments (192.0.0.0/24)';
  if (a === 192 && b === 0 && c === 2) return 'documentation (192.0.2.0/24)';
  if (a === 192 && b === 88 && c === 99) return '6to4 relay (192.88.99.0/24)';
  if (a === 192 && b === 168) return 'private (192.168.0.0/16)';
  if (a === 198 && (b === 18 || b === 19)) return 'benchmarking (198.18.0.0/15)';
  if (a === 198 && b === 51 && c === 100) return 'documentation (198.51.100.0/24)';
  if (a === 203 && b === 0 && c === 113) return 'documentation (203.0.113.0/24)';
  if (a >= 224 && a <= 239) return 'multicast (224.0.0.0/4)';
  if (a >= 240) return 'reserved / broadcast (240.0.0.0/4)';
  return null;
}

/** Parse an IPv6 literal into eight 16-bit groups (handles ::, embedded IPv4 and zone ids). */
export function parseIPv6(input: string): number[] | null {
  let s = input.toLowerCase();
  const zone = s.indexOf('%');
  if (zone !== -1) s = s.slice(0, zone);
  if (!s.includes(':')) return null;

  // Embedded IPv4 tail, e.g. ::ffff:192.168.0.1
  const lastColon = s.lastIndexOf(':');
  const tail = s.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = parseIPv4(tail);
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    s = s.slice(0, lastColon + 1) + hi + ':' + lo;
  }

  const halves = s.split('::');
  if (halves.length > 2) return null;
  const parse = (str: string): number[] | null => {
    if (str === '') return [];
    const out: number[] = [];
    for (const g of str.split(':')) {
      if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
      out.push(parseInt(g, 16));
    }
    return out;
  };
  const head = parse(halves[0] as string);
  if (!head) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const rest = parse(halves[1] as string);
  if (!rest) return null;
  const missing = 8 - head.length - rest.length;
  if (missing < 1) return null;
  return [...head, ...new Array<number>(missing).fill(0), ...rest];
}

function v4FromGroups(hi: number, lo: number): string {
  return `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
}

/** Returns a reason string if the IPv6 address is not publicly routable, else null. */
export function blockedIPv6Reason(addr: string): string | null {
  const g = parseIPv6(addr);
  if (!g) return 'invalid IPv6 address';
  const [g0, g1, g2, g3, g4, g5, g6, g7] = g as [number, number, number, number, number, number, number, number];
  const firstFiveZero = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0;
  if (firstFiveZero && g5 === 0 && g6 === 0 && g7 === 0) return 'unspecified (::)';
  if (firstFiveZero && g5 === 0 && g6 === 0 && g7 === 1) return 'loopback (::1)';
  // IPv4-mapped (::ffff:a.b.c.d) and deprecated IPv4-compatible (::a.b.c.d): unwrap.
  if (firstFiveZero && (g5 === 0xffff || g5 === 0)) {
    const r = blockedIPv4Reason(v4FromGroups(g6, g7));
    return r ? `IPv4-mapped ${r}` : null;
  }
  // NAT64 64:ff9b::/96 -> embedded IPv4; local-use 64:ff9b:1::/48 -> block.
  if (g0 === 0x64 && g1 === 0xff9b) {
    if (g2 === 1) return 'NAT64 local-use (64:ff9b:1::/48)';
    if (g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
      const r = blockedIPv4Reason(v4FromGroups(g6, g7));
      return r ? `NAT64 ${r}` : null;
    }
  }
  // 6to4 2002::/16 -> embedded IPv4 in groups 1-2.
  if (g0 === 0x2002) {
    const r = blockedIPv4Reason(v4FromGroups(g1, g2));
    return r ? `6to4 ${r}` : null;
  }
  if (g0 === 0x2001 && g1 === 0) return 'Teredo (2001::/32)';
  if (g0 === 0x2001 && g1 === 0x0db8) return 'documentation (2001:db8::/32)';
  if ((g0 & 0xfe00) === 0xfc00) return 'unique-local (fc00::/7)';
  if ((g0 & 0xffc0) === 0xfe80) return 'link-local (fe80::/10)';
  if ((g0 & 0xffc0) === 0xfec0) return 'site-local (fec0::/10)';
  if ((g0 & 0xff00) === 0xff00) return 'multicast (ff00::/8)';
  // Conservative allow-list: only global unicast 2000::/3 is routable on the public internet.
  if ((g0 & 0xe000) !== 0x2000) return 'not global unicast (outside 2000::/3)';
  return null;
}

/** Reason string if `ip` (v4 or v6 literal) must not be fetched, else null. */
export function blockedIpReason(ip: string): string | null {
  const family = isIP(ip);
  if (family === 4) return blockedIPv4Reason(ip);
  if (family === 6) return blockedIPv6Reason(ip);
  return 'not an IP address';
}

export function isPrivateIp(ip: string): boolean {
  return blockedIpReason(ip) !== null;
}

/* ------------------------------ URL validation ----------------------------- */

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home', '.corp', '.intranet', '.private', '.localdomain'];

async function defaultLookup(hostname: string): Promise<string[]> {
  const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('DNS lookup timed out')), 5000).unref?.());
  const res = await Promise.race([dnsLookup(hostname, { all: true, verbatim: true }), timeout]);
  return res.map((r) => r.address);
}

/**
 * Validate a user-supplied URL. Resolves to the parsed URL plus the addresses
 * it resolved to; throws UnsafeUrlError otherwise.
 */
export async function assertSafeUrl(raw: string, opts: SafeUrlOptions = {}): Promise<SafeUrl> {
  const maxLength = opts.maxLength ?? MAX_URL_LENGTH;
  const allowedPorts = opts.allowedPorts ?? [80, 443];
  if (typeof raw !== 'string') throw new UnsafeUrlError('URL must be a string');
  const trimmed = raw.trim();
  if (!trimmed) throw new UnsafeUrlError('URL is empty');
  if (trimmed.length > maxLength) throw new UnsafeUrlError(`URL is longer than ${maxLength} characters`);
  // eslint-disable-next-line no-control-regex
  if (/[\u0000- \u007F]/.test(trimmed)) throw new UnsafeUrlError('URL contains whitespace or control characters');

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new UnsafeUrlError('URL is not valid');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new UnsafeUrlError(`scheme ${url.protocol.replace(':', '')} is not allowed (http/https only)`);
  }
  if (url.username || url.password) throw new UnsafeUrlError('URLs with embedded credentials are not allowed');
  if (url.port && !allowedPorts.includes(Number(url.port))) {
    throw new UnsafeUrlError(`port ${url.port} is not allowed`);
  }

  let host = url.hostname.toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  if (host.endsWith('.')) host = host.slice(0, -1);
  if (!host) throw new UnsafeUrlError('URL has no hostname');

  if (isIP(host)) {
    const reason = blockedIpReason(host);
    if (reason) throw new UnsafeUrlError(`address ${host} is not allowed: ${reason}`);
    return { url, addresses: [host] };
  }

  if (host === 'localhost' || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) {
    throw new UnsafeUrlError(`hostname ${host} is internal`);
  }
  if (!host.includes('.')) throw new UnsafeUrlError(`hostname ${host} is a single-label (internal) name`);

  let addresses: string[];
  try {
    addresses = await (opts.lookup ?? defaultLookup)(host);
  } catch (cause) {
    throw new UnsafeUrlError(`could not resolve ${host}: ${cause instanceof Error ? cause.message : String(cause)}`);
  }
  if (addresses.length === 0) throw new UnsafeUrlError(`${host} did not resolve to any address`);
  for (const addr of addresses) {
    const reason = blockedIpReason(addr);
    if (reason) throw new UnsafeUrlError(`${host} resolves to ${addr}, which is not allowed: ${reason}`);
  }
  return { url, addresses };
}
