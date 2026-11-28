use anchor_lang::prelude::*;

use crate::errors::KittyError;
use crate::events::DailyAutoCapSet;
use crate::state::*;

#[derive(Accounts)]
pub struct SetDailyAutoCap<'info> {
    pub admin: Signer<'info>,
    #[account(
        mut,
        has_one = admin @ KittyError::Unauthorized,
        seeds = [CLUB_SEED, club.club_id.to_le_bytes().as_ref()],
        bump = club.bump
    )]
    pub club: Account<'info, Club>,
}

/// Sets the club-wide daily auto-pay cap (0 = no cap). Today's counter is kept.
pub fn handler(ctx: Context<SetDailyAutoCap>, cap: u64) -> Result<()> {
    let club = &mut ctx.accounts.club;
    club.daily_auto_cap = cap;
    emit!(DailyAutoCapSet {
        club: club.key(),
        cap,
        by: ctx.accounts.admin.key(),
        ts: Clock::get()?.unix_timestamp,
    });
    Ok(())
}
