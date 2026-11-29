use anchor_lang::prelude::*;

// Every event carries the `club` it belongs to and a unix timestamp `ts`.

#[event]
pub struct ClubCreated {
    pub club: Pubkey,
    pub club_id: u64,
    pub admin: Pubkey,
    pub agent: Pubkey,
    pub mint: Pubkey,
    pub vault: Pubkey,
    pub approvers: Vec<Pubkey>,
    pub threshold: u8,
    pub auto_pay_limit: u64,
    pub name: String,
    pub ts: i64,
}

#[event]
pub struct BudgetSet {
    pub club: Pubkey,
    pub category_id: u8,
    pub name: String,
    pub cap: u64,
    pub period_secs: i64,
    pub ts: i64,
}

#[event]
pub struct MemberAdded {
    pub club: Pubkey,
    pub wallet: Pubkey,
    pub payout: Pubkey,
    pub ts: i64,
}

#[event]
pub struct MemberUpdated {
    pub club: Pubkey,
    pub wallet: Pubkey,
    pub active: bool,
    pub ts: i64,
}

#[event]
pub struct Deposited {
    pub club: Pubkey,
    pub depositor: Pubkey,
    pub amount: u64,
    pub ts: i64,
}

#[event]
pub struct ClaimSubmitted {
    pub club: Pubkey,
    pub claim: Pubkey,
    pub claim_id: u64,
    pub member: Pubkey,
    pub payee: Pubkey,
    pub submitter: Pubkey,
    pub amount: u64,
    pub category_id: u8,
    pub receipt_hash: [u8; 32],
    pub fingerprint: [u8; 32],
    pub ts: i64,
}

#[event]
pub struct ClaimAttested {
    pub club: Pubkey,
    pub claim: Pubkey,
    pub decision: u8,
    pub risk_score: u8,
    pub verdict_hash: [u8; 32],
    pub auto_paid: bool,
    pub ts: i64,
    /// True when every other auto-pay guard held but the club-wide daily cap would be exceeded.
    pub cap_blocked: bool,
    /// `club.daily_auto_cap` (0 = no cap).
    pub daily_auto_cap: u64,
    /// Auto-paid so far today, including this claim if it was auto-paid.
    pub auto_spent_today: u64,
}

#[event]
pub struct ClaimApproved {
    pub club: Pubkey,
    pub claim: Pubkey,
    pub approver: Pubkey,
    /// Bitmap over `club.approvers`.
    pub approvals: u8,
    /// Number of set bits in `approvals`.
    pub approval_count: u8,
    pub ts: i64,
}

#[event]
pub struct ClaimPaid {
    pub club: Pubkey,
    pub claim: Pubkey,
    pub amount: u64,
    pub payee: Pubkey,
    pub via_auto: bool,
    pub ts: i64,
}

#[event]
pub struct ClaimRejected {
    pub club: Pubkey,
    pub claim: Pubkey,
    pub by: Pubkey,
    pub reason_code: u8,
    pub ts: i64,
}

#[event]
pub struct PolicyUpdated {
    pub club: Pubkey,
    pub approvers: Vec<Pubkey>,
    pub threshold: u8,
    pub auto_pay_limit: u64,
    pub agent: Pubkey,
    pub approver_epoch: u32,
    pub ts: i64,
}

#[event]
pub struct PauseSet {
    pub club: Pubkey,
    pub paused: bool,
    pub by: Pubkey,
    pub ts: i64,
}

#[event]
pub struct DailyAutoCapSet {
    pub club: Pubkey,
    pub cap: u64,
    pub by: Pubkey,
    pub ts: i64,
}

#[event]
pub struct DealSettled {
    pub club: Pubkey,
    pub counterparty: Pubkey,
    pub amount: u64,
    pub deal_id: [u8; 16],
    pub by: Pubkey,
    pub by_agent: bool,
    pub ts: i64,
}
