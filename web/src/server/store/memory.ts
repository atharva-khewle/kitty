/**
 * In-memory Store used when Supabase env vars are missing (mock mode). Seeded with demo data so every page
 * has something to show. Everything seeded here is labelled "demo data" in the UI; chain fields are null
 * (no transaction backs them), which the UI renders as "simulated".
 */
import type { ClaimRow, ClubRow, EventRow, MemberRow, PolicyJson, Stats, Verdict } from "@/lib/types";
import { canonicalJson, sha256Hex } from "@/lib/canonical";
import { signedReceiptQuery } from "../signing";
import {
  hexHamming,
  isTestClub,
  newInviteCode,
  pickFeaturedClub,
  type DuplicateStore,
  type NewClaim,
  type NewClub,
  type NewEvent,
  type Store,
  type UpsertMember,
} from "./types";

export const DEMO_CLUB_ID = "demo-club";
export const DEMO_IDENTITIES = [
  { role: "admin" as const, label: "Demo admin", wallet: "SysvarC1ock11111111111111111111111111111111" },
  { role: "approver" as const, label: "Demo approver 1", wallet: "SysvarRent111111111111111111111111111111111" },
  { role: "approver" as const, label: "Demo approver 2", wallet: "Stake11111111111111111111111111111111111111" },
  { role: "member" as const, label: "Demo member", wallet: "Vote111111111111111111111111111111111111111" },
];
const DEMO_AGENT = "ComputeBudget111111111111111111111111111111";
const DEMO_SPONSOR = "Config1111111111111111111111111111111111111";
const DEMO_MINT = "DemoUSDC1111111111111111111111111111111111";

interface Mem {
  clubs: Map<string, ClubRow>;
  members: Map<string, MemberRow>;
  claims: Map<string, ClaimRow>;
  events: EventRow[];
  files: Map<string, { bytes: Uint8Array; mimeType: string }>;
  nextEventId: number;
  seeded: boolean;
}

const g = globalThis as unknown as { __kittyMem?: Mem };

function mem(): Mem {
  if (!g.__kittyMem) {
    g.__kittyMem = {
      clubs: new Map(),
      members: new Map(),
      claims: new Map(),
      events: [],
      files: new Map(),
      nextEventId: 1,
      seeded: false,
    };
  }
  return g.__kittyMem;
}

const uuid = () => crypto.randomUUID();
const nowIso = () => new Date().toISOString();
const usdc = (n: number) => Math.round(n * 1_000_000);

function addEventSync(m: Mem, e: NewEvent, at?: string): EventRow {
  const row: EventRow = {
    id: m.nextEventId++,
    club_id: e.club_id,
    claim_id: e.claim_id ?? null,
    kind: e.kind,
    data: e.data ?? {},
    tx_sig: e.tx_sig ?? null,
    created_at: at ?? nowIso(),
  };
  m.events.push(row);
  return row;
}

/** Run the REAL agent pipeline (mock extractor, no keys, no network) over the agent's synthetic C2PA fixture. */
async function runAiForgedFixture(memberWallet: string, club: ClubRow): Promise<{ verdict: Verdict; verdictHash: string; receiptHash: string; phash?: string; bytes: Uint8Array } | null> {
  try {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const file = path.resolve(process.cwd(), "..", "agent", "fixtures", "cafe-bill-c2pa-signed-synthetic.jpg");
    if (!fs.existsSync(file)) return null;
    const bytes = new Uint8Array(fs.readFileSync(file));
    const { runClaimPipeline } = await import("../pipeline");
    const res = await runClaimPipeline({
      source: { kind: "photo", bytes, mimeType: "image/jpeg", filename: "cafe-bill-c2pa-signed-synthetic.jpg" },
      claim: { amountMinor: usdc(4.9), categoryId: 0, memberWallet, submittedAt: new Date().toISOString() },
      policy: {
        clubName: club.name,
        categories: club.policy_json.categories.map((c) => ({ id: c.id, name: c.name, capMinor: c.capMinor, spentMinor: 0 })),
        autoPayLimitMinor: club.policy_json.autoPayLimitMinor,
        dateWindowDays: club.policy_json.dateWindowDays ?? 45,
        blockedKeywords: club.policy_json.blockedKeywords ?? [],
        ...(club.policy_json.homeCurrency ? { homeCurrency: club.policy_json.homeCurrency } : {}),
      },
      store: {
        async findByReceiptHash() {
          return null;
        },
        async findByFingerprint() {
          return null;
        },
        async findSimilarPhash() {
          return [];
        },
        async recentClaimsByMember() {
          return [];
        },
      },
      forceMock: true,
    });
    return { verdict: res.verdict as unknown as Verdict, verdictHash: res.verdictHash, receiptHash: res.receiptHash, phash: res.phash, bytes };
  } catch {
    return null;
  }
}

async function seed(m: Mem) {
  if (m.seeded) return;
  m.seeded = true;
  const [admin, ap1, ap2, member] = DEMO_IDENTITIES;
  const day = 86_400_000;
  const t0 = Date.now() - 9 * day;
  const at = (daysAgo: number, hours = 0) => new Date(Date.now() - daysAgo * day + hours * 3_600_000).toISOString();

  const policy: PolicyJson = {
    approvers: [ap1.wallet, ap2.wallet, admin.wallet],
    threshold: 2,
    autoPayLimitMinor: usdc(50),
    categories: [
      { id: 0, name: "Food & drinks", capMinor: usdc(300), periodSecs: 0 },
      { id: 1, name: "Software", capMinor: usdc(200), periodSecs: 0 },
      { id: 2, name: "Travel", capMinor: usdc(250), periodSecs: 0 },
      { id: 3, name: "Marketing", capMinor: usdc(250), periodSecs: 30 * 86400 },
      { id: 4, name: "Venue", capMinor: usdc(500), periodSecs: 0 },
    ],
    blockedKeywords: ["alcohol", "beer", "wine", "liquor"],
    dateWindowDays: 45,
    homeCurrency: "INR",
    paused: false,
  };
  const club: ClubRow = {
    id: DEMO_CLUB_ID,
    onchain_id: null,
    pda: null,
    name: "Superteam Demo Chapter",
    mint: DEMO_MINT,
    admin_wallet: admin.wallet,
    agent_wallet: DEMO_AGENT,
    policy_text:
      "Auto-pay anything under 50 USDC if the receipt checks out. Two of three approvers for the rest. No alcohol. Receipts older than 45 days are flagged.",
    policy_json: policy,
    invite_code: "demo2026",
    // MOCK numbers (source "mock"): the UI labels them as simulated.
    event_url: "https://lu.ma/superteam-demo-build-day",
    event_stats: {
      eventName: "[MOCK] Superteam Demo Build Day (demo data, numbers are simulated)",
      date: new Date(t0 + 2 * day).toISOString().slice(0, 10),
      attendees: 112,
      registered: 140,
      city: "Pune",
      host: "Superteam Demo Chapter",
      source: "mock",
    },
    event_stats_at: at(1),
    created_at: new Date(t0).toISOString(),
  };
  m.clubs.set(club.id, club);

  for (const [i, who] of [member, ap1, ap2].entries()) {
    const row: MemberRow = {
      id: uuid(),
      club_id: club.id,
      wallet: who.wallet,
      payout: who.wallet,
      display_name: i === 0 ? "Asha (demo)" : who.label,
      email: null,
      status: "active",
      member_pda: null,
      created_at: at(9),
    };
    m.members.set(`${club.id}:${who.wallet}`, row);
  }
  m.members.set(`${club.id}:pending-demo`, {
    id: uuid(),
    club_id: club.id,
    wallet: "Sysvar1nstructions1111111111111111111111111",
    payout: "Sysvar1nstructions1111111111111111111111111",
    display_name: "Rohan (demo, pending)",
    email: null,
    status: "pending",
    member_pda: null,
    created_at: at(1),
  });

  addEventSync(m, { club_id: club.id, kind: "club_created", data: { simulated: true } }, at(9));
  // two sponsor-tagged deposits from FICTIONAL sponsors (simulated: no transaction, so no on-chain memo)
  addEventSync(m, { club_id: club.id, kind: "deposit", data: { amount_minor: usdc(1000), from: DEMO_SPONSOR, simulated: true, sponsor: "Campus Tech Fund", sponsor_slug: "campus-tech-fund", earmark: [], memo: null } }, at(8));
  addEventSync(m, { club_id: club.id, kind: "deposit", data: { amount_minor: usdc(500), from: DEMO_SPONSOR, simulated: true, sponsor: "Alumni Circle", sponsor_slug: "alumni-circle", earmark: [0], memo: null } }, at(8));

  type Seed = {
    vendor: string;
    date: string;
    cat: number;
    amount: number;
    inr?: number;
    status: ClaimRow["status"];
    decision: "approve" | "flag";
    risk: number;
    reasons: Verdict["reasons"];
    approvals: string[];
    rejectedBy?: string;
    ago: number;
    note: string;
    inv: string;
  };
  const ok = (detail: string): Verdict["reasons"] => [{ code: "ALL_CHECKS_PASSED", severity: "info", detail }];
  const over = (amount: number): Verdict["reasons"] => [
    { code: "ABOVE_AUTO_PAY_LIMIT", severity: "info", detail: `${amount.toFixed(2)} USDC is above the 50.00 USDC auto-pay limit: needs 2 approvers.` },
  ];
  const seeds: Seed[] = [
    { vendor: "Chai Point, Koregaon Park", date: at(8).slice(0, 10), cat: 0, amount: 12.4, inr: 1032, status: "paid", decision: "approve", risk: 6, reasons: ok("Arithmetic, date window, duplicates and category cap all passed."), approvals: [], ago: 8, note: "Snacks for the Saturday workshop", inv: "CP-48121" },
    { vendor: "Canva Pty Ltd", date: at(6).slice(0, 10), cat: 1, amount: 15, status: "paid", decision: "approve", risk: 10, reasons: ok("Receipt matches the requested amount; vendor not on any watchlist."), approvals: [], ago: 6, note: "Canva Pro for event posters", inv: "INV-2087731" },
    { vendor: "PrintHub Digital Press", date: at(5).slice(0, 10), cat: 3, amount: 98, inr: 8160, status: "paid", decision: "approve", risk: 18, reasons: over(98), approvals: [ap1.wallet, ap2.wallet], ago: 5, note: "Banners and flyers for the hack night", inv: "PH-7732" },
    { vendor: "Sticker Mule", date: at(4).slice(0, 10), cat: 3, amount: 64, status: "paid", decision: "approve", risk: 15, reasons: over(64), approvals: [ap1.wallet, admin.wallet], ago: 4, note: "Sticker packs for attendees", inv: "SM-55012" },
    {
      vendor: "Ola Cabs",
      date: at(52).slice(0, 10),
      cat: 2,
      amount: 9.6,
      inr: 800,
      status: "paid",
      decision: "flag",
      risk: 58,
      reasons: [{ code: "DATE_TOO_OLD", severity: "warn", detail: "Receipt is 52 days old; the club only reimburses receipts from the last 45 days." }],
      approvals: [ap1.wallet, ap2.wallet],
      ago: 3,
      note: "Cab for the speaker pickup (old receipt, sorry!)",
      inv: "OLA-99120",
    },
    { vendor: "Brew Bros Taproom", date: at(3).slice(0, 10), cat: 0, amount: 42, inr: 3490, status: "rejected", decision: "flag", risk: 91, reasons: [{ code: "BLOCKED_KEYWORD", severity: "block", detail: "Line items mention beer, which the club policy excludes." }, { code: "ARITHMETIC_MISMATCH", severity: "warn", detail: "Line items add up to 3,290, receipt total says 3,490." }], approvals: [], rejectedBy: ap1.wallet, ago: 3, note: "Team dinner", inv: "BB-0912" },
    { vendor: "Swag Hoodie Co", date: at(2).slice(0, 10), cat: 3, amount: 60, status: "rejected", decision: "approve", risk: 22, reasons: over(60), approvals: [], rejectedBy: ap2.wallet, ago: 2, note: "Hoodies for the organisers", inv: "SH-2210" },
    { vendor: "The Pavilion Co-working", date: at(1).slice(0, 10), cat: 4, amount: 150, inr: 12480, status: "agent_approved", decision: "approve", risk: 14, reasons: over(150), approvals: [], ago: 1, note: "Venue for the Sunday build day", inv: "PAV-3310" },
  ];

  for (const s of seeds) {
    const id = uuid();
    const total = s.inr ?? s.amount;
    const verdict: Verdict = {
      version: 1,
      decision: s.decision,
      risk_score: s.risk,
      reasons: s.reasons,
      extracted: {
        vendor: s.vendor,
        date: s.date,
        currency: s.inr ? "INR" : "USD",
        total,
        tax: 0,
        invoice_no: s.inv,
        line_items: [{ description: s.vendor, qty: 1, amount: total }],
        gstin: null,
      },
      fx: { rate: s.inr ? s.amount / s.inr : 1, source: "fixed-fallback", total_usd: s.amount },
      checks: {
        arithmetic: s.reasons.some((r) => r.code === "ARITHMETIC_MISMATCH") ? "fail" : "pass",
        date_window: s.reasons.some((r) => r.code === "DATE_TOO_OLD") ? "fail" : "pass",
        duplicate: "pass",
        category_cap: "pass",
        provenance: "skip",
        gstin: "skip",
        sanctions: "pass",
        perceptual_dup: "skip",
      },
      model: "demo-seed",
      extractor: "mock",
      receipt_hash: await sha256Hex(`demo-receipt:${s.inv}`),
      fingerprint: await sha256Hex(`demo-fingerprint:${s.inv}`),
      created_at: at(s.ago),
    };
    const claim: ClaimRow = {
      id,
      club_id: club.id,
      member_wallet: member.wallet,
      onchain_claim_id: null,
      claim_pda: null,
      amount_minor: usdc(s.amount),
      category_id: s.cat,
      note: s.note,
      source_type: "photo",
      source_url: null,
      file_path: null,
      receipt_hash: verdict.receipt_hash!,
      fingerprint: verdict.fingerprint!,
      phash: null,
      extracted: verdict.extracted as Record<string, unknown>,
      verdict,
      verdict_hash: await sha256Hex(canonicalJson(verdict)),
      risk_score: s.risk,
      decision: s.decision,
      status: s.status,
      tx_submit: null,
      tx_attest: null,
      tx_pay: null,
      created_at: at(s.ago),
      updated_at: at(s.ago),
    };
    m.claims.set(id, claim);
    addEventSync(m, { club_id: club.id, claim_id: id, kind: "claim_created", data: { simulated: true } }, at(s.ago));
    addEventSync(m, { club_id: club.id, claim_id: id, kind: "attested", data: { decision: s.decision, risk_score: s.risk, simulated: true } }, at(s.ago));
    for (const [n, a] of s.approvals.entries()) {
      addEventSync(m, { club_id: club.id, claim_id: id, kind: "approved", data: { approver: a, approvals: n + 1, threshold: 2, simulated: true } }, at(s.ago));
    }
    if (s.status === "paid") {
      addEventSync(m, { club_id: club.id, claim_id: id, kind: "paid", data: { amount_minor: usdc(s.amount), via: s.approvals.length ? "approvals" : "auto", simulated: true } }, at(s.ago));
    }
    if (s.status === "rejected") {
      addEventSync(m, { club_id: club.id, claim_id: id, kind: "rejected", data: { by: s.rejectedBy ?? ap1.wallet, simulated: true } }, at(s.ago));
    }
  }

  // One AI-forged receipt: the agent's synthetic C2PA fixture run through the real pipeline (mock extractor), so the
  // verdict, reasons and `checks.provenance` are what the agent genuinely produces. Falls back to a hand-built verdict.
  const forged = await runAiForgedFixture(member.wallet, club);
  const forgedId = uuid();
  const forgedPath = `${club.id}/seed-ai-forged.jpg`;
  let forgedVerdict: Verdict;
  let forgedHash: string;
  let forgedReceiptHash: string;
  if (forged) {
    forgedVerdict = forged.verdict;
    forgedHash = forged.verdictHash;
    forgedReceiptHash = forged.receiptHash;
    m.files.set(forgedPath, { bytes: forged.bytes, mimeType: "image/jpeg" });
  } else {
    forgedVerdict = {
      version: 1,
      decision: "flag",
      risk_score: 85,
      reasons: [
        {
          code: "AI_GENERATED_IMAGE",
          severity: "block",
          detail:
            "Content credentials say this image was created by AI (Synthetic AI Image Tool) (manifest detected, signature not validated). AI-generated images are not accepted as receipts.",
        },
      ],
      extracted: { vendor: "Chai & Chill Café", date: at(1).slice(0, 10), currency: "INR", total: 441, tax: 21, invoice_no: "CC-0042", line_items: [], gstin: null },
      fx: { rate: 0.0113, source: "fixed-fallback", total_usd: 4.98 },
      checks: { provenance: "fail", arithmetic: "pass", duplicate: "pass" },
      model: "demo-seed",
      extractor: "mock",
      receipt_hash: await sha256Hex("demo-receipt:ai-forged"),
      fingerprint: await sha256Hex("demo-fingerprint:ai-forged"),
      created_at: at(1),
    };
    forgedHash = await sha256Hex(canonicalJson(forgedVerdict));
    forgedReceiptHash = forgedVerdict.receipt_hash!;
  }
  const forgedClaim: ClaimRow = {
    id: forgedId,
    club_id: club.id,
    member_wallet: member.wallet,
    onchain_claim_id: null,
    claim_pda: null,
    amount_minor: usdc(4.9),
    category_id: 0,
    note: "Lunch for volunteers",
    source_type: "photo",
    source_url: null,
    file_path: forged ? forgedPath : null,
    receipt_hash: forgedReceiptHash,
    // left null on purpose: the canonical-fields fingerprint of this synthetic receipt equals the clean cafe-bill's,
    // and a demo user uploading the clean file must not be told it is a duplicate of the seed.
    fingerprint: null,
    phash: forged?.phash ?? null,
    extracted: (forgedVerdict.extracted ?? null) as Record<string, unknown> | null,
    verdict: forgedVerdict,
    verdict_hash: forgedHash,
    risk_score: forgedVerdict.risk_score,
    decision: forgedVerdict.decision,
    status: "agent_flagged",
    tx_submit: null,
    tx_attest: null,
    tx_pay: null,
    created_at: at(0, -3),
    updated_at: at(0, -3),
  };
  m.claims.set(forgedId, forgedClaim);
  addEventSync(m, { club_id: club.id, claim_id: forgedId, kind: "claim_created", data: { simulated: true } }, at(0, -3));
  addEventSync(m, { club_id: club.id, claim_id: forgedId, kind: "attested", data: { decision: forgedVerdict.decision, risk_score: forgedVerdict.risk_score, simulated: true } }, at(0, -3));
}

async function ready(): Promise<Mem> {
  const m = mem();
  await seed(m);
  return m;
}

export function createMemoryStore(): Store {
  return {
    kind: "memory",

    async getClub(id) {
      return (await ready()).clubs.get(id) ?? null;
    },
    async getClubByInvite(code) {
      const m = await ready();
      return [...m.clubs.values()].find((c) => c.invite_code === code) ?? null;
    },
    async createClub(input: NewClub) {
      const m = await ready();
      const row: ClubRow = { ...input, id: uuid(), invite_code: newInviteCode(), event_url: null, event_stats: null, event_stats_at: null, created_at: nowIso() };
      m.clubs.set(row.id, row);
      return row;
    },
    async updateClubPolicy(id, policy) {
      const m = await ready();
      const c = m.clubs.get(id);
      if (c) c.policy_json = policy;
    },
    async updateClubEvent(id, ev) {
      const c = (await ready()).clubs.get(id);
      if (c) {
        c.event_url = ev.url;
        c.event_stats = ev.stats;
        c.event_stats_at = ev.at;
      }
    },
    async listClubs(limit = 50) {
      const m = await ready();
      return [...m.clubs.values()].slice(0, limit);
    },

    async getMember(clubId, wallet) {
      return (await ready()).members.get(`${clubId}:${wallet}`) ?? null;
    },
    async listMemberships(wallet) {
      const m = await ready();
      return [...m.members.values()]
        .filter((x) => x.wallet === wallet && x.status !== "removed")
        .flatMap((member) => {
          const club = m.clubs.get(member.club_id);
          return club ? [{ member, club }] : [];
        });
    },
    async listMembers(clubId) {
      const m = await ready();
      return [...m.members.values()].filter((x) => x.club_id === clubId);
    },
    async upsertMember(input: UpsertMember) {
      const m = await ready();
      const key = `${input.club_id}:${input.wallet}`;
      const prev = m.members.get(key);
      const row: MemberRow = {
        id: prev?.id ?? uuid(),
        club_id: input.club_id,
        wallet: input.wallet,
        payout: input.payout ?? prev?.payout ?? input.wallet,
        display_name: input.display_name ?? prev?.display_name ?? null,
        email: input.email ?? prev?.email ?? null,
        status: input.status ?? prev?.status ?? "pending",
        member_pda: input.member_pda ?? prev?.member_pda ?? null,
        created_at: prev?.created_at ?? nowIso(),
      };
      m.members.set(key, row);
      return row;
    },

    async createClaim(input: NewClaim) {
      const m = await ready();
      const ts = nowIso();
      const row: ClaimRow = {
        id: uuid(),
        ...input,
        onchain_claim_id: null,
        claim_pda: null,
        receipt_hash: null,
        fingerprint: null,
        phash: null,
        extracted: null,
        verdict: null,
        verdict_hash: null,
        risk_score: null,
        decision: null,
        status: "processing",
        tx_submit: null,
        tx_attest: null,
        tx_pay: null,
        created_at: ts,
        updated_at: ts,
      };
      m.claims.set(row.id, row);
      return row;
    },
    async getClaim(id) {
      return (await ready()).claims.get(id) ?? null;
    },
    async updateClaim(id, patch) {
      const m = await ready();
      const prev = m.claims.get(id);
      if (!prev) throw new Error("claim not found");
      const next = { ...prev, ...patch, updated_at: nowIso() } as ClaimRow;
      m.claims.set(id, next);
      return next;
    },
    async listClaims(clubId) {
      const m = await ready();
      return [...m.claims.values()]
        .filter((c) => c.club_id === clubId)
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
    },

    async addEvent(e) {
      return addEventSync(await ready(), e);
    },
    async listEvents(clubId, limit = 100, kinds) {
      const m = await ready();
      return m.events.filter((e) => e.club_id === clubId && (!kinds || kinds.includes(e.kind))).slice(-limit).reverse();
    },

    duplicateStore(): DuplicateStore {
      const live = (c: ClaimRow) => c.status !== "failed";
      return {
        async findByReceiptHash(hash) {
          const m = await ready();
          const hit = [...m.claims.values()].find((c) => live(c) && c.receipt_hash === hash);
          return hit ? { claimId: hit.id } : null;
        },
        async findByFingerprint(fp) {
          const m = await ready();
          const hit = [...m.claims.values()].find((c) => live(c) && c.fingerprint === fp);
          return hit ? { claimId: hit.id } : null;
        },
        async findSimilarPhash(phash, maxDistance) {
          const m = await ready();
          return [...m.claims.values()]
            .filter((c) => live(c) && c.phash)
            .map((c) => ({ claimId: c.id, distance: hexHamming(c.phash!, phash) }))
            .filter((x) => x.distance <= maxDistance)
            .sort((a, b) => a.distance - b.distance);
        },
        async recentClaimsByMember(wallet, sinceIso) {
          const m = await ready();
          return [...m.claims.values()]
            .filter((c) => c.member_wallet === wallet && c.created_at >= sinceIso && live(c))
            .map((c) => ({
              amountMinor: c.amount_minor,
              vendor: (c.extracted?.vendor as string | undefined) ?? undefined,
              date: (c.extracted?.date as string | undefined) ?? undefined,
            }));
        },
      };
    },

    async stats(): Promise<Stats> {
      const m = await ready();
      const clubs = [...m.clubs.values()].filter((c) => !isTestClub(c.name));
      const open = new Set(clubs.map((c) => c.id));
      const claims = [...m.claims.values()].filter((c) => open.has(c.club_id));
      const paid = claims.filter((c) => c.status === "paid");
      return {
        clubs: clubs.length,
        claims: claims.length,
        paidMinor: paid.reduce((a, c) => a + c.amount_minor, 0),
        paidCount: paid.length,
        flaggedCount: claims.filter((c) => c.decision === "flag").length,
        featuredClubId: (process.env.NEXT_PUBLIC_FEATURED_CLUB ? pickFeaturedClub(clubs) : null) ?? (m.clubs.has(DEMO_CLUB_ID) ? DEMO_CLUB_ID : pickFeaturedClub(clubs)),
      };
    },

    async createUpload(path) {
      return { mode: "memory", path, url: `/api/upload-url?${signedReceiptQuery(path, 600, "put")}` };
    },
    async putReceipt(path, bytes, mimeType) {
      (await ready()).files.set(path, { bytes, mimeType });
    },
    async getReceipt(path) {
      return (await ready()).files.get(path) ?? null;
    },
    async signedReceiptUrl(path, expiresInSecs) {
      const m = await ready();
      return m.files.has(path) ? `/api/receipt-file?${signedReceiptQuery(path, expiresInSecs)}` : null;
    },
  };
}
