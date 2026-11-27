import { describe, expect, it } from 'vitest';
import { UnsafeUrlError } from '../src/errors';
import { assertSafeUrl, blockedIPv4Reason, blockedIPv6Reason, isPrivateIp, parseIPv6 } from '../src/ssrf';

const lookupTo = (...addrs: string[]) => async () => addrs;

describe('IPv4 blocklist', () => {
  it.each([
    '0.0.0.0',
    '10.0.0.1',
    '10.255.255.255',
    '100.64.0.1',
    '127.0.0.1',
    '127.255.0.9',
    '169.254.169.254', // cloud metadata
    '172.16.0.1',
    '172.31.255.255',
    '192.0.0.8',
    '192.0.2.1',
    '192.168.1.1',
    '198.18.0.1',
    '198.51.100.7',
    '203.0.113.9',
    '224.0.0.1',
    '240.0.0.1',
    '255.255.255.255',
  ])('blocks %s', (ip) => {
    expect(isPrivateIp(ip)).toBe(true);
  });

  it.each(['8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '100.63.0.1', '100.128.0.1', '93.184.216.34', '192.169.0.1'])('allows public %s', (ip) => {
    expect(isPrivateIp(ip)).toBe(false);
  });

  it('rejects malformed addresses', () => {
    expect(blockedIPv4Reason('999.1.1.1')).toBeTruthy();
  });
});

describe('IPv6 blocklist', () => {
  it.each([
    '::',
    '::1',
    'fe80::1',
    'fe80::1%eth0',
    'fc00::1',
    'fd12:3456:789a::1',
    'ff02::1',
    'fec0::1',
    '2001:db8::1',
    '2001:0:4136:e378:8000:63bf:3fff:fdd2', // Teredo
    '::ffff:127.0.0.1', // IPv4-mapped loopback
    '::ffff:10.0.0.1',
    '::ffff:169.254.169.254',
    '::ffff:7f00:1', // hex form of mapped loopback
    '64:ff9b::7f00:1', // NAT64 -> 127.0.0.1
    '64:ff9b:1::1',
    '2002:7f00:1::1', // 6to4 embedding 127.0.0.1
    '2002:a9fe:a9fe::1', // 6to4 embedding 169.254.169.254
    '4000::1', // outside 2000::/3
  ])('blocks %s', (ip) => {
    expect(isPrivateIp(ip)).toBe(true);
  });

  it.each(['2606:4700:4700::1111', '2001:4860:4860::8888', '::ffff:8.8.8.8', '64:ff9b::808:808'])('allows global %s', (ip) => {
    expect(isPrivateIp(ip)).toBe(false);
  });

  it('parses :: expansion and embedded IPv4', () => {
    expect(parseIPv6('::1')).toEqual([0, 0, 0, 0, 0, 0, 0, 1]);
    expect(parseIPv6('::ffff:1.2.3.4')).toEqual([0, 0, 0, 0, 0, 0xffff, 0x0102, 0x0304]);
    expect(parseIPv6('1:2:3:4:5:6:7:8')).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(parseIPv6('1::2::3')).toBeNull();
    expect(blockedIPv6Reason('not-an-ip')).toBeTruthy();
  });
});

describe('assertSafeUrl', () => {
  it('accepts a public https URL and returns the resolved addresses', async () => {
    const res = await assertSafeUrl('https://lu.ma/event/abc?x=1', { lookup: lookupTo('93.184.216.34') });
    expect(res.url.hostname).toBe('lu.ma');
    expect(res.addresses).toEqual(['93.184.216.34']);
  });

  it.each([
    ['file scheme', 'file:///etc/passwd'],
    ['ftp scheme', 'ftp://example.com/x'],
    ['javascript scheme', 'javascript:alert(1)'],
    ['data URL', 'data:text/html,hi'],
    ['credentials', 'https://user:pass@example.com/'],
    ['username only', 'https://user@example.com/'],
    ['odd port', 'https://example.com:8080/'],
    ['ssh port', 'http://example.com:22/'],
    ['loopback literal', 'http://127.0.0.1/'],
    ['loopback decimal form', 'http://2130706433/'],
    ['loopback hex form', 'http://0x7f.0.0.1/'],
    ['metadata IP', 'http://169.254.169.254/latest/meta-data/'],
    ['private literal', 'http://192.168.0.10/'],
    ['IPv6 loopback', 'http://[::1]/'],
    ['IPv4-mapped IPv6', 'http://[::ffff:127.0.0.1]/'],
    ['localhost', 'http://localhost/'],
    ['subdomain of localhost', 'http://api.localhost/'],
    ['.internal host', 'http://metadata.google.internal/computeMetadata/v1/'],
    ['.local host', 'http://printer.local/'],
    ['single label host', 'http://intranet/'],
    ['whitespace', 'https://exa mple.com/'],
    ['empty', '   '],
    ['garbage', 'not a url'],
  ])('rejects %s', async (_name, url) => {
    await expect(assertSafeUrl(url, { lookup: lookupTo('93.184.216.34') })).rejects.toBeInstanceOf(UnsafeUrlError);
  });

  it('rejects URLs over the length cap', async () => {
    await expect(assertSafeUrl('https://example.com/' + 'a'.repeat(2100), { lookup: lookupTo('93.184.216.34') })).rejects.toThrow(/longer/);
  });

  it('rejects a hostname that resolves to a private address (DNS pointing inward)', async () => {
    await expect(assertSafeUrl('https://evil.example.com/', { lookup: lookupTo('10.0.0.5') })).rejects.toThrow(/10\.0\.0\.5/);
  });

  it('rejects when ANY resolved address is private (rebinding style split answers)', async () => {
    await expect(assertSafeUrl('https://evil.example.com/', { lookup: lookupTo('93.184.216.34', '127.0.0.1') })).rejects.toBeInstanceOf(UnsafeUrlError);
    await expect(assertSafeUrl('https://evil.example.com/', { lookup: lookupTo('93.184.216.34', '::1') })).rejects.toBeInstanceOf(UnsafeUrlError);
  });

  it('rejects unresolvable hosts and empty answers', async () => {
    await expect(
      assertSafeUrl('https://nope.example.com/', {
        lookup: async () => {
          throw new Error('ENOTFOUND');
        },
      }),
    ).rejects.toThrow(/could not resolve/);
    await expect(assertSafeUrl('https://nope.example.com/', { lookup: lookupTo() })).rejects.toThrow(/did not resolve/);
  });

  it('allows explicit ports when configured', async () => {
    await expect(assertSafeUrl('https://example.com:8443/', { lookup: lookupTo('93.184.216.34'), allowedPorts: [443, 8443] })).resolves.toBeTruthy();
  });
});
