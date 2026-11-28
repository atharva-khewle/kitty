/**
 * Unit checks for the closed-period ledger (src/lib/ledger-close.ts): leaves, Merkle root, proofs, diff, period and
 * memo helpers. Pure: no chain, no database, no app.
 *
 *   cd web && npm run test:ledger-close        (exits 1 on the first failure)
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { canonicalJson } from "@/lib/canonical";
import {
  EMPTY_ROOT,
  buildLeaves,
  checkLeaves,
  checkPeriod,
  diffLeaves,
  encodeCloseMemo,
  leafHash,
  merkleRoot,
  monthRange,
  parseCloseMemo,
  periodBounds,
  periodsOverlap,
  proofFor,
  readCloseTx,
  verifyProof,
  type ClaimLeafData,
  type DepositLeafData,
  type LeafData,
} from "@/lib/ledger-close";

let n = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    n++;
    console.log(`  PASS ${name}`);
  } catch (e) {
    console.log(`  FAIL ${name}\n       ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}

const sha = (...parts: Buffer[]) => createHash("sha256").update(Buffer.concat(parts)).digest("hex");
const claim = (id: string, amount = 1_000_000, over: Partial<ClaimLeafData> = {}): ClaimLeafData => ({
  type: "claim",
  id,
  amount_minor: amount,
  currency: "MintMintMint",
  category_id: 0,
  status: "paid",
  verdict_hash: "ab".repeat(32),
  claim_pda: `Pda${id}`,
  tx_pay: `pay${id}`,
  tx_attest: `att${id}`,
  tx_submit: `sub${id}`,
  decided_at: "2026-02-10T10:00:00.000Z",
  ...over,
});
const deposit = (id: string, amount = 5_000_000, over: Partial<DepositLeafData> = {}): DepositLeafData => ({
  type: "deposit",
  id,
  tx_sig: id,
  sponsor_slug: "campus-tech-fund",
  amount_minor: amount,
  earmark: [],
  currency: "MintMintMint",
  ...over,
});
const many = (k: number): LeafData[] => Array.from({ length: k }, (_, i) => (i % 3 === 2 ? deposit(`d${i}`) : claim(`c${i}`, 1000 + i)));

async function main() {
  console.log("leaves and root");
  await test("empty period has the fixed empty root and no leaves", async () => {
    const leaves = await buildLeaves([]);
    assert.equal(leaves.length, 0);
    assert.equal(await merkleRoot(leaves), await EMPTY_ROOT);
    assert.equal(await EMPTY_ROOT, sha(Buffer.from("kitty:close:v1:empty")));
    assert.equal(await proofFor(leaves, "claim:x"), null);
  });

  await test("one leaf: root == leaf hash == sha256(0x00 || canonical json)", async () => {
    const data = claim("c1");
    const [leaf] = await buildLeaves([data]);
    assert.equal(leaf.key, "claim:c1");
    assert.equal(leaf.hash, sha(Buffer.from([0]), Buffer.from(canonicalJson(data))));
    assert.equal(leaf.hash, await leafHash(data));
    assert.equal(await merkleRoot([leaf]), leaf.hash);
    const p = (await proofFor([leaf], leaf))!;
    assert.deepEqual(p.steps, []);
    assert.ok(await verifyProof(p, leaf.hash, data));
  });

  await test("canonical json: key order of the input object does not matter", async () => {
    const a = claim("c1");
    const b = Object.fromEntries(Object.entries(a).reverse()) as unknown as ClaimLeafData;
    assert.equal(await leafHash(a), await leafHash(b));
  });

  await test("two leaves: root == sha256(0x01 || h(left) || h(right)) with the leaves sorted by key", async () => {
    const leaves = await buildLeaves([deposit("zz"), claim("aa")]);
    assert.deepEqual(leaves.map((l) => l.key), ["claim:aa", "deposit:zz"]);
    assert.equal(await merkleRoot(leaves), sha(Buffer.from([1]), Buffer.from(leaves[0].hash, "hex"), Buffer.from(leaves[1].hash, "hex")));
  });

  await test("odd count: the odd node is promoted, not duplicated (3 leaves)", async () => {
    const leaves = await buildLeaves(many(3));
    const h = leaves.map((l) => Buffer.from(l.hash, "hex"));
    const left = Buffer.from(sha(Buffer.from([1]), h[0], h[1]), "hex");
    assert.equal(await merkleRoot(leaves), sha(Buffer.from([1]), left, h[2]));
    // a duplicated-last-leaf tree would give a different root
    assert.notEqual(await merkleRoot(leaves), sha(Buffer.from([1]), left, Buffer.from(sha(Buffer.from([1]), h[2], h[2]), "hex")));
  });

  await test("order independence: any permutation of the same records gives the same root", async () => {
    const items = many(7);
    const root = await merkleRoot(await buildLeaves(items));
    for (const perm of [[...items].reverse(), [...items.slice(3), ...items.slice(0, 3)], [items[4], items[0], items[6], items[1], items[5], items[2], items[3]]]) {
      assert.equal(await merkleRoot(await buildLeaves(perm)), root);
    }
    // merkleRoot sorts by key itself, even when handed leaves in another order
    const leaves = await buildLeaves(items);
    assert.equal(await merkleRoot([...leaves].reverse()), root);
  });

  await test("a changed field changes the root (every field of a claim and a deposit)", async () => {
    const base = many(5);
    const root = await merkleRoot(await buildLeaves(base));
    const claimChanges: Partial<ClaimLeafData>[] = [
      { amount_minor: 1001 },
      { currency: "Other" },
      { category_id: 9 },
      { status: "rejected" },
      { verdict_hash: "cd".repeat(32) },
      { verdict_hash: null },
      { claim_pda: "Else" },
      { tx_pay: "x" },
      { tx_attest: "x" },
      { tx_submit: null },
      { decided_at: "2026-02-10T10:00:00.001Z" },
    ];
    for (const ch of claimChanges) {
      const items = base.map((d) => (d.type === "claim" && d.id === "c0" ? { ...d, ...ch } : d));
      assert.notEqual(await merkleRoot(await buildLeaves(items)), root, `claim change ${JSON.stringify(ch)} left the root unchanged`);
    }
    const depChanges: Partial<DepositLeafData>[] = [{ amount_minor: 1 }, { sponsor_slug: "someone-else" }, { earmark: [0] }, { tx_sig: "x" }, { currency: "x" }];
    for (const ch of depChanges) {
      const items = base.map((d) => (d.type === "deposit" && d.id === "d2" ? { ...d, ...ch } : d));
      assert.notEqual(await merkleRoot(await buildLeaves(items)), root, `deposit change ${JSON.stringify(ch)} left the root unchanged`);
    }
    // adding or removing a record changes it too
    assert.notEqual(await merkleRoot(await buildLeaves([...base, claim("extra")])), root);
    assert.notEqual(await merkleRoot(await buildLeaves(base.slice(1))), root);
  });

  await test("a claim and a deposit with the same id are different records; a duplicate key is refused", async () => {
    const leaves = await buildLeaves([claim("same"), deposit("same")]);
    assert.deepEqual(leaves.map((l) => l.key), ["claim:same", "deposit:same"]);
    await assert.rejects(buildLeaves([claim("x"), claim("x", 5)]), /duplicate/);
  });

  console.log("proofs");
  await test("every leaf's proof verifies, for 1..17 leaves", async () => {
    for (let k = 1; k <= 17; k++) {
      const items = many(k);
      const leaves = await buildLeaves(items);
      const root = await merkleRoot(leaves);
      for (const l of leaves) {
        const p = (await proofFor(leaves, l.key))!;
        assert.ok(p, `no proof for ${l.key}`);
        assert.ok(await verifyProof(p, root), `proof for ${l.key} of ${k} did not verify`);
        assert.ok(await verifyProof(p, root, l.data), `proof with data for ${l.key} of ${k} did not verify`);
      }
    }
  });

  await test("tampered proofs fail: wrong root, altered data, flipped side, altered sibling, dropped step, swapped leaf", async () => {
    const leaves = await buildLeaves(many(6));
    const root = await merkleRoot(leaves);
    const target = leaves[2];
    const p = (await proofFor(leaves, target))!;
    assert.ok(p.steps.length >= 2);
    assert.ok(await verifyProof(p, root, target.data));
    assert.equal(await verifyProof(p, "00".repeat(32)), false, "wrong root");
    assert.equal(await verifyProof(p, root, { ...(target.data as ClaimLeafData), amount_minor: 1 }), false, "altered data");
    const flip = { ...p, steps: p.steps.map((s, i) => (i === 0 ? { ...s, side: s.side === "left" ? ("right" as const) : ("left" as const) } : s)) };
    assert.equal(await verifyProof(flip, root), false, "flipped side");
    const alt = { ...p, steps: p.steps.map((s, i) => (i === 1 ? { ...s, hash: "11".repeat(32) } : s)) };
    assert.equal(await verifyProof(alt, root), false, "altered sibling");
    assert.equal(await verifyProof({ ...p, steps: p.steps.slice(1) }, root), false, "dropped step");
    assert.equal(await verifyProof({ ...p, leaf: leaves[3].hash }, root), false, "swapped leaf hash");
    assert.equal(await verifyProof({ ...p, steps: [{ hash: "zz", side: "left" }] }, root), false, "garbage hex");
    // a proof for one record cannot vouch for another record's data
    assert.equal(await verifyProof(p, root, leaves[3].data), false, "other record's data");
    // the proof is for this tree only: it does not verify against the root after a change
    const changed = await buildLeaves(many(6).map((d, i) => (i === 0 ? claim("c0", 77) : d)));
    assert.equal(await verifyProof(p, await merkleRoot(changed)), false, "root of a changed ledger");
  });

  await test("checkLeaves detects a stored hash that does not match its data", async () => {
    const leaves = await buildLeaves(many(4));
    assert.deepEqual(await checkLeaves(leaves), { ok: true, root: await merkleRoot(leaves), bad: [] });
    const forged = leaves.map((l, i) => (i === 1 ? { ...l, data: { ...(l.data as ClaimLeafData), amount_minor: 9 } as LeafData } : l));
    const r = await checkLeaves(forged);
    assert.equal(r.ok, false);
    assert.deepEqual(r.bad, [leaves[1].key]);
    assert.notEqual(r.root, await merkleRoot(leaves));
  });

  console.log("diff");
  await test("diffLeaves names changed (with fields), added and removed records", async () => {
    const was = await buildLeaves(many(5));
    const items = many(5);
    items[0] = { ...(items[0] as ClaimLeafData), amount_minor: 424242, status: "rejected" };
    const gone = items.pop()!;
    items.push(claim("brand-new"));
    const now = await buildLeaves(items);
    const d = diffLeaves(was, now);
    assert.deepEqual(d.changed, [{ key: "claim:c0", fields: ["amount_minor", "status"] }]);
    assert.deepEqual(d.added, ["claim:brand-new"]);
    assert.deepEqual(d.removed, [`${gone.type}:${gone.id}`]);
    assert.deepEqual(diffLeaves(was, was), { changed: [], added: [], removed: [] });
  });

  console.log("periods and memo");
  await test("periods: bounds, validation, months, overlap", () => {
    assert.deepEqual(periodBounds("2026-02-01", "2026-02-28"), { startMs: Date.parse("2026-02-01T00:00:00Z"), endMs: Date.parse("2026-03-01T00:00:00Z") });
    assert.deepEqual(monthRange("2026-02"), { from: "2026-02-01", to: "2026-02-28" });
    assert.deepEqual(monthRange("2028-02"), { from: "2028-02-01", to: "2028-02-29" });
    assert.deepEqual(monthRange("2026-12"), { from: "2026-12-01", to: "2026-12-31" });
    assert.equal(monthRange("2026-13"), null);
    const now = Date.parse("2026-06-15T12:00:00Z");
    assert.equal(checkPeriod("2026-02-01", "2026-02-28", now), null);
    assert.equal(checkPeriod("2026-06-15", "2026-06-15", now), null);
    assert.match(String(checkPeriod("2026-02-30", "2026-03-01", now)), /dates/);
    assert.match(String(checkPeriod("2026-03-02", "2026-03-01", now)), /start on or before/);
    assert.match(String(checkPeriod("2026-07-01", "2026-07-31", now)), /future/);
    assert.match(String(checkPeriod("2024-01-01", "2026-01-01", now)), /one year/);
    assert.ok(periodsOverlap({ from: "2026-02-01", to: "2026-02-28" }, { from: "2026-02-28", to: "2026-03-05" }));
    assert.ok(!periodsOverlap({ from: "2026-02-01", to: "2026-02-28" }, { from: "2026-03-01", to: "2026-03-31" }));
  });

  const memo = { club: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin", from: "2026-02-01", to: "2026-02-28", root: "ab".repeat(32), claims: 4, deposits: 2, paid: "151500000", deposited: "180000000" };
  await test("close memo: exact text, round trip, size", () => {
    const text = encodeCloseMemo(memo);
    assert.equal(
      text,
      `kitty:close:v1:{"club":"${memo.club}","from":"2026-02-01","to":"2026-02-28","root":"${memo.root}","claims":4,"deposits":2,"paid":"151500000","deposited":"180000000"}`,
    );
    assert.ok(new TextEncoder().encode(text).length < 300);
    assert.deepEqual(parseCloseMemo(text), { kind: "ok", memo });
  });

  await test("close memo: other memos are ignored, malformed close memos are invalid", () => {
    assert.deepEqual(parseCloseMemo("hello"), { kind: "none" });
    assert.deepEqual(parseCloseMemo('kitty:sponsor:v1:{"name":"x","earmark":[]}'), { kind: "none" });
    const bad: string[] = [
      "kitty:close:v2:{}",
      "kitty:close:v1:not json",
      "kitty:close:v1:[]",
      encodeCloseMemo({ ...memo, root: "AB".repeat(32) }),
      encodeCloseMemo({ ...memo, root: "abc" }),
      encodeCloseMemo({ ...memo, from: "2026-02-30" }),
      encodeCloseMemo({ ...memo, from: "2026-03-01", to: "2026-02-01" }),
      encodeCloseMemo({ ...memo, paid: "-1" }),
      encodeCloseMemo({ ...memo, paid: "01" }),
      encodeCloseMemo({ ...memo, claims: -1 }),
      encodeCloseMemo({ ...memo, claims: 1.5 }),
      `kitty:close:v1:${JSON.stringify({ ...memo, extra: 1 })}`,
      `kitty:close:v1:${JSON.stringify({ club: memo.club })}`,
    ];
    for (const t of bad) assert.equal(parseCloseMemo(t).kind, "invalid", `accepted: ${t.slice(0, 80)}`);
  });

  await test("readCloseTx: finds the close memo and the signers in a jsonParsed transaction", () => {
    const text = encodeCloseMemo(memo);
    const tx = {
      meta: { err: null },
      transaction: {
        message: {
          accountKeys: [
            { pubkey: "Admin", signer: true, writable: true },
            { pubkey: "Memo", signer: false, writable: false },
          ],
          instructions: [
            { programId: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr", parsed: "an unrelated memo" },
            { programId: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr", parsed: text },
            { programId: "SomeOtherProgram", parsed: text },
          ],
        },
      },
    };
    assert.deepEqual(readCloseTx(tx), { failed: false, closeMemos: [text], signers: ["Admin"] });
    assert.equal(readCloseTx({ ...tx, meta: { err: { InstructionError: [0, "x"] } } }).failed, true);
  });

  console.log(`\nPASS: ${n} tests`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
