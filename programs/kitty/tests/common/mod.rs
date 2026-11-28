//! Shared LiteSVM harness for the Kitty program tests.
//!
//! `Env` owns a LiteSVM instance with the compiled program (`target/deploy/kitty.so`), a
//! 6-decimal "USDC" mint, and one funded keypair per role. Every instruction has a thin
//! method that builds the accounts the way a client would and returns the raw result, so a
//! test reads like the scenario it checks.
#![allow(dead_code, clippy::result_large_err)]

use anchor_lang::{
    prelude::Pubkey, AccountDeserialize, AccountSerialize, Event, InstructionData, ToAccountMetas,
};
use anchor_spl::associated_token::get_associated_token_address_with_program_id;
use base64::{engine::general_purpose::STANDARD, Engine};
use kitty::{accounts, errors::KittyError, instruction, state::*};
use litesvm::{
    types::{FailedTransactionMetadata, TransactionMetadata},
    LiteSVM,
};
use solana_account::Account;
use solana_address::Address;
use solana_clock::Clock;
use solana_instruction::{account_meta::AccountMeta, error::InstructionError, Instruction};
use solana_keypair::Keypair;
use solana_signer::Signer;
use solana_transaction::Transaction;
use solana_transaction_error::TransactionError;

pub const USDC: u64 = 1_000_000;
pub const T0: i64 = 1_700_000_000;
/// The budget category created by `Env::with_club`.
pub const CAT: u8 = 1;
pub const APPROVE: u8 = 0;
pub const FLAG: u8 = 1;

pub type TxResult = Result<TransactionMetadata, FailedTransactionMetadata>;

pub fn addr(p: &Pubkey) -> Address {
    Address::from(p.to_bytes())
}
pub fn pk(a: &Address) -> Pubkey {
    Pubkey::from(a.to_bytes())
}
/// A recognisable 32-byte value, used for receipt fingerprints and hashes.
pub fn h(n: u8) -> [u8; 32] {
    [n; 32]
}

// ---------------------------------------------------------------------------------------------
// Roles
// ---------------------------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Who {
    Admin,
    Agent,
    /// The three approvers of the default club (threshold 2 of 3).
    A0,
    A1,
    A2,
    /// The club member the default scenario revolves around.
    Alice,
    /// Where Alice's payouts go. Never signs anything.
    AlicePayout,
    Outsider,
    /// Funds the vault.
    Sponsor,
}
use Who::*;

const ROLES: [Who; 9] = [
    Admin,
    Agent,
    A0,
    A1,
    A2,
    Alice,
    AlicePayout,
    Outsider,
    Sponsor,
];

pub struct ClubParams {
    pub name: String,
    pub approvers: Vec<Pubkey>,
    pub threshold: u8,
    pub auto_pay_limit: u64,
    pub agent: Pubkey,
}

// ---------------------------------------------------------------------------------------------
// PDAs
// ---------------------------------------------------------------------------------------------

pub fn club_pda(club_id: u64) -> Pubkey {
    Pubkey::find_program_address(&[CLUB_SEED, &club_id.to_le_bytes()], &kitty::ID).0
}
pub fn vault_pda(club: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[VAULT_SEED, club.as_ref()], &kitty::ID).0
}
pub fn budget_pda(club: &Pubkey, category_id: u8) -> Pubkey {
    Pubkey::find_program_address(&[BUDGET_SEED, club.as_ref(), &[category_id]], &kitty::ID).0
}
pub fn member_pda(club: &Pubkey, wallet: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[MEMBER_SEED, club.as_ref(), wallet.as_ref()], &kitty::ID).0
}
pub fn claim_pda(club: &Pubkey, claim_id: u64) -> Pubkey {
    Pubkey::find_program_address(
        &[CLAIM_SEED, club.as_ref(), &claim_id.to_le_bytes()],
        &kitty::ID,
    )
    .0
}
pub fn receipt_pda(fingerprint: &[u8; 32]) -> Pubkey {
    Pubkey::find_program_address(&[RECEIPT_SEED, fingerprint.as_ref()], &kitty::ID).0
}

// ---------------------------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------------------------

pub struct Env {
    pub svm: LiteSVM,
    pub token_program: Pubkey,
    pub mint: Pubkey,
    /// The club the helper methods act on.
    pub club_id: u64,
    keys: Vec<Keypair>,
}

impl Env {
    /// An empty world on the classic SPL Token program: the kitty program, funded roles, a mint.
    pub fn new() -> Self {
        Self::with_token_program(anchor_spl::token::ID)
    }

    pub fn with_token_program(token_program: Pubkey) -> Self {
        let mut svm = LiteSVM::new();
        let so = concat!(env!("CARGO_MANIFEST_DIR"), "/../../target/deploy/kitty.so");
        svm.add_program_from_file(addr(&kitty::ID), so)
            .expect("run `anchor build` first (target/deploy/kitty.so missing)");
        let mut clock = svm.get_sysvar::<Clock>();
        clock.unix_timestamp = T0;
        svm.set_sysvar(&clock);

        let keys: Vec<Keypair> = ROLES.iter().map(|_| Keypair::new()).collect();
        for who in ROLES.iter().filter(|w| **w != AlicePayout) {
            svm.airdrop(&keys[*who as usize].pubkey(), 100_000_000_000)
                .unwrap();
        }

        let mut env = Env {
            svm,
            token_program,
            mint: Pubkey::new_unique(),
            club_id: 1,
            keys,
        };
        // 1,000,000 "USDC" in the sponsor's hands; the vault is funded from there.
        let supply = 1_000_000 * USDC;
        env.mint = env.new_mint(supply);
        env.set_token_account(&env.pk(Sponsor), supply);
        env
    }

    /// A fully set-up club: 2-of-3 approvers, 50 USDC auto-pay limit, a 500 USDC "Events"
    /// budget (never resets), one member, and 1,000 USDC in the vault.
    pub fn with_club() -> Self {
        let mut e = Self::new();
        e.setup_club();
        e
    }

    pub fn setup_club(&mut self) {
        let params = self.club_params();
        ok(self.init_club(&params));
        ok(self.set_budget(Admin, CAT, "Events", 500 * USDC, 0));
        ok(self.add_member(Admin, self.pk(Alice), self.pk(AlicePayout)));
        ok(self.deposit(Sponsor, 1_000 * USDC));
    }

    pub fn club_params(&self) -> ClubParams {
        ClubParams {
            name: "Robotics Club".into(),
            approvers: vec![self.pk(A0), self.pk(A1), self.pk(A2)],
            threshold: 2,
            auto_pay_limit: 50 * USDC,
            agent: self.pk(Agent),
        }
    }

    // ---- identities and addresses ----------------------------------------------------------

    pub fn kp(&self, who: Who) -> &Keypair {
        &self.keys[who as usize]
    }
    pub fn pk(&self, who: Who) -> Pubkey {
        pk(&self.kp(who).pubkey())
    }
    pub fn club_key(&self) -> Pubkey {
        club_pda(self.club_id)
    }
    pub fn vault(&self) -> Pubkey {
        vault_pda(&self.club_key())
    }
    pub fn ata(&self, owner: &Pubkey) -> Pubkey {
        get_associated_token_address_with_program_id(owner, &self.mint, &self.token_program)
    }
    pub fn claim_key(&self, claim_id: u64) -> Pubkey {
        claim_pda(&self.club_key(), claim_id)
    }

    // ---- reading state ---------------------------------------------------------------------

    fn account<T: AccountDeserialize>(&self, key: &Pubkey) -> T {
        let acc = self
            .svm
            .get_account(&addr(key))
            .expect("account does not exist");
        T::try_deserialize(&mut acc.data.as_slice()).expect("account does not deserialize")
    }
    pub fn exists(&self, key: &Pubkey) -> bool {
        self.svm
            .get_account(&addr(key))
            .is_some_and(|a| a.lamports > 0)
    }
    pub fn club(&self) -> Club {
        self.account(&self.club_key())
    }
    pub fn budget(&self, category_id: u8) -> Budget {
        self.account(&budget_pda(&self.club_key(), category_id))
    }
    pub fn member(&self, wallet: &Pubkey) -> Member {
        self.account(&member_pda(&self.club_key(), wallet))
    }
    pub fn claim(&self, claim_id: u64) -> Claim {
        self.account(&self.claim_key(claim_id))
    }
    pub fn receipt(&self, fingerprint: &[u8; 32]) -> ReceiptSeen {
        self.account(&receipt_pda(fingerprint))
    }
    /// Token balance of any token account (0 if it does not exist yet).
    pub fn balance(&self, token_account: &Pubkey) -> u64 {
        self.svm.get_account(&addr(token_account)).map_or(0, |a| {
            u64::from_le_bytes(a.data[64..72].try_into().unwrap())
        })
    }
    /// Owner (authority) recorded on a token account.
    pub fn token_authority(&self, token_account: &Pubkey) -> Pubkey {
        let acc = self
            .svm
            .get_account(&addr(token_account))
            .expect("token account exists");
        Pubkey::try_from(&acc.data[32..64]).unwrap()
    }
    pub fn vault_balance(&self) -> u64 {
        self.balance(&self.vault())
    }
    pub fn payout_balance(&self) -> u64 {
        self.balance(&self.ata(&self.pk(AlicePayout)))
    }

    pub fn warp_to(&mut self, unix_timestamp: i64) {
        let mut clock = self.svm.get_sysvar::<Clock>();
        clock.unix_timestamp = unix_timestamp;
        self.svm.set_sysvar(&clock);
    }
    pub fn now(&self) -> i64 {
        self.svm.get_sysvar::<Clock>().unix_timestamp
    }

    /// A second mint (6 decimals) with a funded sponsor account, for wrong-mint tests.
    pub fn other_mint(&mut self) -> (Pubkey, Pubkey) {
        let mint = self.new_mint(1_000 * USDC);
        let ata = get_associated_token_address_with_program_id(
            &self.pk(Sponsor),
            &mint,
            &self.token_program,
        );
        let data = token_account_data(&mint, &self.pk(Sponsor), 1_000 * USDC);
        self.set_raw(&ata, data);
        (mint, ata)
    }

    /// Create `owner`'s (empty) associated token account for the club mint.
    pub fn create_ata(&mut self, owner: &Pubkey) -> Pubkey {
        self.set_token_account(owner, 0)
    }

    /// Write a 6-decimal mint straight into the SVM and return its address.
    fn new_mint(&mut self, supply: u64) -> Pubkey {
        let mint = Pubkey::new_unique();
        let mut data = vec![0u8; 82];
        data[0..4].copy_from_slice(&1u32.to_le_bytes()); // mint authority: Some(..)
        data[4..36].copy_from_slice(self.pk(Admin).as_ref());
        data[36..44].copy_from_slice(&supply.to_le_bytes());
        data[44] = 6; // decimals
        data[45] = 1; // is_initialized
        self.set_raw(&mint, data);
        mint
    }

    /// Write `owner`'s associated token account for the club mint, holding `amount`.
    fn set_token_account(&mut self, owner: &Pubkey, amount: u64) -> Pubkey {
        let ata = self.ata(owner);
        let data = token_account_data(&self.mint, owner, amount);
        self.set_raw(&ata, data);
        ata
    }

    fn set_raw(&mut self, key: &Pubkey, data: Vec<u8>) {
        let lamports = self.svm.minimum_balance_for_rent_exemption(data.len());
        let owner = addr(&self.token_program);
        let account = Account {
            lamports,
            data,
            owner,
            executable: false,
            rent_epoch: 0,
        };
        self.svm.set_account(addr(key), account).unwrap();
    }

    // ---- instructions (signer first) -------------------------------------------------------

    pub fn init_club(&mut self, p: &ClubParams) -> TxResult {
        let club = self.club_key();
        let ix = build(
            accounts::InitClub {
                admin: self.pk(Admin),
                club,
                mint: self.mint,
                vault: vault_pda(&club),
                token_program: self.token_program,
                system_program: anchor_lang::system_program::ID,
            },
            instruction::InitClub {
                club_id: self.club_id,
                name: p.name.clone(),
                approvers: p.approvers.clone(),
                threshold: p.threshold,
                auto_pay_limit: p.auto_pay_limit,
                agent: p.agent,
            },
        );
        send(&mut self.svm, ix, &self.keys[Admin as usize])
    }

    pub fn set_budget(
        &mut self,
        who: Who,
        category_id: u8,
        name: &str,
        cap: u64,
        period_secs: i64,
    ) -> TxResult {
        let club = self.club_key();
        let ix = build(
            accounts::SetBudget {
                admin: self.pk(who),
                club,
                budget: budget_pda(&club, category_id),
                system_program: anchor_lang::system_program::ID,
            },
            instruction::SetBudget {
                category_id,
                name: name.into(),
                cap,
                period_secs,
            },
        );
        send(&mut self.svm, ix, &self.keys[who as usize])
    }

    pub fn add_member(&mut self, who: Who, wallet: Pubkey, payout: Pubkey) -> TxResult {
        let club = self.club_key();
        let ix = build(
            accounts::AddMember {
                admin: self.pk(who),
                club,
                member: member_pda(&club, &wallet),
                system_program: anchor_lang::system_program::ID,
            },
            instruction::AddMember { wallet, payout },
        );
        send(&mut self.svm, ix, &self.keys[who as usize])
    }

    pub fn set_member_active(&mut self, who: Who, wallet: Pubkey, active: bool) -> TxResult {
        let club = self.club_key();
        let ix = build(
            accounts::SetMemberActive {
                admin: self.pk(who),
                club,
                member: member_pda(&club, &wallet),
            },
            instruction::SetMemberActive { active },
        );
        send(&mut self.svm, ix, &self.keys[who as usize])
    }

    /// Deposit from the role's own ATA of the club mint.
    pub fn deposit(&mut self, who: Who, amount: u64) -> TxResult {
        let (mint, from) = (self.mint, self.ata(&self.pk(who)));
        self.deposit_with(who, mint, from, amount)
    }

    pub fn deposit_with(
        &mut self,
        who: Who,
        mint: Pubkey,
        depositor_ata: Pubkey,
        amount: u64,
    ) -> TxResult {
        let club = self.club_key();
        let ix = build(
            accounts::Deposit {
                depositor: self.pk(who),
                club,
                mint,
                depositor_ata,
                vault: vault_pda(&club),
                token_program: self.token_program,
            },
            instruction::Deposit { amount },
        );
        send(&mut self.svm, ix, &self.keys[who as usize])
    }

    /// File a claim for `member_wallet`; the claim id is the club's current `claim_count`.
    pub fn submit(
        &mut self,
        who: Who,
        member_wallet: Pubkey,
        amount: u64,
        category_id: u8,
        fingerprint: [u8; 32],
    ) -> TxResult {
        let club = self.club_key();
        let claim_id = self.club().claim_count;
        let ix = build(
            accounts::SubmitClaim {
                submitter: self.pk(who),
                club,
                member: member_pda(&club, &member_wallet),
                budget: budget_pda(&club, category_id),
                claim: claim_pda(&club, claim_id),
                receipt_seen: receipt_pda(&fingerprint),
                system_program: anchor_lang::system_program::ID,
            },
            instruction::SubmitClaim {
                amount,
                category_id,
                receipt_hash: h(0xAA),
                fingerprint,
            },
        );
        send(&mut self.svm, ix, &self.keys[who as usize])
    }

    /// Submit as the member for the default member, claim id returned.
    pub fn submit_ok(&mut self, amount: u64, fingerprint: [u8; 32]) -> u64 {
        let id = self.club().claim_count;
        ok(self.submit(Alice, self.pk(Alice), amount, CAT, fingerprint));
        id
    }

    pub fn attest(&mut self, who: Who, claim_id: u64, decision: u8, risk_score: u8) -> TxResult {
        let payee = self.claim(claim_id).payee;
        let payee_ata = self.ata(&payee);
        self.attest_with(who, claim_id, decision, risk_score, payee, payee_ata)
    }

    /// Like `attest`, but lets a test pass the wrong payee / payee token account.
    pub fn attest_with(
        &mut self,
        who: Who,
        claim_id: u64,
        decision: u8,
        risk_score: u8,
        payee: Pubkey,
        payee_ata: Pubkey,
    ) -> TxResult {
        let club = self.club_key();
        let category_id = self.claim(claim_id).category_id;
        let ix = build(
            accounts::AgentAttest {
                agent: self.pk(who),
                club,
                claim: claim_pda(&club, claim_id),
                budget: budget_pda(&club, category_id),
                mint: self.mint,
                vault: vault_pda(&club),
                payee,
                payee_ata,
                token_program: self.token_program,
                associated_token_program: anchor_spl::associated_token::ID,
                system_program: anchor_lang::system_program::ID,
            },
            instruction::AgentAttest {
                decision,
                risk_score,
                verdict_hash: h(0xBB),
            },
        );
        send(&mut self.svm, ix, &self.keys[who as usize])
    }

    pub fn approve(&mut self, who: Who, claim_id: u64) -> TxResult {
        let payee = self.claim(claim_id).payee;
        let payee_ata = self.ata(&payee);
        self.approve_with(who, claim_id, payee, payee_ata)
    }

    pub fn approve_with(
        &mut self,
        who: Who,
        claim_id: u64,
        payee: Pubkey,
        payee_ata: Pubkey,
    ) -> TxResult {
        let club = self.club_key();
        let category_id = self.claim(claim_id).category_id;
        let ix = build(
            accounts::ApproveClaim {
                approver: self.pk(who),
                club,
                claim: claim_pda(&club, claim_id),
                budget: budget_pda(&club, category_id),
                mint: self.mint,
                vault: vault_pda(&club),
                payee,
                payee_ata,
                token_program: self.token_program,
                associated_token_program: anchor_spl::associated_token::ID,
                system_program: anchor_lang::system_program::ID,
            },
            instruction::ApproveClaim {},
        );
        send(&mut self.svm, ix, &self.keys[who as usize])
    }

    pub fn reject(&mut self, who: Who, claim_id: u64, reason_code: u8) -> TxResult {
        let club = self.club_key();
        let ix = build(
            accounts::RejectClaim {
                signer: self.pk(who),
                club,
                claim: claim_pda(&club, claim_id),
            },
            instruction::RejectClaim { reason_code },
        );
        send(&mut self.svm, ix, &self.keys[who as usize])
    }

    pub fn set_policy(
        &mut self,
        who: Who,
        approvers: Option<Vec<Pubkey>>,
        threshold: Option<u8>,
        auto_pay_limit: Option<u64>,
        agent: Option<Pubkey>,
    ) -> TxResult {
        let ix = build(
            accounts::SetPolicy {
                admin: self.pk(who),
                club: self.club_key(),
            },
            instruction::SetPolicy {
                approvers,
                threshold,
                auto_pay_limit,
                agent,
            },
        );
        send(&mut self.svm, ix, &self.keys[who as usize])
    }

    pub fn set_daily_auto_cap(&mut self, who: Who, cap: u64) -> TxResult {
        let ix = build(
            accounts::SetDailyAutoCap {
                admin: self.pk(who),
                club: self.club_key(),
            },
            instruction::SetDailyAutoCap { cap },
        );
        send(&mut self.svm, ix, &self.keys[who as usize])
    }

    /// Rewrite the Club account directly (to reach states that are impractical to build up).
    pub fn poke_club(&mut self, f: impl FnOnce(&mut Club)) {
        let key = self.club_key();
        let mut club = self.club();
        f(&mut club);
        let mut acc = self.svm.get_account(&addr(&key)).unwrap();
        let mut data = Vec::new();
        club.try_serialize(&mut data).unwrap();
        acc.data[..data.len()].copy_from_slice(&data);
        self.svm.set_account(addr(&key), acc).unwrap();
    }

    pub fn lamports(&self, key: &Pubkey) -> u64 {
        self.svm.get_balance(&addr(key)).unwrap_or(0)
    }

    pub fn set_paused(&mut self, who: Who, paused: bool) -> TxResult {
        let ix = build(
            accounts::SetPaused {
                signer: self.pk(who),
                club: self.club_key(),
            },
            instruction::SetPaused { paused },
        );
        send(&mut self.svm, ix, &self.keys[who as usize])
    }
}

// ---------------------------------------------------------------------------------------------
// Transactions and assertions
// ---------------------------------------------------------------------------------------------

/// A 165-byte initialised SPL token account (same layout for Token and Token-2022).
fn token_account_data(mint: &Pubkey, owner: &Pubkey, amount: u64) -> Vec<u8> {
    let mut data = vec![0u8; 165];
    data[0..32].copy_from_slice(mint.as_ref());
    data[32..64].copy_from_slice(owner.as_ref());
    data[64..72].copy_from_slice(&amount.to_le_bytes());
    data[108] = 1; // state: Initialized
    data
}

fn build(accounts: impl ToAccountMetas, data: impl InstructionData) -> Instruction {
    Instruction {
        program_id: addr(&kitty::ID),
        accounts: accounts
            .to_account_metas(None)
            .into_iter()
            .map(|m| AccountMeta {
                pubkey: addr(&m.pubkey),
                is_signer: m.is_signer,
                is_writable: m.is_writable,
            })
            .collect(),
        data: data.data(),
    }
}

/// One-instruction transaction signed (and paid for) by `signer`.
fn send(svm: &mut LiteSVM, ix: Instruction, signer: &Keypair) -> TxResult {
    let tx = Transaction::new_signed_with_payer(
        &[ix],
        Some(&signer.pubkey()),
        &[signer],
        svm.latest_blockhash(),
    );
    let result = svm.send_transaction(tx);
    // A fresh blockhash per transaction, so repeating an identical instruction is not "AlreadyProcessed".
    svm.expire_blockhash();
    result
}

/// Unwrap a successful transaction, printing the program logs if it failed.
pub fn ok(result: TxResult) -> TransactionMetadata {
    result.unwrap_or_else(|f| {
        panic!(
            "transaction failed: {:?}\n{}",
            f.err,
            f.meta.logs.join("\n")
        )
    })
}

fn custom_code(f: &FailedTransactionMetadata) -> Option<u32> {
    match &f.err {
        TransactionError::InstructionError(_, InstructionError::Custom(code)) => Some(*code),
        _ => None,
    }
}

/// Assert the transaction failed with the given Kitty error.
pub fn err(result: TxResult, expected: KittyError) {
    let f = result.expect_err("expected the transaction to fail, but it succeeded");
    // Anchor custom errors start at 6000, in declaration order.
    let want = 6000 + expected as u32;
    assert_eq!(
        custom_code(&f),
        Some(want),
        "expected {expected:?} ({want}), got {:?}\n{}",
        f.err,
        f.meta.logs.join("\n")
    );
}

/// Assert the transaction failed with the given built-in Anchor error (constraint, account...).
pub fn err_anchor(result: TxResult, expected: anchor_lang::error::ErrorCode) {
    let f = result.expect_err("expected the transaction to fail, but it succeeded");
    let want = expected as u32;
    assert_eq!(
        custom_code(&f),
        Some(want),
        "expected {expected:?} ({want}), got {:?}\n{}",
        f.err,
        f.meta.logs.join("\n")
    );
}

/// Assert the transaction failed (for any reason) and that the logs mention `needle`.
pub fn err_logs(result: TxResult, needle: &str) {
    let f = result.expect_err("expected the transaction to fail, but it succeeded");
    let logs = f.meta.logs.join("\n");
    assert!(
        logs.contains(needle),
        "expected logs to contain {needle:?}, got {:?}\n{logs}",
        f.err
    );
}

/// Decode every `emit!`-ed event of type `E` from a transaction's logs.
pub fn events<E: Event>(meta: &TransactionMetadata) -> Vec<E> {
    meta.logs
        .iter()
        .filter_map(|line| line.strip_prefix("Program data: "))
        .filter_map(|b64| STANDARD.decode(b64).ok())
        .filter(|data| data.starts_with(E::DISCRIMINATOR))
        .map(|data| E::deserialize(&mut &data[E::DISCRIMINATOR.len()..]).expect("event decodes"))
        .collect()
}
