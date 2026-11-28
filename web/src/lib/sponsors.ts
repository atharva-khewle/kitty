/**
 * Sponsor-earmarked deposits: validation helpers and the attribution rule. PURE and DETERMINISTIC (no I/O, no clock,
 * no randomness), so the API, the proof page, the printable report, the CSV and the local check all run the very same
 * function over the same public data and must agree to the micro-USDC.
 *
 * On chain a club's vault is ONE pool of USDC. A deposit can carry a sponsor tag (an SPL Memo in the deposit's own
 * transaction, see sponsor-memo.ts). "What did MY money pay for?" is therefore an accounting view over that pool,
 * computed by the published rule below, never an on-chain fact.
 */

export const UNATTRIBUTED_NAME = "Unattributed";
export const UNATTRIBUTED_SLUG = "unattributed";
export const SPONSOR_NAME_MAX = 48;

/** The label shown wherever sponsor figures appear. */
export const ACCOUNTING_NOTE =
  "Accounting view. On chain the vault is one pool; each deposit's sponsor tag is a memo in its transaction, and the split is computed by a published rule.";

/** The rule, in one sentence (the unit tests pin the implementation to it). */
export const ATTRIBUTION_RULE =
  "Paid claims are replayed in time order: each is charged first to deposits earmarked for its category, then to general (no earmark) deposits, split pro-rata by remaining balance in whole micro-USDC (largest remainder, ties by sponsor slug), and any remainder is Unattributed.";

// ───────────────────────────── names, slugs, earmarks ─────────────────────────────

/** 32-bit FNV-1a, hex. Only used to give names without any latin letters or digits a stable slug. */
function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/**
 * URL-safe identity of a sponsor: lower-case ASCII letters and digits separated by single dashes ("Campus Tech Fund" ->
 * "campus-tech-fund"). Two names that differ only in case, accents or punctuation are the SAME sponsor. A name with
 * no latin letters or digits at all gets `s-<hash>` so it still has a stable slug.
 */
export function sponsorSlug(name: string): string {
  const base = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return base || `s-${fnv1a(name.trim().toLowerCase().normalize("NFC"))}`;
}

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

/** Trimmed, 1..48 characters, plain text (no control / invisible characters, no angle brackets), not the reserved "Unattributed". */
export function checkSponsorName(raw: unknown): Checked<string> {
  if (typeof raw !== "string") return { ok: false, error: "Sponsor name is required." };
  const name = raw.trim();
  if (!name) return { ok: false, error: "Sponsor name is required." };
  if ([...name].length > SPONSOR_NAME_MAX) return { ok: false, error: `Sponsor name must be at most ${SPONSOR_NAME_MAX} characters.` };
  if (/[\p{C}\p{Zl}\p{Zp}]/u.test(name)) return { ok: false, error: "Sponsor name must be plain text (no control or invisible characters)." };
  if (/[<>]/.test(name)) return { ok: false, error: "Sponsor name must be plain text (no < or >)." };
  if (sponsorSlug(name) === UNATTRIBUTED_SLUG) return { ok: false, error: `"${UNATTRIBUTED_NAME}" is reserved for deposits without a sponsor tag. Use the sponsor's real name.` };
  return { ok: true, value: name };
}

/** Earmark = distinct category ids (0..255, the program's u8), sorted. Empty = any category. Unknown ids are rejected when `known` is given. */
export function checkEarmark(raw: unknown, known?: readonly number[]): Checked<number[]> {
  if (raw === undefined || raw === null) return { ok: true, value: [] };
  if (!Array.isArray(raw)) return { ok: false, error: "Earmark must be a list of category ids." };
  if (raw.length > 32) return { ok: false, error: "Earmark lists too many categories." };
  const ids = new Set<number>();
  for (const v of raw) {
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 255) return { ok: false, error: "Earmark entries must be category ids (whole numbers 0 to 255)." };
    if (known && !known.includes(v)) return { ok: false, error: `Category ${v} does not exist in this club, so it cannot be earmarked.` };
    ids.add(v);
  }
  return { ok: true, value: [...ids].sort((a, b) => a - b) };
}

/** True when `a` and `b` are the same set of category ids. */
export function sameEarmark(a: readonly number[], b: readonly number[]): boolean {
  const x = [...new Set(a)].sort((p, q) => p - q);
  const y = [...new Set(b)].sort((p, q) => p - q);
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

// ───────────────────────────── attribution ─────────────────────────────

export interface DepositInput {
  id: string;
  /** ISO string or epoch milliseconds */
  at: string | number;
  /** sponsor display name (identity is its slug) */
  sponsor: string;
  amountMinor: number;
  /** category ids this deposit may pay for; empty = general (any category) */
  earmark: readonly number[];
}

export interface PaidClaimInput {
  id: string;
  /** when the claim was paid: ISO string or epoch milliseconds */
  at: string | number;
  categoryId: number;
  amountMinor: number;
}

export interface ClaimShare {
  claimId: string;
  at: number;
  categoryId: number;
  /** the part of this claim attributed to the sponsor (micro-USDC) */
  amountMinor: number;
}

export interface CategorySpend {
  categoryId: number;
  amountMinor: number;
}

export interface SponsorSummary {
  slug: string;
  name: string;
  depositedMinor: number;
  attributedMinor: number;
  remainingMinor: number;
  spendByCategory: CategorySpend[];
  /** one entry per claim this sponsor's money paid for (time order) */
  claims: ClaimShare[];
  depositIds: string[];
}

export interface Attribution {
  /** biggest depositor first, then by slug */
  sponsors: SponsorSummary[];
  /** spend that no recorded deposit could cover at the time the claim was paid */
  unattributed: { amountMinor: number; spendByCategory: CategorySpend[]; claims: ClaimShare[] };
  totals: { depositedMinor: number; paidMinor: number; attributedMinor: number; unattributedMinor: number; remainingMinor: number };
}

interface Acc {
  slug: string;
  name: string;
  deposited: bigint;
  attributed: bigint;
  byCategory: Map<number, bigint>;
  claims: Map<string, ClaimShare>;
  depositIds: string[];
}

interface Lot {
  seq: number;
  acc: Acc;
  earmark: ReadonlySet<number>;
  remaining: bigint;
}

type Step = { t: number; order: 0 | 1; id: string; seq: number } & (
  | { kind: "deposit"; deposit: DepositInput }
  | { kind: "claim"; claim: PaidClaimInput }
);

function timeOf(at: string | number, what: string): number {
  const t = typeof at === "number" ? at : Date.parse(at);
  if (!Number.isFinite(t)) throw new RangeError(`${what}: invalid time ${String(at)}`);
  return t;
}

function amountOf(n: number, what: string): bigint {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`${what}: amount must be a non-negative safe integer, got ${String(n)}`);
  return BigInt(n);
}

/**
 * Split `amount` over `lots` pro-rata by remaining balance, in whole units. `amount` must be below the lots' total
 * (the caller handles the exhausting case). Largest-remainder method: everyone gets floor(amount * r / R), the
 * leftover units go one each to the biggest fractional parts, ties by sponsor slug then deposit order.
 */
function splitProRata(amount: bigint, lots: Lot[]): { lot: Lot; take: bigint }[] {
  const pool = lots.reduce((a, l) => a + l.remaining, 0n);
  const rows = lots.map((lot) => {
    const num = amount * lot.remaining;
    return { lot, take: num / pool, frac: num % pool };
  });
  let leftover = amount - rows.reduce((a, r) => a + r.take, 0n);
  const order = [...rows].sort((a, b) => (a.frac === b.frac ? 0 : a.frac > b.frac ? -1 : 1) || (a.lot.acc.slug < b.lot.acc.slug ? -1 : a.lot.acc.slug > b.lot.acc.slug ? 1 : 0) || a.lot.seq - b.lot.seq);
  for (const r of order) {
    if (leftover <= 0n) break;
    r.take += 1n;
    leftover -= 1n;
  }
  return rows;
}

/** Charge up to `amount` against `lots` (all with a positive balance); returns the part actually covered. */
function charge(amount: bigint, lots: Lot[], onTake: (lot: Lot, take: bigint) => void): bigint {
  if (amount <= 0n || lots.length === 0) return 0n;
  const pool = lots.reduce((a, l) => a + l.remaining, 0n);
  const parts = pool <= amount ? lots.map((lot) => ({ lot, take: lot.remaining })) : splitProRata(amount, lots);
  let covered = 0n;
  for (const { lot, take } of parts) {
    if (take <= 0n) continue;
    lot.remaining -= take;
    covered += take;
    onTake(lot, take);
  }
  return covered;
}

function bump(map: Map<number, bigint>, key: number, by: bigint) {
  map.set(key, (map.get(key) ?? 0n) + by);
}

function spendRows(m: Map<number, bigint>): CategorySpend[] {
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([categoryId, v]) => ({ categoryId, amountMinor: Number(v) }));
}

/**
 * Attribute every paid claim to the sponsors whose money paid for it.
 *
 *   - Deposits and paid claims are merged into one timeline (by time; at the same instant a deposit comes before a
 *     claim; then by id), so the result does not depend on the order the arrays were passed in.
 *   - A claim is charged to the balances that exist WHEN IT IS PAID: later deposits never pay for earlier claims.
 *   - Step 1: deposits whose earmark includes the claim's category, pro-rata by remaining balance.
 *   - Step 2: general deposits (empty earmark), pro-rata by remaining balance.
 *   - Whatever is still uncovered is Unattributed.
 *   - All arithmetic is integer micro-USDC (BigInt); rounding leftovers go to the largest fractional parts, ties by
 *     sponsor slug, so the parts always add up to the claim exactly.
 * Deposits of one sponsor (same slug) are summed into one entry; the first name seen is its display name.
 */
export function attributeSpend(deposits: readonly DepositInput[], paidClaims: readonly PaidClaimInput[]): Attribution {
  const steps: Step[] = [];
  deposits.forEach((d, i) => steps.push({ t: timeOf(d.at, `deposit ${d.id}`), order: 0, id: d.id, seq: i, kind: "deposit", deposit: d }));
  paidClaims.forEach((c, i) => steps.push({ t: timeOf(c.at, `claim ${c.id}`), order: 1, id: c.id, seq: i, kind: "claim", claim: c }));
  steps.sort((a, b) => a.t - b.t || a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) || a.seq - b.seq);

  const accs = new Map<string, Acc>();
  const lots: Lot[] = [];
  const unattributed = { total: 0n, byCategory: new Map<number, bigint>(), claims: [] as ClaimShare[] };
  let paidTotal = 0n;
  let lotSeq = 0;

  for (const s of steps) {
    if (s.kind === "deposit") {
      const d = s.deposit;
      const amount = amountOf(d.amountMinor, `deposit ${d.id}`);
      if (amount === 0n) continue;
      const slug = sponsorSlug(d.sponsor);
      let acc = accs.get(slug);
      if (!acc) {
        acc = { slug, name: d.sponsor.trim() || d.sponsor, deposited: 0n, attributed: 0n, byCategory: new Map(), claims: new Map(), depositIds: [] };
        accs.set(slug, acc);
      }
      acc.deposited += amount;
      acc.depositIds.push(d.id);
      lots.push({ seq: lotSeq++, acc, earmark: new Set(d.earmark), remaining: amount });
      continue;
    }

    const c = s.claim;
    const amount = amountOf(c.amountMinor, `claim ${c.id}`);
    if (amount === 0n) continue;
    paidTotal += amount;
    const take = (lot: Lot, part: bigint) => {
      const acc = lot.acc;
      acc.attributed += part;
      bump(acc.byCategory, c.categoryId, part);
      const prev = acc.claims.get(c.id);
      if (prev) prev.amountMinor += Number(part);
      else acc.claims.set(c.id, { claimId: c.id, at: s.t, categoryId: c.categoryId, amountMinor: Number(part) });
    };
    const bySlugThenSeq = (a: Lot, b: Lot) => (a.acc.slug < b.acc.slug ? -1 : a.acc.slug > b.acc.slug ? 1 : 0) || a.seq - b.seq;
    const earmarked = lots.filter((l) => l.remaining > 0n && l.earmark.size > 0 && l.earmark.has(c.categoryId)).sort(bySlugThenSeq);
    let left = amount - charge(amount, earmarked, take);
    if (left > 0n) {
      const general = lots.filter((l) => l.remaining > 0n && l.earmark.size === 0).sort(bySlugThenSeq);
      left -= charge(left, general, take);
    }
    if (left > 0n) {
      unattributed.total += left;
      bump(unattributed.byCategory, c.categoryId, left);
      unattributed.claims.push({ claimId: c.id, at: s.t, categoryId: c.categoryId, amountMinor: Number(left) });
    }
  }

  const sponsors: SponsorSummary[] = [...accs.values()]
    .map((a) => ({
      slug: a.slug,
      name: a.name,
      depositedMinor: Number(a.deposited),
      attributedMinor: Number(a.attributed),
      remainingMinor: Number(a.deposited - a.attributed),
      spendByCategory: spendRows(a.byCategory),
      claims: [...a.claims.values()],
      depositIds: a.depositIds,
    }))
    .sort((a, b) => b.depositedMinor - a.depositedMinor || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));

  const depositedTotal = [...accs.values()].reduce((a, x) => a + x.deposited, 0n);
  const attributedTotal = [...accs.values()].reduce((a, x) => a + x.attributed, 0n);
  return {
    sponsors,
    unattributed: { amountMinor: Number(unattributed.total), spendByCategory: spendRows(unattributed.byCategory), claims: unattributed.claims },
    totals: {
      depositedMinor: Number(depositedTotal),
      paidMinor: Number(paidTotal),
      attributedMinor: Number(attributedTotal),
      unattributedMinor: Number(unattributed.total),
      remainingMinor: Number(depositedTotal - attributedTotal),
    },
  };
}

// ───────────────────────────── the public view (API / pages / CSV) ─────────────────────────────

/** One recorded deposit, as the public may see it. */
export interface SponsorDeposit {
  id: string;
  /** ISO time the deposit was recorded */
  at: string;
  sponsor: string;
  slug: string;
  amountMinor: number;
  /** category ids it may pay for; empty = any */
  earmark: number[];
  txSig: string | null;
  /** the sponsor memo text as it sits in the deposit transaction (null: untagged, or simulated so there is no transaction) */
  memo: string | null;
  simulated: boolean;
}

/** Public facts about a PAID claim that sponsor money was charged to (never notes, member identity or receipt files). */
export interface SponsorClaimInfo {
  id: string;
  vendor: string | null;
  receiptDate: string | null;
  categoryId: number;
  amountMinor: number;
  status: string;
  /** when it was paid (the time the attribution replay uses) */
  paidAt: string;
  txPay: string | null;
  verdictHash: string | null;
  simulated: boolean;
}

export interface SponsorView {
  club: { id: string; name: string; pda: string | null; mint: string | null };
  categories: { id: number; name: string }[];
  note: string;
  rule: string;
  attribution: Attribution;
  /** every recorded deposit, oldest first */
  deposits: SponsorDeposit[];
  /** the paid claims, by id */
  claims: Record<string, SponsorClaimInfo>;
  /** the vault as the chain says (null when the chain is not readable or not live) */
  chain: { depositedMinor: number; paidMinor: number; vaultMinor: number } | null;
  /** chain total deposited minus the deposits recorded here; above zero means some deposit was never recorded (so it is in no sponsor's total) */
  unrecordedDepositMinor: number;
  generatedAt: string;
}
