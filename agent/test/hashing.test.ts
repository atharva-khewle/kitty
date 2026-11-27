import { describe, expect, it } from 'vitest';
import { bytesToHex, sha256HexAsync, verdictHashAsync } from '../src/canonical';
import {
  canonicalJson,
  fingerprintCanonical,
  hexToBytes32,
  hmacFingerprint,
  hmacSha256Hex,
  normalizeAlnum,
  sha256Hex,
  verdictHash,
} from '../src/hashing';

describe('sha256Hex', () => {
  it('matches the NIST vectors', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('The quick brown fox jumps over the lazy dog')).toBe(
      'd7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592',
    );
  });
  it('hashes bytes and strings identically', () => {
    expect(sha256Hex(new TextEncoder().encode('abc'))).toBe(sha256Hex('abc'));
  });
  it('WebCrypto version agrees with the node version', async () => {
    expect(await sha256HexAsync('abc')).toBe(sha256Hex('abc'));
    expect(bytesToHex(new Uint8Array([0, 15, 255]))).toBe('000fff');
  });
});

describe('canonicalJson', () => {
  it('sorts keys recursively with no whitespace', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: 'x' } })).toBe('{"a":{"c":"x","d":[3,{"y":2,"z":1}]},"b":1}');
  });
  it('is independent of key insertion order', () => {
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
  });
  it('keeps array order and drops undefined members', () => {
    expect(canonicalJson([3, 1, 2])).toBe('[3,1,2]');
    expect(canonicalJson({ a: undefined, b: 1 })).toBe('{"b":1}');
  });
  it('escapes strings like JSON.stringify and keeps unicode', () => {
    expect(canonicalJson({ s: 'a"b\n€é' })).toBe('{"s":"a\\"b\\n€é"}');
  });
  it('throws on values JSON cannot represent', () => {
    expect(() => canonicalJson({ a: NaN })).toThrow();
    expect(() => canonicalJson({ a: Infinity })).toThrow();
    expect(() => canonicalJson({ a: 1n })).toThrow();
  });
  it('has a pinned hash vector (the web proof page must reproduce this)', () => {
    const v = { a: 1, b: [1, 2, { c: null, d: 'x' }] };
    expect(canonicalJson(v)).toBe('{"a":1,"b":[1,2,{"c":null,"d":"x"}]}');
    expect(verdictHash(v)).toBe('021325d8139da0b640cac3243ea3927b4810f1a7a734fbcc048d083f90a5e3b6');
  });
  it('browser-safe verdict hash equals the node one', async () => {
    const v = { z: 1, a: { k: [1, 2] } };
    expect(await verdictHashAsync(v)).toBe(verdictHash(v));
  });
});

describe('hmac + fingerprint', () => {
  it('matches RFC 4231 test case 2', () => {
    expect(hmacSha256Hex('Jefe', 'what do ya want for nothing?')).toBe(
      '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843',
    );
  });
  it('builds the CONTRACT §2 canonical string', () => {
    expect(
      fingerprintCanonical({ vendor: 'Chai & Chill Café', date: '2026-11-25', totalMinor: 44100, currency: 'inr', invoiceNo: 'CC-2026-004217' }),
    ).toBe('chaichillcafe|2026-11-25|44100|INR|cc2026004217');
  });
  it('uses empty segments for missing date / invoice', () => {
    expect(fingerprintCanonical({ vendor: 'A B', date: null, totalMinor: 100, currency: 'USD' })).toBe('ab||100|USD|');
  });
  it('has a pinned keyed fingerprint vector', () => {
    expect(
      hmacFingerprint('test-fingerprint-key', {
        vendor: 'Chai & Chill Café',
        date: '2026-11-25',
        totalMinor: 44100,
        currency: 'INR',
        invoiceNo: 'CC-2026-004217',
      }),
    ).toBe('8448fcf2cf2b521caea029ab07bd70f749e8698dfd8bd2b2da54ba381477855e');
  });
  it('depends on the key (cannot be brute-forced without it)', () => {
    const f = { vendor: 'x', date: '2026-01-01', totalMinor: 1, currency: 'USD' };
    expect(hmacFingerprint('key-one', f)).not.toBe(hmacFingerprint('key-two', f));
  });
  it('rejects an empty key and non-integer minor units', () => {
    expect(() => hmacFingerprint('', { vendor: 'x', date: null, totalMinor: 1, currency: 'USD' })).toThrow();
    expect(() => fingerprintCanonical({ vendor: 'x', date: null, totalMinor: 1.5, currency: 'USD' })).toThrow();
  });
  it('normalizeAlnum strips punctuation, case and diacritics', () => {
    expect(normalizeAlnum('  Café—No. 7 & Co. ')).toBe('cafeno7co');
    expect(normalizeAlnum(null)).toBe('');
  });
});

describe('hexToBytes32', () => {
  it('converts 64 hex chars to 32 bytes', () => {
    const b = hexToBytes32('00ff'.repeat(16));
    expect(b).toBeInstanceOf(Uint8Array);
    expect(b.length).toBe(32);
    expect(b[0]).toBe(0);
    expect(b[1]).toBe(255);
  });
  it('accepts a 0x prefix and uppercase', () => {
    expect(hexToBytes32('0x' + 'AB'.repeat(32))[31]).toBe(0xab);
  });
  it('rejects wrong length or non-hex', () => {
    expect(() => hexToBytes32('abcd')).toThrow();
    expect(() => hexToBytes32('zz'.repeat(32))).toThrow();
  });
});
