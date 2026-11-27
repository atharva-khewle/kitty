import { describe, expect, it } from 'vitest';
import {
  AlexandriaFx,
  AlexandriaSanctions,
  buildOptions,
  extractUsdRate,
  parseSanctionsMatches,
  type AlexandriaClient,
} from '../src/alexandria';
import { FallbackFxProvider, FixedFxProvider, resolveFx } from '../src/fx';

interface FakeTool {
  capability: string;
  name?: string;
  description: string;
  options?: { name: string; required?: boolean; type?: string }[];
}

/** A fake Firecrawl client: findTools lists tools per provider, scrape answers per provider/capability. */
function fakeAlexandria(
  tools: Record<string, FakeTool[]>,
  answers: (provider: string, capability: string, options: Record<string, unknown>) => unknown,
) {
  const scrapeCalls: { provider: string; capability: string; options: Record<string, unknown> }[] = [];
  let findCalls = 0;
  const client: AlexandriaClient = {
    findTools: async (opts) => {
      findCalls++;
      const provider = opts?.providers?.[0] ?? '';
      const list = (tools[provider] ?? []).filter((t) => !opts?.capabilities || opts.capabilities.includes(t.capability));
      return {
        level: 'tools',
        total: list.length,
        next: null,
        items: list.map((t) => ({ id: `${provider}/${t.capability}`, name: t.name, description: t.description, execute: { provider, capability: t.capability }, options: t.options })),
      } as never;
    },
    scrape: async (req) => {
      const { provider, capability, options = {} } = req.alexandria;
      scrapeCalls.push({ provider, capability, options });
      const out = answers(provider, capability, options);
      if (out instanceof Error) {
        return { scrapeId: 's', requestId: 'r', creditsCost: 0, alexandria: [{ error: { code: 'UPSTREAM', message: out.message } }] } as never;
      }
      return { scrapeId: 's', requestId: 'r', creditsCost: 1, alexandria: [{ provider, capability, creditsCost: 1, data: out }] } as never;
    },
  };
  return { client, scrapeCalls, findCalls: () => findCalls };
}

const XE_TOOLS: Record<string, FakeTool[]> = {
  'xe-com': [
    { capability: 'account-info', description: 'Account details', options: [{ name: 'id', required: true }] },
    {
      capability: 'convert-currency',
      name: 'Convert currency',
      description: 'Convert an amount between two currencies using the live mid-market rate',
      options: [
        { name: 'from', required: true },
        { name: 'to', required: true },
        { name: 'amount', required: true },
        { name: 'date' },
      ],
    },
  ],
};

describe('AlexandriaFx', () => {
  it('discovers the capability at runtime, maps options by name and returns the rate with source "xe"', async () => {
    const fake = fakeAlexandria(XE_TOOLS, () => ({ from: 'INR', to: 'USD', rate: 0.0113 }));
    const fx = new AlexandriaFx({ client: fake.client, providers: [{ slug: 'xe-com', source: 'xe' }] });
    const q = await fx.getUsdRate('inr', '2026-11-26');
    expect(q).toMatchObject({ rate: 0.0113, source: 'xe', asOf: '2026-11-26' });
    expect(fake.scrapeCalls[0]).toEqual({ provider: 'xe-com', capability: 'convert-currency', options: { from: 'INR', to: 'USD', amount: 1, date: '2026-11-26' } });
  });

  it('caches discovery and rates (one findTools, one scrape for repeated lookups)', async () => {
    const fake = fakeAlexandria(XE_TOOLS, () => ({ rate: 0.0113 }));
    const fx = new AlexandriaFx({ client: fake.client, providers: [{ slug: 'xe-com', source: 'xe' }] });
    await fx.getUsdRate('INR', '2026-11-26');
    await fx.getUsdRate('INR', '2026-11-26');
    await fx.getUsdRate('INR', '2026-11-27'); // new date: new rate, same discovery
    expect(fake.scrapeCalls).toHaveLength(2);
    expect(fake.findCalls()).toBe(1);
  });

  it('reads an ECB-style rate table and derives USD per unit via the cross rate', async () => {
    const fake = fakeAlexandria(
      { 'ecb-europa-eu': [{ capability: 'reference-rates', description: 'ECB euro foreign exchange reference rates', options: [{ name: 'base', required: true }, { name: 'quote' }] }] },
      () => ({ base: 'EUR', rates: { USD: 1.06, INR: 93.8 } }),
    );
    const fx = new AlexandriaFx({ client: fake.client, providers: [{ slug: 'ecb-europa-eu', source: 'ecb' }] });
    const q = await fx.getUsdRate('INR', null);
    expect(q.source).toBe('ecb');
    expect(q.rate).toBeCloseTo(1.06 / 93.8, 6);
  });

  it('falls through to the next provider when one errors', async () => {
    const fake = fakeAlexandria(
      { 'ecb-europa-eu': XE_TOOLS['xe-com']!, 'xe-com': XE_TOOLS['xe-com']! },
      (provider) => (provider === 'ecb-europa-eu' ? new Error('upstream 503') : { rate: 0.0114 }),
    );
    const fx = new AlexandriaFx({ client: fake.client });
    expect(await fx.getUsdRate('INR', null)).toMatchObject({ source: 'xe', rate: 0.0114 });
  });

  it('rejects an implausible rate (guards against garbage data)', async () => {
    const fake = fakeAlexandria(XE_TOOLS, () => ({ rate: 3 })); // INR can't be $3
    const fx = new AlexandriaFx({ client: fake.client, providers: [{ slug: 'xe-com', source: 'xe' }] });
    await expect(fx.getUsdRate('INR', null)).rejects.toThrow(/Alexandria FX unavailable/);
  });

  it('throws when no capability fits or the options cannot be mapped', async () => {
    const none = fakeAlexandria({ 'xe-com': [{ capability: 'weather', description: 'weather', options: [{ name: 'city', required: true }] }] }, () => ({}));
    await expect(new AlexandriaFx({ client: none.client, providers: [{ slug: 'xe-com', source: 'xe' }] }).getUsdRate('INR', null)).rejects.toThrow();
    const unmappable = fakeAlexandria({ 'xe-com': [{ capability: 'convert', description: 'convert rate', options: [{ name: 'mystery', required: true }] }] }, () => ({ rate: 0.0113 }));
    await expect(new AlexandriaFx({ client: unmappable.client, providers: [{ slug: 'xe-com', source: 'xe' }] }).getUsdRate('INR', null)).rejects.toThrow();
  });

  it('works through FallbackFxProvider -> fixed table, labelled fixed-fallback', async () => {
    const down = fakeAlexandria({}, () => ({}));
    const provider = new FallbackFxProvider(new AlexandriaFx({ client: down.client }), new FixedFxProvider());
    const { quote } = await resolveFx(provider, 'INR', '2026-11-26');
    expect(quote.source).toBe('fixed-fallback');
    expect(quote.rate).toBeGreaterThan(0);
  });
});

describe('resolveFx', () => {
  it('short-circuits USD without calling a provider', async () => {
    const boom = { name: 'boom', getUsdRate: async () => { throw new Error('should not be called'); } };
    expect((await resolveFx(boom, 'usd', null)).quote).toEqual({ rate: 1, source: 'identity' });
  });
  it('never throws: a failure becomes source "none" with the error text', async () => {
    const boom = { name: 'boom', getUsdRate: async () => { throw new Error('nope'); } };
    expect(await resolveFx(boom, 'INR', null)).toMatchObject({ quote: { rate: 0, source: 'none' }, error: 'nope' });
    const bad = { name: 'bad', getUsdRate: async () => ({ rate: -1, source: 'xe' as const }) };
    expect((await resolveFx(bad, 'INR', null)).quote.source).toBe('none');
  });
  it('FixedFxProvider errors on currencies it does not know', async () => {
    await expect(new FixedFxProvider().getUsdRate('ZZZ')).rejects.toThrow();
  });
});

describe('extractUsdRate', () => {
  it('handles direct and nested shapes', () => {
    expect(extractUsdRate({ rate: 0.0113 }, 'INR')).toBe(0.0113);
    expect(extractUsdRate({ data: { result: { mid: '0.0113' } } }, 'INR')).toBe(0.0113);
    expect(extractUsdRate({ converted_amount: 0.0113 }, 'INR')).toBe(0.0113);
    expect(extractUsdRate({ unrelated: 1 }, 'INR')).toBeNull();
  });
  it('handles rate tables for EUR (base currency absent from the table)', () => {
    expect(extractUsdRate({ base: 'EUR', rates: { USD: 1.07 } }, 'EUR')).toBeCloseTo(1.07);
  });
});

describe('buildOptions', () => {
  const tool = { provider: 'p', capability: 'c', options: [{ name: 'from_currency', required: true }, { name: 'to_currency', required: true }, { name: 'amount' }] };
  const roles = { from: /^from/i, to: /^to/i, amount: /^amount$/i };
  it('maps logical roles onto declared option names', () => {
    expect(buildOptions(tool, roles, { from: 'INR', to: 'USD', amount: 1 })).toEqual({ from_currency: 'INR', to_currency: 'USD', amount: 1 });
  });
  it('returns null when a required option cannot be filled or the tool declares none', () => {
    expect(buildOptions(tool, roles, { from: 'INR' })).toBeNull();
    expect(buildOptions({ provider: 'p', capability: 'c', options: [] }, roles, { from: 'INR' })).toBeNull();
  });
});

/* ------------------------------ sanctions ------------------------------ */

const OFAC_TOOLS: Record<string, FakeTool[]> = {
  'sanctionssearch-ofac-treas-gov': [
    { capability: 'sdn-search', description: 'Fuzzy search of the OFAC SDN sanctions list by entity name', options: [{ name: 'name', required: true }, { name: 'limit' }] },
  ],
};

describe('AlexandriaSanctions', () => {
  it('reports clear when the search returns nothing', async () => {
    const fake = fakeAlexandria(OFAC_TOOLS, () => ({ results: [] }));
    const res = await new AlexandriaSanctions({ client: fake.client }).checkVendor('Chai & Chill Café');
    expect(res).toMatchObject({ status: 'clear', matches: [], source: 'alexandria:sanctionssearch-ofac-treas-gov' });
    expect(fake.scrapeCalls[0]!.options).toMatchObject({ name: 'Chai & Chill Café', limit: 5 });
  });

  it('reports a match for high-score hits only', async () => {
    const fake = fakeAlexandria(OFAC_TOOLS, () => ({
      results: [
        { name: 'EVIL TRADING LLC', score: 97, program: 'SDGT' },
        { name: 'Evelyn Trading', score: 41 },
      ],
    }));
    const res = await new AlexandriaSanctions({ client: fake.client }).checkVendor('Evil Trading LLC');
    expect(res.status).toBe('match');
    expect(res.matches).toEqual([{ name: 'EVIL TRADING LLC', score: 0.97, list: 'SDGT' }]);
  });

  it('falls back to the next provider and throws (never "clear") when all are unavailable', async () => {
    const down = fakeAlexandria(OFAC_TOOLS, () => new Error('503'));
    await expect(new AlexandriaSanctions({ client: down.client }).checkVendor('Some Vendor')).rejects.toThrow(/unavailable/);
    await expect(new AlexandriaSanctions({ client: down.client }).checkVendor('ab')).rejects.toThrow(/too short/);
  });
});

describe('parseSanctionsMatches', () => {
  it('finds entries under common keys and normalises scores', () => {
    expect(parseSanctionsMatches({ matches: [{ caption: 'X Corp', matchScore: 0.95 }] }, 0.9)).toEqual([{ name: 'X Corp', score: 0.95 }]);
    expect(parseSanctionsMatches([{ name: 'Y' }], 0.9)).toEqual([{ name: 'Y' }]); // no score reported: kept for review
    expect(parseSanctionsMatches({ data: { entities: [{ name: 'Z', score: 50 }] } }, 0.9)).toEqual([]);
    expect(parseSanctionsMatches('garbage', 0.9)).toEqual([]);
  });
  it('sanitises names from the provider', () => {
    const [m] = parseSanctionsMatches([{ name: 'Bad‮ Name\u0000' + 'x'.repeat(200) }], 0.9);
    expect(m!.name.length).toBeLessThanOrEqual(80);
    expect(m!.name).not.toMatch(/[‮\u0000]/);
  });
});
