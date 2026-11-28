use anchor_lang::prelude::*;
use anchor_spl::token_interface::{Mint, TokenAccount, TokenInterface};

use crate::errors::KittyError;
use crate::events::ClubCreated;
use crate::state::*;

#[derive(Accounts)]
#[instruction(club_id: u64)]
pub struct InitClub<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(
        init,
        payer = admin,
        space = 8 + Club::INIT_SPACE,
        seeds = [CLUB_SEED, club_id.to_le_bytes().as_ref()],
        bump
    )]
    pub club: Account<'info, Club>,
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(
        init,
        payer = admin,
        seeds = [VAULT_SEED, club.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = club,
        token::token_program = token_program
    )]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

pub fn handler(
    ctx: Context<InitClub>,
    club_id: u64,
    name: String,
    approvers: Vec<Pubkey>,
    threshold: u8,
    auto_pay_limit: u64,
    agent: Pubkey,
) -> Result<()> {
    require!(name.len() <= MAX_CLUB_NAME, KittyError::NameTooLong);
    Club::validate_policy(&approvers, threshold)?;

    let ts = Clock::get()?.unix_timestamp;
    let club = &mut ctx.accounts.club;
    club.club_id = club_id;
    club.admin = ctx.accounts.admin.key();
    club.agent = agent;
    club.mint = ctx.accounts.mint.key();
    club.vault = ctx.accounts.vault.key();
    club.approvers = approvers;
    club.threshold = threshold;
    club.approver_epoch = 0;
    club.auto_pay_limit = auto_pay_limit;
    club.paused = false;
    club.claim_count = 0;
    club.member_count = 0;
    club.total_deposited = 0;
    club.total_paid = 0;
    club.name = name;
    club.bump = ctx.bumps.club;
    club.vault_bump = ctx.bumps.vault;
    club.daily_auto_cap = 0;
    club.auto_day = 0;
    club.auto_spent_today = 0;

    emit!(ClubCreated {
        club: club.key(),
        club_id,
        admin: club.admin,
        agent,
        mint: club.mint,
        vault: club.vault,
        approvers: club.approvers.clone(),
        threshold,
        auto_pay_limit,
        name: club.name.clone(),
        ts,
    });
    Ok(())
}
