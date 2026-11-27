use anchor_lang::prelude::*;

use crate::errors::KittyError;
use crate::events::PolicyUpdated;
use crate::state::*;

#[derive(Accounts)]
pub struct SetPolicy<'info> {
    pub admin: Signer<'info>,
    #[account(
        mut,
        has_one = admin @ KittyError::Unauthorized,
        seeds = [CLUB_SEED, club.club_id.to_le_bytes().as_ref()],
        bump = club.bump
    )]
    pub club: Account<'info, Club>,
}

pub fn handler(
    ctx: Context<SetPolicy>,
    approvers: Option<Vec<Pubkey>>,
    threshold: Option<u8>,
    auto_pay_limit: Option<u64>,
    agent: Option<Pubkey>,
) -> Result<()> {
    let club = &mut ctx.accounts.club;

    // Validate the resulting policy as a whole before changing anything.
    let new_threshold = threshold.unwrap_or(club.threshold);
    let new_approvers = approvers.as_ref().unwrap_or(&club.approvers);
    Club::validate_policy(new_approvers, new_threshold)?;

    if let Some(new_approvers) = approvers {
        // Bitmap positions depend on list order, so any change (even a reorder) bumps the epoch.
        if new_approvers != club.approvers {
            club.approver_epoch = club
                .approver_epoch
                .checked_add(1)
                .ok_or(KittyError::MathOverflow)?;
            club.approvers = new_approvers;
        }
    }
    club.threshold = new_threshold;
    if let Some(limit) = auto_pay_limit {
        club.auto_pay_limit = limit;
    }
    if let Some(agent) = agent {
        club.agent = agent;
    }

    emit!(PolicyUpdated {
        club: club.key(),
        approvers: club.approvers.clone(),
        threshold: club.threshold,
        auto_pay_limit: club.auto_pay_limit,
        agent: club.agent,
        approver_epoch: club.approver_epoch,
        ts: Clock::get()?.unix_timestamp,
    });
    Ok(())
}
