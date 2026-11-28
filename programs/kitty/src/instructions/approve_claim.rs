use anchor_lang::prelude::*;
use anchor_spl::associated_token::{get_associated_token_address_with_program_id, AssociatedToken};
use anchor_spl::token_interface::{Mint, TokenAccount, TokenInterface};

use super::payout::Payout;
use crate::errors::KittyError;
use crate::events::ClaimApproved;
use crate::state::*;

#[derive(Accounts)]
pub struct ApproveClaim<'info> {
    /// Must be listed in `club.approvers`. Pays rent for the payee token account only when this call pays the claim.
    #[account(mut)]
    pub approver: Signer<'info>,
    #[account(
        mut,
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
    #[account(
        mut,
        has_one = club,
        seeds = [BUDGET_SEED, club.key().as_ref(), &[claim.category_id]],
        bump = budget.bump
    )]
    pub budget: Account<'info, Budget>,
    #[account(address = club.mint @ KittyError::WrongMint)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, address = club.vault)]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    /// CHECK: only used as the ATA authority; pinned to the payee fixed at submission.
    #[account(address = claim.payee @ KittyError::Unauthorized)]
    pub payee: UncheckedAccount<'info>,
    /// CHECK: must be the payee's associated token account for the club mint. It is created
    /// (idempotently, rent paid by the signer) only when the claim is actually paid.
    #[account(
        mut,
        address = get_associated_token_address_with_program_id(
            &payee.key(), &mint.key(), &token_program.key()
        )
    )]
    pub payee_ata: UncheckedAccount<'info>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn handler(mut ctx: Context<ApproveClaim>) -> Result<()> {
    let ts = Clock::get()?.unix_timestamp;
    let a = &mut ctx.accounts;

    require!(
        matches!(
            a.claim.status,
            ClaimStatus::Submitted | ClaimStatus::AgentApproved | ClaimStatus::AgentFlagged
        ),
        KittyError::InvalidStatus
    );
    let approver = a.approver.key();
    let index = a
        .club
        .approvers
        .iter()
        .position(|k| *k == approver)
        .ok_or(KittyError::NotApprover)?;
    // Nobody signs off on their own reimbursement.
    require!(approver != a.claim.member, KittyError::SelfApproval);

    // Approvals collected under an older approver set are void.
    if a.claim.approval_epoch != a.club.approver_epoch {
        a.claim.approvals = 0;
        a.claim.approval_epoch = a.club.approver_epoch;
    }
    let bit = 1u8 << index;
    require!(a.claim.approvals & bit == 0, KittyError::AlreadyApproved);
    a.claim.approvals |= bit;
    let approval_count = a.claim.approvals.count_ones() as u8;

    emit!(ClaimApproved {
        club: a.club.key(),
        claim: a.claim.key(),
        approver,
        approvals: a.claim.approvals,
        approval_count,
        ts,
    });

    if approval_count >= a.club.threshold {
        require!(!a.club.paused, KittyError::ClubPaused);
        Payout {
            club: &mut a.club,
            claim: &mut a.claim,
            budget: &mut a.budget,
            mint: &a.mint,
            vault: &a.vault,
            payee_ata: &a.payee_ata,
            payee: &a.payee,
            payer: a.approver.to_account_info(),
            token_program: &a.token_program,
            associated_token_program: &a.associated_token_program,
            system_program: &a.system_program,
        }
        .execute(false)?;
    }
    Ok(())
}
