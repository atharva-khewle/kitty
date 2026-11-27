use anchor_lang::prelude::*;
use anchor_spl::token_interface::{self, Mint, TokenAccount, TokenInterface, TransferChecked};

use crate::errors::KittyError;
use crate::events::Deposited;
use crate::state::*;

#[derive(Accounts)]
pub struct Deposit<'info> {
    pub depositor: Signer<'info>,
    #[account(
        mut,
        seeds = [CLUB_SEED, club.club_id.to_le_bytes().as_ref()],
        bump = club.bump
    )]
    pub club: Account<'info, Club>,
    #[account(address = club.mint @ KittyError::WrongMint)]
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(
        mut,
        token::mint = mint,
        token::authority = depositor,
        token::token_program = token_program
    )]
    pub depositor_ata: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, address = club.vault)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
}

pub fn handler(ctx: Context<Deposit>, amount: u64) -> Result<()> {
    require!(amount > 0, KittyError::InvalidAmount);

    token_interface::transfer_checked(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            TransferChecked {
                from: ctx.accounts.depositor_ata.to_account_info(),
                mint: ctx.accounts.mint.to_account_info(),
                to: ctx.accounts.vault.to_account_info(),
                authority: ctx.accounts.depositor.to_account_info(),
            },
        ),
        amount,
        ctx.accounts.mint.decimals,
    )?;

    let club = &mut ctx.accounts.club;
    club.total_deposited = club
        .total_deposited
        .checked_add(amount)
        .ok_or(KittyError::MathOverflow)?;

    emit!(Deposited {
        club: club.key(),
        depositor: ctx.accounts.depositor.key(),
        amount,
        ts: Clock::get()?.unix_timestamp,
    });
    Ok(())
}
