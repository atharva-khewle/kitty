//! One or more tests per security invariant of CONTRACT section 1 (numbering matches).
//!
//!  1. The agent key can only attest / relay; it can never move funds except to `claim.payee`,
//!     never above `auto_pay_limit`, never beyond the budget.
//!  2. Auto-pay needs agent Approve + amount <= limit + budget room + not paused.
//!  3. Approvals are deduplicated by bitmap; non-approvers are rejected; approver-set changes
//!     void stale approvals (epoch).
//!  4. A paused club cannot pay.
//!  5. Checked math (see also the unit tests in `src/state.rs`).
//!  6. The payout destination is fixed at submission.
//!  7. A duplicate receipt fingerprint fails on-chain, across clubs.
//!  8. Non-members, inactive members and wrong submitters cannot submit.
//!  9. An approver cannot approve a claim filed for themselves.
//! 10. A stolen agent key moves at most the club-wide daily cap per day without a human; the
//!     payee's token account is created only when a claim is paid.

mod common;

use anchor_lang::error::ErrorCode;
use common::{Who::*, *};
use kitty::{errors::KittyError, state::*};

// ---- 1. the agent key is a relay, not a wallet --------------------------------------------------

#[test]
fn inv1_agent_cannot_redirect_a_payout() {
    let mut e = Env::with_club();
    let id = e.submit_ok(20 * USDC, h(1));
    let payee = e.pk(AlicePayout);
    let thief = e.pk(Outsider);
    let thief_ata = e.create_ata(&thief);

    // Naming another wallet as the payee fails: it must be `claim.payee`.
    err(
        e.attest_with(Agent, id, APPROVE, 0, thief, thief_ata),
        KittyError::Unauthorized,
    );
    // Naming the real payee but another owner's token account fails too.
    err_anchor(
        e.attest_with(Agent, id, APPROVE, 0, payee, thief_ata),
        ErrorCode::ConstraintAddress,
    );

    assert_eq!(e.claim(id).status, ClaimStatus::Submitted);
    assert_eq!(
        (e.vault_balance(), e.balance(&thief_ata), e.payout_balance()),
        (1_000 * USDC, 0, 0)
    );
}

#[test]
fn inv1_only_the_club_agent_can_attest() {
    let mut e = Env::with_club();
    let id = e.submit_ok(20 * USDC, h(1));
    for who in [Outsider, Alice, A0, Admin] {
        err(e.attest(who, id, APPROVE, 0), KittyError::Unauthorized);
    }
    assert_eq!(e.claim(id).status, ClaimStatus::Submitted);
}

#[test]
fn inv1_agent_has_no_admin_or_approver_powers() {
    let mut e = Env::with_club();
    let id = e.submit_ok(200 * USDC, h(1));
    let agent = e.pk(Agent);

    err(e.add_member(Agent, agent, agent), KittyError::Unauthorized);
    err(
        e.set_member_active(Agent, e.pk(Alice), false),
        KittyError::Unauthorized,
    );
    err(
        e.set_budget(Agent, 2, "Mine", u64::MAX, 0),
        KittyError::Unauthorized,
    );
    err(
        e.set_policy(Agent, None, None, Some(u64::MAX), None),
        KittyError::Unauthorized,
    );
    err(e.set_paused(Agent, true), KittyError::Unauthorized);
    err(e.reject(Agent, id, 1), KittyError::Unauthorized);
    err(e.approve(Agent, id), KittyError::NotApprover);
}

#[test]
fn inv1_a_stolen_agent_key_has_a_bounded_blast_radius() {
    // The agent relays and approves claim after claim, as fast as it can.
    let mut e = Env::with_club(); // 500 USDC budget, 50 USDC auto-pay limit, 1,000 USDC in the vault
    let alice = e.pk(Alice);
    for i in 0..12u8 {
        ok(e.submit(Agent, alice, 50 * USDC, CAT, h(100 + i)));
        ok(e.attest(Agent, i as u64, APPROVE, 0));
    }
    // Ten claims fit in the 500 USDC budget; the last two stay pending, nothing else moved.
    assert_eq!(e.payout_balance(), 500 * USDC);
    assert_eq!(e.vault_balance(), 500 * USDC);
    assert_eq!(e.budget(CAT).spent, 500 * USDC);
    assert_eq!(e.claim(10).status, ClaimStatus::AgentApproved);
    assert_eq!(e.claim(11).status, ClaimStatus::AgentApproved);
    // ...and every payment went to the one address the admin chose for Alice.
    assert_eq!(
        e.token_authority(&e.ata(&e.pk(AlicePayout))),
        e.pk(AlicePayout)
    );
}

// ---- 2. auto-pay needs every condition ----------------------------------------------------------

#[test]
fn inv2_a_flagged_claim_is_never_auto_paid() {
    let mut e = Env::with_club();
    let id = e.submit_ok(10 * USDC, h(1));
    ok(e.attest(Agent, id, FLAG, 90));
    assert_eq!(e.claim(id).status, ClaimStatus::AgentFlagged);
    assert_eq!((e.vault_balance(), e.payout_balance()), (1_000 * USDC, 0));
}

#[test]
fn inv2_a_claim_above_the_limit_waits_for_humans() {
    let mut e = Env::with_club();
    let id = e.submit_ok(50 * USDC + 1, h(1)); // one base unit over the 50 USDC limit
    let meta = ok(e.attest(Agent, id, APPROVE, 0)); // attesting still succeeds
    assert_eq!(e.claim(id).status, ClaimStatus::AgentApproved);
    assert!(!events::<kitty::events::ClaimAttested>(&meta)[0].auto_paid);
    assert_eq!((e.vault_balance(), e.payout_balance()), (1_000 * USDC, 0));
}

#[test]
fn inv2_without_budget_room_the_claim_waits_for_humans() {
    let mut e = Env::with_club();
    ok(e.set_budget(Admin, CAT, "Events", 60 * USDC, 0));
    let first = e.submit_ok(40 * USDC, h(1));
    ok(e.attest(Agent, first, APPROVE, 0));
    let second = e.submit_ok(40 * USDC, h(2)); // 40 + 40 > 60
    ok(e.attest(Agent, second, APPROVE, 0));
    assert_eq!(e.claim(second).status, ClaimStatus::AgentApproved);
    assert_eq!(e.budget(CAT).spent, 40 * USDC);

    // Humans cannot push it through the cap either.
    ok(e.approve(A0, second));
    err(e.approve(A1, second), KittyError::BudgetExceeded);
    assert_eq!(e.payout_balance(), 40 * USDC);
}

#[test]
fn inv2_an_underfunded_vault_defers_instead_of_failing() {
    let mut e = Env::new();
    let params = e.club_params();
    ok(e.init_club(&params));
    ok(e.set_budget(Admin, CAT, "Events", 500 * USDC, 0));
    ok(e.add_member(Admin, e.pk(Alice), e.pk(AlicePayout)));
    // No deposit yet.
    let id = e.submit_ok(20 * USDC, h(1));
    ok(e.attest(Agent, id, APPROVE, 0));
    assert_eq!(e.claim(id).status, ClaimStatus::AgentApproved);

    // Once the club is funded, approvers can pay it.
    ok(e.deposit(Sponsor, 100 * USDC));
    ok(e.approve(A0, id));
    ok(e.approve(A1, id));
    assert_eq!(e.claim(id).status, ClaimStatus::Paid);
    assert_eq!(e.payout_balance(), 20 * USDC);
}

// ---- 3. approvals: deduplicated, approvers only, epoch-bound ------------------------------------

#[test]
fn inv3_an_approver_counts_once() {
    let mut e = Env::with_club();
    let id = e.submit_ok(200 * USDC, h(1));
    ok(e.approve(A0, id));
    err(e.approve(A0, id), KittyError::AlreadyApproved);
    assert_eq!(
        (e.claim(id).status, e.claim(id).approvals),
        (ClaimStatus::Submitted, 0b001)
    );
    assert_eq!(e.payout_balance(), 0);
}

#[test]
fn inv3_only_listed_approvers_can_approve() {
    let mut e = Env::with_club();
    let id = e.submit_ok(200 * USDC, h(1));
    for who in [Outsider, Agent, Admin, Alice, Sponsor] {
        err(e.approve(who, id), KittyError::NotApprover);
    }
    assert_eq!(e.claim(id).approvals, 0);
}

#[test]
fn inv3_changing_the_approver_set_voids_stale_approvals() {
    let mut e = Env::with_club();
    let (a0, a1, a2) = (e.pk(A0), e.pk(A1), e.pk(A2));
    let id = e.submit_ok(200 * USDC, h(1));
    ok(e.approve(A0, id)); // bit 0 = A0

    // Reorder the approvers. Bit 0 now belongs to A1, who never signed.
    ok(e.set_policy(Admin, Some(vec![a1, a0, a2]), None, None, None));
    assert_eq!(e.club().approver_epoch, 1);

    // A0 (now index 1) approves. If the stale bit 0 still counted, 2-of-3 would be reached and
    // the claim paid without A1. The epoch reset means it is just one fresh approval.
    ok(e.approve(A0, id));
    let c = e.claim(id);
    assert_eq!(
        (c.status, c.approvals, c.approval_epoch),
        (ClaimStatus::Submitted, 0b010, 1)
    );
    assert_eq!(e.payout_balance(), 0);

    ok(e.approve(A1, id));
    assert_eq!(e.claim(id).status, ClaimStatus::Paid);

    // An approver who is removed from the set can no longer approve at all.
    let next = e.submit_ok(200 * USDC, h(2));
    ok(e.set_policy(Admin, Some(vec![a1, a2]), None, None, None));
    err(e.approve(A0, next), KittyError::NotApprover);
}

// ---- 4. paused club cannot pay -------------------------------------------------------------------

#[test]
fn inv4_a_paused_club_cannot_pay() {
    let mut e = Env::with_club();
    let big = e.submit_ok(200 * USDC, h(1));
    ok(e.approve(A0, big));
    let small = e.submit_ok(20 * USDC, h(2));

    ok(e.set_paused(Admin, true));
    // Attesting still works but leaves the claim pending instead of auto-paying.
    ok(e.attest(Agent, small, APPROVE, 0));
    assert_eq!(e.claim(small).status, ClaimStatus::AgentApproved);
    // The approval that would reach the threshold is refused...
    err(e.approve(A1, big), KittyError::ClubPaused);
    // ...while recording a below-threshold approval is harmless.
    ok(e.approve(A2, small));
    // No new claims either.
    err(
        e.submit(Alice, e.pk(Alice), 5 * USDC, CAT, h(3)),
        KittyError::ClubPaused,
    );
    assert_eq!((e.vault_balance(), e.payout_balance()), (1_000 * USDC, 0));

    // Unpausing lets the pending claims go through.
    ok(e.set_paused(Admin, false));
    ok(e.approve(A1, big));
    assert_eq!(e.claim(big).status, ClaimStatus::Paid);
}

// ---- 5. checked math -----------------------------------------------------------------------------

#[test]
fn inv5_overflow_is_an_error_not_a_wrap() {
    let mut e = Env::with_club();
    ok(e.set_budget(Admin, CAT, "Events", u64::MAX, 0));
    let first = e.submit_ok(USDC, h(1));
    ok(e.attest(Agent, first, APPROVE, 0)); // spent = 1 USDC
                                            // spent + amount no longer fits in a u64; the payout must abort with MathOverflow.
    let huge = e.submit_ok(u64::MAX, h(2));
    ok(e.approve(A0, huge));
    err(e.approve(A1, huge), KittyError::MathOverflow);
    assert_eq!(e.budget(CAT).spent, USDC);
}

// ---- 6. the payout destination is fixed at submission ----------------------------------------------

#[test]
fn inv6_payee_is_fixed_when_the_claim_is_filed() {
    let mut e = Env::with_club();
    // Even a claim relayed by the agent is paid to Alice's payout address, nobody else's.
    ok(e.submit(Agent, e.pk(Alice), 200 * USDC, CAT, h(1)));
    assert_eq!(e.claim(0).payee, e.pk(AlicePayout));

    let thief = e.pk(Outsider);
    let thief_ata = e.create_ata(&thief);
    let payee = e.pk(AlicePayout);
    ok(e.approve(A0, 0));
    // Approvers cannot be tricked into paying another wallet or another owner's token account.
    err(
        e.approve_with(A1, 0, thief, e.ata(&thief)),
        KittyError::Unauthorized,
    );
    err_anchor(
        e.approve_with(A1, 0, payee, thief_ata),
        ErrorCode::ConstraintAddress,
    );
    assert_eq!(
        (e.vault_balance(), e.balance(&thief_ata)),
        (1_000 * USDC, 0)
    );

    // The honest call pays Alice's payout address.
    ok(e.approve(A1, 0));
    assert_eq!(e.payout_balance(), 200 * USDC);
    assert_eq!(e.balance(&thief_ata), 0);
}

// ---- 7. duplicate receipts -------------------------------------------------------------------------

#[test]
fn inv7_a_receipt_fingerprint_can_only_be_filed_once() {
    let mut e = Env::with_club();
    ok(e.submit(Alice, e.pk(Alice), 20 * USDC, CAT, h(7)));
    err_logs(
        e.submit(Alice, e.pk(Alice), 20 * USDC, CAT, h(7)),
        "already in use",
    );
    // The agent relaying the same receipt does not get around it.
    err_logs(
        e.submit(Agent, e.pk(Alice), 20 * USDC, CAT, h(7)),
        "already in use",
    );
    assert_eq!(e.club().claim_count, 1);
    // A different receipt is fine.
    ok(e.submit(Alice, e.pk(Alice), 20 * USDC, CAT, h(8)));
}

#[test]
fn inv7_the_fingerprint_is_global_across_clubs() {
    let mut e = Env::with_club();
    ok(e.submit(Alice, e.pk(Alice), 20 * USDC, CAT, h(7)));

    // A second club, with Alice as a member there too.
    e.club_id = 2;
    let params = e.club_params();
    ok(e.init_club(&params));
    ok(e.set_budget(Admin, CAT, "Events", 500 * USDC, 0));
    ok(e.add_member(Admin, e.pk(Alice), e.pk(AlicePayout)));

    err_logs(
        e.submit(Alice, e.pk(Alice), 20 * USDC, CAT, h(7)),
        "already in use",
    );
    ok(e.submit(Alice, e.pk(Alice), 20 * USDC, CAT, h(9)));
}

#[test]
fn inv7_a_rejected_receipt_stays_blocked() {
    let mut e = Env::with_club();
    let id = e.submit_ok(20 * USDC, h(7));
    ok(e.reject(A0, id, 2));
    err_logs(
        e.submit(Alice, e.pk(Alice), 20 * USDC, CAT, h(7)),
        "already in use",
    );
}

// ---- 8. who may submit -----------------------------------------------------------------------------

#[test]
fn inv8_only_active_members_can_submit_via_themselves_or_the_agent() {
    let mut e = Env::with_club();
    let alice = e.pk(Alice);

    // No Member account at all: not a member.
    err_anchor(
        e.submit(Outsider, e.pk(Outsider), 5 * USDC, CAT, h(1)),
        ErrorCode::AccountNotInitialized,
    );
    err_anchor(
        e.submit(Agent, e.pk(Outsider), 5 * USDC, CAT, h(1)),
        ErrorCode::AccountNotInitialized,
    );

    // Someone else cannot file on Alice's behalf: only Alice or the club agent can.
    for who in [Outsider, Admin, A0, Sponsor] {
        err(
            e.submit(who, alice, 5 * USDC, CAT, h(2)),
            KittyError::Unauthorized,
        );
    }

    // A deactivated member cannot submit, nor can the agent relay for them.
    ok(e.set_member_active(Admin, alice, false));
    err(
        e.submit(Alice, alice, 5 * USDC, CAT, h(3)),
        KittyError::MemberInactive,
    );
    err(
        e.submit(Agent, alice, 5 * USDC, CAT, h(3)),
        KittyError::MemberInactive,
    );
    ok(e.set_member_active(Admin, alice, true));

    // The claim itself must make sense: positive amount, existing category.
    err(
        e.submit(Alice, alice, 0, CAT, h(4)),
        KittyError::InvalidAmount,
    );
    err_anchor(
        e.submit(Alice, alice, 5 * USDC, 9, h(5)),
        ErrorCode::AccountNotInitialized,
    );

    assert_eq!(e.club().claim_count, 0);
    ok(e.submit(Alice, alice, 5 * USDC, CAT, h(6)));
}

// ---- 9. no self-approval ---------------------------------------------------------------------------

#[test]
fn inv9_an_approver_cannot_approve_their_own_claim() {
    let mut e = Env::with_club();
    let (a0, a1, alice) = (e.pk(A0), e.pk(A1), e.pk(Alice));
    // Alice is also one of the approvers.
    ok(e.set_policy(Admin, Some(vec![a0, a1, alice]), None, None, None));

    let own = e.submit_ok(200 * USDC, h(1));
    err(e.approve(Alice, own), KittyError::SelfApproval);
    assert_eq!(e.claim(own).approvals, 0);

    // The other approvers can still pay it...
    ok(e.approve(A0, own));
    ok(e.approve(A1, own));
    assert_eq!(e.claim(own).status, ClaimStatus::Paid);

    // ...and Alice may approve someone else's claim.
    let bob = e.pk(Outsider);
    ok(e.add_member(Admin, bob, bob));
    ok(e.submit(Outsider, bob, 100 * USDC, CAT, h(2)));
    ok(e.approve(Alice, 1));
    ok(e.approve(A0, 1));
    assert_eq!(e.claim(1).status, ClaimStatus::Paid);
}

// ---- 10. daily auto-pay cap and lazy payee token account --------------------------------------------

const DAY: i64 = 86_400;

#[test]
fn a_stolen_agent_key_moves_at_most_the_daily_cap_per_day() {
    let mut e = Env::with_club(); // 50 USDC per-claim limit, 500 USDC budget
    ok(e.set_daily_auto_cap(Admin, 60 * USDC));
    let alice = e.pk(Alice);
    for i in 0..4u8 {
        ok(e.submit(Agent, alice, 20 * USDC, CAT, h(10 + i)));
    }
    let mut capped = vec![];
    for i in 0..4u64 {
        let meta = ok(e.attest(Agent, i, APPROVE, 0));
        capped.push(events::<kitty::events::ClaimAttested>(&meta).remove(0));
    }
    // Three fit in the cap; the fourth simply waits, with no error.
    for i in 0..3 {
        assert_eq!(e.claim(i).status, ClaimStatus::Paid);
        assert!(capped[i as usize].auto_paid && !capped[i as usize].cap_blocked);
    }
    assert_eq!(e.claim(3).status, ClaimStatus::AgentApproved);
    assert!(!capped[3].auto_paid && capped[3].cap_blocked);
    assert_eq!(
        (capped[3].daily_auto_cap, capped[3].auto_spent_today),
        (60 * USDC, 60 * USDC)
    );
    assert_eq!(e.payout_balance(), 60 * USDC);
    let c = e.club();
    assert_eq!(
        (c.auto_spent_today, c.auto_day),
        (60 * USDC, T0 / DAY)
    );

    // A human can still approve and pay it; that neither counts toward nor is blocked by the cap.
    ok(e.approve(A0, 3));
    ok(e.approve(A1, 3));
    assert_eq!(e.claim(3).status, ClaimStatus::Paid);
    assert_eq!(e.payout_balance(), 80 * USDC);
    assert_eq!(e.club().auto_spent_today, 60 * USDC);

    // Same day, still capped.
    ok(e.submit(Agent, alice, 1 * USDC, CAT, h(20)));
    ok(e.attest(Agent, 4, APPROVE, 0));
    assert_eq!(e.claim(4).status, ClaimStatus::AgentApproved);

    // The next day the counter is virtually reset and the agent can auto-pay again.
    e.warp_to(T0 + DAY);
    ok(e.submit(Agent, alice, 50 * USDC, CAT, h(21))); // id 5
    let meta = ok(e.attest(Agent, 5, APPROVE, 0));
    assert_eq!(e.claim(5).status, ClaimStatus::Paid);
    let c = e.club();
    assert_eq!((c.auto_day, c.auto_spent_today), (T0 / DAY + 1, 50 * USDC));
    assert_eq!(
        events::<kitty::events::ClaimAttested>(&meta)[0].auto_spent_today,
        50 * USDC
    );
    // 50 + 20 > 60: waits again.
    ok(e.submit(Agent, alice, 20 * USDC, CAT, h(22)));
    ok(e.attest(Agent, 6, APPROVE, 0));
    assert_eq!(e.claim(6).status, ClaimStatus::AgentApproved);
}

#[test]
fn daily_cap_zero_means_no_cap() {
    let mut e = Env::with_club();
    assert_eq!(e.club().daily_auto_cap, 0); // default
    let alice = e.pk(Alice);
    for i in 0..10u8 {
        ok(e.submit(Agent, alice, 50 * USDC, CAT, h(30 + i)));
        ok(e.attest(Agent, i as u64, APPROVE, 0));
        assert_eq!(e.claim(i as u64).status, ClaimStatus::Paid);
    }
    assert_eq!(e.payout_balance(), 500 * USDC);
    assert_eq!(e.club().auto_spent_today, 500 * USDC); // still tracked

    // Setting a cap below today's spend blocks further auto-pay; setting it back to 0 lifts it.
    ok(e.set_budget(Admin, CAT, "Events", 1_000 * USDC, 0));
    ok(e.set_daily_auto_cap(Admin, 100 * USDC));
    ok(e.submit(Agent, alice, 5 * USDC, CAT, h(50)));
    ok(e.attest(Agent, 10, APPROVE, 0));
    assert_eq!(e.claim(10).status, ClaimStatus::AgentApproved);
    ok(e.set_daily_auto_cap(Admin, 0));
    ok(e.submit(Agent, alice, 5 * USDC, CAT, h(51)));
    ok(e.attest(Agent, 11, APPROVE, 0));
    assert_eq!(e.claim(11).status, ClaimStatus::Paid);
}

#[test]
fn only_admin_sets_the_daily_cap() {
    let mut e = Env::with_club();
    for who in [Agent, A0, Alice, Outsider, Sponsor] {
        err(e.set_daily_auto_cap(who, 5 * USDC), KittyError::Unauthorized);
    }
    assert_eq!(e.club().daily_auto_cap, 0);
    let meta = ok(e.set_daily_auto_cap(Admin, 5 * USDC));
    assert_eq!(e.club().daily_auto_cap, 5 * USDC);
    let ev = events::<kitty::events::DailyAutoCapSet>(&meta);
    assert_eq!((ev.len(), ev[0].cap, ev[0].by), (1, 5 * USDC, e.pk(Admin)));
}

#[test]
fn daily_cap_overflow_is_an_error() {
    let mut e = Env::with_club();
    ok(e.set_daily_auto_cap(Admin, u64::MAX));
    let today = e.now() / DAY;
    e.poke_club(|c| {
        c.auto_day = today;
        c.auto_spent_today = u64::MAX - 5;
    });
    let id = e.submit_ok(10 * USDC, h(1));
    err(e.attest(Agent, id, APPROVE, 0), KittyError::MathOverflow);
    // Nothing moved and the claim is untouched (the whole transaction failed).
    assert_eq!(e.claim(id).status, ClaimStatus::Submitted);
    assert_eq!(e.payout_balance(), 0);
    // Humans are unaffected by the broken counter.
    ok(e.approve(A0, id));
    ok(e.approve(A1, id));
    assert_eq!(e.claim(id).status, ClaimStatus::Paid);
}

#[test]
fn a_flagged_attest_does_not_create_the_payee_token_account() {
    let mut e = Env::with_club();
    let id = e.submit_ok(20 * USDC, h(1));
    let ata = e.ata(&e.pk(AlicePayout));
    assert!(!e.exists(&ata));
    let before = e.lamports(&e.pk(Agent));
    ok(e.attest(Agent, id, FLAG, 90));
    assert!(!e.exists(&ata));
    assert_eq!(before - e.lamports(&e.pk(Agent)), 5_000); // the fee, no rent
    // An approved-but-too-big claim does not create it either.
    let big = e.submit_ok(200 * USDC, h(2));
    ok(e.attest(Agent, big, APPROVE, 0));
    ok(e.approve(A0, big));
    assert!(!e.exists(&ata));
}

#[test]
fn auto_pay_creates_the_payee_ata() {
    let mut e = Env::with_club();
    let id = e.submit_ok(20 * USDC, h(1));
    let ata = e.ata(&e.pk(AlicePayout));
    assert!(!e.exists(&ata));
    let before = e.lamports(&e.pk(Agent));
    ok(e.attest(Agent, id, APPROVE, 0));
    assert!(e.exists(&ata));
    assert_eq!(e.token_authority(&ata), e.pk(AlicePayout));
    assert_eq!(e.balance(&ata), 20 * USDC);
    // The agent paid the fee plus the account's rent.
    assert!(before - e.lamports(&e.pk(Agent)) > 5_000);
    // A second payout reuses the existing account (idempotent create).
    let second = e.submit_ok(5 * USDC, h(2));
    let before = e.lamports(&e.pk(Agent));
    ok(e.attest(Agent, second, APPROVE, 0));
    assert_eq!(before - e.lamports(&e.pk(Agent)), 5_000);
    assert_eq!(e.balance(&ata), 25 * USDC);
}

#[test]
fn approval_payout_creates_the_payee_ata_once() {
    let mut e = Env::with_club();
    let id = e.submit_ok(200 * USDC, h(1));
    let ata = e.ata(&e.pk(AlicePayout));
    // Below threshold: nothing is created and the approver pays only the fee.
    let before = e.lamports(&e.pk(A0));
    ok(e.approve(A0, id));
    assert!(!e.exists(&ata));
    assert_eq!(before - e.lamports(&e.pk(A0)), 5_000);
    // The paying approval creates it, rent paid by that approver.
    let before = e.lamports(&e.pk(A1));
    ok(e.approve(A1, id));
    assert!(e.exists(&ata));
    assert_eq!(e.token_authority(&ata), e.pk(AlicePayout));
    assert_eq!(e.balance(&ata), 200 * USDC);
    assert!(before - e.lamports(&e.pk(A1)) > 5_000);
    // The next payout finds it and only costs the fee.
    let next = e.submit_ok(100 * USDC, h(2));
    ok(e.approve(A0, next));
    let before = e.lamports(&e.pk(A1));
    ok(e.approve(A1, next));
    assert_eq!(before - e.lamports(&e.pk(A1)), 5_000);
    assert_eq!(e.balance(&ata), 300 * USDC);
}

#[test]
fn a_wrong_payee_token_account_is_rejected() {
    let mut e = Env::with_club();
    let payee = e.pk(AlicePayout);
    let thief = e.pk(Outsider);
    let thief_ata = e.ata(&thief);
    let (other_mint, _) = e.other_mint();
    let wrong_mint_ata = anchor_spl::associated_token::get_associated_token_address_with_program_id(
        &payee,
        &other_mint,
        &e.token_program,
    );
    let vault = e.vault();
    let id = e.submit_ok(20 * USDC, h(1));
    for bad in [thief_ata, wrong_mint_ata, vault, payee] {
        err_anchor(
            e.attest_with(Agent, id, APPROVE, 0, payee, bad),
            ErrorCode::ConstraintAddress,
        );
        // Also rejected on a flag (the account is validated even when nothing is paid).
        err_anchor(
            e.attest_with(Agent, id, FLAG, 0, payee, bad),
            ErrorCode::ConstraintAddress,
        );
    }
    let big = e.submit_ok(200 * USDC, h(2));
    for bad in [thief_ata, wrong_mint_ata] {
        err_anchor(
            e.approve_with(A0, big, payee, bad),
            ErrorCode::ConstraintAddress,
        );
    }
    assert!(!e.exists(&thief_ata) && !e.exists(&wrong_mint_ata));
    assert_eq!((e.claim(id).status, e.vault_balance()), (ClaimStatus::Submitted, 1_000 * USDC));
}
