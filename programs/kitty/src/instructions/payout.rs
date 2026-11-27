use anchor_lang::prelude::*;
use anchor_spl::token_interface::{self, Mint, TokenAccount, TokenInterface, TransferChecked};

use crate::errors::KittyError;
use crate::events::ClaimPaid;
use crate::state::*;

/// The accounts a payout touches. Shared by `agent_attest` (auto-pay) and `approve_claim`.
pub struct Payout<'a, 'info> {
    pub club: &'a mut Account<'info, Club>,
    pub claim: &'a mut Account<'info, Claim>,
    pub budget: &'a mut Account<'info, Budget>,
    pub mint: &'a InterfaceAccount<'info, Mint>,
    pub vault: &'a InterfaceAccount<'info, TokenAccount>,
    pub payee_ata: &'a InterfaceAccount<'info, TokenAccount>,
    pub token_program: &'a Interface<'info, TokenInterface>,
}

impl Payout<'_, '_> {
    /// Pay `claim.amount` from the vault to the payee's token account and mark the
    /// claim `Paid`. The callers have already checked who is allowed to trigger it.
    ///
    /// 1. roll the budget period if it has elapsed
    /// 2. require `spent + amount <= cap`
    /// 3. `transfer_checked` vault -> payee ATA, signed by the club PDA
    /// 4. update `budget.spent`, `club.total_paid`, claim status and timestamps
    pub fn execute(self, via_auto: bool) -> Result<()> {
        let Payout {
            club,
            claim,
            budget,
            mint,
            vault,
            payee_ata,
            token_program,
        } = self;
        let now = Clock::get()?.unix_timestamp;
        let amount = claim.amount;

        budget.roll(now)?;
        let spent = budget
            .spent
            .checked_add(amount)
            .ok_or(KittyError::MathOverflow)?;
        require!(spent <= budget.cap, KittyError::BudgetExceeded);
        let total_paid = club
            .total_paid
            .checked_add(amount)
            .ok_or(KittyError::MathOverflow)?;

        let club_id = club.club_id.to_le_bytes();
        let bump = [club.bump];
        let signer_seeds: &[&[&[u8]]] = &[&[CLUB_SEED, &club_id, &bump]];
        token_interface::transfer_checked(
            CpiContext::new_with_signer(
                token_program.key(),
                TransferChecked {
                    from: vault.to_account_info(),
                    mint: mint.to_account_info(),
                    to: payee_ata.to_account_info(),
                    authority: club.to_account_info(),
                },
                signer_seeds,
            ),
            amount,
            mint.decimals,
        )?;

        budget.spent = spent;
        club.total_paid = total_paid;
        claim.status = ClaimStatus::Paid;
        claim.paid_at = now;
        claim.decided_at = now;

        emit!(ClaimPaid {
            club: club.key(),
            claim: claim.key(),
            amount,
            payee: claim.payee,
            via_auto,
            ts: now,
        });
        Ok(())
    }
}
