//! Kitty: AI-checked treasury and reimbursements for student clubs.
//!
//! Members file reimbursement claims; an off-chain agent checks the receipt and
//! attests on-chain. Small, clean claims are paid automatically; everything else
//! needs M-of-N human approvers. The agent key can only attest and relay: funds
//! only ever move to `claim.payee`, an address the admin fixed beforehand.

use anchor_lang::prelude::*;

pub mod errors;
pub mod events;
pub mod instructions;
pub mod state;

pub use instructions::*;

declare_id!("3dCDekcf5PcjAxavNETX956yVPNL6RK5PRwyFEGEDxXt");

#[program]
pub mod kitty {
    use super::*;

    /// Creates the club and its vault. Signer: admin (pays rent).
    /// Checks: name <= 32 bytes; 1 <= threshold <= approvers <= 5; approvers unique.
    pub fn init_club(
        ctx: Context<InitClub>,
        club_id: u64,
        name: String,
        approvers: Vec<Pubkey>,
        threshold: u8,
        auto_pay_limit: u64,
        agent: Pubkey,
    ) -> Result<()> {
        instructions::init_club::handler(
            ctx,
            club_id,
            name,
            approvers,
            threshold,
            auto_pay_limit,
            agent,
        )
    }

    /// Creates or updates a category budget. Signer: admin.
    /// Checks: name <= 24 bytes; period_secs >= 0 (0 = never resets). Updates keep `spent`.
    pub fn set_budget(
        ctx: Context<SetBudget>,
        category_id: u8,
        name: String,
        cap: u64,
        period_secs: i64,
    ) -> Result<()> {
        instructions::set_budget::handler(ctx, category_id, name, cap, period_secs)
    }

    /// Registers a member and the payout address their claims are paid to. Signer: admin.
    /// Checks: the Member PDA does not exist yet.
    pub fn add_member(ctx: Context<AddMember>, wallet: Pubkey, payout: Pubkey) -> Result<()> {
        instructions::add_member::handler(ctx, wallet, payout)
    }

    /// Activates or deactivates a member. Signer: admin.
    pub fn set_member_active(ctx: Context<SetMemberActive>, active: bool) -> Result<()> {
        instructions::set_member_active::handler(ctx, active)
    }

    /// Moves tokens from the depositor into the club vault. Signer: any sponsor.
    /// Checks: amount > 0; mint is the club mint; vault is the club vault.
    pub fn deposit(ctx: Context<Deposit>, amount: u64) -> Result<()> {
        instructions::deposit::handler(ctx, amount)
    }

    /// Files a claim. Signer: the member's wallet, or the club agent relaying for them.
    /// Checks: club not paused; member active; amount > 0; the category budget exists;
    /// the receipt fingerprint was never filed before (global `ReceiptSeen` PDA).
    /// The payee is copied from `Member.payout` and fixed for the life of the claim.
    pub fn submit_claim(
        ctx: Context<SubmitClaim>,
        amount: u64,
        category_id: u8,
        receipt_hash: [u8; 32],
        fingerprint: [u8; 32],
    ) -> Result<()> {
        instructions::submit_claim::handler(ctx, amount, category_id, receipt_hash, fingerprint)
    }

    /// Records the agent's verdict (decision 0 = approve, 1 = flag). Signer: club agent.
    /// Checks: claim is `Submitted`; risk_score <= 100; decision is 0 or 1; payee is the
    /// claim's payee. Pays immediately only if decision = approve AND amount <= auto_pay_limit
    /// AND club not paused AND the vault holds the funds AND the category budget has room
    /// AND the club-wide daily auto-pay cap (if set) has room; otherwise the claim waits for human approvers (this never fails the attestation).
    pub fn agent_attest(
        ctx: Context<AgentAttest>,
        decision: u8,
        risk_score: u8,
        verdict_hash: [u8; 32],
    ) -> Result<()> {
        instructions::agent_attest::handler(ctx, decision, risk_score, verdict_hash)
    }

    /// Adds the signer's approval; pays out once `threshold` approvals are in. Signer: an approver.
    /// Checks: claim is Submitted/AgentApproved/AgentFlagged; signer is in `club.approvers` and
    /// is not the claim's own member; not already approved (bitmap); approvals from an older
    /// approver set are discarded first.
    /// On reaching the threshold: club not paused, budget has room, then pay.
    pub fn approve_claim(ctx: Context<ApproveClaim>) -> Result<()> {
        instructions::approve_claim::handler(ctx)
    }

    /// Rejects an unpaid claim. Signer: admin or any approver.
    /// Checks: claim is not already Paid/Rejected. The `ReceiptSeen` PDA stays as a fraud record.
    pub fn reject_claim(ctx: Context<RejectClaim>, reason_code: u8) -> Result<()> {
        instructions::reject_claim::handler(ctx, reason_code)
    }

    /// Changes the approver set, threshold, auto-pay limit and/or agent key. Signer: admin.
    /// Checks: the resulting policy is valid (as in `init_club`). Changing the approver set
    /// bumps `approver_epoch`, which invalidates approvals already given on open claims.
    pub fn set_policy(
        ctx: Context<SetPolicy>,
        approvers: Option<Vec<Pubkey>>,
        threshold: Option<u8>,
        auto_pay_limit: Option<u64>,
        agent: Option<Pubkey>,
    ) -> Result<()> {
        instructions::set_policy::handler(ctx, approvers, threshold, auto_pay_limit, agent)
    }

    /// Sets the club-wide cap on what the agent may auto-pay per unix day (0 = no cap).
    /// Signer: admin. Claims that would exceed it wait for human approvals; human payouts
    /// are never counted or blocked.
    pub fn set_daily_auto_cap(ctx: Context<SetDailyAutoCap>, cap: u64) -> Result<()> {
        instructions::set_daily_auto_cap::handler(ctx, cap)
    }

    /// Emergency stop. Signer: admin (pause or unpause) or an approver (pause only).
    pub fn set_paused(ctx: Context<SetPaused>, paused: bool) -> Result<()> {
        instructions::set_paused::handler(ctx, paused)
    }

    /// Agent market: pay a deal vault -> vault to another club. Agent up to auto_pay_limit, approvers above.
    pub fn settle_deal(ctx: Context<SettleDeal>, amount: u64, deal_id: [u8; 16]) -> Result<()> {
        instructions::settle_deal::handler(ctx, amount, deal_id)
    }
}
