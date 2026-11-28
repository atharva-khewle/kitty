/**
 * Unit checks for the sponsor attribution rule (src/lib/sponsors.ts) and the sponsor memo format
 * (src/lib/sponsor-memo.ts). Pure: no chain, no database, no app.
 *
 *   cd web && npm run test:sponsors        (exits 1 on the first failure)
 */
import assert from "node:assert/strict";
import { attributeSpend, checkEarmark, checkSponsorName, sponsorSlug, type Attribution, type DepositInput, type PaidClaimInput } from "@/lib/sponsors";
import { SPONSOR_MEMO_MAX_BYTES, byteLength, encodeSponsorMemo, memoInstruction, parseSponsorMemo } from "@/lib/sponsor-memo";

const U = (n: number) => Math.round(n * 1_000_000);
const FOOD = 0;
const TRAVEL = 3;
const T0 = Date.parse("2026-01-01T00:00:00Z");
const at = (min: number) => T0 + min * 60_000;

let n = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    n++;
    console.log(`  PASS ${name}`);
  } catch (e) {
    console.log(`  FAIL ${name}\n       ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}

const dep = (id: string, min: number, sponsor: string, usdc: number, earmark: number[] = []): DepositInput => ({ id, at: at(min), sponsor, amountMinor: U(usdc), earmark });
const claim = (id: string, min: number, categoryId: number, usdc: number): PaidClaimInput => ({ id, at: at(min), categoryId, amountMinor: U(usdc) });
const sp = (a: Attribution, slug: string) => {
  const s = a.sponsors.find((x) => x.slug === slug);
  assert.ok(s, `sponsor ${slug} missing`);
  return s;
};

/** invariants that must hold for ANY input */
function invariants(a: Attribution, deposits: readonly DepositInput[], claims: readonly PaidClaimInput[]) {
  const paid = claims.reduce((s, c) => s + c.amountMinor, 0);
  const dep = deposits.reduce((s, d) => s + d.amountMinor, 0);
  assert.equal(a.totals.paidMinor, paid, "totals.paid");
  assert.equal(a.totals.depositedMinor, dep, "totals.deposited");
  assert.equal(a.totals.attributedMinor + a.totals.unattributedMinor, paid, "attributed + unattributed == paid");
  assert.equal(a.totals.remainingMinor, dep - a.totals.attributedMinor, "remaining == deposited - attributed");
  for (const s of a.sponsors) {
    assert.ok(s.attributedMinor <= s.depositedMinor, `${s.slug}: attributed above deposited`);
    assert.equal(s.remainingMinor, s.depositedMinor - s.attributedMinor, `${s.slug}: remaining`);
    assert.equal(s.spendByCategory.reduce((x, c) => x + c.amountMinor, 0), s.attributedMinor, `${s.slug}: category split sums to attributed`);
    assert.equal(s.claims.reduce((x, c) => x + c.amountMinor, 0), s.attributedMinor, `${s.slug}: claim list sums to attributed`);
  }
  // every claim is fully accounted for: sponsor shares + unattributed share == claim amount
  for (const c of claims) {
    let got = a.unattributed.claims.filter((x) => x.claimId === c.id).reduce((x, y) => x + y.amountMinor, 0);
    for (const s of a.sponsors) got += s.claims.filter((x) => x.claimId === c.id).reduce((x, y) => x + y.amountMinor, 0);
    assert.equal(got, c.amountMinor, `claim ${c.id} is not fully accounted for`);
  }
}

console.log("attribution");

test("single sponsor pays for everything it can", () => {
  const d = [dep("d1", 0, "Campus Tech Fund", 1000)];
  const c = [claim("c1", 10, FOOD, 12.4), claim("c2", 20, TRAVEL, 15)];
  const a = attributeSpend(d, c);
  invariants(a, d, c);
  const s = sp(a, "campus-tech-fund");
  assert.equal(s.depositedMinor, U(1000));
  assert.equal(s.attributedMinor, U(27.4));
  assert.equal(s.remainingMinor, U(972.6));
  assert.deepEqual(s.spendByCategory, [
    { categoryId: FOOD, amountMinor: U(12.4) },
    { categoryId: TRAVEL, amountMinor: U(15) },
  ]);
  assert.deepEqual(s.claims.map((x) => [x.claimId, x.amountMinor]), [["c1", U(12.4)], ["c2", U(15)]]);
  assert.equal(a.unattributed.amountMinor, 0);
});

test("two general sponsors split a claim pro-rata by remaining balance", () => {
  const d = [dep("d1", 0, "Campus Tech Fund", 600), dep("d2", 1, "Alumni Circle", 400)];
  const c = [claim("c1", 10, FOOD, 100), claim("c2", 20, FOOD, 50)];
  const a = attributeSpend(d, c);
  invariants(a, d, c);
  // c1: 60 / 40. Remaining 540 / 360 (same 3:2 ratio), so c2: 30 / 20.
  assert.equal(sp(a, "campus-tech-fund").attributedMinor, U(90));
  assert.equal(sp(a, "alumni-circle").attributedMinor, U(60));
  assert.equal(sp(a, "campus-tech-fund").remainingMinor, U(510));
  assert.equal(sp(a, "alumni-circle").remainingMinor, U(340));
});

test("pro-rata follows the REMAINING balance, not the original deposit", () => {
  // A paid a Food-only claim earlier (earmarked), so A's general balance is untouched; use two general sponsors with different histories instead
  const d = [dep("d1", 0, "Aaa", 100), dep("d2", 5, "Bbb", 100)];
  const c = [claim("c1", 1, FOOD, 60), /* only Aaa exists at t=1 */ claim("c2", 10, FOOD, 60)];
  const a = attributeSpend(d, c);
  invariants(a, d, c);
  // c1 at t=1: only Aaa (60 of 100). c2 at t=10: Aaa has 40 left, Bbb 100 -> pro-rata 40:100 of 60 = 17.142857 / 42.857143
  assert.equal(sp(a, "aaa").attributedMinor, U(60) + 17_142_857);
  assert.equal(sp(a, "bbb").attributedMinor, 42_857_143);
});

test("earmarked deposits pay for their category first, general money is left alone", () => {
  const d = [dep("d1", 0, "Campus Tech Fund", 1000), dep("d2", 1, "Alumni Circle", 500, [FOOD])];
  const c = [claim("c1", 10, FOOD, 100), claim("c2", 20, TRAVEL, 100)];
  const a = attributeSpend(d, c);
  invariants(a, d, c);
  const alumni = sp(a, "alumni-circle");
  const campus = sp(a, "campus-tech-fund");
  assert.equal(alumni.attributedMinor, U(100), "Food claim is charged to the Food earmark");
  assert.deepEqual(alumni.spendByCategory, [{ categoryId: FOOD, amountMinor: U(100) }]);
  assert.equal(campus.attributedMinor, U(100), "Travel claim cannot touch the Food earmark");
  assert.deepEqual(campus.spendByCategory, [{ categoryId: TRAVEL, amountMinor: U(100) }]);
  assert.equal(alumni.remainingMinor, U(400));
});

test("an exhausted earmark spills over to general sponsors", () => {
  const d = [dep("d1", 0, "Campus Tech Fund", 1000), dep("d2", 1, "Alumni Circle", 50, [FOOD])];
  const c = [claim("c1", 10, FOOD, 80), claim("c2", 20, FOOD, 10)];
  const a = attributeSpend(d, c);
  invariants(a, d, c);
  const alumni = sp(a, "alumni-circle");
  const campus = sp(a, "campus-tech-fund");
  assert.equal(alumni.attributedMinor, U(50));
  assert.equal(alumni.remainingMinor, 0);
  assert.equal(campus.attributedMinor, U(30) + U(10));
  assert.deepEqual(campus.claims.map((x) => [x.claimId, x.amountMinor]), [["c1", U(30)], ["c2", U(10)]]);
});

test("several earmarked sponsors share an earmarked claim pro-rata", () => {
  const d = [dep("d1", 0, "Alumni Circle", 300, [FOOD]), dep("d2", 0, "Chai Guild", 100, [FOOD, TRAVEL]), dep("d3", 0, "General Pot", 1000)];
  const c = [claim("c1", 10, FOOD, 80)];
  const a = attributeSpend(d, c);
  invariants(a, d, c);
  assert.equal(sp(a, "alumni-circle").attributedMinor, U(60));
  assert.equal(sp(a, "chai-guild").attributedMinor, U(20));
  assert.equal(sp(a, "general-pot").attributedMinor, 0);
});

test("nothing deposited yet: the claim is Unattributed, and a later deposit does not pay for it", () => {
  const d = [dep("d1", 30, "Campus Tech Fund", 500)];
  const c = [claim("c1", 10, FOOD, 40)];
  const a = attributeSpend(d, c);
  invariants(a, d, c);
  assert.equal(a.unattributed.amountMinor, U(40));
  assert.deepEqual(a.unattributed.claims.map((x) => [x.claimId, x.amountMinor]), [["c1", U(40)]]);
  assert.equal(sp(a, "campus-tech-fund").attributedMinor, 0);
  assert.equal(sp(a, "campus-tech-fund").remainingMinor, U(500));
  // and with no deposits at all
  const none = attributeSpend([], c);
  invariants(none, [], c);
  assert.equal(none.sponsors.length, 0);
  assert.equal(none.unattributed.amountMinor, U(40));
  assert.deepEqual(attributeSpend([], []).totals, { depositedMinor: 0, paidMinor: 0, attributedMinor: 0, unattributedMinor: 0, remainingMinor: 0 });
});

test("a claim bigger than every balance is partly Unattributed", () => {
  const d = [dep("d1", 0, "Campus Tech Fund", 30)];
  const c = [claim("c1", 10, FOOD, 100)];
  const a = attributeSpend(d, c);
  invariants(a, d, c);
  assert.equal(sp(a, "campus-tech-fund").attributedMinor, U(30));
  assert.equal(a.unattributed.amountMinor, U(70));
});

test("rounding: the parts always add up to the claim exactly (largest remainder, ties by slug)", () => {
  // three equal sponsors, a claim of 1 micro-USDC: exactly one of them pays, and it is the first slug
  let d = [dep("d1", 0, "Cee", 100), dep("d2", 0, "Aye", 100), dep("d3", 0, "Bee", 100)];
  let c = [claim("c1", 10, FOOD, 0.000001)];
  let a = attributeSpend(d, c);
  invariants(a, d, c);
  assert.equal(sp(a, "aye").attributedMinor, 1);
  assert.equal(sp(a, "bee").attributedMinor, 0);
  assert.equal(sp(a, "cee").attributedMinor, 0);
  // 100 micro over three equal sponsors: 34 / 33 / 33, the extra unit to the first slug
  c = [claim("c1", 10, FOOD, 0.0001)];
  a = attributeSpend(d, c);
  invariants(a, d, c);
  assert.deepEqual(["aye", "bee", "cee"].map((s) => sp(a, s).attributedMinor), [34, 33, 33]);
  // unequal balances with awkward fractions: 10 micro over 1 : 2 : 4
  d = [dep("d1", 0, "One", 1), dep("d2", 0, "Two", 2), dep("d3", 0, "Four", 4)];
  c = [claim("c1", 10, FOOD, 0.00001)];
  a = attributeSpend(d, c);
  invariants(a, d, c);
  // exact shares 10/7, 20/7, 40/7 = 1.43, 2.86, 5.71 -> floors 1, 2, 5 (sum 8), the two leftover units go to the biggest fractions (0.86 Two, 0.71 Four)
  assert.deepEqual(["one", "two", "four"].map((s) => sp(a, s).attributedMinor), [1, 3, 6]);
  // a 1-in-3 split of a single micro never exceeds a lot's balance
  d = [dep("d1", 0, "Tiny", 0.000001), dep("d2", 0, "Huge", 1_000_000)];
  c = [claim("c1", 10, FOOD, 0.000001)];
  a = attributeSpend(d, c);
  invariants(a, d, c);
});

test("same-second ties: a deposit counts before a claim paid at the same instant", () => {
  const d = [dep("d1", 10, "Campus Tech Fund", 100)];
  const c = [claim("c1", 10, FOOD, 40)];
  const a = attributeSpend(d, c);
  assert.equal(a.unattributed.amountMinor, 0);
  assert.equal(sp(a, "campus-tech-fund").attributedMinor, U(40));
});

test("the same sponsor with several deposits is one entry; names merge by slug", () => {
  const d = [dep("d1", 0, "Campus Tech Fund", 100), dep("d2", 1, "campus  tech fund!", 50, [FOOD])];
  const c = [claim("c1", 10, FOOD, 120), claim("c2", 11, TRAVEL, 20)];
  const a = attributeSpend(d, c);
  invariants(a, d, c);
  assert.equal(a.sponsors.length, 1);
  const s = a.sponsors[0];
  assert.equal(s.name, "Campus Tech Fund");
  assert.equal(s.depositedMinor, U(150));
  assert.deepEqual(s.depositIds, ["d1", "d2"]);
  // Food claim: 50 from the earmarked deposit first, then 70 from the general one; Travel: 20 from general
  assert.equal(s.attributedMinor, U(140));
  assert.equal(s.remainingMinor, U(10));
});

test("deterministic: input order does not matter, and the output is plain data", () => {
  // seeded PRNG (mulberry32) so a failure is reproducible
  let seed = 20260101;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const names = ["Campus Tech Fund", "Alumni Circle", "Chai Guild", "Dev Collective", "Eta Labs"];
  for (let round = 0; round < 200; round++) {
    const d: DepositInput[] = [];
    const c: PaidClaimInput[] = [];
    const nd = 1 + Math.floor(rnd() * 6);
    const nc = Math.floor(rnd() * 12);
    for (let i = 0; i < nd; i++) {
      const earmark = rnd() < 0.5 ? [] : [0, 1, 2, 3].filter(() => rnd() < 0.5);
      d.push({ id: `d${i}`, at: at(Math.floor(rnd() * 30)), sponsor: names[Math.floor(rnd() * names.length)], amountMinor: 1 + Math.floor(rnd() * 5_000_000), earmark });
    }
    for (let i = 0; i < nc; i++) c.push({ id: `c${i}`, at: at(Math.floor(rnd() * 30)), categoryId: Math.floor(rnd() * 4), amountMinor: 1 + Math.floor(rnd() * 3_000_000) });
    const a = attributeSpend(d, c);
    invariants(a, d, c);
    const shuffled = <T,>(xs: T[]) => xs.map((x) => [rnd(), x] as const).sort((p, q) => p[0] - q[0]).map((p) => p[1]);
    const b = attributeSpend(shuffled(d), shuffled(c));
    assert.deepEqual(b, a, `round ${round}: result depends on input order`);
    assert.deepEqual(JSON.parse(JSON.stringify(a)), a, "result is not plain JSON data");
  }
});

test("invalid input is refused loudly", () => {
  assert.throws(() => attributeSpend([{ id: "x", at: "not a date", sponsor: "A", amountMinor: 1, earmark: [] }], []), RangeError);
  assert.throws(() => attributeSpend([dep("d", 0, "A", 1)], [{ id: "c", at: at(1), categoryId: 0, amountMinor: -5 }]), RangeError);
  assert.throws(() => attributeSpend([{ id: "d", at: at(0), sponsor: "A", amountMinor: 1.5, earmark: [] }], []), RangeError);
});

console.log("names, slugs, earmarks");

test("slugs are stable and url-safe", () => {
  assert.equal(sponsorSlug("Campus Tech Fund"), "campus-tech-fund");
  assert.equal(sponsorSlug("  Alumni  Circle!! "), "alumni-circle");
  assert.equal(sponsorSlug("Café Ünïon"), "cafe-union");
  assert.match(sponsorSlug("基金会"), /^s-[0-9a-f]{8}$/);
  assert.equal(sponsorSlug("基金会"), sponsorSlug("基金会"));
});

test("sponsor names: trimmed, 1..48 chars, plain text, not reserved", () => {
  assert.deepEqual(checkSponsorName("  Campus Tech Fund  "), { ok: true, value: "Campus Tech Fund" });
  assert.equal(checkSponsorName("").ok, false);
  assert.equal(checkSponsorName("   ").ok, false);
  assert.equal(checkSponsorName(undefined).ok, false);
  assert.equal(checkSponsorName("x".repeat(48)).ok, true);
  assert.equal(checkSponsorName("x".repeat(49)).ok, false);
  assert.equal(checkSponsorName("two\nlines").ok, false);
  assert.equal(checkSponsorName("zero​width").ok, false);
  assert.equal(checkSponsorName("<b>Bold</b>").ok, false);
  assert.equal(checkSponsorName("unattributed").ok, false);
  assert.equal(checkSponsorName("UNATTRIBUTED!").ok, false);
});

test("earmarks: distinct, sorted, 0..255, known categories only", () => {
  assert.deepEqual(checkEarmark([3, 0, 3]), { ok: true, value: [0, 3] });
  assert.deepEqual(checkEarmark(undefined), { ok: true, value: [] });
  assert.equal(checkEarmark([256]).ok, false);
  assert.equal(checkEarmark([-1]).ok, false);
  assert.equal(checkEarmark([1.5]).ok, false);
  assert.equal(checkEarmark("0").ok, false);
  assert.equal(checkEarmark([0, 9], [0, 1, 2]).ok, false);
  assert.equal(checkEarmark([0, 2], [0, 1, 2]).ok, true);
});

console.log("memo format");

test("memo round trip, canonical text, size", () => {
  const { memo, tag } = encodeSponsorMemo({ name: "  Alumni Circle ", earmark: [3, 0] });
  assert.equal(memo, 'kitty:sponsor:v1:{"name":"Alumni Circle","earmark":[0,3]}');
  assert.ok(byteLength(memo) < 200);
  assert.deepEqual(tag, { name: "Alumni Circle", earmark: [0, 3] });
  assert.deepEqual(parseSponsorMemo(memo), { kind: "ok", tag });
  // a general deposit
  assert.equal(encodeSponsorMemo({ name: "Campus Tech Fund" }).memo, 'kitty:sponsor:v1:{"name":"Campus Tech Fund","earmark":[]}');
  // a maximum-length ASCII name with five categories still fits well under 200 bytes
  assert.ok(byteLength(encodeSponsorMemo({ name: "x".repeat(48), earmark: [0, 1, 2, 3, 4] }).memo) < 200);
});

test("memo parsing: other memos are ignored, malformed sponsor memos are invalid", () => {
  assert.deepEqual(parseSponsorMemo("hello world"), { kind: "none" });
  assert.deepEqual(parseSponsorMemo(""), { kind: "none" });
  assert.equal(parseSponsorMemo("kitty:sponsor:v2:{}").kind, "invalid");
  assert.equal(parseSponsorMemo("kitty:sponsor:v1:not json").kind, "invalid");
  assert.equal(parseSponsorMemo("kitty:sponsor:v1:[]").kind, "invalid");
  assert.equal(parseSponsorMemo('kitty:sponsor:v1:{"name":"A","earmark":[],"extra":1}').kind, "invalid");
  assert.equal(parseSponsorMemo('kitty:sponsor:v1:{"name":"","earmark":[]}').kind, "invalid");
  assert.equal(parseSponsorMemo('kitty:sponsor:v1:{"name":"A","earmark":["0"]}').kind, "invalid");
  assert.equal(parseSponsorMemo('kitty:sponsor:v1:{"name":"A","earmark":[7]}', [0, 1]).kind, "invalid");
  assert.equal(parseSponsorMemo(`kitty:sponsor:v1:{"name":"${"x".repeat(400)}","earmark":[]}`).kind, "invalid");
  assert.equal(SPONSOR_MEMO_MAX_BYTES, 200);
});

test("encoding refuses what the server would refuse", () => {
  assert.throws(() => encodeSponsorMemo({ name: "" }), /required/);
  assert.throws(() => encodeSponsorMemo({ name: "A", earmark: [0, 9] }, [0, 1]), /does not exist/);
  assert.throws(() => encodeSponsorMemo({ name: "😀".repeat(48) }), /too long/);
});

test("memo instruction is hand-built: Memo program, UTF-8 data", () => {
  const { memo } = encodeSponsorMemo({ name: "Campus Tech Fund" });
  const ix = memoInstruction(memo);
  assert.equal(ix.programAddress, "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
  assert.equal(new TextDecoder().decode(ix.data as Uint8Array), memo);
  assert.equal((ix.accounts ?? []).length, 0);
});

console.log(`\n${n} passed`);
