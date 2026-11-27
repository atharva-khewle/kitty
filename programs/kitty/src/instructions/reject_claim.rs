use anchor_lang::prelude::*;

use crate::errors::KittyError;
use crate::events::ClaimRejected;
use crate::state::*;

#[derive(Accounts)]
pub struct RejectClaim<'info> {
    pub signer: Signer<'info>,
    #[account(
        seeds = [CLUB_SEED, club.club_id.to_le_bytes().as_ref()],
        bump = club.bump
    )]
    pub club: Account<'info, Club>,
    #[account(
        mut,
        has_one = club,
        seeds = [CLAIM_SEED, club.key().as_ref(), claim.claim_id.to_le_bytes().as_ref()],
        bump = claim.bump
    )]
    pub claim: Account<'info, Claim>,
}

pub fn handler(ctx: Context<RejectClaim>, reason_code: u8) -> Result<()> {
    let signer = ctx.accounts.signer.key();
    let club = &ctx.accounts.club;
    require!(
        signer == club.admin || club.is_approver(&signer),
        KittyError::Unauthorized
    );

    let claim = &mut ctx.accounts.claim;
    require!(
        !matches!(claim.status, ClaimStatus::Paid | ClaimStatus::Rejected),
        KittyError::InvalidStatus
    );
    let ts = Clock::get()?.unix_timestamp;
    claim.status = ClaimStatus::Rejected;
    claim.decided_at = ts;

    emit!(ClaimRejected {
        club: club.key(),
        claim: claim.key(),
        by: signer,
        reason_code,
        ts,
    });
    Ok(())
}
