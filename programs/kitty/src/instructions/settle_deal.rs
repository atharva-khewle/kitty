use anchor_lang::prelude::*;
use anchor_spl::token_interface::{self, Mint, TokenAccount, TokenInterface, TransferChecked};

use crate::errors::KittyError;
use crate::events::DealSettled;
use crate::state::*;

/// Agent market settlement: pay a deal from this club's vault straight into another club's vault.
///
/// - The agent may settle up to `auto_pay_limit`, and the club's daily auto cap applies (same rules as auto-pay).
/// - Above that, one of this club's approvers must sign.
/// - Money only ever moves vault -> vault between two Kitty clubs on the same mint; it can never leave to a wallet.
#[derive(Accounts)]
pub struct SettleDeal<'info> {
    pub authority: Signer<'info>,
    #[account(
        mut,
        seeds = [CLUB_SEED, club.club_id.to_le_bytes().as_ref()],
        bump = club.bump
    )]
    pub club: Account<'info, Club>,
    #[account(
        mut,
        seeds = [CLUB_SEED, counterparty.club_id.to_le_bytes().as_ref()],
        bump = counterparty.bump,
        constraint = counterparty.key() != club.key() @ KittyError::Unauthorized,
        constraint = counterparty.mint == club.mint @ KittyError::WrongMint
    )]
    pub counterparty: Account<'info, Club>,
    #[account(address = club.mint @ KittyError::WrongMint)]
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(mut, address = club.vault)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, address = counterparty.vault)]
    pub counterparty_vault: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
}

pub fn handler(ctx: Context<SettleDeal>, amount: u64, deal_id: [u8; 16]) -> Result<()> {
    require!(amount > 0, KittyError::InvalidAmount);
    let now = Clock::get()?.unix_timestamp;
    let who = ctx.accounts.authority.key();
    let club = &mut ctx.accounts.club;
    require!(!club.paused, KittyError::ClubPaused);

    let by_agent = who == club.agent;
    if by_agent {
        require!(amount <= club.auto_pay_limit, KittyError::Unauthorized);
        require!(club.auto_has_room(amount, now)?, KittyError::Unauthorized);
        club.record_auto_spend(amount, now)?;
    } else {
        require!(club.approvers.contains(&who), KittyError::NotApprover);
    }

    let club_id = club.club_id.to_le_bytes();
    let bump = [club.bump];
    let signer_seeds: &[&[&[u8]]] = &[&[CLUB_SEED, &club_id, &bump]];
    token_interface::transfer_checked(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            TransferChecked {
                from: ctx.accounts.vault.to_account_info(),
                mint: ctx.accounts.mint.to_account_info(),
                to: ctx.accounts.counterparty_vault.to_account_info(),
                authority: club.to_account_info(),
            },
            signer_seeds,
        ),
        amount,
        ctx.accounts.mint.decimals,
    )?;

    club.total_paid = club.total_paid.checked_add(amount).ok_or(KittyError::MathOverflow)?;
    let cp = &mut ctx.accounts.counterparty;
    cp.total_deposited = cp.total_deposited.checked_add(amount).ok_or(KittyError::MathOverflow)?;

    emit!(DealSettled {
        club: club.key(),
        counterparty: cp.key(),
        amount,
        deal_id,
        by: who,
        by_agent,
        ts: now,
    });
    Ok(())
}
