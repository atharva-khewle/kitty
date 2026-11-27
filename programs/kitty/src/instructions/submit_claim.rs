use anchor_lang::prelude::*;

use crate::errors::KittyError;
use crate::events::ClaimSubmitted;
use crate::state::*;

#[derive(Accounts)]
#[instruction(amount: u64, category_id: u8, receipt_hash: [u8; 32], fingerprint: [u8; 32])]
pub struct SubmitClaim<'info> {
    /// The member's wallet, or the club agent relaying for them. Pays rent.
    #[account(mut)]
    pub submitter: Signer<'info>,
    #[account(
        mut,
        seeds = [CLUB_SEED, club.club_id.to_le_bytes().as_ref()],
        bump = club.bump
    )]
    pub club: Account<'info, Club>,
    #[account(
        has_one = club,
        seeds = [MEMBER_SEED, club.key().as_ref(), member.wallet.as_ref()],
        bump = member.bump
    )]
    pub member: Account<'info, Member>,
    /// Must already exist: the category has to be set up by the admin.
    #[account(
        has_one = club,
        seeds = [BUDGET_SEED, club.key().as_ref(), &[category_id]],
        bump = budget.bump
    )]
    pub budget: Account<'info, Budget>,
    #[account(
        init,
        payer = submitter,
        space = 8 + Claim::INIT_SPACE,
        seeds = [CLAIM_SEED, club.key().as_ref(), club.claim_count.to_le_bytes().as_ref()],
        bump
    )]
    pub claim: Account<'info, Claim>,
    /// Global duplicate guard: `init` fails if this fingerprint was ever filed, in any club.
    #[account(
        init,
        payer = submitter,
        space = 8 + ReceiptSeen::INIT_SPACE,
        seeds = [RECEIPT_SEED, fingerprint.as_ref()],
        bump
    )]
    pub receipt_seen: Account<'info, ReceiptSeen>,
    pub system_program: Program<'info, System>,
}

pub fn handler(
    ctx: Context<SubmitClaim>,
    amount: u64,
    category_id: u8,
    receipt_hash: [u8; 32],
    fingerprint: [u8; 32],
) -> Result<()> {
    let ts = Clock::get()?.unix_timestamp;
    let submitter = ctx.accounts.submitter.key();
    let club = &mut ctx.accounts.club;
    let member = &ctx.accounts.member;

    require!(
        submitter == member.wallet || submitter == club.agent,
        KittyError::Unauthorized
    );
    require!(!club.paused, KittyError::ClubPaused);
    require!(member.active, KittyError::MemberInactive);
    require!(amount > 0, KittyError::InvalidAmount);

    let claim_id = club.claim_count;
    club.claim_count = claim_id.checked_add(1).ok_or(KittyError::MathOverflow)?;

    let claim = &mut ctx.accounts.claim;
    claim.club = club.key();
    claim.claim_id = claim_id;
    claim.member = member.wallet;
    // The payout destination is frozen here; nobody can change it afterwards.
    claim.payee = member.payout;
    claim.submitter = submitter;
    claim.amount = amount;
    claim.category_id = category_id;
    claim.receipt_hash = receipt_hash;
    claim.fingerprint = fingerprint;
    claim.verdict_hash = [0; 32];
    claim.risk_score = 0;
    claim.status = ClaimStatus::Submitted;
    claim.approvals = 0;
    claim.approval_epoch = club.approver_epoch;
    claim.created_at = ts;
    claim.decided_at = 0;
    claim.paid_at = 0;
    claim.bump = ctx.bumps.claim;

    let seen = &mut ctx.accounts.receipt_seen;
    seen.club = club.key();
    seen.claim = claim.key();
    seen.bump = ctx.bumps.receipt_seen;

    emit!(ClaimSubmitted {
        club: club.key(),
        claim: claim.key(),
        claim_id,
        member: claim.member,
        payee: claim.payee,
        submitter,
        amount,
        category_id,
        receipt_hash,
        fingerprint,
        ts,
    });
    Ok(())
}
