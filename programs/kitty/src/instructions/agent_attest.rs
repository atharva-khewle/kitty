use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token_interface::{Mint, TokenAccount, TokenInterface};

use super::payout::Payout;
use crate::errors::KittyError;
use crate::events::ClaimAttested;
use crate::state::*;

pub const DECISION_APPROVE: u8 = 0;
pub const DECISION_FLAG: u8 = 1;

#[derive(Accounts)]
pub struct AgentAttest<'info> {
    /// Must be `club.agent`. Pays rent for the payee token account if it is missing.
    #[account(mut)]
    pub agent: Signer<'info>,
    #[account(
        mut,
        has_one = agent @ KittyError::Unauthorized,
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
    #[account(
        init_if_needed,
        payer = agent,
        associated_token::mint = mint,
        associated_token::authority = payee,
        associated_token::token_program = token_program
    )]
    pub payee_ata: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn handler(
    mut ctx: Context<AgentAttest>,
    decision: u8,
    risk_score: u8,
    verdict_hash: [u8; 32],
) -> Result<()> {
    let ts = Clock::get()?.unix_timestamp;
    let a = &mut ctx.accounts;

    require!(
        a.claim.status == ClaimStatus::Submitted,
        KittyError::InvalidStatus
    );
    require!(risk_score <= 100, KittyError::InvalidRisk);
    require!(
        decision == DECISION_APPROVE || decision == DECISION_FLAG,
        KittyError::InvalidDecision
    );
    let approve = decision == DECISION_APPROVE;

    a.claim.verdict_hash = verdict_hash;
    a.claim.risk_score = risk_score;
    a.claim.decided_at = ts;
    a.claim.status = if approve {
        ClaimStatus::AgentApproved
    } else {
        ClaimStatus::AgentFlagged
    };

    // Auto-pay only when every guard holds; otherwise the claim waits for humans
    // (a lack of funds also just defers, so attesting never fails because of it).
    let auto_pay = approve
        && a.claim.amount <= a.club.auto_pay_limit
        && !a.club.paused
        && a.vault.amount >= a.claim.amount
        && a.budget.has_room(a.claim.amount, ts)?;

    emit!(ClaimAttested {
        club: a.club.key(),
        claim: a.claim.key(),
        decision,
        risk_score,
        verdict_hash,
        auto_paid: auto_pay,
        ts,
    });

    if auto_pay {
        Payout {
            club: &mut a.club,
            claim: &mut a.claim,
            budget: &mut a.budget,
            mint: &a.mint,
            vault: &a.vault,
            payee_ata: &a.payee_ata,
            token_program: &a.token_program,
        }
        .execute(true)?;
    }
    Ok(())
}
