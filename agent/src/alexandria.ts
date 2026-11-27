/**
 * Firecrawl Alexandria providers: FX (ECB / XE) and vendor sanctions screening
 * (OFAC / OpenSanctions).
 *
 * Alexandria is a catalogue of structured-data tools. Capability names and
 * option names are NOT published on the providers page (research 02 F18), so we
 * discover them at runtime with `findTools` (free), pick the capability that
 * looks right, map our inputs onto its declared options by name, and cache the
 * result. Everything is defensive: any failure throws, and callers fall back
 * (fixed FX table, or sanctions = "skip", never "pass").
 *
 * STATUS: written against firecrawl@4.56.0 type declarations; NOT verified
 * against the live API (no key during development). See README "real vs mock".
 */
import type { AlexandriaScrapeData, FindToolsData, FindToolsOptions } from 'firecrawl';
import { FIXED_USD_RATES } from './fx';
import { safeText } from './text';
import type { FxProvider, FxQuote, FxSource, SanctionsProvider, SanctionsResult, SanctionsMatch } from './types';

/** The slice of the Firecrawl SDK Alexandria needs; lets tests inject a fake. */
export interface AlexandriaClient {
  findTools(options?: FindToolsOptions): Promise<FindToolsData>;
  scrape(request: { alexandria: { provider: string; capability: string; options?: Record<string, unknown> }; timeout?: number }): Promise<AlexandriaScrapeData>;
}

interface ToolOption {
  name: string;
  required?: boolean;
  type?: string;
}

interface ResolvedTool {
  provider: string;
  capability: string;
  options: ToolOption[];
}

type Roles = Record<string, RegExp>;

/* ------------------------------ discovery ------------------------------ */

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
}

function itemCapability(item: Record<string, unknown>): string | null {
  const exec = asRecord(item['execute']);
  const next = asRecord(item['next']);
  const cap = exec['capability'] ?? item['capability'] ?? next['capability'];
  return typeof cap === 'string' ? cap : null;
}

function itemOptions(item: Record<string, unknown>): ToolOption[] | null {
  const opts = item['options'];
  if (!Array.isArray(opts)) return null;
  return opts
    .map((o) => asRecord(o))
    .filter((o) => typeof o['name'] === 'string')
    .map((o) => ({ name: o['name'] as string, required: o['required'] === true, type: typeof o['type'] === 'string' ? (o['type'] as string) : undefined }));
}

function scoreItem(item: Record<string, unknown>, patterns: RegExp[]): number {
  const text = [itemCapability(item), item['name'], item['description'], item['label'], item['whenToUse']]
    .filter((x): x is string => typeof x === 'string')
    .join(' ');
  return patterns.reduce((s, p) => (p.test(text) ? s + 1 : s), 0);
}

/** Find the best-matching capability of a provider and its options. Returns null when nothing fits. */
export async function discoverTool(
  client: AlexandriaClient,
  provider: string,
  patterns: RegExp[],
): Promise<ResolvedTool | null> {
  const found = await client.findTools({ providers: [provider], level: 'tools', expand: ['options'], limit: 50 });
  let best: { item: Record<string, unknown>; cap: string; score: number } | null = null;
  for (const raw of found.items ?? []) {
    const item = asRecord(raw);
    const cap = itemCapability(item);
    if (!cap) continue;
    const score = scoreItem(item, patterns);
    if (score > 0 && (!best || score > best.score)) best = { item, cap, score };
  }
  if (!best) return null;
  let options = itemOptions(best.item);
  if (!options) {
    const detail = await client.findTools({ providers: [provider], capabilities: [best.cap], level: 'tools', expand: ['options'], limit: 5 });
    const hit = (detail.items ?? []).map(asRecord).find((i) => itemCapability(i) === best.cap);
    options = (hit && itemOptions(hit)) ?? [];
  }
  return { provider, capability: best.cap, options };
}

/** Map our logical inputs onto the tool's declared option names. Returns null if a required option cannot be filled. */
export function buildOptions(
  tool: ResolvedTool,
  roles: Roles,
  values: Record<string, string | number | undefined>,
): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  const used = new Set<string>();
  for (const [role, pattern] of Object.entries(roles)) {
    const value = values[role];
    if (value === undefined) continue;
    const opt = tool.options.find((o) => !used.has(o.name) && pattern.test(o.name));
    if (opt) {
      out[opt.name] = value;
      used.add(opt.name);
    }
  }
  for (const o of tool.options) {
    if (o.required && !(o.name in out)) return null;
  }
  // If the tool declared no options at all we cannot know where to put inputs.
  if (tool.options.length === 0) return null;
  return out;
}

async function runTool(client: AlexandriaClient, tool: ResolvedTool, options: Record<string, unknown>, timeoutMs: number): Promise<unknown> {
  const res = await client.scrape({
    alexandria: { provider: tool.provider, capability: tool.capability, options },
    timeout: timeoutMs,
  });
  const first = res.alexandria?.[0];
  if (!first) throw new Error('alexandria returned no result');
  if (first.error) throw new Error(`alexandria ${tool.provider}/${tool.capability}: ${first.error.code}: ${first.error.message}`);
  return (first as { data?: unknown }).data;
}

/* --------------------------------- FX ---------------------------------- */

const FX_PATTERNS = [/rate/i, /convert/i, /exchange/i, /cross/i];
const FX_ROLES: Roles = {
  from: /^(from|source|base|from_?currency|currency_?from|base_?currency|sell)$/i,
  to: /^(to|target|quote|to_?currency|currency_?to|quote_?currency|counter|buy)$/i,
  amount: /^(amount|value|quantity)$/i,
  date: /^(date|as_?of|on|day)$/i,
};

function numeric(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

/** Search a nested value for a numeric field whose key matches `keys` (breadth-first, shallow keys win). */
function findNumber(data: unknown, keys: RegExp, maxDepth = 4): number | null {
  let level: unknown[] = [data];
  for (let depth = 0; depth <= maxDepth && level.length; depth++) {
    const next: unknown[] = [];
    for (const node of level) {
      if (Array.isArray(node)) {
        next.push(...node.slice(0, 20));
      } else if (node && typeof node === 'object') {
        for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
          if (keys.test(k)) {
            const n = numeric(v);
            if (n !== null) return n;
          }
          if (v && typeof v === 'object') next.push(v);
        }
      }
    }
    level = next;
  }
  return null;
}

/** Pull "USD per 1 unit of `from`" out of an arbitrary tool response. Exported for tests. */
export function extractUsdRate(data: unknown, from: string): number | null {
  const d = asRecord(data);
  // Rate-table shape: { base, rates: { USD: 1.08, INR: 95.4, ... } }
  for (const key of ['rates', 'conversion_rates', 'cross_rates']) {
    const table = asRecord(d[key] ?? asRecord(d['data'])[key]);
    const usd = numeric(table['USD']);
    if (usd !== null) {
      const fromRate = from === 'EUR' && table['EUR'] === undefined ? 1 : numeric(table[from]);
      const base = String(d['base'] ?? asRecord(d['data'])['base'] ?? '').toUpperCase();
      if (fromRate !== null && fromRate > 0) return usd / fromRate;
      if (base === from) return usd;
    }
  }
  // Direct pair shape: { rate: 0.0113 } / { result: .. } / { converted_amount: .. } (we ask for amount = 1).
  const direct = findNumber(data, /^(rate|exchange_?rate|mid_?market_?rate|mid|midmarket|converted_?amount|to_?amount|result)$/i);
  return direct;
}

/** A provider quote is rejected if it is wildly off our fixed table (guards against garbage / injected data). */
function plausible(currency: string, rate: number): boolean {
  if (!Number.isFinite(rate) || rate <= 0) return false;
  const ref = FIXED_USD_RATES[currency];
  if (!ref) return true;
  return rate > ref * 0.65 && rate < ref * 1.35;
}

export interface AlexandriaFxOptions {
  client: AlexandriaClient;
  /** Providers tried in order. */
  providers?: { slug: string; source: FxSource }[];
  timeoutMs?: number;
  cacheTtlMs?: number;
}

export class AlexandriaFx implements FxProvider {
  readonly name = 'alexandria-fx';
  private readonly client: AlexandriaClient;
  private readonly providers: { slug: string; source: FxSource }[];
  private readonly timeoutMs: number;
  private readonly cacheTtlMs: number;
  private readonly tools = new Map<string, { at: number; tool: ResolvedTool | null }>();
  private readonly rates = new Map<string, { at: number; quote: FxQuote }>();

  constructor(opts: AlexandriaFxOptions) {
    this.client = opts.client;
    this.providers = opts.providers ?? [
      { slug: 'ecb-europa-eu', source: 'ecb' },
      { slug: 'xe-com', source: 'xe' },
    ];
    this.timeoutMs = opts.timeoutMs ?? 20_000;
    this.cacheTtlMs = opts.cacheTtlMs ?? 6 * 60 * 60 * 1000;
  }

  private async toolFor(slug: string): Promise<ResolvedTool | null> {
    const hit = this.tools.get(slug);
    if (hit && Date.now() - hit.at < (hit.tool ? 3_600_000 : 300_000)) return hit.tool;
    const tool = await discoverTool(this.client, slug, FX_PATTERNS);
    this.tools.set(slug, { at: Date.now(), tool });
    return tool;
  }

  async getUsdRate(currency: string, date: string | null): Promise<FxQuote> {
    const cur = currency.toUpperCase();
    const cacheKey = `${cur}|${date ?? ''}`;
    const cached = this.rates.get(cacheKey);
    if (cached && Date.now() - cached.at < this.cacheTtlMs) return cached.quote;

    const errors: string[] = [];
    for (const p of this.providers) {
      try {
        const tool = await this.toolFor(p.slug);
        if (!tool) throw new Error('no suitable capability discovered');
        const options = buildOptions(tool, FX_ROLES, { from: cur, to: 'USD', amount: 1, date: date ?? undefined });
        if (!options) throw new Error('could not map inputs onto the capability options');
        const data = await runTool(this.client, tool, options, this.timeoutMs);
        const rate = extractUsdRate(data, cur);
        if (rate === null || !plausible(cur, rate)) throw new Error('response had no plausible rate');
        const quote: FxQuote = { rate, source: p.source, ...(date ? { asOf: date } : {}) };
        this.rates.set(cacheKey, { at: Date.now(), quote });
        return quote;
      } catch (err) {
        errors.push(`${p.slug}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    throw new Error(`Alexandria FX unavailable (${errors.join('; ')})`);
  }
}

/* ------------------------------- sanctions ------------------------------ */

const SANCTIONS_PATTERNS = [/search/i, /screen/i, /match/i, /sdn/i, /sanction/i, /entit/i];
const SANCTIONS_ROLES: Roles = {
  name: /^(name|query|q|entity|entity_?name|search|search_?term|term|keywords?|text)$/i,
  limit: /^(limit|max_?results|top)$/i,
};

function asArray(data: unknown): unknown[] {
  if (Array.isArray(data)) return data;
  const d = asRecord(data);
  for (const k of ['results', 'matches', 'entities', 'hits', 'items', 'records', 'data']) {
    const v = d[k];
    if (Array.isArray(v)) return v;
    if (v && typeof v === 'object') {
      const inner = asArray(v);
      if (inner.length) return inner;
    }
  }
  return [];
}

/** Parse a sanctions-search response into candidate matches. Exported for tests. */
export function parseSanctionsMatches(data: unknown, minScore: number): SanctionsMatch[] {
  const out: SanctionsMatch[] = [];
  for (const entry of asArray(data).slice(0, 25)) {
    const e = asRecord(entry);
    const name = ['name', 'entity_name', 'caption', 'full_name', 'fullName', 'title']
      .map((k) => e[k])
      .find((v): v is string => typeof v === 'string');
    if (!name) continue;
    let score = ['score', 'match_score', 'matchScore', 'similarity', 'confidence']
      .map((k) => numeric(e[k]))
      .find((v): v is number => v !== null);
    if (score !== undefined && score > 1) score = score / 100;
    if (score !== undefined && score < minScore) continue;
    const list = ['list', 'program', 'dataset', 'source']
      .map((k) => e[k])
      .find((v): v is string => typeof v === 'string');
    out.push({
      name: safeText(name, 80),
      ...(score !== undefined ? { score: Math.round(score * 100) / 100 } : {}),
      ...(list ? { list: safeText(list, 40) } : {}),
    });
  }
  return out.slice(0, 5);
}

export interface AlexandriaSanctionsOptions {
  client: AlexandriaClient;
  /** Providers tried in order; the first that answers wins. */
  providers?: string[];
  minScore?: number;
  timeoutMs?: number;
}

export class AlexandriaSanctions implements SanctionsProvider {
  readonly name = 'alexandria-sanctions';
  private readonly client: AlexandriaClient;
  private readonly providers: string[];
  private readonly minScore: number;
  private readonly timeoutMs: number;
  private readonly tools = new Map<string, { at: number; tool: ResolvedTool | null }>();

  constructor(opts: AlexandriaSanctionsOptions) {
    this.client = opts.client;
    this.providers = opts.providers ?? ['sanctionssearch-ofac-treas-gov', 'opensanctions-org'];
    this.minScore = opts.minScore ?? 0.9;
    this.timeoutMs = opts.timeoutMs ?? 20_000;
  }

  private async toolFor(slug: string): Promise<ResolvedTool | null> {
    const hit = this.tools.get(slug);
    if (hit && Date.now() - hit.at < (hit.tool ? 3_600_000 : 300_000)) return hit.tool;
    const tool = await discoverTool(this.client, slug, SANCTIONS_PATTERNS);
    this.tools.set(slug, { at: Date.now(), tool });
    return tool;
  }

  async checkVendor(vendor: string): Promise<SanctionsResult> {
    const name = safeText(vendor, 100);
    if (name.length < 3) throw new Error('vendor name too short to screen');
    const errors: string[] = [];
    for (const slug of this.providers) {
      try {
        const tool = await this.toolFor(slug);
        if (!tool) throw new Error('no suitable capability discovered');
        const options = buildOptions(tool, SANCTIONS_ROLES, { name, limit: 5 });
        if (!options || !Object.keys(options).some((k) => SANCTIONS_ROLES['name']!.test(k))) {
          throw new Error('could not map the vendor name onto the capability options');
        }
        const data = await runTool(this.client, tool, options, this.timeoutMs);
        const matches = parseSanctionsMatches(data, this.minScore);
        return { status: matches.length > 0 ? 'match' : 'clear', matches, source: `alexandria:${slug}` };
      } catch (err) {
        errors.push(`${slug}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    throw new Error(`Alexandria sanctions unavailable (${errors.join('; ')})`);
  }
}
