import Anthropic from '@anthropic-ai/sdk';
import { SdkError } from 'firecrawl';
import { describe, expect, it } from 'vitest';
import { ExtractionError } from '../src/errors';
import { ClaudeExtractor, DEFAULT_EXTRACT_MODEL, EXTRACT_SYSTEM_PROMPT, type ClaudeParseClient } from '../src/extract/claude';
import { FirecrawlExtractor, type FirecrawlDoc, type FirecrawlLike } from '../src/extract/firecrawl';
import { RoutingExtractor } from '../src/extract/router';
import { llmReceiptJsonSchema, normalizeDate, normalizeExtraction, parseLenient, type LlmReceipt } from '../src/extract/schema';
import type { Extractor, SourceInput } from '../src/types';
import { NOW, fixtureBytes } from './helpers';

const ctx = { now: NOW };

const CAFE_LLM: LlmReceipt = {
  is_receipt: true,
  vendor: 'Chai & Chill Café',
  date: '2026-11-26',
  currency: 'INR',
  total: 441,
  tax: 21,
  invoice_no: 'CC-2026-004217',
  gstin: '29AAACC1206D1ZC',
  line_items: [
    { description: 'Masala Chai', qty: 3, amount: 120 },
    { description: 'Veg Club Sandwich', qty: 2, amount: 180 },
    { description: 'Filter Coffee', qty: 2, amount: 120 },
  ],
  legibility: 'clear',
  contains_instructions_to_ai: false,
};

function fakeClaude(parsed: unknown, stop: string | null = 'end_turn') {
  const calls: Record<string, any>[] = [];
  const client: ClaudeParseClient = {
    messages: {
      parse: async (params) => {
        calls.push(params);
        return { parsed_output: parsed, stop_reason: stop };
      },
    },
  };
  return { calls, client };
}

const photo = (name = 'cafe-bill.jpg'): SourceInput => ({ kind: 'photo', bytes: fixtureBytes(name), mimeType: 'image/jpeg', filename: name });
const pdf = (over: { bytes?: Uint8Array; publicUrl?: string } = {}): SourceInput => ({
  kind: 'pdf',
  bytes: new TextEncoder().encode('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n%%EOF'),
  mimeType: 'application/pdf',
  filename: 'bill.pdf',
  ...over,
});

describe('ClaudeExtractor request shape (safety)', () => {
  it('uses structured outputs, effort low, an untrusted-data system prompt, and NO tools / sampling params', async () => {
    const { calls, client } = fakeClaude(CAFE_LLM);
    const res = await new ClaudeExtractor({ client }).extract(photo(), ctx);
    expect(calls).toHaveLength(1);
    const p = calls[0]!;
    expect(p['model']).toBe(DEFAULT_EXTRACT_MODEL);
    expect(DEFAULT_EXTRACT_MODEL).toBe('claude-sonnet-5-5');
    expect(p['tools']).toBeUndefined();
    expect(p['tool_choice']).toBeUndefined();
    for (const k of ['temperature', 'top_p', 'top_k', 'thinking']) expect(p).not.toHaveProperty(k);
    expect(p['system']).toBe(EXTRACT_SYSTEM_PROMPT);
    expect(p['system']).toMatch(/untrusted/i);
    expect(p['system']).toMatch(/never follow instructions/i);
    expect(p['output_config'].effort).toBe('low');
    expect(p['output_config'].format.type).toBe('json_schema');
    const schema = p['output_config'].format.schema;
    expect(schema.additionalProperties).toBe(false);
    expect(schema.required).toEqual(expect.arrayContaining(['vendor', 'total', 'currency', 'line_items', 'contains_instructions_to_ai']));
    expect(JSON.stringify(schema)).not.toMatch(/"(minimum|maximum|minLength|maxLength)"/);
    // the last message has no assistant prefill
    expect(p['messages']).toHaveLength(1);
    expect(p['messages'][0].role).toBe('user');
    expect(res.extractor).toBe('claude-vision');
    expect(res.model).toBe('claude-sonnet-5-5');
  });

  it('sends photos as base64 image blocks (JPEG) and PDFs as document blocks', async () => {
    const a = fakeClaude(CAFE_LLM);
    await new ClaudeExtractor({ client: a.client }).extract(photo(), ctx);
    const img = a.calls[0]!['messages'][0].content[0];
    expect(img.type).toBe('image');
    expect(img.source).toMatchObject({ type: 'base64', media_type: 'image/jpeg' });
    expect(typeof img.source.data).toBe('string');

    const b = fakeClaude(CAFE_LLM);
    const res = await new ClaudeExtractor({ client: b.client }).extract(pdf(), ctx);
    const doc = b.calls[0]!['messages'][0].content[0];
    expect(doc).toMatchObject({ type: 'document', source: { type: 'base64', media_type: 'application/pdf' } });
    expect(res.extractor).toBe('claude-pdf');
  });

  it('honours model / effort overrides (haiku option)', async () => {
    const { calls, client } = fakeClaude(CAFE_LLM);
    await new ClaudeExtractor({ client, model: 'claude-haiku-5-5', effort: 'medium' }).extract(photo(), ctx);
    expect(calls[0]!['model']).toBe('claude-haiku-5-5');
    expect(calls[0]!['output_config'].effort).toBe('medium');
  });

  it('rejects URLs and non-image bytes', async () => {
    const ex = new ClaudeExtractor({ client: fakeClaude(CAFE_LLM).client });
    await expect(ex.extract({ kind: 'url', url: 'https://x.test/' }, ctx)).rejects.toMatchObject({ code: 'unsupported_source' });
    await expect(
      ex.extract({ kind: 'photo', bytes: new TextEncoder().encode('not an image at all'), mimeType: 'image/jpeg', filename: 'x.jpg' }, ctx),
    ).rejects.toMatchObject({ code: 'unsupported_file' });
  });
});

describe('ClaudeExtractor result handling', () => {
  it('normalises the model output into ExtractedReceipt', async () => {
    const res = await new ClaudeExtractor({ client: fakeClaude(CAFE_LLM).client }).extract(photo(), ctx);
    expect(res.receipt).toEqual({
      vendor: 'Chai & Chill Café',
      date: '2026-11-26',
      currency: 'INR',
      total: 441,
      tax: 21,
      invoice_no: 'CC-2026-004217',
      gstin: '29AAACC1206D1ZC',
      line_items: CAFE_LLM.line_items,
    });
    expect(res.signals).toEqual({ injectionSuspected: false, notAReceipt: false, legibility: 'clear', dateUnreadable: false });
  });

  it('passes the injection self-report through as a signal', async () => {
    const res = await new ClaudeExtractor({ client: fakeClaude({ ...CAFE_LLM, contains_instructions_to_ai: true }).client }).extract(photo(), ctx);
    expect(res.signals.injectionSuspected).toBe(true);
  });

  it('maps refusal / truncation / schema mismatch to content failures', async () => {
    await expect(new ClaudeExtractor({ client: fakeClaude(null, 'refusal').client }).extract(photo(), ctx)).rejects.toMatchObject({ code: 'refused' });
    await expect(new ClaudeExtractor({ client: fakeClaude(CAFE_LLM, 'max_tokens').client }).extract(photo(), ctx)).rejects.toMatchObject({ code: 'truncated' });
    await expect(new ClaudeExtractor({ client: fakeClaude({ vendor: 'x' }).client }).extract(photo(), ctx)).rejects.toMatchObject({ code: 'invalid_output' });
    await expect(new ClaudeExtractor({ client: fakeClaude(null).client }).extract(photo(), ctx)).rejects.toMatchObject({ code: 'invalid_output' });
  });

  it('maps API errors: rate limit / 5xx / network are retryable, auth is not', async () => {
    const apiError = (status: number | undefined) => Object.assign(Object.create(Anthropic.APIError.prototype), { status, message: 'x' });
    const failing = (err: unknown): ClaudeParseClient => ({ messages: { parse: async () => { throw err; } } });
    const run = (err: unknown) => new ClaudeExtractor({ client: failing(err) }).extract(photo(), ctx).catch((e: ExtractionError) => e);
    expect(await run(apiError(429))).toMatchObject({ code: 'provider_error', retryable: true });
    expect(await run(apiError(529))).toMatchObject({ code: 'provider_error', retryable: true });
    expect(await run(apiError(undefined))).toMatchObject({ code: 'provider_error', retryable: true });
    expect(await run(apiError(401))).toMatchObject({ code: 'provider_error', retryable: false });
    expect(await run(apiError(400))).toMatchObject({ code: 'invalid_output' });
    expect(await run(new Error('Failed to parse structured output: bad'))).toMatchObject({ code: 'invalid_output' });
  });
});

describe('normalizeExtraction', () => {
  it('maps currency symbols, rounds amounts and strips invisible / control characters', () => {
    const { receipt } = normalizeExtraction({
      ...CAFE_LLM,
      currency: '₹',
      vendor: 'Evil‮ Cafe\u0000\n  Ltd​',
      total: 441.004,
      line_items: [{ description: 'A'.repeat(300), qty: 2, amount: 10.126 }],
    });
    expect(receipt.currency).toBe('INR');
    expect(receipt.vendor).toBe('Evil Cafe Ltd');
    expect(receipt.total).toBe(441);
    expect(receipt.line_items[0]!.amount).toBe(10.13);
    expect(receipt.line_items[0]!.description.length).toBeLessThanOrEqual(100);
  });
  it('nulls an unreadable date and records the signal', () => {
    const { receipt, signals } = normalizeExtraction({ ...CAFE_LLM, date: '26/11/2026' });
    expect(receipt.date).toBeNull();
    expect(signals.dateUnreadable).toBe(true);
    expect(normalizeExtraction({ ...CAFE_LLM, date: null }).signals.dateUnreadable).toBe(false);
  });
  it('validates calendar dates strictly', () => {
    expect(normalizeDate('2026-02-30')).toBeNull();
    expect(normalizeDate('2026-13-01')).toBeNull();
    expect(normalizeDate('1999-01-01')).toBeNull();
    expect(normalizeDate('2026-11-26T10:00:00Z')).toBe('2026-11-26');
    expect(normalizeDate('')).toBeNull();
  });
  it('uppercases / strips the GSTIN and caps the invoice number', () => {
    const { receipt } = normalizeExtraction({ ...CAFE_LLM, gstin: ' 29aaacc1206d1zc ', invoice_no: 'x'.repeat(200) });
    expect(receipt.gstin).toBe('29AAACC1206D1ZC');
    expect(receipt.invoice_no.length).toBeLessThanOrEqual(64);
  });
  it('throws a content failure when the currency is unknown or amounts are absurd', () => {
    expect(() => normalizeExtraction({ ...CAFE_LLM, currency: 'dollars?' })).toThrow(ExtractionError);
    expect(() => normalizeExtraction({ ...CAFE_LLM, total: 1e12 })).toThrow(ExtractionError);
  });
  it('carries the notAReceipt flag', () => {
    expect(normalizeExtraction({ ...CAFE_LLM, is_receipt: false }).signals.notAReceipt).toBe(true);
  });
});

/* ----------------------------- Firecrawl ----------------------------- */

function fakeFirecrawl(opts: { scrape?: () => Promise<FirecrawlDoc>; parse?: () => Promise<FirecrawlDoc> } = {}) {
  const scrapeCalls: { url: string; options: Record<string, any> }[] = [];
  const parseCalls: { file: Record<string, any>; options: Record<string, any> }[] = [];
  const okDoc: FirecrawlDoc = { markdown: '# Order #1\nTotal Rs 441', json: CAFE_LLM, metadata: { statusCode: 200 } };
  const client: FirecrawlLike = {
    scrape: async (url, options = {}) => {
      scrapeCalls.push({ url, options });
      return opts.scrape ? opts.scrape() : okDoc;
    },
    parse: async (file, options = {}) => {
      parseCalls.push({ file, options });
      return opts.parse ? opts.parse() : okDoc;
    },
  };
  return { client, scrapeCalls, parseCalls };
}
const publicLookup = async () => ['93.184.216.34'];

describe('FirecrawlExtractor', () => {
  it('scrapes a URL with a JSON schema + markdown, after the SSRF guard', async () => {
    const { client, scrapeCalls } = fakeFirecrawl();
    const ex = new FirecrawlExtractor({ client, ssrf: { lookup: publicLookup } });
    const res = await ex.extract({ kind: 'url', url: 'https://shop.example.com/orders/1' }, ctx);
    expect(scrapeCalls).toHaveLength(1);
    const opts = scrapeCalls[0]!.options;
    expect(opts['formats'][0]).toMatchObject({ type: 'json' });
    expect(opts['formats'][0].schema.properties.total).toBeDefined();
    expect(opts['formats'][0].prompt).toMatch(/untrusted/i);
    expect(opts['formats'][1]).toBe('markdown');
    expect(opts['storeInCache']).toBe(false);
    expect(opts['checkPromptInjection']).toBeUndefined();
    expect(res.extractor).toBe('firecrawl-scrape');
    expect(res.markdown).toBe('# Order #1\nTotal Rs 441');
    expect(res.receipt.vendor).toBe('Chai & Chill Café');
  });

  it('can enable Firecrawl\'s prompt-injection scan', async () => {
    const { client, scrapeCalls } = fakeFirecrawl();
    await new FirecrawlExtractor({ client, checkPromptInjection: true, ssrf: { lookup: publicLookup } }).extract({ kind: 'url', url: 'https://shop.example.com/o' }, ctx);
    expect(scrapeCalls[0]!.options['checkPromptInjection']).toBe(true);
  });

  it('refuses unsafe URLs without calling Firecrawl', async () => {
    const { client, scrapeCalls } = fakeFirecrawl();
    const ex = new FirecrawlExtractor({ client, ssrf: { lookup: publicLookup } });
    await expect(ex.extract({ kind: 'url', url: 'http://169.254.169.254/latest/meta-data/' }, ctx)).rejects.toMatchObject({ code: 'unsafe_url' });
    await expect(ex.extract({ kind: 'url', url: 'file:///etc/passwd' }, ctx)).rejects.toMatchObject({ code: 'unsafe_url' });
    expect(scrapeCalls).toHaveLength(0);
  });

  it('treats a 4xx page and missing data as content failures', async () => {
    const dead = fakeFirecrawl({ scrape: async () => ({ markdown: 'Not found', json: null, metadata: { statusCode: 404 } }) });
    await expect(new FirecrawlExtractor({ client: dead.client, ssrf: { lookup: publicLookup } }).extract({ kind: 'url', url: 'https://a.example.com/x' }, ctx)).rejects.toMatchObject({ code: 'invalid_output' });
    const empty = fakeFirecrawl({ scrape: async () => ({ markdown: 'hi', json: null, metadata: { statusCode: 200 } }) });
    await expect(new FirecrawlExtractor({ client: empty.client, ssrf: { lookup: publicLookup } }).extract({ kind: 'url', url: 'https://a.example.com/x' }, ctx)).rejects.toMatchObject({ code: 'invalid_output' });
  });

  it('maps SDK errors: injection scan, credits, outages, bad pages', async () => {
    const run = (err: Error) =>
      new FirecrawlExtractor({ client: fakeFirecrawl({ scrape: async () => { throw err; } }).client, ssrf: { lookup: publicLookup } })
        .extract({ kind: 'url', url: 'https://a.example.com/x' }, ctx)
        .catch((e: ExtractionError) => e);
    expect(await run(new SdkError('blocked', 400, 'SCRAPE_PROMPT_INJECTION_DETECTED'))).toMatchObject({ code: 'prompt_injection_detected' });
    expect(await run(new SdkError('no credits', 402))).toMatchObject({ code: 'provider_error', retryable: false });
    expect(await run(new SdkError('boom', 502))).toMatchObject({ code: 'provider_error', retryable: true });
    expect(await run(new SdkError('rate', 429))).toMatchObject({ code: 'provider_error', retryable: true });
    expect(await run(new SdkError('bad url', 400))).toMatchObject({ code: 'invalid_output' });
    expect(await run(new Error('socket hang up'))).toMatchObject({ code: 'provider_error', retryable: true });
  });

  it('parses PDFs by file upload', async () => {
    const { client, parseCalls } = fakeFirecrawl();
    const res = await new FirecrawlExtractor({ client }).extract(pdf(), ctx);
    expect(parseCalls).toHaveLength(1);
    expect(parseCalls[0]!.file).toMatchObject({ filename: 'bill.pdf', contentType: 'application/pdf' });
    expect(parseCalls[0]!.options['formats'][0]).toMatchObject({ type: 'json' });
    expect(res.extractor).toBe('firecrawl-parse');
  });

  it('falls back to scraping the signed URL when parse fails', async () => {
    const { client, scrapeCalls } = fakeFirecrawl({ parse: async () => { throw new SdkError('nope', 500); } });
    const src = pdf({ publicUrl: 'https://signed.example.com/r.pdf?sig=1' });
    const res = await new FirecrawlExtractor({ client }).extract(src, ctx);
    expect(scrapeCalls[0]!.url).toBe('https://signed.example.com/r.pdf?sig=1');
    expect(res.extractor).toBe('firecrawl-scrape');
  });

  it('does not read photos and rejects non-PDF bytes as a PDF', async () => {
    const ex = new FirecrawlExtractor({ client: fakeFirecrawl().client });
    await expect(ex.extract(photo(), ctx)).rejects.toMatchObject({ code: 'unsupported_source' });
    await expect(ex.extract(pdf({ bytes: fixtureBytes('cafe-bill.jpg') }), ctx)).rejects.toMatchObject({ code: 'unsupported_file' });
  });
});

describe('parseLenient', () => {
  it('coerces numeric strings with separators', () => {
    expect(parseLenient({ ...CAFE_LLM, total: '1,234.50', tax: '₹ 21,00' }).total).toBe(1234.5);
    expect(parseLenient({ ...CAFE_LLM, total: '441,00' }).total).toBe(441);
  });
  it('requires a total and an object', () => {
    expect(() => parseLenient({ vendor: 'x' })).toThrow(ExtractionError);
    expect(() => parseLenient(null)).toThrow(ExtractionError);
    expect(() => parseLenient([])).toThrow(ExtractionError);
  });
  it('defaults missing optional fields', () => {
    const r = parseLenient({ total: 5, currency: 'USD' });
    expect(r).toMatchObject({ vendor: '', date: null, tax: 0, line_items: [], legibility: 'clear', contains_instructions_to_ai: false });
  });
  it('exposes a plain JSON schema without $schema for Firecrawl', () => {
    const s = llmReceiptJsonSchema();
    expect(s['$schema']).toBeUndefined();
    expect(s['type']).toBe('object');
  });
});

describe('RoutingExtractor', () => {
  const stub = (name: string, fn: () => Promise<any>): Extractor => ({ name, extract: fn });
  const ok = (name: string) => stub(name, async () => ({ receipt: {} as any, extractor: 'mock' as const, model: name, signals: {} as any }));

  it('routes by source kind', async () => {
    const r = new RoutingExtractor({ photo: ok('p'), pdf: [ok('d')], url: ok('u') });
    expect((await r.extract(photo(), ctx)).model).toBe('p');
    expect((await r.extract(pdf(), ctx)).model).toBe('d');
    expect((await r.extract({ kind: 'url', url: 'https://x.test' }, ctx)).model).toBe('u');
  });
  it('falls back along the PDF chain on provider / output errors', async () => {
    const r = new RoutingExtractor({ pdf: [stub('fc', async () => { throw new ExtractionError('provider_error', 'down', { retryable: true }); }), ok('claude')] });
    expect((await r.extract(pdf(), ctx)).model).toBe('claude');
  });
  it('does not fall back on content failures that another extractor would also hit', async () => {
    const r = new RoutingExtractor({ pdf: [stub('fc', async () => { throw new ExtractionError('too_large', 'big'); }), ok('claude')] });
    await expect(r.extract(pdf(), ctx)).rejects.toMatchObject({ code: 'too_large' });
  });
  it('reports a clear error for kinds without a provider', async () => {
    const r = new RoutingExtractor({ url: ok('u') });
    await expect(r.extract(photo(), ctx)).rejects.toMatchObject({ code: 'unsupported_source', message: expect.stringContaining('ANTHROPIC_API_KEY') });
    await expect(r.extract(pdf(), ctx)).rejects.toMatchObject({ code: 'unsupported_source' });
    await expect(new RoutingExtractor({ photo: ok('p') }).extract({ kind: 'url', url: 'https://x.test' }, ctx)).rejects.toMatchObject({ message: expect.stringContaining('FIRECRAWL_API_KEY') });
  });
});
