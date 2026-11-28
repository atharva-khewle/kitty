use anchor_lang::prelude::*;

use crate::errors::KittyError;

pub const MAX_APPROVERS: usize = 5;
pub const MAX_CLUB_NAME: usize = 32;
pub const MAX_BUDGET_NAME: usize = 24;
pub const SECS_PER_DAY: i64 = 86_400;

pub const CLUB_SEED: &[u8] = b"club";
pub const VAULT_SEED: &[u8] = b"vault";
pub const BUDGET_SEED: &[u8] = b"budget";
pub const MEMBER_SEED: &[u8] = b"member";
pub const CLAIM_SEED: &[u8] = b"claim";
pub const RECEIPT_SEED: &[u8] = b"receipt";

/// A club treasury. The `Club` PDA is the authority of the vault token account.
#[account]
#[derive(InitSpace)]
pub struct Club {
    pub club_id: u64,
    /// Sets policy, budgets and members. Never touches funds directly.
    pub admin: Pubkey,
    /// Off-chain AI agent: may relay `submit_claim`, attest, and auto-pay small claims.
    pub agent: Pubkey,
    pub mint: Pubkey,
    pub vault: Pubkey,
    #[max_len(MAX_APPROVERS)]
    pub approvers: Vec<Pubkey>,
    /// Approvals (out of `approvers`) needed to pay a claim by hand.
    pub threshold: u8,
    /// Bumped whenever the approver set changes; stale claim approvals are discarded.
    pub approver_epoch: u32,
    /// Largest claim (in mint base units) the agent may pay on its own.
    pub auto_pay_limit: u64,
    pub paused: bool,
    pub claim_count: u64,
    pub member_count: u32,
    pub total_deposited: u64,
    pub total_paid: u64,
    #[max_len(MAX_CLUB_NAME)]
    pub name: String,
    pub bump: u8,
    pub vault_bump: u8,
    /// Club-wide ceiling on what the agent may auto-pay per UTC day. 0 = no cap (default).
    pub daily_auto_cap: u64,
    /// Unix day index (`unix_timestamp / 86_400`) that `auto_spent_today` belongs to.
    pub auto_day: i64,
    /// Auto-paid so far on `auto_day`. Human `approve_claim` payouts never count.
    pub auto_spent_today: u64,
}

impl Club {
    /// `(day, spent)` of the auto-pay counter as it would be at `now`, rolling the day lazily.
    pub fn auto_rolled(&self, now: i64) -> (i64, u64) {
        let day = now.div_euclid(SECS_PER_DAY);
        if self.auto_day == day {
            (day, self.auto_spent_today)
        } else {
            (day, 0)
        }
    }

    /// Would auto-paying `amount` at `now` stay within the daily cap? Does not mutate.
    pub fn auto_has_room(&self, amount: u64, now: i64) -> Result<bool> {
        if self.daily_auto_cap == 0 {
            return Ok(true);
        }
        let (_, spent) = self.auto_rolled(now);
        let total = spent.checked_add(amount).ok_or(KittyError::MathOverflow)?;
        Ok(total <= self.daily_auto_cap)
    }

    /// Roll the day if needed and count an auto-payment of `amount`.
    pub fn record_auto_spend(&mut self, amount: u64, now: i64) -> Result<()> {
        let (day, spent) = self.auto_rolled(now);
        self.auto_spent_today = spent.checked_add(amount).ok_or(KittyError::MathOverflow)?;
        self.auto_day = day;
        Ok(())
    }

    /// Shared by `init_club` and `set_policy`.
    pub fn validate_policy(approvers: &[Pubkey], threshold: u8) -> Result<()> {
        require!(
            approvers.len() <= MAX_APPROVERS,
            KittyError::TooManyApprovers
        );
        for (i, a) in approvers.iter().enumerate() {
            require!(!approvers[..i].contains(a), KittyError::DuplicateApprover);
        }
        require!(
            threshold >= 1 && usize::from(threshold) <= approvers.len(),
            KittyError::InvalidThreshold
        );
        Ok(())
    }

    pub fn is_approver(&self, key: &Pubkey) -> bool {
        self.approvers.contains(key)
    }
}

/// Spending cap for one category, optionally resetting every `period_secs`.
#[account]
#[derive(InitSpace)]
pub struct Budget {
    pub club: Pubkey,
    pub category_id: u8,
    #[max_len(MAX_BUDGET_NAME)]
    pub name: String,
    pub cap: u64,
    pub spent: u64,
    pub period_start: i64,
    /// 0 = the budget never resets.
    pub period_secs: i64,
    pub bump: u8,
}

impl Budget {
    /// `(spent, period_start)` as they would be at `now`, rolling the period lazily.
    fn rolled(&self, now: i64) -> Result<(u64, i64)> {
        if self.period_secs <= 0 {
            return Ok((self.spent, self.period_start));
        }
        let period_end = self
            .period_start
            .checked_add(self.period_secs)
            .ok_or(KittyError::MathOverflow)?;
        if now < period_end {
            return Ok((self.spent, self.period_start));
        }
        let elapsed = now
            .checked_sub(self.period_start)
            .ok_or(KittyError::MathOverflow)?;
        let into_period = elapsed
            .checked_rem(self.period_secs)
            .ok_or(KittyError::MathOverflow)?;
        let start = now
            .checked_sub(into_period)
            .ok_or(KittyError::MathOverflow)?;
        Ok((0, start))
    }

    /// Start a new period if the current one has elapsed (spent resets to 0).
    pub fn roll(&mut self, now: i64) -> Result<()> {
        let (spent, start) = self.rolled(now)?;
        self.spent = spent;
        self.period_start = start;
        Ok(())
    }

    /// Would paying `amount` at `now` stay within the cap? Does not mutate.
    pub fn has_room(&self, amount: u64, now: i64) -> Result<bool> {
        let (spent, _) = self.rolled(now)?;
        let total = spent.checked_add(amount).ok_or(KittyError::MathOverflow)?;
        Ok(total <= self.cap)
    }
}

/// A person allowed to file claims. `payout` (the owner of the token account that
/// gets paid) is fixed by the admin, never by the member or the agent.
#[account]
#[derive(InitSpace)]
pub struct Member {
    pub club: Pubkey,
    pub wallet: Pubkey,
    pub payout: Pubkey,
    pub active: bool,
    pub added_at: i64,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum ClaimStatus {
    Submitted,
    AgentApproved,
    AgentFlagged,
    Paid,
    Rejected,
}

/// One reimbursement request.
#[account]
#[derive(InitSpace)]
pub struct Claim {
    pub club: Pubkey,
    pub claim_id: u64,
    /// The member's wallet.
    pub member: Pubkey,
    /// Copied from `Member.payout` at submission. Fixed for the life of the claim.
    pub payee: Pubkey,
    pub submitter: Pubkey,
    pub amount: u64,
    pub category_id: u8,
    pub receipt_hash: [u8; 32],
    pub fingerprint: [u8; 32],
    pub verdict_hash: [u8; 32],
    pub risk_score: u8,
    pub status: ClaimStatus,
    /// Bitmap over `club.approvers` (bit i = approver i has approved).
    pub approvals: u8,
    /// The `club.approver_epoch` the bitmap belongs to.
    pub approval_epoch: u32,
    pub created_at: i64,
    /// Last decision: agent verdict, then final human approval or rejection.
    pub decided_at: i64,
    pub paid_at: i64,
    pub bump: u8,
}

/// Global (cross-club) marker that a receipt fingerprint has been filed.
/// Created with `init`, so a second claim with the same fingerprint cannot be created.
#[account]
#[derive(InitSpace)]
pub struct ReceiptSeen {
    pub club: Pubkey,
    pub claim: Pubkey,
    pub bump: u8,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn budget(cap: u64, spent: u64, period_start: i64, period_secs: i64) -> Budget {
        Budget {
            club: Pubkey::default(),
            category_id: 0,
            name: String::new(),
            cap,
            spent,
            period_start,
            period_secs,
            bump: 0,
        }
    }

    #[test]
    fn never_resetting_budget_keeps_its_spend() {
        let mut b = budget(100, 60, 1_000, 0);
        b.roll(i64::MAX).unwrap();
        assert_eq!((b.spent, b.period_start), (60, 1_000));
    }

    #[test]
    fn period_rolls_on_the_original_grid() {
        let mut b = budget(100, 60, 1_000, 500);
        b.roll(1_499).unwrap(); // still inside [1000, 1500)
        assert_eq!((b.spent, b.period_start), (60, 1_000));
        b.roll(1_500).unwrap(); // exactly at the boundary: new period
        assert_eq!((b.spent, b.period_start), (0, 1_500));
        b.spent = 10;
        b.roll(3_260).unwrap(); // several periods later, aligned to the grid
        assert_eq!((b.spent, b.period_start), (0, 3_000));
    }

    #[test]
    fn has_room_respects_the_cap_and_rolls_virtually() {
        let b = budget(100, 60, 1_000, 500);
        assert!(b.has_room(40, 1_200).unwrap());
        assert!(!b.has_room(41, 1_200).unwrap());
        assert!(b.has_room(100, 1_500).unwrap()); // next period: spent counts as 0
        assert_eq!(b.spent, 60); // has_room does not mutate
    }

    #[test]
    fn budget_math_overflow_is_an_error() {
        let b = budget(u64::MAX, 1, 0, 0);
        assert!(b.has_room(u64::MAX, 0).is_err());
        let mut b = budget(10, 0, i64::MAX - 1, 10);
        assert!(b.roll(0).is_err()); // period_start + period_secs overflows
    }

    fn club() -> Club {
        Club {
            club_id: 0,
            admin: Pubkey::default(),
            agent: Pubkey::default(),
            mint: Pubkey::default(),
            vault: Pubkey::default(),
            approvers: vec![],
            threshold: 1,
            approver_epoch: 0,
            auto_pay_limit: 0,
            paused: false,
            claim_count: 0,
            member_count: 0,
            total_deposited: 0,
            total_paid: 0,
            name: String::new(),
            bump: 0,
            vault_bump: 0,
            daily_auto_cap: 100,
            auto_day: 10,
            auto_spent_today: 60,
        }
    }

    #[test]
    fn daily_auto_cap_rolls_by_day_and_zero_means_no_cap() {
        let mut c = club();
        let d10 = 10 * SECS_PER_DAY;
        assert!(c.auto_has_room(40, d10 + 5).unwrap());
        assert!(!c.auto_has_room(41, d10 + 5).unwrap());
        assert!(c.auto_has_room(100, d10 + SECS_PER_DAY).unwrap()); // next day: counts as 0
        assert_eq!((c.auto_day, c.auto_spent_today), (10, 60)); // no mutation
        c.record_auto_spend(30, d10 + 5).unwrap();
        assert_eq!((c.auto_day, c.auto_spent_today), (10, 90));
        c.record_auto_spend(7, d10 + SECS_PER_DAY * 3).unwrap();
        assert_eq!((c.auto_day, c.auto_spent_today), (13, 7));
        c.daily_auto_cap = 0;
        assert!(c.auto_has_room(u64::MAX, d10).unwrap());
    }

    #[test]
    fn daily_auto_cap_overflow_is_an_error() {
        let mut c = club();
        c.auto_spent_today = u64::MAX;
        assert!(c.auto_has_room(1, 10 * SECS_PER_DAY).is_err());
        assert!(c.record_auto_spend(1, 10 * SECS_PER_DAY).is_err());
    }

    #[test]
    fn policy_validation() {
        let keys: Vec<Pubkey> = (1..=6u8).map(|i| Pubkey::new_from_array([i; 32])).collect();
        assert!(Club::validate_policy(&keys[..5], 5).is_ok());
        assert!(Club::validate_policy(&keys[..1], 1).is_ok());
        assert!(Club::validate_policy(&keys[..6], 1).is_err()); // too many
        assert!(Club::validate_policy(&keys[..3], 0).is_err());
        assert!(Club::validate_policy(&keys[..3], 4).is_err());
        assert!(Club::validate_policy(&[], 1).is_err());
        assert!(Club::validate_policy(&[keys[0], keys[1], keys[0]], 1).is_err());
        // duplicate
    }
}
