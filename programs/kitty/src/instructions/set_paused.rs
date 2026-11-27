use anchor_lang::prelude::*;

use crate::errors::KittyError;
use crate::events::PauseSet;
use crate::state::*;

#[derive(Accounts)]
pub struct SetPaused<'info> {
    pub signer: Signer<'info>,
    #[account(
        mut,
        seeds = [CLUB_SEED, club.club_id.to_le_bytes().as_ref()],
        bump = club.bump
    )]
    pub club: Account<'info, Club>,
}

pub fn handler(ctx: Context<SetPaused>, paused: bool) -> Result<()> {
    let signer = ctx.accounts.signer.key();
    let club = &mut ctx.accounts.club;

    // The admin can pause and unpause; an approver can only pull the emergency brake.
    let allowed = signer == club.admin || (paused && club.is_approver(&signer));
    require!(allowed, KittyError::Unauthorized);

    club.paused = paused;
    emit!(PauseSet {
        club: club.key(),
        paused,
        by: signer,
        ts: Clock::get()?.unix_timestamp,
    });
    Ok(())
}
