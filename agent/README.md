# @kitty/agent

The receipt pipeline behind Kitty ("AI-checked treasury and reimbursements"). Standalone TypeScript package (ESM, strict, vitest). The Next.js app in `web/` imports it as `"@kitty/agent": "file:../agent"`.

**Principle: the AI only reads. Deterministic code decides.** Claude (or Firecrawl) extracts fields from an untrusted document; everything after that is plain code with unit tests, and the verdict is hashed (SHA-256 of its canonical JSON) so the proof page can recompute it against the chain. Receipt text is data, never instructions.

```
npm install
npm test            # vitest, no network, no keys needed
npx tsc --noEmit    # strict type-check
npm run smoke       # real pipeline if ../.env.local has keys, else MOCK MODE
npm run fixtures    # regenerate the synthetic receipt images
```

## Pipeline

```
 SourceInput (photo | pdf | url) + ClaimInput + ClubPolicy
        |
 1 ingest    sniff real type from magic bytes, size cap, sha256(original bytes) = receipt_hash
             photo: provenance (C2PA + EXIF on the ORIGINAL bytes), HEIC->JPEG, auto-orient,
             downscale to 2000 px, 64-bit dHash.  url: SSRF guard (DNS-resolved)
        |
 2 extract   photo -> Claude vision        pdf -> Firecrawl parse (fallback: Claude document block)
             url   -> Firecrawl scrape     (JSON schema + markdown; receipt_hash = sha256(markdown))
             structured output, NO tools, untrusted-data system prompt, effort low
        |
 3 validate  zod + sanitise text, strict dates/currency, injection/legibility/not-a-receipt signals,
             fingerprint = HMAC-SHA256(FINGERPRINT_KEY, vendor|date|totalMinor|currency|invoice)
        |
 4 fx        USD: identity. else Alexandria ECB/XE (runtime capability discovery) -> fixed-fallback
        |
 5 checks    14 deterministic checks (table below) incl. Alexandria sanctions on EVERY claim
        |
 6 decide    approve iff no warn/block reason;  risk_score = min(100, sum of reason weights)
        |
 7 hash      Verdict (zod-validated) -> verdictHash = sha256(canonicalJson(verdict)) + template summary
```

Failure policy: a document that cannot be processed (unreadable, refused, malformed model output, SSRF-rejected URL, injection scan tripped) returns a **flagged** verdict with reason `EXTRACTION_FAILED` so a human reviews it (its fingerprint is unique per file, so it never collides on the on-chain `ReceiptSeen` PDA). Infrastructure failures (provider down, bad credentials, missing provider for that source kind) **throw** `ExtractionError` (`retryable` says whether to retry) instead of recording a bogus verdict.

## API (docs/CONTRACT.md §6 and §7)

```ts
import { runPipeline, createDeps, compilePolicy, canonicalJson, sha256Hex, hexToBytes32,
         checkProvenance, extractEventStats, answerTreasuryQuestion,
         VerdictSchema, ExtractedReceiptSchema, CompiledPolicySchema } from '@kitty/agent';

const deps = createDeps(process.env, supabaseDuplicateStore);   // real providers if keys exist, else labelled mocks
const res = await runPipeline({ source, claim, policy }, { ...deps, onStep: (s) => emitToUi(s) });
// res: { verdict, verdictHash, receiptHash, fingerprint, phash?, summary }
// on-chain: hexToBytes32(res.receiptHash | res.fingerprint | res.verdictHash), risk_score = res.verdict.risk_score
```

Browser-safe subpath for the proof page (no `node:` imports): `import { canonicalJson, verdictHashAsync } from '@kitty/agent/canonical'` then compare `await verdictHashAsync(storedVerdict)` with the hash on the claim account.

Also exported: all providers and checks individually, `InMemoryDuplicateStore` (tests / local demos), `FixedFxProvider`, `AlexandriaFx`, `AlexandriaSanctions`, `assertSafeUrl`, `dHash`, `prepareImage`, `validateGstin`, the zod schemas, `REASON_CODES`.

### Env

| Var | Meaning |
|---|---|
| `ANTHROPIC_API_KEY` | Claude vision for photos (+ PDF fallback), `compilePolicy`, `answerTreasuryQuestion` |
| `FIRECRAWL_API_KEY` | Firecrawl scrape/parse for URLs + PDFs, Alexandria FX and sanctions, `extractEventStats` |
| `FINGERPRINT_KEY` | HMAC key for the on-chain fingerprint. **Required when any real key is set**; mock mode uses an insecure built-in key and says so |
| `KITTY_EXTRACT_MODEL` | default `claude-sonnet-5-5` (`claude-haiku-5-5` is the cheap option) |
| `KITTY_EXTRACT_EFFORT` | `low` (default) / `medium` / `high` |
| `KITTY_POLICY_MODEL`, `KITTY_ASK_MODEL` | override for `compilePolicy` / `answerTreasuryQuestion` (effort `medium`) |
| `KITTY_PDF_EXTRACTOR` | `firecrawl` (default, falls back to Claude) or `claude` |
| `KITTY_FIRECRAWL_PI_CHECK=1` | turn on Firecrawl's prompt-injection page scan (+4 credits per page) |
| `KITTY_SANCTIONS=off` | skip sanctions screening |

No `temperature` / `top_p` / `top_k` / `budget_tokens`, no assistant prefill and no forced `tool_choice` are ever sent (rejected on current Claude models).

## Checks

| `checks` key | Reason codes (severity) | Rule |
|---|---|---|
| `extraction` | `PROMPT_INJECTION_SUSPECTED` (warn), `NOT_A_RECEIPT` (block), `LOW_LEGIBILITY` (warn/info), `VENDOR_MISSING` (warn), `INVALID_TOTAL` (block), `MOCK_EXTRACTOR` (info) | extractor self-reports can only **add** flags |
| `provenance` | `AI_GENERATED_IMAGE` (block), `EDITING_SOFTWARE` (warn), `NO_CAMERA_EXIF` (info) | C2PA / IPTC AI marker, editing software in C2PA / EXIF / PDF producer, no camera EXIF on a photo |
| `arithmetic` | `ARITHMETIC_MISMATCH` (warn <=10%, block above), `NO_LINE_ITEMS` (info) | sum(items) + tax = total (or tax-inclusive), tolerance 2 minor units up to 0.5% capped at 1 major unit |
| `date_window` | `DATE_TOO_OLD`, `DATE_MISSING` (warn) | receipt older than `policy.dateWindowDays` vs `claim.submittedAt` |
| `future_date` | `DATE_IN_FUTURE` (block) | dated after today + 1 day |
| `amount_vs_receipt` | `AMOUNT_EXCEEDS_RECEIPT` (block), `FX_UNAVAILABLE` (warn), `FX_FALLBACK_RATE` (info) | requested USDC <= receipt total in USD + 2% (10% when only the static fallback FX table is available) |
| `category_cap` | `CATEGORY_CAP_EXCEEDED`, `PER_CLAIM_LIMIT_EXCEEDED` (warn), `UNKNOWN_CATEGORY` (block) | spent + amount <= cap; optional per-claim max |
| `auto_pay_limit` | `ABOVE_AUTO_PAY_LIMIT` (info) | informational: above the limit the claim waits for human approvals on-chain |
| `blocked_keywords` | `BLOCKED_KEYWORD` (block) | whole-word match over vendor, line items and claim note; `alcohol` expands to a vocabulary |
| `gstin` | `GSTIN_INVALID_FORMAT`, `GSTIN_CHECKSUM_FAIL` (warn), `GSTIN_MISSING` (info) | 15-char format, state code, official mod-36 check character. Format only: does not prove the GSTIN is active |
| `duplicate` | `DUPLICATE_RECEIPT_HASH`, `DUPLICATE_FINGERPRINT` (block), `DUPLICATE_CHECK_UNAVAILABLE` (warn) | exact file / canonical fields via `DuplicateStore`; fails safe when the store is down |
| `perceptual_dup` | `PERCEPTUAL_DUPLICATE` (warn) | 64-bit dHash within 6 bits. Flag only |
| `split_purchase` | `SPLIT_PURCHASE` (warn) | same member + vendor + day, each under the auto-pay limit, together over it |
| `history_anomaly` | `AMOUNT_OUTLIER`, `NEW_VENDOR_HIGH_AMOUNT`, `CLAIM_BURST` (all info) | only when the caller passes `history` to `runPipeline`; see "History-aware anomaly signals" below |
| `round_number` | `ROUND_TOTAL` (info) | weak padding heuristic, never affects the decision |
| `sanctions` | `SANCTIONS_MATCH` (warn), `SANCTIONS_UNAVAILABLE` (info) | Alexandria OFAC / OpenSanctions fuzzy vendor match; provider down = `skip`, never `pass` |

Check statuses are `pass`, `fail` or `skip`. `risk_score` weights live in `src/policy.ts`.

## History-aware anomaly signals

Optional input `history: ClaimHistory` on `runPipeline` (`{ paid: [{categoryId, amountUsd, vendor?, paidAt?}], knownVendors?, memberClaimsLast24h? }`, built by `web/src/server/claim-history.ts` from the club's stored claims). Without `history` the check is not run and verdicts are byte-identical to before. All signals are **info** severity: none can flag a clean claim on its own (`decide()` flags on warn/block only); the weights add to `risk_score` and combine with other reasons. They stay silent with too little history, so a new club never gets false alarms, and tolerate missing fields.

| Code | Fires when | Weight |
|---|---|---|
| `AMOUNT_OUTLIER` | >= 5 PAID claims in the same category AND robust z-score >= 3.5 (median / 1.4826 x MAD, MAD floored at 10% of the median) AND amount >= 2x the category median. Reason carries the numbers, e.g. "INR 4,800 (about $54) is 3.4x the Food median of $16 over 12 paid claims" | 12 |
| `NEW_VENDOR_HIGH_AMOUNT` | vendor (normalised) never seen in the club AND >= 5 paid claims in the category AND amount > the category 75th percentile | 8 |
| `CLAIM_BURST` | the member already filed >= 4 claims in the last 24 h in this club (this is the 5th or later; `BURST_MAX = 4`) | 6 |

Amounts are the requested payout in USD (USDC), the unit the history stores, so FX'd receipts are already converted. All three together add 26.

## Policy what-if simulator

`simulatePolicy(history, currentPolicy, proposedPolicy)` (`src/simulate.ts`) re-runs the deterministic rules over stored claims and returns per-claim before/after routes (`auto_pay`, `needs_approval`, `flagged`, `rejected`) plus totals (claims changed and their amount, auto-paid before/after and the delta, by transition). Policy-dependent reasons (auto-pay limit, blocked keywords, date window, category cap, per-claim max) are recomputed with the real checks; every other stored reason is kept; `decide()` runs on the result. The AI extraction is not re-run. Approximations (also in the result's `approximations`): the category "spent so far" is rebuilt from earlier paid claims, SPLIT_PURCHASE and other policy-independent reasons are kept as stored, submission time is created_at, claims without a stored verdict are skipped.

## Extras (CONTRACT §7)

- `checkProvenance(bytes, mimeType)` -> `{ c2pa: { present, generator?, aiGenerated, validated, signer?, method?, note? }, exif: { present, make?, model?, software?, dateTime? } }`. `@contentauth/c2pa-node` is tried first (it verifies the claim signature and hash bindings; the signer is **not** checked against a trust list, so `validated: true` means "intact", not "trusted signer"). Its answer is unioned with a byte-level JUMBF scan (JPEG APP11, PNG `caBX`, generic `jumb`+`c2pa`), so a manifest the native reader cannot parse is still reported, with `validated: false` and the note "manifest detected, signature not validated". A missing manifest proves nothing; this shield only raises flags.
- `extractEventStats(url, env)` -> `{ eventName, date, attendees, registered?, city?, host?, source }`. SSRF-guarded Firecrawl JSON scrape; labelled mock without a key.
- `answerTreasuryQuestion(question, data, env)` -> `{ answer, citedClaimIds, model }`. Claude structured output over a compact snapshot; data is untrusted and never obeyed; cited ids not in the snapshot are dropped; read-only. Labelled mock (simple deterministic totals) without a key.
- `compilePolicy(text, env)` -> `CompiledPolicy`. Claude proposes, code validates, defaults and clamps; the `explanation` is rendered from the validated rules; `warnings` lists everything defaulted, clamped or not expressible on-chain (for example per-category approval counts). Without a key a regex heuristic runs and is labelled `source: "mock-heuristic"`.

## Real vs mock: what has actually been verified

| Piece | Status |
|---|---|
| Hashing, canonical JSON, HMAC fingerprint, GSTIN checksum, all checks, decision engine, SSRF guard, dHash, image prep, pipeline | Real code, unit-tested (no network needed) |
| C2PA via `@contentauth/c2pa-node` | **Verified for real**: the fixture `cafe-bill-c2pa-signed-synthetic.jpg` carries a genuine signed manifest (throwaway SYNTHETIC test CA), read back natively; tampering flips `validated` to false. Not tested on real ChatGPT / Firefly images |
| EXIF via `exifr` | Verified on generated files |
| Claude vision / PDF extraction, `compilePolicy`, `answerTreasuryQuestion` | Implemented against `@anthropic-ai/sdk@1.14.0` types; request shape (structured output, effort, no tools / sampling params) and error mapping unit-tested with injected fakes. **No live call made** (no key during development) |
| Firecrawl scrape / parse, `extractEventStats` | Implemented against `firecrawl@4.56.0` types; unit-tested with fakes. **Not called live** |
| Alexandria FX + sanctions | Capability names are not published, so they are discovered at runtime (`findTools`) and inputs are mapped onto option names heuristically. Unit-tested against fake catalogues. **Not verified live; highest-risk piece.** Falls back to the labelled `fixed-fallback` FX table; sanctions falls back to `skip` |
| HEIC -> JPEG (`heic-convert`) | Error path tested (corrupt file); the success path was **not** tested (no HEIC sample, no encoder available) |
| Mock mode | `createDeps({}, store)`: `MockExtractor` returns canned fixture data, every verdict says `extractor: "mock"`, adds the `MOCK_EXTRACTOR` reason and "MOCK MODE" in the summary. Partial key sets never fall back to mocks silently: unsupported source kinds throw |

## Security notes

- **Prompt injection:** extraction runs with no tools and a strict schema; output is re-validated, sanitised and length-capped; `contains_instructions_to_ai` can only add a flag; the decision is code. Text from receipts is stripped of control / bidi characters (`safeText`) and must be rendered as plain text, never markdown.
- **Privacy:** only keyed hashes go on-chain (the fingerprint is an HMAC; plain SHA-256 over low-entropy fields would leak who paid whom).
- **SSRF:** `assertSafeUrl` allows http/https on ports 80/443, no credentials, rejects internal names, and rejects any URL whose A/AAAA records include a loopback / private / link-local / metadata / CGNAT / multicast / non-global address (IPv4-mapped, NAT64 and 6to4 are unwrapped). Firecrawl fetches from its own servers, so this is defence in depth and cannot pin the connect-time IP (see docs/OBSTACLES.md).
- **Known limit:** the 64-bit dHash only sees coarse layout, so two different receipts with identical structure can land within the threshold. A match is a warning for a human, never a rejection.

## Using it from Next.js

```js
// next.config.js
module.exports = {
  transpilePackages: ['@kitty/agent'],                       // the package main is TypeScript source
  serverExternalPackages: ['sharp', 'heic-convert', '@contentauth/c2pa-node', 'firecrawl'],
};
```

Run the pipeline in a Node (not Edge) route handler with a generous `maxDuration`. Fixtures and the mock extractor need no keys, so the app boots in mock mode out of the box.
