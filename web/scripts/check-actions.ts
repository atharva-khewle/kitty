/**
 * Wallet-side check of the Solana Action ("blink") that approves / rejects a claim, on the REAL local chain.
 *
 *   npm run actions:local           # needs: validator on :8899, local Supabase, `npm run dev` on :3000, `npm run seed:local` done
 *
 * It plays the part of an Actions-aware wallet: it only talks to the public action URLs (no Kitty auth headers),
 * and it refuses to sign unless the transaction the server hands out is exactly what the action promised:
 *   fee payer == the approver's own account, ONE instruction, for the Kitty program, with the approve_claim
 *   (or reject_claim) discriminator, for THIS claim, no lookup tables, nobody but the fee payer has to sign.
 * Then it signs with the local dev key, sends the transaction to the validator itself, and calls the next action.
 *
 * Like e2e-localnet.ts it creates its OWN club ("E2E actions <run id>", excluded from the public stats), files its own
 * claims through the real API, and removes the club from Supabase after a fully green run (ACTIONS_KEEP=1 keeps it).
 * Exits 1 if anything fails. Nothing leaves this machine.
 */
import { randomBytes } from "node:crypto";
import {
  address,
  getBase58Decoder,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getSignatureFromTransaction,
  getTransactionDecoder,
  signTransaction,
  type Address,
  type ReadonlyUint8Array,
} from "@solana/kit";
import { APPROVE_CLAIM_DISCRIMINATOR, REJECT_CLAIM_DISCRIMINATOR } from "@/generated/kitty/src/generated";
import {
  fetchMaybeClaim,
  findClubPda,
  getAddMemberInstructionAsync,
  getDepositInstructionAsync,
  getInitClubInstructionAsync,
  getSetBudgetInstructionAsync,
  getSetPausedInstructionAsync,
  popcount,
} from "@/lib/kitty-program";
import { BASE, clubDetail, fixtureBytes, http, loadActors, mirrored, pubs, signers, submitClaim, withNoise, type Json } from "./lib/api";
import {
  assertLocalRpc,
  createAtaIdempotentInstruction,
  createRpc,
  ensureSol,
  loadEnvLocal,
  mintToInstruction,
  programIdFromIdl,
  rpcUrl,
  sendInstructions,
  signerFor,
  sleep,
  tokenBalance,
  usdc,
  waitForRpc,
  type Role,
} from "./lib/local";

loadEnvLocal();
const runId = randomBytes(3).toString("hex");
const CLUB_PREFIX = "E2E actions ";

// ───────────────────────────── tiny test harness ─────────────────────────────

interface Row {
  id: string;
  name: string;
  ok: boolean;
  detail: string;
}
const rows: Row[] = [];
let cleanup: (() => Promise<void>) | null = null;
const state: Record<string, unknown> = {};

async function check(id: string, name: string, fn: () => Promise<string | void>): Promise<boolean> {
  try {
    const detail = (await fn()) ?? "";
    rows.push({ id, name, ok: true, detail });
    console.log(`  PASS ${id} ${name}${detail ? `  (${detail})` : ""}`);
    return true;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    rows.push({ id, name, ok: false, detail: msg });
    console.log(`  FAIL ${id} ${name}\n       ${msg}`);
    return false;
  }
}
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}
function eq<T>(actual: T, expected: T, what: string) {
  assert(actual === expected, `${what}: expected ${String(expected)}, got ${String(actual)}`);
}
function need<T>(key: string): T {
  const v = state[key] as T | undefined;
  if (v === undefined) throw new Error(`skipped: needs "${key}" from an earlier step that failed`);
  return v;
}

// ───────────────────────────── the wallet's view of the action API ─────────────────────────────

interface ActionRes {
  status: number;
  headers: Headers;
  json: Json | null;
  text: string;
}

/** A plain, unauthenticated call to the action endpoints, the way a wallet or a blink client makes it. */
async function act(method: "GET" | "POST" | "OPTIONS", path: string, body?: unknown): Promise<ActionRes> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* not json */
  }
  return { status: res.status, headers: res.headers, json: json as Json | null, text };
}

const actionPath = (claimId: string, decision?: "reject") => `/api/actions/approve/${claimId}${decision ? `?decision=${decision}` : ""}`;

/** a 4xx whose body is the spec's ActionError `{ message }` */
function expectRefused(r: ActionRes, what: string, pattern?: RegExp): string {
  assert(r.status >= 400 && r.status < 500, `${what}: expected a 4xx, got HTTP ${r.status} ${r.text.slice(0, 160)}`);
  const message = r.json?.message;
  assert(typeof message === "string" && message.length > 0, `${what}: no { message } in the body: ${r.text.slice(0, 160)}`);
  if (pattern) assert(pattern.test(message), `${what}: message "${message}" does not match ${pattern}`);
  return message;
}

const b64 = getBase64Encoder();
const startsWith = (data: ReadonlyUint8Array, prefix: ReadonlyUint8Array) => data.length >= prefix.length && prefix.every((b, i) => data[i] === b);

/**
 * What a careful wallet does with a transaction it did not build: decode it and REFUSE unless it is exactly the promised
 * single Kitty instruction, paid for by the user's own account. Returns the decoded transaction to sign.
 */
function vetTransaction(wire: string, want: { account: Address; programId: Address; claimPda: Address; clubPda: Address; kind: "approve" | "reject" }) {
  const tx = getTransactionDecoder().decode(new Uint8Array(b64.encode(wire)));
  const msg = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  if (msg.version !== "legacy" && msg.version !== 0) throw new Error(`REFUSE: unexpected transaction version ${String(msg.version)}`);
  const keys = msg.staticAccounts;
  assert(keys[0] === want.account, `REFUSE: fee payer is ${keys[0]}, not the signing account ${want.account}`);
  assert(msg.header.numSignerAccounts === 1, `REFUSE: ${msg.header.numSignerAccounts} signatures are required, expected only the fee payer`);
  assert(msg.version === "legacy" || !msg.addressTableLookups?.length, "REFUSE: the transaction pulls extra accounts from lookup tables");
  assert(Object.values(tx.signatures).every((s) => s === null), "the transaction should arrive unsigned (empty signature slots)");
  eq(msg.instructions.length, 1, "REFUSE: instructions in the transaction");
  const ix = msg.instructions[0];
  eq(keys[ix.programAddressIndex], want.programId, "REFUSE: the instruction's program");
  const data = ix.data ?? new Uint8Array();
  const disc = want.kind === "approve" ? APPROVE_CLAIM_DISCRIMINATOR : REJECT_CLAIM_DISCRIMINATOR;
  assert(startsWith(data, disc), `REFUSE: the instruction is not ${want.kind}_claim (discriminator ${Array.from(data.slice(0, 8)).join(",")})`);
  if (want.kind === "reject") {
    eq(data.length, 9, "reject_claim data length");
    eq(data[8], 1, "reject_claim reasonCode");
  } else {
    eq(data.length, 8, "approve_claim data length");
  }
  const accts = (ix.accountIndices ?? []).map((i) => keys[i]);
  eq(accts[0], want.account, "REFUSE: the instruction's signer account");
  assert(accts.includes(want.claimPda), "REFUSE: the instruction is not for this claim account");
  assert(accts.includes(want.clubPda), "REFUSE: the instruction is not for this club account");
  return tx;
}

// ───────────────────────────── receipts (per run) ─────────────────────────────

interface Receipt {
  bytes: Uint8Array;
  filename: string;
}
/** A fixture made unique for this run (new invoice number, new file hash, mirrored picture), as in e2e-localnet.ts. */
const receipt = async (base: string, fixtureFile: string, letter: string): Promise<Receipt> => ({
  bytes: withNoise(await mirrored(fixtureBytes(fixtureFile))),
  filename: `${base}~${runId}${letter}.jpg`,
});

// ───────────────────────────── main ─────────────────────────────

async function main() {
  assertLocalRpc();
  const programId = address(programIdFromIdl());
  const rpc = createRpc(rpcUrl());
  await waitForRpc(rpc);
  await loadActors();
  console.log(`Kitty blink check on localnet   run ${runId}   app ${BASE}   rpc ${rpcUrl()}\n`);

  // ── 0. preflight ─────────────────────────────────────────────────────────
  let mint = "" as Address;
  await check("0", "app is live (chain live, Supabase, mock extractor) and /actions.json maps /approve/* to the action API", async () => {
    const r = await http("GET", "/api/config", null);
    assert(r.status === 200 && r.json, `GET /api/config -> ${r.status}; is \`npm run dev\` running on ${BASE}?`);
    const cfg = r.json;
    eq(cfg.chain, "live", "chain");
    eq(cfg.store, "supabase", "store");
    eq(cfg.programId, programId, "program id");
    assert(cfg.agent === "mock", "this check relies on the labelled MOCK extractor (fixture file names drive the extraction). Restart `npm run dev` without ANTHROPIC_API_KEY / FIRECRAWL_API_KEY.");
    mint = address(cfg.usdcMint);
    const aj = await act("GET", "/actions.json");
    eq(aj.status, 200, "GET /actions.json");
    eq(aj.headers.get("access-control-allow-origin"), "*", "actions.json CORS");
    const rules = (aj.json?.rules ?? []) as { pathPattern: string; apiPath: string }[];
    assert(rules.some((x) => x.pathPattern === "/approve/*" && x.apiPath === "/api/actions/approve/*"), `actions.json rules: ${aj.text.slice(0, 200)}`);
    return `mint ${mint.slice(0, 6)}…, ${rules.length} actions.json rules`;
  });
  if (!mint) return finish();

  const db = (await import("@/server/supabase")).getServiceClient();
  cleanup = async () => {
    await db.from("clubs").delete().like("name", `${CLUB_PREFIX}%`);
  };
  // earlier runs of THIS check (never the e2e's own "E2E <id>" club); claims, members and events cascade
  const purged = await db.from("clubs").delete().like("name", `${CLUB_PREFIX}%`).select("id");

  for (const who of ["approver1", "approver2", "admin", "sponsor"] as const) await ensureSol(rpc, pubs[who], 1);

  // ── 1. setup: a fresh club through the real onboarding routes (same recipe as e2e-localnet.ts) ──
  const clubId = Math.floor(Date.now() / 1000) * 1000 + Math.floor(Math.random() * 1000);
  const clubName = `${CLUB_PREFIX}${runId}`;
  const DEPOSIT = usdc(300);
  const AUTO_LIMIT = usdc(25);
  const categories = [
    { id: 0, name: "Food", capMinor: Number(usdc(300)), periodSecs: 7 * 86_400 },
    { id: 1, name: "Venue", capMinor: Number(usdc(800)), periodSecs: 30 * 86_400 },
  ];
  const ok1 = await check("1", "setup: init_club + budgets + members (member1, approver1) + deposit, mirrored via /api/clubs + /api/members", async () => {
    const clubPda = await findClubPda(clubId, programId);
    const init = await getInitClubInstructionAsync({
      admin: signers.admin,
      mint,
      clubId,
      name: clubName,
      approvers: [pubs.approver1, pubs.approver2],
      threshold: 2,
      autoPayLimit: AUTO_LIMIT,
      agent: pubs.agent,
      programId,
    });
    const sInit = (await sendInstructions({ rpc, payer: signers.admin, instructions: [init] })).signature;
    const budgets = await Promise.all(categories.map((c) => getSetBudgetInstructionAsync({ admin: signers.admin, club: clubPda, categoryId: c.id, name: c.name, cap: c.capMinor, periodSecs: c.periodSecs, programId })));
    const sBud = (await sendInstructions({ rpc, payer: signers.admin, instructions: budgets })).signature;
    // approver1 is ALSO a member, so there is a claim they cannot approve (their own)
    const memberWallets = [pubs.member1, pubs.approver1] as const;
    const mems = await Promise.all(memberWallets.map((w) => getAddMemberInstructionAsync({ admin: signers.admin, club: clubPda, wallet: w, payout: w, programId })));
    const sMem = (await sendInstructions({ rpc, payer: signers.admin, instructions: mems })).signature;
    if ((await tokenBalance(rpc, pubs.sponsor, mint)) < DEPOSIT) {
      const authority = await signerFor("mint-authority");
      const topUp = [await createAtaIdempotentInstruction(authority, pubs.sponsor, mint), await mintToInstruction(mint, pubs.sponsor, authority, usdc(5_000))];
      await sendInstructions({ rpc, payer: authority, instructions: topUp });
    }
    const dep = await getDepositInstructionAsync({ depositor: signers.sponsor, club: clubPda, mint, amount: DEPOSIT, programId });
    const sDep = (await sendInstructions({ rpc, payer: signers.sponsor, instructions: [dep] })).signature;

    const policy = { approvers: [pubs.approver1, pubs.approver2], threshold: 2, autoPayLimitMinor: Number(AUTO_LIMIT), categories, blockedKeywords: ["alcohol", "beer", "wine"], dateWindowDays: 60, homeCurrency: "INR" };
    const created = await http("POST", "/api/clubs", "admin", { name: clubName, adminWallet: pubs.admin, agentWallet: pubs.agent, mint, onchainId: clubId, policyText: "blink check club", policy, txs: { init: sInit, budgets: [sBud], deposit: sDep }, depositMinor: Number(DEPOSIT) });
    assert(created.status === 201 && created.json?.club?.id, `POST /api/clubs -> ${created.status} ${created.text.slice(0, 300)}`);
    const dbId = created.json.club.id as string;
    for (const w of memberWallets) {
      const m = await http("POST", "/api/members", "admin", { clubId: dbId, wallet: w, payout: w, displayName: w === pubs.member1 ? "Blink member1" : "Blink approver1 (member)", txSig: sMem });
      assert(m.status === 200 && m.json?.member?.status === "active", `POST /api/members -> ${m.status} ${m.text.slice(0, 200)}`);
    }
    state.dbId = dbId;
    state.clubPda = clubPda;
    return `club ${String(clubPda).slice(0, 6)}… db ${dbId.slice(0, 8)}…${purged.data?.length ? `, purged ${purged.data.length} old blink-check club(s)` : ""}`;
  });
  if (!ok1) return finish();
  const dbId = need<string>("dbId");
  const clubPda = need<Address>("clubPda");

  // ── 2. three pending claims above the auto-pay limit ─────────────────────
  interface Pending {
    claimId: string;
    pda: Address;
  }
  const fileClaim = async (who: Role, r: Receipt, amountUsdc: number, categoryId: number, note: string): Promise<Pending> => {
    const res = await submitClaim({ clubDbId: dbId, who, bytes: r.bytes, filename: r.filename, amountUsdc, categoryId, note: `e2e:actions-${runId} ${note}` });
    assert(res.result, `claim failed: HTTP ${res.status} ${res.error ?? ""}`);
    assert(res.result.status === "agent_approved" || res.result.status === "agent_flagged", `expected a pending claim, got ${res.result.status}`);
    const row = (await clubDetail(dbId)).claims.find((c) => c.id === res.result!.claimId);
    assert(row?.claim_pda, "no claim_pda for the new claim");
    return { claimId: res.result.claimId as string, pda: address(row.claim_pda) };
  };
  const ok2 = await check("2", "three claims above the 25 USDC auto-pay limit are pending: A 120 (member1, to approve), B 30 (member1, to reject), C 100 (approver1's own)", async () => {
    state.A = await fileClaim("member1", await receipt("pizza-order", "pizza-order.jpg", "a"), 120, 1, "blink A approve");
    state.B = await fileClaim("member1", await receipt("bar-bill", "bar-bill.jpg", "b"), 30, 0, "blink B reject");
    state.C = await fileClaim("approver1", await receipt("venue-invoice", "venue-invoice.jpg", "c"), 100, 1, "blink C own claim");
    return "A, B, C pending on chain";
  });
  if (!ok2) return finish();
  const A = need<Pending>("A");
  const B = need<Pending>("B");
  const C = need<Pending>("C");

  const chainClaim = async (p: Pending) => (await fetchMaybeClaim(rpc, p.pda))!;
  const apiClaim = async (p: Pending) => {
    const r = await http("GET", `/api/claims/${p.claimId}`, "admin");
    assert(r.status === 200 && r.json?.claim, `GET /api/claims/${p.claimId} -> ${r.status}`);
    return r.json.claim as Json;
  };
  const eventCount = async (p: Pending, kind: string) => {
    const r = await db.from("events").select("id").eq("claim_id", p.claimId).eq("kind", kind);
    assert(!r.error, `events query: ${r.error?.message}`);
    return r.data?.length ?? 0;
  };
  const sendAndConfirm = async (signed: Parameters<typeof getSignatureFromTransaction>[0]) => {
    const sig = getSignatureFromTransaction(signed);
    await rpc.sendTransaction(getBase64EncodedWireTransaction(signed as never), { encoding: "base64", preflightCommitment: "confirmed", maxRetries: 3n }).send();
    for (let i = 0; i < 60; i++) {
      const { value } = await rpc.getSignatureStatuses([sig]).send();
      const st = value[0];
      if (st?.err) throw new Error(`transaction failed on-chain: ${JSON.stringify(st.err, (_k, v) => (typeof v === "bigint" ? v.toString() : v))}`);
      if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) return sig;
      await sleep(400);
    }
    throw new Error("timed out waiting for confirmation");
  };

  /** the whole wallet flow: POST the action, vet the transaction, sign with the dev key, send, POST the next action */
  const walletFlow = async (who: Role, p: Pending, kind: "approve" | "reject") => {
    const account = pubs[who];
    const built = await act("POST", actionPath(p.claimId, kind === "reject" ? "reject" : undefined), { account });
    assert(built.status === 200 && built.json?.type === "transaction", `POST action -> ${built.status} ${built.text.slice(0, 300)}`);
    assert(typeof built.json.message === "string" && built.json.message.length > 0, "no message in the transaction response");
    eq(built.json.links?.next?.type, "post", "links.next.type");
    assert(String(built.json.links?.next?.href).endsWith(`/api/actions/approve/${p.claimId}/done`), `links.next.href: ${built.json.links?.next?.href}`);
    const tx = vetTransaction(built.json.transaction as string, { account, programId, claimPda: p.pda, clubPda, kind });
    const signed = await signTransaction([signers[who].keyPair], tx);
    const sig = await sendAndConfirm(signed);
    const done = await act("POST", `/api/actions/approve/${p.claimId}/done`, { account, signature: sig });
    assert(done.status === 200 && done.json?.type === "completed", `POST done -> ${done.status} ${done.text.slice(0, 300)}`);
    for (const f of ["icon", "title", "description", "label"]) assert(typeof done.json[f] === "string" && done.json[f].length > 0, `completed.${f} missing`);
    return { sig, done };
  };

  // ── 3. GET: the action metadata + the protocol headers ───────────────────
  await check("3", "GET the action: metadata, absolute icon, two transaction links, CORS + X-Action-Version + X-Blockchain-Ids", async () => {
    const r = await act("GET", actionPath(A.claimId));
    eq(r.status, 200, "HTTP status");
    const j = r.json!;
    eq(j.type, "action", "type");
    assert(typeof j.icon === "string" && j.icon.startsWith(`${BASE}/`) && j.icon.endsWith("/kitty-icon.png"), `icon is not an absolute URL on this origin: ${j.icon}`);
    const icon = await fetch(j.icon);
    assert(icon.status === 200 && /image\/png/.test(icon.headers.get("content-type") ?? ""), `icon fetch: ${icon.status} ${icon.headers.get("content-type")}`);
    assert(/^Approve 120\.00 USDC — \S/.test(j.title), `title: ${j.title}`);
    assert(/Vendor: /.test(j.description) && /AI decision: (approve|flag) \(risk \d+\/100\)/.test(j.description), `description lacks vendor / AI verdict: ${j.description}`);
    assert(/Filed by Blink member1\./.test(j.description), `description lacks the member's display name: ${j.description}`);
    assert(/Approvals: 0 of 2\./.test(j.description), `description lacks the approval count: ${j.description}`);
    assert(/proof page/.test(j.description) && j.description.includes(`/c/${dbId}/proof`), "description lacks the proof page hint");
    assert(typeof j.label === "string" && j.label, "label");
    assert(!j.disabled && !j.error, "a pending claim must not be disabled");
    const acts = j.links?.actions as { type: string; label: string; href: string }[];
    eq(acts?.length, 2, "links.actions");
    assert(acts.every((a) => a.type === "transaction"), "link types");
    eq(acts[0].href, `/api/actions/approve/${A.claimId}`, "approve href");
    eq(acts[0].label, "Approve and pay", "approve label");
    eq(acts[1].href, `/api/actions/approve/${A.claimId}?decision=reject`, "reject href");
    eq(acts[1].label, "Reject", "reject label");
    // protocol headers
    eq(r.headers.get("access-control-allow-origin"), "*", "Access-Control-Allow-Origin");
    eq(r.headers.get("access-control-expose-headers"), "X-Action-Version, X-Blockchain-Ids", "Access-Control-Expose-Headers");
    assert(/^\d+\.\d+/.test(r.headers.get("x-action-version") ?? ""), `X-Action-Version: ${r.headers.get("x-action-version")}`);
    const genesis = await rpc.getGenesisHash().send();
    eq(r.headers.get("x-blockchain-ids"), `solana:${genesis.slice(0, 32)}`, "X-Blockchain-Ids (CAIP-2 of this validator's genesis hash)");
    // preflight
    const pre = await act("OPTIONS", actionPath(A.claimId));
    eq(pre.status, 200, "OPTIONS status");
    eq(pre.headers.get("access-control-allow-origin"), "*", "OPTIONS allow-origin");
    eq(pre.headers.get("access-control-allow-methods"), "GET,POST,PUT,OPTIONS", "OPTIONS allow-methods");
    const allowed = (pre.headers.get("access-control-allow-headers") ?? "").toLowerCase();
    for (const h of ["content-type", "authorization", "content-encoding", "accept-encoding", "x-accept-action-version", "x-accept-blockchain-ids"]) assert(allowed.includes(h), `OPTIONS allow-headers lacks ${h}: ${allowed}`);
    const noClaim = await act("GET", actionPath("00000000-0000-4000-8000-000000000000"));
    eq(noClaim.status, 404, "unknown claim");
    eq(noClaim.headers.get("access-control-allow-origin"), "*", "CORS on an error response");
    return `"${String(j.title).slice(0, 48)}", ${r.headers.get("x-blockchain-ids")}`;
  });

  // ── 4. refusals while everything is still pending ────────────────────────
  await check("4", "POST refusals (4xx + { message }): bad/missing account, bad decision, non-approver, claimant, admin approve, approver's own claim", async () => {
    const out: string[] = [];
    expectRefused(await act("POST", actionPath(A.claimId), { account: "not-a-base58-address" }), "invalid account", /valid Solana address/i);
    expectRefused(await act("POST", actionPath(A.claimId), {}), "missing account", /account/i);
    expectRefused(await act("POST", actionPath(A.claimId, "x" as never), { account: pubs.approver1 }), "bad decision", /approve or reject/i);
    expectRefused(await act("POST", actionPath("00000000-0000-4000-8000-000000000000"), { account: pubs.approver1 }), "unknown claim", /not found/i);
    out.push(expectRefused(await act("POST", actionPath(A.claimId), { account: pubs.sponsor }), "non-approver", /not one of the club's approvers/i));
    expectRefused(await act("POST", actionPath(A.claimId), { account: address(getBase58Decoder().decode(randomBytes(32))) }), "stranger", /approver/i);
    out.push(expectRefused(await act("POST", actionPath(A.claimId), { account: pubs.member1 }), "claimant (not an approver)", /approver|own claim/i));
    expectRefused(await act("POST", actionPath(A.claimId), { account: pubs.admin }), "admin who is not an approver", /approver/i);
    out.push(expectRefused(await act("POST", actionPath(C.claimId), { account: pubs.approver1 }), "approver1 on their OWN claim", /own claim/i));
    // reject is limited to approvers and the admin
    expectRefused(await act("POST", actionPath(B.claimId, "reject"), { account: pubs.member1 }), "claimant rejecting", /approvers or its admin/i);
    expectRefused(await act("POST", actionPath(B.claimId, "reject"), { account: pubs.sponsor }), "stranger rejecting", /approvers or its admin/i);
    // nothing changed on chain
    for (const p of [A, B, C]) eq((await chainClaim(p)).approvals, 0, "approvals after refusals");
    return out[2].slice(0, 70);
  });

  // ── 5. approve A: approver1 (1 of 2), idempotent /done, replay refusals, then approver2 (paid) ────
  const sigs: Record<string, string> = {};
  await check("5", "approver1 approves A as a wallet would: vetted tx -> signed -> sent -> /done says \"1 of 2 — waiting for one more approver\"", async () => {
    const { sig, done } = await walletFlow("approver1", A, "approve");
    sigs.a1 = sig;
    assert(/^Approvals 1 of 2 — waiting for one more approver$/.test(done.json!.description), `completed.description: ${done.json!.description}`);
    eq(popcount((await chainClaim(A)).approvals), 1, "on-chain approvals");
    assert((await chainClaim(A)).status !== "Paid", "paid after one approval");
    eq(await eventCount(A, "approved"), 1, "approved events");
    return `tx ${sig.slice(0, 8)}…`;
  });

  await check("5b", "/done is idempotent (same call twice records one approval) and refuses a foreign signer, another claim's tx, junk and unknown signatures", async () => {
    const a1 = sigs.a1;
    assert(a1, "skipped: needs the approver1 transaction from step 5");
    const again = await act("POST", `/api/actions/approve/${A.claimId}/done`, { account: pubs.approver1, signature: a1 });
    assert(again.status === 200 && again.json?.type === "completed" && /Approvals 1 of 2/.test(again.json.description), `second /done -> ${again.status} ${again.text.slice(0, 200)}`);
    const parallel = await Promise.all([1, 2, 3].map(() => act("POST", `/api/actions/approve/${A.claimId}/done`, { account: pubs.approver1, signature: a1 })));
    assert(parallel.every((r) => r.status === 200), `parallel /done: ${parallel.map((r) => r.status).join(",")}`);
    eq(await eventCount(A, "approved"), 1, "approved events after 4 more /done calls");
    expectRefused(await act("POST", `/api/actions/approve/${A.claimId}/done`, { account: pubs.approver2, signature: a1 }), "someone else's signature", /not signed by this account/i);
    expectRefused(await act("POST", `/api/actions/approve/${B.claimId}/done`, { account: pubs.approver1, signature: a1 }), "A's approval used for claim B", /not for this claim/i);
    expectRefused(await act("POST", `/api/actions/approve/${A.claimId}/done`, { account: pubs.approver1, signature: "nope" }), "junk signature", /signature/i);
    expectRefused(await act("POST", `/api/actions/approve/${A.claimId}/done`, { account: pubs.approver1 }), "no signature", /signature/i);
    expectRefused(await act("POST", `/api/actions/approve/${A.claimId}/done`, { account: pubs.approver1, signature: getBase58Decoder().decode(randomBytes(64)) }), "unknown signature", /not found/i);
    eq((await apiClaim(A)).status === "paid", false, "API status still pending");
    return "5 /done calls, 1 approved event";
  });

  await check("5c", "a second approve by the SAME approver is refused (bitmap) and approver1 cannot approve their own claim C", async () => {
    const m = expectRefused(await act("POST", actionPath(A.claimId), { account: pubs.approver1 }), "approver1 again", /already approved/i);
    const g = await act("GET", actionPath(A.claimId));
    assert(/Approvals: 1 of 2\./.test(g.json!.description), `GET after one approval: ${g.json!.description}`);
    assert(!g.json!.disabled, "claim A is still pending: GET must not be disabled");
    expectRefused(await act("POST", actionPath(C.claimId), { account: pubs.approver1 }), "approver1 on claim C", /own claim/i);
    return m;
  });

  await check("6", "approver2 approves A: /done says \"2 of 2 — paid\"; Paid on chain AND in GET /api/claims/:id; member1 USDC up by 120", async () => {
    const before = await tokenBalance(rpc, pubs.member1, mint);
    const { sig, done } = await walletFlow("approver2", A, "approve");
    sigs.a2 = sig;
    eq(done.json!.description, "Approvals 2 of 2 — paid", "completed.description");
    const c = await chainClaim(A);
    eq(c.status, "Paid", "on-chain status");
    eq(popcount(c.approvals), 2, "on-chain approvals");
    const row = await apiClaim(A);
    eq(row.status, "paid", "GET /api/claims/:id status");
    eq(row.tx_pay, sig, "tx_pay is the 2nd approval tx");
    eq((await tokenBalance(rpc, pubs.member1, mint)) - before, usdc(120), "member1 USDC delta");
    eq(await eventCount(A, "approved"), 2, "approved events");
    eq(await eventCount(A, "paid"), 1, "paid events");
    // replay after payment must not record anything new
    const replay = await act("POST", `/api/actions/approve/${A.claimId}/done`, { account: pubs.approver2, signature: sig });
    assert(replay.status === 200 && replay.json?.description === "Approvals 2 of 2 — paid", `/done replay after payment -> ${replay.status} ${replay.text.slice(0, 160)}`);
    eq(await eventCount(A, "paid"), 1, "paid events after the replay");
    eq(await eventCount(A, "approved"), 2, "approved events after the replay");
    return `+120.00 USDC, tx ${sig.slice(0, 8)}…`;
  });

  await check("7", "once paid: GET is disabled with an error message, POST is refused", async () => {
    const g = await act("GET", actionPath(A.claimId));
    eq(g.status, 200, "GET status");
    eq(g.json!.disabled, true, "disabled");
    assert(typeof g.json!.error?.message === "string" && /already paid/i.test(g.json!.error.message), `error.message: ${JSON.stringify(g.json!.error)}`);
    eq(g.json!.type, "action", "type");
    assert(typeof g.json!.title === "string" && typeof g.json!.icon === "string", "metadata still present");
    assert(!g.json!.links, "no action links on a disabled action");
    return expectRefused(await act("POST", actionPath(A.claimId), { account: pubs.approver2 }), "POST on a paid claim", /already paid/i);
  });

  // ── 8. reject B ──────────────────────────────────────────────────────────
  await check("8", "approver2 rejects B via ?decision=reject: vetted reject_claim (reasonCode 1) -> Rejected on chain AND in the API, idempotent, then disabled", async () => {
    const g = await act("GET", actionPath(B.claimId));
    assert(g.status === 200 && !g.json!.disabled, `GET B: ${g.text.slice(0, 160)}`);
    const { sig, done } = await walletFlow("approver2", B, "reject");
    assert(/rejected/i.test(done.json!.title) && /rejected/i.test(done.json!.description), `completed: ${JSON.stringify(done.json)}`);
    eq((await chainClaim(B)).status, "Rejected", "on-chain status");
    eq((await apiClaim(B)).status, "rejected", "GET /api/claims/:id status");
    eq(await eventCount(B, "rejected"), 1, "rejected events");
    const again = await act("POST", `/api/actions/approve/${B.claimId}/done`, { account: pubs.approver2, signature: sig });
    assert(again.status === 200 && again.json?.type === "completed", `second /done -> ${again.status}`);
    eq(await eventCount(B, "rejected"), 1, "rejected events after a second /done");
    const after = await act("GET", actionPath(B.claimId));
    eq(after.json!.disabled, true, "GET on a rejected claim");
    assert(/rejected/i.test(after.json!.error?.message ?? ""), `error.message: ${JSON.stringify(after.json!.error)}`);
    expectRefused(await act("POST", actionPath(B.claimId, "reject"), { account: pubs.approver1 }), "reject on a rejected claim", /rejected/i);
    return `tx ${sig.slice(0, 8)}…`;
  });

  // ── 9. pause ─────────────────────────────────────────────────────────────
  await check("9", "a paused club disables the action (GET) and refuses approve and reject (POST); it works again after unpause", async () => {
    const setPaused = async (paused: boolean) => {
      const ix = await getSetPausedInstructionAsync({ signer: signers.admin, club: clubPda, paused, programId });
      const sig = (await sendInstructions({ rpc, payer: signers.admin, instructions: [ix] })).signature;
      const r = await http("POST", `/api/clubs/${dbId}/action`, "admin", { action: paused ? "pause" : "unpause", txSig: sig });
      assert(r.status === 200, `/action ${paused ? "pause" : "unpause"} -> ${r.status} ${r.text.slice(0, 200)}`);
    };
    await setPaused(true);
    let msg = "";
    try {
      const g = await act("GET", actionPath(C.claimId));
      eq(g.json!.disabled, true, "GET while paused");
      assert(/paused/i.test(g.json!.error?.message ?? ""), `error.message: ${JSON.stringify(g.json!.error)}`);
      msg = expectRefused(await act("POST", actionPath(C.claimId), { account: pubs.approver2 }), "approve while paused", /paused/i);
      expectRefused(await act("POST", actionPath(C.claimId, "reject"), { account: pubs.approver2 }), "reject while paused", /paused/i);
    } finally {
      await setPaused(false);
    }
    const g2 = await act("GET", actionPath(C.claimId));
    assert(g2.json!.disabled !== true, "still disabled after unpause");
    const ok = await act("POST", actionPath(C.claimId), { account: pubs.approver2 });
    eq(ok.status, 200, "POST after unpause");
    vetTransaction(ok.json!.transaction as string, { account: pubs.approver2, programId, claimPda: C.pda, clubPda, kind: "approve" });
    return msg.slice(0, 60);
  });

  await finish();
}

async function finish() {
  const w = Math.max(...rows.map((r) => r.name.length), 10);
  console.log("\n" + "ID".padEnd(4) + "Result  " + "Check");
  console.log("-".repeat(Math.min(w + 14, 150)));
  for (const r of rows) console.log(`${r.id.padEnd(4)}${(r.ok ? "PASS" : "FAIL").padEnd(8)}${r.name}${r.ok ? "" : `\n${" ".repeat(12)}-> ${r.detail}`}`);
  const failed = rows.filter((r) => !r.ok).length;
  console.log(`\n${rows.length - failed}/${rows.length} passed${failed ? `, ${failed} FAILED` : ""}`);
  if (cleanup && !failed && !process.env.ACTIONS_KEEP) {
    await cleanup().catch(() => undefined);
    console.log("Blink-check club removed from Supabase (ACTIONS_KEEP=1 keeps it).");
  }
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(`actions check crashed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
  rows.push({ id: "!", name: "check harness", ok: false, detail: e instanceof Error ? e.message : String(e) });
  void finish();
});
