use anchor_lang::prelude::*;

use crate::errors::KittyError;
use crate::events::BudgetSet;
use crate::state::*;

#[derive(Accounts)]
#[instruction(category_id: u8)]
pub struct SetBudget<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(
        has_one = admin @ KittyError::Unauthorized,
        seeds = [CLUB_SEED, club.club_id.to_le_bytes().as_ref()],
        bump = club.bump
    )]
    pub club: Account<'info, Club>,
    #[account(
        init_if_needed,
        payer = admin,
        space = 8 + Budget::INIT_SPACE,
        seeds = [BUDGET_SEED, club.key().as_ref(), &[category_id]],
        bump
    )]
    pub budget: Account<'info, Budget>,
    pub system_program: Program<'info, System>,
}

pub fn handler(
    ctx: Context<SetBudget>,
    category_id: u8,
    name: String,
    cap: u64,
    period_secs: i64,
) -> Result<()> {
    require!(name.len() <= MAX_BUDGET_NAME, KittyError::NameTooLong);
    require!(period_secs >= 0, KittyError::InvalidAmount);

    let ts = Clock::get()?.unix_timestamp;
    let club = ctx.accounts.club.key();
    let budget = &mut ctx.accounts.budget;
    // A freshly created account is all zeroes, so `club` is still the default key.
    if budget.club == Pubkey::default() {
        budget.club = club;
        budget.category_id = category_id;
        budget.spent = 0;
        budget.period_start = ts;
        budget.bump = ctx.bumps.budget;
    }
    // Updates keep `spent` and `period_start`: re-setting a cap does not refill it.
    budget.name = name.clone();
    budget.cap = cap;
    budget.period_secs = period_secs;

    emit!(BudgetSet {
        club,
        category_id,
        name,
        cap,
        period_secs,
        ts
    });
    Ok(())
}
