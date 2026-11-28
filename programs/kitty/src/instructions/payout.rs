use anchor_lang::prelude::*;
use anchor_spl::associated_token::{self, AssociatedToken, Create};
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
    /// Unchecked: the account constraint pinned its address to the payee's ATA.
    pub payee_ata: &'a UncheckedAccount<'info>,
    pub payee: &'a UncheckedAccount<'info>,
    /// Whoever pays the rent if the payee's token account has to be created.
    pub payer: AccountInfo<'info>,
    pub token_program: &'a Interface<'info, TokenInterface>,
    pub associated_token_program: &'a Program<'info, AssociatedToken>,
    pub system_program: &'a Program<'info, System>,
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
            payee,
            payer,
            token_program,
            associated_token_program,
            system_program,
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

        // The payee's token account is created only now, when money actually moves.
        associated_token::create_idempotent(CpiContext::new(
            associated_token_program.key(),
            Create {
                payer,
                associated_token: payee_ata.to_account_info(),
                authority: payee.to_account_info(),
                mint: mint.to_account_info(),
                system_program: system_program.to_account_info(),
                token_program: token_program.to_account_info(),
            },
        ))?;
        {
            // Token and Token-2022 accounts share the prefix layout: mint (0..32), owner (32..64).
            let data = payee_ata.try_borrow_data()?;
            require!(data.len() >= 165, KittyError::Unauthorized);
            require!(data[0..32] == mint.key().to_bytes(), KittyError::WrongMint);
            require!(data[32..64] == claim.payee.to_bytes(), KittyError::Unauthorized);
        }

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
