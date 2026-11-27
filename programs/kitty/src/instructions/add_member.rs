use anchor_lang::prelude::*;

use crate::errors::KittyError;
use crate::events::MemberAdded;
use crate::state::*;

#[derive(Accounts)]
#[instruction(wallet: Pubkey)]
pub struct AddMember<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(
        mut,
        has_one = admin @ KittyError::Unauthorized,
        seeds = [CLUB_SEED, club.club_id.to_le_bytes().as_ref()],
        bump = club.bump
    )]
    pub club: Account<'info, Club>,
    #[account(
        init,
        payer = admin,
        space = 8 + Member::INIT_SPACE,
        seeds = [MEMBER_SEED, club.key().as_ref(), wallet.as_ref()],
        bump
    )]
    pub member: Account<'info, Member>,
    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<AddMember>, wallet: Pubkey, payout: Pubkey) -> Result<()> {
    let ts = Clock::get()?.unix_timestamp;
    let club = &mut ctx.accounts.club;
    club.member_count = club
        .member_count
        .checked_add(1)
        .ok_or(KittyError::MathOverflow)?;

    let member = &mut ctx.accounts.member;
    member.club = club.key();
    member.wallet = wallet;
    member.payout = payout;
    member.active = true;
    member.added_at = ts;
    member.bump = ctx.bumps.member;

    emit!(MemberAdded {
        club: club.key(),
        wallet,
        payout,
        ts
    });
    Ok(())
}
