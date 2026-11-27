//! Happy paths and basic behaviour of every instruction.
//! The security invariants live in `invariants.rs`.

#![allow(clippy::result_large_err)]

mod common;

use anchor_lang::prelude::Pubkey;
use common::{Who::*, *};
use kitty::{errors::KittyError, state::*};

#[test]
fn init_club_creates_club_and_vault() {
    let mut e = Env::new();
    let params = e.club_params();
    let meta = ok(e.init_club(&params));

    let club = e.club();
    assert_eq!(club.club_id, 1);
    assert_eq!(club.admin, e.pk(Admin));
    assert_eq!(club.agent, e.pk(Agent));
    assert_eq!(club.mint, e.mint);
    assert_eq!(club.vault, e.vault());
    assert_eq!(club.approvers, params.approvers);
    assert_eq!((club.threshold, club.approver_epoch), (2, 0));
    assert_eq!(club.auto_pay_limit, 50 * USDC);
    assert!(!club.paused);
    assert_eq!((club.claim_count, club.member_count), (0, 0));
    assert_eq!((club.total_deposited, club.total_paid), (0, 0));
    assert_eq!(club.name, "Robotics Club");

    // The vault is a token account of the club mint whose authority is the club PDA.
    assert_eq!(e.token_authority(&e.vault()), e.club_key());
    assert_eq!(e.vault_balance(), 0);

    let created = events::<kitty::events::ClubCreated>(&meta);
    assert_eq!(created.len(), 1);
    assert_eq!(created[0].club, e.club_key());
    assert_eq!(created[0].ts, T0);
}

/// Try to create the default club after `tweak` has changed its parameters.
fn try_init(e: &mut Env, tweak: impl FnOnce(&mut ClubParams)) -> TxResult {
    let mut params = e.club_params();
    tweak(&mut params);
    e.init_club(&params)
}

#[test]
fn init_club_validates_policy() {
    let mut e = Env::new();
    let unique = |n: usize| (0..n).map(|_| Pubkey::new_unique()).collect::<Vec<_>>();

    err(
        try_init(&mut e, |p| p.threshold = 0),
        KittyError::InvalidThreshold,
    );
    err(
        try_init(&mut e, |p| p.threshold = 4),
        KittyError::InvalidThreshold,
    );
    err(
        try_init(&mut e, |p| {
            p.approvers.clear();
            p.threshold = 1;
        }),
        KittyError::InvalidThreshold,
    );
    err(
        try_init(&mut e, |p| p.approvers = unique(6)),
        KittyError::TooManyApprovers,
    );
    err(
        try_init(&mut e, |p| {
            p.approvers = vec![p.approvers[0], p.approvers[0], p.approvers[1]]
        }),
        KittyError::DuplicateApprover,
    );
    err(
        try_init(&mut e, |p| p.name = "x".repeat(33)),
        KittyError::NameTooLong,
    );

    // The limits themselves are fine: 5 approvers, threshold 5, 32-byte name.
    ok(try_init(&mut e, |p| {
        p.approvers = unique(5);
        p.threshold = 5;
        p.name = "x".repeat(32);
    }));
}

#[test]
fn set_budget_creates_then_updates_and_keeps_spent() {
    let mut e = Env::with_club();
    let b = e.budget(CAT);
    assert_eq!(
        (b.cap, b.spent, b.period_start, b.period_secs),
        (500 * USDC, 0, T0, 0)
    );
    assert_eq!(
        (b.club, b.category_id, b.name.as_str()),
        (e.club_key(), CAT, "Events")
    );

    // Spend 20 USDC, then change the budget: the spend must survive.
    let id = e.submit_ok(20 * USDC, h(1));
    ok(e.attest(Agent, id, APPROVE, 5));
    e.warp_to(T0 + 500);
    let meta = ok(e.set_budget(Admin, CAT, "Events 2", 800 * USDC, 86_400));
    let b = e.budget(CAT);
    assert_eq!(
        (b.cap, b.spent, b.period_secs),
        (800 * USDC, 20 * USDC, 86_400)
    );
    assert_eq!((b.name.as_str(), b.period_start), ("Events 2", T0));
    assert_eq!(events::<kitty::events::BudgetSet>(&meta).len(), 1);

    // A second category is independent and starts its period "now".
    ok(e.set_budget(Admin, 2, "Travel", 300 * USDC, 0));
    assert_eq!((e.budget(2).spent, e.budget(2).period_start), (0, T0 + 500));

    err(
        e.set_budget(Admin, 3, &"x".repeat(25), 1, 0),
        KittyError::NameTooLong,
    );
    err(
        e.set_budget(Admin, 3, "Bad", 1, -1),
        KittyError::InvalidAmount,
    );
    err(
        e.set_budget(Outsider, 3, "Nope", 1, 0),
        KittyError::Unauthorized,
    );
}

#[test]
fn add_member_and_toggle_active() {
    let mut e = Env::with_club();
    let alice = e.pk(Alice);
    let m = e.member(&alice);
    assert_eq!(
        (m.club, m.wallet, m.payout),
        (e.club_key(), alice, e.pk(AlicePayout))
    );
    assert_eq!((m.active, m.added_at), (true, T0));
    assert_eq!(e.club().member_count, 1);

    // Same member twice, or a non-admin adding one, fails.
    err_logs(e.add_member(Admin, alice, alice), "already in use");
    err(
        e.add_member(Outsider, e.pk(Outsider), e.pk(Outsider)),
        KittyError::Unauthorized,
    );
    assert_eq!(e.club().member_count, 1);

    let meta = ok(e.set_member_active(Admin, alice, false));
    assert!(!e.member(&alice).active);
    let updated = events::<kitty::events::MemberUpdated>(&meta);
    assert_eq!((updated.len(), updated[0].active), (1, false));
    ok(e.set_member_active(Admin, alice, true));
    assert!(e.member(&alice).active);
    err(
        e.set_member_active(Outsider, alice, false),
        KittyError::Unauthorized,
    );
}

#[test]
fn deposit_moves_tokens_into_vault() {
    let mut e = Env::with_club();
    assert_eq!(e.vault_balance(), 1_000 * USDC);
    assert_eq!(e.club().total_deposited, 1_000 * USDC);

    let meta = ok(e.deposit(Sponsor, 5 * USDC));
    assert_eq!(e.vault_balance(), 1_005 * USDC);
    assert_eq!(e.club().total_deposited, 1_005 * USDC);
    let deposited = events::<kitty::events::Deposited>(&meta);
    assert_eq!((deposited.len(), deposited[0].amount), (1, 5 * USDC));

    err(e.deposit(Sponsor, 0), KittyError::InvalidAmount);

    // A token account of a different mint cannot be used.
    let (other_mint, other_ata) = e.other_mint();
    err(
        e.deposit_with(Sponsor, other_mint, other_ata, USDC),
        KittyError::WrongMint,
    );
    assert_eq!(e.vault_balance(), 1_005 * USDC);
}

#[test]
fn submit_claim_fixes_payee_and_marks_receipt() {
    let mut e = Env::with_club();
    let alice = e.pk(Alice);
    let meta = ok(e.submit(Alice, alice, 25 * USDC, CAT, h(1)));

    let c = e.claim(0);
    assert_eq!((c.club, c.claim_id, c.member), (e.club_key(), 0, alice));
    assert_eq!((c.payee, c.submitter), (e.pk(AlicePayout), alice));
    assert_eq!((c.amount, c.category_id), (25 * USDC, CAT));
    assert_eq!(
        (c.receipt_hash, c.fingerprint, c.verdict_hash),
        (h(0xAA), h(1), [0; 32])
    );
    assert_eq!(
        (c.status, c.approvals, c.risk_score),
        (ClaimStatus::Submitted, 0, 0)
    );
    assert_eq!((c.created_at, c.decided_at, c.paid_at), (T0, 0, 0));
    assert_eq!(e.club().claim_count, 1);

    let seen = e.receipt(&h(1));
    assert_eq!((seen.club, seen.claim), (e.club_key(), e.claim_key(0)));
    assert_eq!(events::<kitty::events::ClaimSubmitted>(&meta).len(), 1);

    // The agent can relay a claim for the member; the payee is still the member's payout.
    ok(e.submit(Agent, alice, 10 * USDC, CAT, h(2)));
    let relayed = e.claim(1);
    assert_eq!(
        (relayed.claim_id, relayed.submitter, relayed.payee),
        (1, e.pk(Agent), e.pk(AlicePayout))
    );
    assert_eq!(e.club().claim_count, 2);
}

#[test]
fn agent_attest_auto_pays_small_approved_claim() {
    let mut e = Env::with_club();
    let id = e.submit_ok(20 * USDC, h(1));
    let meta = ok(e.attest(Agent, id, APPROVE, 12));

    let c = e.claim(id);
    assert_eq!(c.status, ClaimStatus::Paid);
    assert_eq!((c.verdict_hash, c.risk_score), (h(0xBB), 12));
    assert_eq!((c.decided_at, c.paid_at), (T0, T0));

    assert_eq!(e.payout_balance(), 20 * USDC);
    assert_eq!(e.vault_balance(), 980 * USDC);
    assert_eq!(
        e.token_authority(&e.ata(&e.pk(AlicePayout))),
        e.pk(AlicePayout)
    );
    assert_eq!(e.budget(CAT).spent, 20 * USDC);
    assert_eq!(e.club().total_paid, 20 * USDC);

    let attested = events::<kitty::events::ClaimAttested>(&meta);
    assert_eq!(
        (attested.len(), attested[0].auto_paid, attested[0].decision),
        (1, true, APPROVE)
    );
    let paid = events::<kitty::events::ClaimPaid>(&meta);
    assert_eq!(
        (paid.len(), paid[0].via_auto, paid[0].amount),
        (1, true, 20 * USDC)
    );
    assert_eq!(paid[0].payee, e.pk(AlicePayout));

    // A claim exactly at the auto-pay limit is still paid automatically.
    let at_limit = e.submit_ok(50 * USDC, h(2));
    ok(e.attest(Agent, at_limit, APPROVE, 0));
    assert_eq!(e.claim(at_limit).status, ClaimStatus::Paid);
    assert_eq!(e.payout_balance(), 70 * USDC);
}

#[test]
fn agent_flag_waits_for_humans_who_can_still_approve() {
    let mut e = Env::with_club();
    let id = e.submit_ok(30 * USDC, h(1));
    let meta = ok(e.attest(Agent, id, FLAG, 80));
    assert_eq!(e.claim(id).status, ClaimStatus::AgentFlagged);
    assert_eq!(e.claim(id).risk_score, 80);
    assert!(!events::<kitty::events::ClaimAttested>(&meta)[0].auto_paid);
    assert_eq!(e.payout_balance(), 0);

    // Two humans overrule the flag.
    ok(e.approve(A0, id));
    ok(e.approve(A1, id));
    assert_eq!(e.claim(id).status, ClaimStatus::Paid);
    assert_eq!(e.payout_balance(), 30 * USDC);
}

#[test]
fn approve_claim_pays_once_threshold_is_reached() {
    let mut e = Env::with_club();
    let id = e.submit_ok(200 * USDC, h(1)); // above the 50 USDC auto-pay limit
    ok(e.attest(Agent, id, APPROVE, 3));
    assert_eq!(e.claim(id).status, ClaimStatus::AgentApproved);
    assert_eq!(e.vault_balance(), 1_000 * USDC);

    // First approval: recorded, nothing paid.
    let meta = ok(e.approve(A0, id));
    assert_eq!(
        (e.claim(id).status, e.claim(id).approvals),
        (ClaimStatus::AgentApproved, 0b001)
    );
    let approved = events::<kitty::events::ClaimApproved>(&meta);
    assert_eq!(
        (approved[0].approver, approved[0].approval_count),
        (e.pk(A0), 1)
    );
    assert_eq!(e.payout_balance(), 0);

    // Second approval reaches 2-of-3: paid by an approver, not via auto-pay.
    let meta = ok(e.approve(A2, id));
    let c = e.claim(id);
    assert_eq!((c.status, c.approvals), (ClaimStatus::Paid, 0b101));
    assert_eq!(e.payout_balance(), 200 * USDC);
    assert_eq!(e.vault_balance(), 800 * USDC);
    assert_eq!(e.budget(CAT).spent, 200 * USDC);
    assert_eq!(e.club().total_paid, 200 * USDC);
    assert!(!events::<kitty::events::ClaimPaid>(&meta)[0].via_auto);

    // Approvals also work on a claim the agent has not looked at yet.
    let fresh = e.submit_ok(60 * USDC, h(2));
    ok(e.approve(A1, fresh));
    ok(e.approve(A2, fresh));
    assert_eq!(e.claim(fresh).status, ClaimStatus::Paid);
    assert_eq!(e.payout_balance(), 260 * USDC);
}

#[test]
fn reject_claim_by_approver_or_admin() {
    let mut e = Env::with_club();
    let first = e.submit_ok(20 * USDC, h(1));
    let meta = ok(e.reject(A1, first, 3));
    let c = e.claim(first);
    assert_eq!((c.status, c.decided_at), (ClaimStatus::Rejected, T0));
    let rejected = events::<kitty::events::ClaimRejected>(&meta);
    assert_eq!((rejected[0].by, rejected[0].reason_code), (e.pk(A1), 3));

    // A rejected claim is final, and its receipt stays on record.
    err(e.approve(A0, first), KittyError::InvalidStatus);
    err(e.reject(Admin, first, 1), KittyError::InvalidStatus);
    err(
        e.attest(Agent, first, APPROVE, 0),
        KittyError::InvalidStatus,
    );
    assert!(e.exists(&receipt_pda(&h(1))));

    // The admin may reject too; nobody else (the agent never rejects).
    let second = e.submit_ok(20 * USDC, h(2));
    err(e.reject(Outsider, second, 1), KittyError::Unauthorized);
    err(e.reject(Agent, second, 1), KittyError::Unauthorized);
    ok(e.reject(Admin, second, 1));
    assert_eq!(e.claim(second).status, ClaimStatus::Rejected);

    // A paid claim cannot be rejected.
    let paid = e.submit_ok(20 * USDC, h(3));
    ok(e.attest(Agent, paid, APPROVE, 0));
    err(e.reject(Admin, paid, 1), KittyError::InvalidStatus);
}

#[test]
fn set_policy_updates_each_field() {
    let mut e = Env::with_club();
    let new_agent = e.pk(Outsider);

    // Limit, threshold and agent change without touching the approver epoch.
    let meta = ok(e.set_policy(Admin, None, Some(1), Some(10 * USDC), Some(new_agent)));
    let club = e.club();
    assert_eq!(
        (club.threshold, club.auto_pay_limit, club.agent),
        (1, 10 * USDC, new_agent)
    );
    assert_eq!(club.approver_epoch, 0);
    let updated = events::<kitty::events::PolicyUpdated>(&meta);
    assert_eq!(
        (updated.len(), updated[0].agent, updated[0].threshold),
        (1, new_agent, 1)
    );

    // The old agent lost its powers; the new one has them.
    let id = e.submit_ok(5 * USDC, h(1));
    err(e.attest(Agent, id, APPROVE, 0), KittyError::Unauthorized);
    ok(e.attest(Outsider, id, APPROVE, 0));
    assert_eq!(e.claim(id).status, ClaimStatus::Paid);

    // The resulting policy is validated as a whole.
    let (a0, a1, a2) = (e.pk(A0), e.pk(A1), e.pk(A2));
    err(
        e.set_policy(Admin, None, Some(4), None, None),
        KittyError::InvalidThreshold,
    );
    err(
        e.set_policy(Admin, Some(vec![a0, a1]), Some(3), None, None),
        KittyError::InvalidThreshold,
    );
    err(
        e.set_policy(Admin, Some(vec![a0, a0]), Some(1), None, None),
        KittyError::DuplicateApprover,
    );
    err(
        e.set_policy(Outsider, None, Some(2), None, None),
        KittyError::Unauthorized,
    );
    err(
        e.set_policy(Agent, None, Some(2), None, None),
        KittyError::Unauthorized,
    );

    // Re-sending the same approvers keeps the epoch; any change (even a reorder) bumps it.
    ok(e.set_policy(Admin, Some(vec![a0, a1, a2]), None, None, None));
    assert_eq!(e.club().approver_epoch, 0);
    ok(e.set_policy(Admin, Some(vec![a1, a0, a2]), None, None, None));
    assert_eq!(e.club().approver_epoch, 1);
    ok(e.set_policy(Admin, Some(vec![a0, a1]), Some(2), None, None));
    let club = e.club();
    assert_eq!(
        (club.approver_epoch, club.approvers, club.threshold),
        (2, vec![a0, a1], 2)
    );
}

#[test]
fn set_paused_is_admin_or_approver_pause_only() {
    let mut e = Env::with_club();
    let meta = ok(e.set_paused(Admin, true));
    assert!(e.club().paused);
    let pause = events::<kitty::events::PauseSet>(&meta);
    assert_eq!(
        (pause.len(), pause[0].paused, pause[0].by),
        (1, true, e.pk(Admin))
    );
    ok(e.set_paused(Admin, false));
    assert!(!e.club().paused);

    // An approver can pull the emergency brake but cannot release it.
    ok(e.set_paused(A2, true));
    assert!(e.club().paused);
    err(e.set_paused(A2, false), KittyError::Unauthorized);
    assert!(e.club().paused);
    ok(e.set_paused(Admin, false));

    // Nobody else can touch it.
    err(e.set_paused(Outsider, true), KittyError::Unauthorized);
    err(e.set_paused(Agent, true), KittyError::Unauthorized);
    err(e.set_paused(Alice, true), KittyError::Unauthorized);
    assert!(!e.club().paused);
}

#[test]
fn budget_period_rolls_over() {
    let mut e = Env::with_club();
    ok(e.set_policy(Admin, None, None, Some(100 * USDC), None));
    // 100 USDC every 1,000 seconds, starting now (the period start of the existing budget is T0).
    ok(e.set_budget(Admin, CAT, "Events", 100 * USDC, 1_000));

    let first = e.submit_ok(60 * USDC, h(1));
    ok(e.attest(Agent, first, APPROVE, 0));
    assert_eq!(e.budget(CAT).spent, 60 * USDC);

    // Same period: 60 + 60 > 100, so the agent cannot auto-pay and humans cannot approve it.
    let second = e.submit_ok(60 * USDC, h(2));
    ok(e.attest(Agent, second, APPROVE, 0));
    assert_eq!(e.claim(second).status, ClaimStatus::AgentApproved);
    ok(e.approve(A0, second));
    err(e.approve(A1, second), KittyError::BudgetExceeded);

    // Next period: spent resets, so the very same approval now pays.
    e.warp_to(T0 + 1_000);
    ok(e.approve(A1, second));
    let b = e.budget(CAT);
    assert_eq!(
        (e.claim(second).status, b.spent, b.period_start),
        (ClaimStatus::Paid, 60 * USDC, T0 + 1_000)
    );

    // Several periods later the new period start stays aligned to the original grid.
    e.warp_to(T0 + 3_500);
    let third = e.submit_ok(60 * USDC, h(3));
    ok(e.attest(Agent, third, APPROVE, 0));
    let b = e.budget(CAT);
    assert_eq!(
        (e.claim(third).status, b.spent, b.period_start),
        (ClaimStatus::Paid, 60 * USDC, T0 + 3_000)
    );
}

#[test]
fn token_2022_end_to_end() {
    let mut e = Env::with_token_program(anchor_spl::token_2022::ID);
    e.setup_club();
    assert_eq!(e.vault_balance(), 1_000 * USDC);

    let id = e.submit_ok(20 * USDC, h(1));
    ok(e.attest(Agent, id, APPROVE, 4));
    assert_eq!(e.claim(id).status, ClaimStatus::Paid);
    assert_eq!(e.payout_balance(), 20 * USDC);
    assert_eq!(e.vault_balance(), 980 * USDC);

    let big = e.submit_ok(100 * USDC, h(2));
    ok(e.approve(A0, big));
    ok(e.approve(A1, big));
    assert_eq!(e.payout_balance(), 120 * USDC);
}
