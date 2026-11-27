import { describe, expect, it } from 'vitest';
import { gstinCheck, gstinCheckChar, isValidStateCode, validateGstin } from '../src/checks/gstin';
import { makeCtx, makeReceipt } from './helpers';

describe('GSTIN checksum (official Luhn mod-36)', () => {
  it('reproduces the hand-checked reference value (27AAPFU0939F1ZV -> V)', () => {
    expect(gstinCheckChar('27AAPFU0939F1Z')).toBe('V');
  });

  it.each(['27AAPFU0939F1ZV', '29AAACC1206D1ZC', '29AABCH5532M1ZA', '07AAECS9921Q1ZL'])('accepts valid GSTIN %s', (g) => {
    expect(validateGstin(g)).toEqual({ valid: true });
  });

  it('is case and whitespace tolerant', () => {
    expect(validateGstin(' 27aapfu0939f1zv ').valid).toBe(true);
  });

  it('rejects a wrong check character', () => {
    expect(validateGstin('27AAPFU0939F1ZW')).toEqual({ valid: false, problem: 'checksum' });
    expect(validateGstin('29AAACC1206D1ZA')).toEqual({ valid: false, problem: 'checksum' });
  });

  it('rejects a single mistyped digit in the body', () => {
    expect(validateGstin('27AAPFU0938F1ZV').valid).toBe(false);
  });

  it.each([
    ['too short', '27AAPFU0939F1Z'],
    ['no Z at position 14', '27AAPFU0939F1AV'],
    ['lowercase body is fine but symbols are not', '27AAPFU0939F1Z!'],
    ['empty', ''],
  ])('rejects bad format: %s', (_n, g) => {
    expect(validateGstin(g)).toEqual({ valid: false, problem: 'format' });
  });

  it('rejects unknown state codes', () => {
    const body = '00AAPFU0939F1Z';
    expect(validateGstin(body + gstinCheckChar(body))).toEqual({ valid: false, problem: 'state' });
    expect(isValidStateCode('29')).toBe(true);
    expect(isValidStateCode('99')).toBe(true);
    expect(isValidStateCode('45')).toBe(false);
  });
});

describe('gstinCheck', () => {
  it('passes a valid GSTIN', () => {
    expect(gstinCheck(makeCtx()).status).toBe('pass');
  });
  it('warns on a bad checksum', () => {
    const out = gstinCheck(makeCtx({ receipt: makeReceipt({ gstin: '29AAACC1206D1ZA' }) }));
    expect(out.status).toBe('fail');
    expect(out.reasons[0]).toMatchObject({ code: 'GSTIN_CHECKSUM_FAIL', severity: 'warn' });
  });
  it('warns on a malformed GSTIN', () => {
    const out = gstinCheck(makeCtx({ receipt: makeReceipt({ gstin: 'NOTAGSTIN' }) }));
    expect(out.reasons[0]).toMatchObject({ code: 'GSTIN_INVALID_FORMAT', severity: 'warn' });
  });
  it('is info only when an INR bill charges GST without a GSTIN', () => {
    const out = gstinCheck(makeCtx({ receipt: makeReceipt({ gstin: null }) }));
    expect(out.status).toBe('skip');
    expect(out.reasons[0]).toMatchObject({ code: 'GSTIN_MISSING', severity: 'info' });
  });
  it('skips silently for non-INR receipts without a GSTIN', () => {
    const out = gstinCheck(makeCtx({ receipt: makeReceipt({ gstin: null, currency: 'USD' }) }));
    expect(out).toMatchObject({ status: 'skip', reasons: [] });
  });
});
