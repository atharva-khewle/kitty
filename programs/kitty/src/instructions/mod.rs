// Every instruction module exposes a `handler`; they are only ever called by full path.
#![allow(ambiguous_glob_reexports)]

pub mod add_member;
pub mod agent_attest;
pub mod approve_claim;
pub mod deposit;
pub mod init_club;
pub mod payout;
pub mod reject_claim;
pub mod set_budget;
pub mod set_daily_auto_cap;
pub mod set_member_active;
pub mod set_paused;
pub mod set_policy;
pub mod settle_deal;
pub mod submit_claim;

pub use add_member::*;
pub use agent_attest::*;
pub use approve_claim::*;
pub use deposit::*;
pub use init_club::*;
pub use reject_claim::*;
pub use set_budget::*;
pub use set_daily_auto_cap::*;
pub use set_member_active::*;
pub use set_paused::*;
pub use set_policy::*;
pub use settle_deal::*;
pub use submit_claim::*;
