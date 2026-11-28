use anchor_lang::prelude::*;
use anchor_spl::associated_token::{get_associated_token_address_with_program_id, AssociatedToken};
use anchor_spl::token_interface::{Mint, TokenAccount, TokenInterface};

use super::payout::Payout;
use crate::errors::KittyError;
use crate::events::ClaimAttested;
use crate::state::*;

pub const DECISION_APPROVE: u8 = 0;
pub const DECISION_FLAG: u8 = 1;

#[derive(Accounts)]
pub struct AgentAttest<'info> {
    /// Must be `club.agent`. Pays rent for the payee token account only when this call pays the claim.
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
    let base_ok = approve
        && a.claim.amount <= a.club.auto_pay_limit
        && !a.club.paused
        && a.vault.amount >= a.claim.amount
        && a.budget.has_room(a.claim.amount, ts)?;
    // Club-wide daily ceiling on agent-only payouts; exceeding it just waits for humans.
    let cap_ok = !base_ok || a.club.auto_has_room(a.claim.amount, ts)?;
    let auto_pay = base_ok && cap_ok;
    if auto_pay {
        a.club.record_auto_spend(a.claim.amount, ts)?;
    }
    let (_, spent_today) = a.club.auto_rolled(ts);

    emit!(ClaimAttested {
        club: a.club.key(),
        claim: a.claim.key(),
        decision,
        risk_score,
        verdict_hash,
        auto_paid: auto_pay,
        ts,
        cap_blocked: base_ok && !cap_ok,
        daily_auto_cap: a.club.daily_auto_cap,
        auto_spent_today: spent_today,
    });

    if auto_pay {
        Payout {
            club: &mut a.club,
            claim: &mut a.claim,
            budget: &mut a.budget,
            mint: &a.mint,
            vault: &a.vault,
            payee_ata: &a.payee_ata,
            payee: &a.payee,
            payer: a.agent.to_account_info(),
            token_program: &a.token_program,
            associated_token_program: &a.associated_token_program,
            system_program: &a.system_program,
        }
        .execute(true)?;
    }
    Ok(())
}
