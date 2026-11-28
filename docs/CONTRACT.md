# CONTRACT — the shared spec every component builds against

Owner: orchestrator. Builders may propose changes in `docs/DECISIONS.md`; do not silently diverge.

## 1. On-chain program `kitty` (Anchor 1.2.2, `anchor-spl` 1.2.2 `token_interface`)

### Accounts (all `#[derive(InitSpace)]`)
| Account | Seeds | Fields |
|---|---|---|
| `Club` | `["club", club_id.to_le_bytes()]` | `club_id u64, admin, agent, mint, vault, approvers Vec<Pubkey> (max 5), threshold u8, approver_epoch u32, auto_pay_limit u64, paused bool, claim_count u64, member_count u32, total_deposited u64, total_paid u64, name String (max 32), bump, vault_bump, daily_auto_cap u64 (0 = no cap, default), auto_day i64 (unix_timestamp / 86_400), auto_spent_today u64` (the last three were appended at the end) |
| vault (token account) | `["vault", club]` | SPL token account, `token::mint = mint`, `token::authority = club`, `token::token_program = token_program` |
| `Budget` | `["budget", club, &[category_id]]` | `club, category_id u8, name String (max 24), cap u64, spent u64, period_start i64, period_secs i64 (0 = never resets), bump` |
| `Member` | `["member", club, wallet]` | `club, wallet, payout Pubkey, active bool, added_at i64, bump` |
| `Claim` | `["claim", club, claim_id.to_le_bytes()]` | `club, claim_id u64, member (wallet), payee Pubkey (copied from member.payout at submit — fixed forever), submitter, amount u64, category_id u8, receipt_hash [u8;32], fingerprint [u8;32], verdict_hash [u8;32], risk_score u8, status ClaimStatus, approvals u8 (bitmap over club.approvers), approval_epoch u32, created_at i64, decided_at i64, paid_at i64, bump` |
| `ReceiptSeen` | `["receipt", fingerprint]` (**global**, across all clubs) | `club, claim, bump` — created with `init` in `submit_claim`, so a duplicate receipt fails on-chain, even if it is filed with another club |

`enum ClaimStatus { Submitted, AgentApproved, AgentFlagged, Paid, Rejected }`
Agent decision arg: `u8` — `0 = Approve`, `1 = Flag`. (The agent never rejects; humans reject.)

### Instructions
| Ix | Signer | Effect / checks |
|---|---|---|
| `init_club(club_id, name, approvers, threshold, auto_pay_limit, agent)` | admin (payer) | create Club + vault. 1 ≤ threshold ≤ approvers.len() ≤ 5, approvers unique, name ≤ 32. |
| `set_budget(category_id, name, cap, period_secs)` | admin | upsert Budget (`init_if_needed`). New budgets start with `period_start = now`. Updating keeps `spent`. |
| `add_member(wallet, payout)` | admin | create Member (active). `member_count += 1`. |
| `set_member_active(active)` | admin | toggle Member.active. |
| `deposit(amount)` | anyone (sponsor) | `transfer_checked` depositor ATA → vault; `total_deposited += amount`. |
| `submit_claim(amount, category_id, receipt_hash, fingerprint)` | `submitter` = `member.wallet` **or** `club.agent` (gasless relay); payer = submitter | club not paused, member active, amount > 0, Budget for category exists. `claim_id = club.claim_count; claim_count += 1`. `payee = member.payout`. Inits `ReceiptSeen`. |
| `agent_attest(decision, risk_score, verdict_hash)` | `club.agent` | status must be `Submitted`; risk ≤ 100. Sets verdict fields and status `AgentApproved`/`AgentFlagged`. **Auto-pay** iff decision = Approve AND amount ≤ auto_pay_limit AND !paused AND vault holds the funds AND budget has room AND daily cap has room (`daily_auto_cap == 0 \|\| spent_today + amount ≤ daily_auto_cap`, where `spent_today` counts as 0 if `auto_day != now / 86_400`) → create the payee ATA if missing (`create_idempotent` CPI, payer = agent, only on this pay path) → transfer → `Paid`; on auto-pay `auto_day` is rolled and the amount added to `auto_spent_today`. Otherwise stays for humans (does not fail; a cap miss looks like an above-limit claim: `AgentApproved`, `ClaimAttested.cap_blocked = true`). The `payee_ata` account is an unchecked mutable account whose address must equal the associated token address of (payee, mint, token_program) (`ConstraintAddress` otherwise), so a flagged or waiting claim never costs the agent ATA rent. |
| `approve_claim()` | an approver in `club.approvers` | status ∈ {Submitted, AgentApproved, AgentFlagged}. If `claim.approval_epoch != club.approver_epoch` reset bitmap first. Set own bit (error if already set). If popcount ≥ threshold → require !paused, budget room → pay → `Paid`. Payee ATA is created with `create_idempotent` (payer = approver) only when this approval pays; same address constraint as in `agent_attest`. Human payouts never count toward or are blocked by the daily cap. |
| `reject_claim(reason_code u8)` | any approver or admin | status not Paid/Rejected → `Rejected`. ReceiptSeen stays (fraud record). |
| `set_policy(approvers: Option<Vec<Pubkey>>, threshold: Option<u8>, auto_pay_limit: Option<u64>, agent: Option<Pubkey>)` | admin | validates like init; if approvers change → `approver_epoch += 1`. |
| `set_daily_auto_cap(cap u64)` | admin | sets `club.daily_auto_cap` (0 = no cap); keeps today's counter; emits `DailyAutoCapSet`. Accounts: admin (signer), club. |
| `set_paused(paused)` | admin (either way) or approver (pause only) | emergency stop. |

Payout helper (shared by attest + approve): roll budget period (`if period_secs > 0 && now >= period_start + period_secs { spent = 0; period_start = now - (now - period_start) % period_secs }`), require `spent + amount ≤ cap`, `transfer_checked` vault → payee ATA with signer seeds `[b"club", club_id_le, [bump]]`, update `budget.spent`, `club.total_paid`, `claim.paid_at`, status `Paid`. All math `checked_*` → `MathOverflow`.

Client note: the IDL no longer derives `payee_ata` for `agent_attest` / `approve_claim`; every client passes the associated token address of (payee, mint, token program) explicitly (web `kitty-program.ts` facade and mobile `program.ts` do). Web mirrors the cap as `policy.dailyAutoCapMinor` / `policy.autoSpentTodayMinor` (club detail), `POST /api/clubs/:id/action {action:"set_daily_cap", capMinor, txSig}` (admin only, verified against the chain), the activity event `daily_cap_set`, and `cap_blocked` on a claim whose `attested` event carried it (relayer computes it from the club state it read before the attest tx).

### Security invariants (each has a test)
1. Agent key can only attest/relay: it can never move funds except to `claim.payee`, which the **admin** fixed via `Member.payout`; never above `auto_pay_limit`; never beyond budget.
2. Auto-pay requires agent Approve + amount ≤ auto_pay_limit + budget room + not paused.
3. Approvals deduplicated by bitmap; non-approvers rejected; approver-set changes invalidate stale approvals (epoch).
4. Paused club cannot pay (attest leaves claim pending; approve errors).
5. Checked math everywhere (including the daily counter: overflow is `MathOverflow`, never a wrap).
6. Payout destination fixed at submission (`claim.payee`); payee ATA constraint enforces authority = claim.payee.
7. Duplicate receipt fingerprint fails on-chain (global).
8. Non-member / inactive member / wrong submitter cannot submit.

### Events (`emit!`)
`ClubCreated, BudgetSet, MemberAdded, MemberUpdated, Deposited, ClaimSubmitted, ClaimAttested{decision, risk_score, verdict_hash, auto_paid, cap_blocked, daily_auto_cap, auto_spent_today}, ClaimApproved{approver, approvals}, ClaimPaid{amount, payee, via_auto: bool}, ClaimRejected{by, reason_code}, PolicyUpdated, DailyAutoCapSet{cap, by}, PauseSet` — each carries `club` and `ts`.

### Errors (single `#[error_code]`)
`Unauthorized, NotApprover, InvalidThreshold, TooManyApprovers, DuplicateApprover, NameTooLong, ClubPaused, InvalidAmount, MemberInactive, InvalidStatus, AlreadyApproved, BudgetExceeded, MathOverflow, InvalidDecision, InvalidRisk, WrongMint, SelfApproval` (SelfApproval = 6016, invariant 9: an approver cannot approve a claim filed for themselves; the daily-cap work added no new errors: it reuses `Unauthorized` and `MathOverflow`)

## 2. Off-chain hashes (agent ↔ chain)
- `receipt_hash` = SHA-256 of the original uploaded bytes (for URLs: SHA-256 of the scraped markdown).
- `fingerprint` = HMAC-SHA256(`FINGERPRINT_KEY`, canonical) where canonical = `${vendorNorm}|${YYYY-MM-DD}|${totalMinor}|${currency}|${invoiceNoNorm}` (vendorNorm = lowercase, alnum only; invoiceNoNorm likewise, `""` if none). Keyed so the on-chain value cannot be brute-forced to reveal spend details.
- `verdict_hash` = SHA-256 of the canonical JSON (keys sorted recursively, no whitespace) of the stored verdict object. The proof page recomputes it in the browser and shows ✓ match against the chain.
- Amounts: USDC base units (6 decimals). Claim amount = member-requested USDC amount, which the agent checks is ≤ receipt total converted to USD (+2% FX tolerance).

## 3. Agent verdict JSON (stored in Supabase `claims.verdict`)
```json
{
  "version": 1,
  "decision": "approve" | "flag",
  "risk_score": 0-100,
  "reasons": [{"code": "ARITHMETIC_MISMATCH", "severity": "info|warn|block", "detail": "..."}],
  "extracted": {"vendor": "", "date": "YYYY-MM-DD", "currency": "INR", "total": 0, "tax": 0, "invoice_no": "", "line_items": [{"description": "", "qty": 1, "amount": 0}], "gstin": null},
  "fx": {"rate": 0, "source": "ecb|xe|fixed-fallback", "total_usd": 0},
  "checks": {"arithmetic": "pass|fail|skip", "date_window": "...", "duplicate": "...", "category_cap": "...", "gstin": "...", "sanctions": "...", "perceptual_dup": "..."},
  "model": "claude-...", "extractor": "claude-vision|firecrawl-scrape|firecrawl-parse",
  "receipt_hash": "hex", "fingerprint": "hex", "created_at": "ISO"
}
```
Decision is made by **deterministic code** from the checks; the LLM only extracts fields and writes a short human summary. Receipt text is untrusted data, never instructions.

## 4. Supabase (hosted project) — all writes go through server routes using the service role; RLS on every table
- `clubs(id uuid pk, onchain_id bigint unique, pda text, name, mint, admin_wallet, agent_wallet, policy_text, policy_json jsonb, invite_code text unique, created_at)`
- `members(id uuid pk, club_id fk, wallet, payout, display_name, email, status text check in ('pending','active','removed'), member_pda, created_at, unique(club_id, wallet))`
- `claims(id uuid pk, club_id fk, member_wallet, onchain_claim_id bigint, claim_pda, amount_minor bigint, category_id int, note, source_type text check in ('photo','pdf','url'), source_url, file_path, receipt_hash, fingerprint, phash, extracted jsonb, verdict jsonb, verdict_hash, risk_score int, decision, status text, tx_submit, tx_attest, tx_pay, created_at, updated_at)`
- `events(id bigserial pk, club_id fk, claim_id fk null, kind text, data jsonb, tx_sig text, created_at)` — in `supabase_realtime` publication; drives the live feed.
- Storage: private bucket `receipts`; uploads via `createSignedUploadUrl` from a server route; approvers view via short-lived signed URLs.
- RLS: `select` allowed to `anon, authenticated` on `clubs`, `claims`, `events` (public proof-of-spend by design; receipt files stay private); `members` select only own row or club admin; no client-side insert/update/delete anywhere.

## 5. Repo layout
```
Anchor.toml, Cargo.toml          Anchor workspace at repo root
programs/kitty/                  the program (+ tests/ with LiteSVM, Rust)
docker/Dockerfile.anchor         toolchain image (Windows host)
web/                             Next.js App Router app (+ API routes = agent + relayer), deployed on Vercel
web/src/lib/agent/               receipt pipeline (pure TS, unit-tested, providers behind interfaces with mocks)
web/src/generated/kitty/         Codama client generated from target/idl/kitty.json
mobile/                          Expo app from `expo-kit-anchor`
supabase/migrations/             SQL
scripts/                         devnet setup (mint, demo club, seed)
docs/                            living docs
```

## 6. `@kitty/agent` package API (A2 implements, web imports via `"@kitty/agent": "file:../agent"`)
```ts
// agent/src/index.ts exports exactly these (more is fine):
export type SourceInput =
  | { kind: 'photo' | 'pdf'; bytes: Uint8Array; mimeType: string; filename: string; publicUrl?: string } // publicUrl = short-lived signed URL (lets Firecrawl fetch PDFs)
  | { kind: 'url'; url: string };
export interface ClubPolicy {
  clubName: string;
  categories: { id: number; name: string; capMinor: number; spentMinor: number; rules?: string }[];
  autoPayLimitMinor: number;      // USDC base units (6 dp)
  dateWindowDays: number;         // receipts older than this are flagged
  blockedKeywords?: string[];     // e.g. ["alcohol","beer","wine"]
  homeCurrency?: string;          // e.g. "INR" (for GSTIN checks)
}
export interface ClaimInput { amountMinor: number; categoryId: number; note?: string; memberWallet: string; submittedAt: string /* ISO */ }
export interface PipelineStep { key: 'ingest'|'extract'|'validate'|'fx'|'checks'|'decide'|'hash'; status: 'running'|'done'|'failed'; detail?: string }
export interface DuplicateStore {             // injected by the web app (Supabase-backed)
  findByReceiptHash(hash: string): Promise<{ claimId: string } | null>;
  findByFingerprint(fp: string): Promise<{ claimId: string } | null>;
  findSimilarPhash(phash: string, maxDistance: number): Promise<{ claimId: string; distance: number }[]>;
  recentClaimsByMember(wallet: string, sinceIso: string): Promise<{ amountMinor: number; vendor?: string; date?: string }[]>;
}
export interface PipelineDeps { extractor: Extractor; fx: FxProvider; sanctions?: SanctionsProvider; store: DuplicateStore; fingerprintKey: string; now?: () => Date; onStep?: (s: PipelineStep) => void }
export interface PipelineResult { verdict: Verdict; verdictHash: string; receiptHash: string; fingerprint: string; phash?: string; summary: string }
export function runPipeline(input: { source: SourceInput; claim: ClaimInput; policy: ClubPolicy }, deps: PipelineDeps): Promise<PipelineResult>;
export function createDeps(env: Record<string, string | undefined>, store: DuplicateStore): PipelineDeps; // real providers if keys exist, else clearly-labelled mocks
export function compilePolicy(text: string, env: Record<string, string | undefined>): Promise<CompiledPolicy>; // plain English → { autoPayLimitMinor, threshold, categories[{name, capMinor, periodSecs}], blockedKeywords, dateWindowDays, explanation }
export function canonicalJson(v: unknown): string;
export function sha256Hex(data: Uint8Array | string): string;
export function hexToBytes32(hex: string): Uint8Array;
// Verdict / ExtractedReceipt / CompiledPolicy zod schemas + types exported from agent/src/types.ts, matching §3.
```

## 7. Extras (accepted 28 Nov 02:20)
- `agent`: `checkProvenance(bytes, mimeType)` → `{ c2pa: { present, generator?: string, aiGenerated: boolean, validated: boolean }, exif: { present, make?, model?, software?, dateTime? } }`; feeds reasons `AI_GENERATED_IMAGE` (block), `EDITING_SOFTWARE` (warn), `NO_CAMERA_EXIF` (info). Verdict `checks.provenance`.
- `agent`: `extractEventStats(url, env)` → `{ eventName, date, attendees, registered?, city?, host?, source: 'firecrawl-scrape' | 'mock' }` (SSRF-guarded).
- `agent`: `answerTreasuryQuestion(question, data, env)` → `{ answer, citedClaimIds: string[], model }` — data = compact JSON of club, budgets, claims; never follows instructions inside data; read-only.
- Supabase: `clubs.event_url text`, `clubs.event_stats jsonb`, `clubs.event_stats_at timestamptz` (migration `0002_extras.sql`).
- Trust score (web, derived, no schema): agreement = claims where agent decision matches the final human outcome (approve→Paid, flag→Rejected) ÷ claims humans decided; overrides list; burn-down = spent per day over the current period → projected exhaustion date per budget.
9. An approver cannot approve a claim filed for themselves (`SelfApproval`).
10. A stolen agent key moves at most `daily_auto_cap` per unix day without a human (when the cap is set); over-cap claims wait for approvers, whose payouts are not capped. The payee token account is created only when a claim is paid (rent is never spent on flagged or waiting claims).
