use anchor_lang::prelude::*;

use crate::errors::KittyError;
use crate::events::MemberUpdated;
use crate::state::*;

#[derive(Accounts)]
pub struct SetMemberActive<'info> {
    pub admin: Signer<'info>,
    #[account(
        has_one = admin @ KittyError::Unauthorized,
        seeds = [CLUB_SEED, club.club_id.to_le_bytes().as_ref()],
        bump = club.bump
    )]
    pub club: Account<'info, Club>,
    #[account(
        mut,
        has_one = club,
        seeds = [MEMBER_SEED, club.key().as_ref(), member.wallet.as_ref()],
        bump = member.bump
    )]
    pub member: Account<'info, Member>,
}

pub fn handler(ctx: Context<SetMemberActive>, active: bool) -> Result<()> {
    let member = &mut ctx.accounts.member;
    member.active = active;
    emit!(MemberUpdated {
        club: ctx.accounts.club.key(),
        wallet: member.wallet,
        active,
        ts: Clock::get()?.unix_timestamp,
    });
    Ok(())
}
