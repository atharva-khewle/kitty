# kitty (Anchor program)

On-chain treasury and reimbursement rules for student clubs. Members file claims, an off-chain
AI agent checks the receipt and attests on-chain, small clean claims are paid automatically,
everything else needs M-of-N human approvers.

Program id: `3dCDekcf5PcjAxavNETX956yVPNL6RK5PRwyFEGEDxXt` (Anchor 1.2.2, `anchor-spl` `token_interface`,
works with SPL Token and Token-2022). The spec is `docs/CONTRACT.md` section 1.

The one idea to keep in mind: **the agent key is a relay, not a wallet.** It can submit and attest, and
pay small claims, but money only ever goes to `claim.payee`, an address the admin fixed in
`Member.payout`, and never beyond `auto_pay_limit` or the category budget.

## Layout

```
src/lib.rs                  #[program]: one doc comment per instruction lists its checks
src/state.rs                accounts, seeds, Budget period math, policy validation (+ unit tests)
src/errors.rs               the single #[error_code] block
src/events.rs               one emit!-ed event per state change
src/instructions/*.rs       one file per instruction (accounts struct + handler)
src/instructions/payout.rs  the payout helper shared by agent_attest and approve_claim
tests/                      LiteSVM integration tests (common/ = harness)
```

## Accounts

| Account | Seeds | Purpose |
|---|---|---|
| `Club` | `["club", club_id u64 LE]` | policy, counters, approvers (max 5); authority of the vault |
| vault (token account) | `["vault", club]` | holds the money; authority is the `Club` PDA |
| `Budget` | `["budget", club, category_id u8]` | cap, spent, optional period reset |
| `Member` | `["member", club, wallet]` | who may file claims; admin-fixed `payout` |
| `Claim` | `["claim", club, claim_id u64 LE]` | one reimbursement; `payee` copied from the member at submission |
| `ReceiptSeen` | `["receipt", fingerprint]` | global duplicate-receipt guard, created with `init` |

## Instructions

| Instruction | Signer | What it does |
|---|---|---|
| `init_club` | admin | creates club + vault; 1 <= threshold <= approvers <= 5, unique approvers |
| `set_budget` | admin | upsert a category budget; updates keep `spent` |
| `add_member` / `set_member_active` | admin | register a member and their payout address / toggle |
| `deposit` | anyone | `transfer_checked` into the vault |
| `submit_claim` | member or agent (relay) | files a claim; not paused, member active, budget exists, receipt unseen |
| `agent_attest` | agent | verdict; auto-pays iff approve + amount <= limit + budget room + not paused (+ funds) |
| `approve_claim` | approver | bitmap approval; pays at threshold; not your own claim |
| `reject_claim` | approver or admin | rejects an unpaid claim; the receipt stays blocked |
| `set_policy` | admin | approvers / threshold / limit / agent; approver changes bump `approver_epoch` |
| `set_paused` | admin, approver (pause only) | emergency stop |

## Security invariants and the tests that prove them

All in `tests/invariants.rs` unless noted.

| # | Invariant | Tests |
|---|---|---|
| 1 | Agent only attests/relays; pays only to `claim.payee`, within limit and budget | `inv1_agent_cannot_redirect_a_payout`, `inv1_only_the_club_agent_can_attest`, `inv1_agent_has_no_admin_or_approver_powers`, `inv1_a_stolen_agent_key_has_a_bounded_blast_radius` |
| 2 | Auto-pay needs approve + limit + budget room + not paused | `inv2_a_flagged_claim_is_never_auto_paid`, `inv2_a_claim_above_the_limit_waits_for_humans`, `inv2_without_budget_room_the_claim_waits_for_humans`, `inv2_an_underfunded_vault_defers_instead_of_failing` (paused: `inv4_...`) |
| 3 | Approvals deduplicated, approvers only, stale approvals void | `inv3_an_approver_counts_once`, `inv3_only_listed_approvers_can_approve`, `inv3_changing_the_approver_set_voids_stale_approvals` |
| 4 | Paused club cannot pay | `inv4_a_paused_club_cannot_pay` |
| 5 | Checked math | `inv5_overflow_is_an_error_not_a_wrap`; unit tests in `src/state.rs` (`budget_math_overflow_is_an_error`, `period_rolls_on_the_original_grid`, ...) |
| 6 | Payee fixed at submission | `inv6_payee_is_fixed_when_the_claim_is_filed` |
| 7 | Duplicate receipt fails, across clubs | `inv7_a_receipt_fingerprint_can_only_be_filed_once`, `inv7_the_fingerprint_is_global_across_clubs`, `inv7_a_rejected_receipt_stays_blocked` |
| 8 | Non-member / inactive / wrong submitter cannot submit | `inv8_only_active_members_can_submit_via_themselves_or_the_agent` |
| 9 | An approver cannot approve their own claim | `inv9_an_approver_cannot_approve_their_own_claim` |

Happy paths (`tests/lifecycle.rs`): `init_club_creates_club_and_vault`, `init_club_validates_policy`,
`set_budget_creates_then_updates_and_keeps_spent`, `add_member_and_toggle_active`,
`deposit_moves_tokens_into_vault`, `submit_claim_fixes_payee_and_marks_receipt`,
`agent_attest_auto_pays_small_approved_claim`, `agent_flag_waits_for_humans_who_can_still_approve`,
`approve_claim_pays_once_threshold_is_reached`, `reject_claim_by_approver_or_admin`,
`set_policy_updates_each_field`, `set_paused_is_admin_or_approver_pause_only`,
`budget_period_rolls_over`, `token_2022_end_to_end`.

## Build and test (Docker, from Git Bash at the repo root)

There is no local Rust/Solana on the Windows dev machines, so everything runs in the pinned
`quay.io/ottersec/anchor:v1.2.2` image (do not use `latest`, it is a 2.0 release candidate).
`docker/run.sh` wraps the `docker run` (repo mounted at `/work`, cargo registry cached in `.cache/`):

```bash
bash docker/run.sh "anchor build"                       # target/deploy/kitty.so + target/idl/kitty.json
cp target/idl/kitty.json idl/kitty.json                 # the committed IDL the clients are generated from
bash docker/run.sh "cargo test -p kitty -- --test-threads=4"   # needs the .so from anchor build
```

Equivalent raw command:

```bash
MSYS_NO_PATHCONV=1 docker run --rm --cpus=10 --memory=12g \
  -v "C:/path/to/repo:/work" -v "C:/path/to/repo/.cache/cargo-registry:/root/.cargo/registry" \
  -w /work quay.io/ottersec/anchor:v1.2.2 bash -lc "anchor build && cargo test -p kitty"
```

The first build downloads crates and takes about 10 minutes; later builds take 2 to 5.
