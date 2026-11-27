use anchor_lang::prelude::*;

#[error_code]
pub enum KittyError {
    #[msg("Signer is not allowed to perform this action")]
    Unauthorized,
    #[msg("Signer is not one of the club's approvers")]
    NotApprover,
    #[msg("Threshold must be between 1 and the number of approvers")]
    InvalidThreshold,
    #[msg("A club can have at most 5 approvers")]
    TooManyApprovers,
    #[msg("Approver list contains a duplicate key")]
    DuplicateApprover,
    #[msg("Name is too long")]
    NameTooLong,
    #[msg("Club is paused")]
    ClubPaused,
    #[msg("Amount must be greater than zero")]
    InvalidAmount,
    #[msg("Member is not active")]
    MemberInactive,
    #[msg("Claim is not in a valid status for this action")]
    InvalidStatus,
    #[msg("This approver already approved the claim")]
    AlreadyApproved,
    #[msg("Payment would exceed the category budget")]
    BudgetExceeded,
    #[msg("Arithmetic overflow")]
    MathOverflow,
    #[msg("Agent decision must be 0 (approve) or 1 (flag)")]
    InvalidDecision,
    #[msg("Risk score must be 0..=100")]
    InvalidRisk,
    #[msg("Token mint does not match the club mint")]
    WrongMint,
    #[msg("An approver cannot approve a claim filed for themselves")]
    SelfApproval,
}
