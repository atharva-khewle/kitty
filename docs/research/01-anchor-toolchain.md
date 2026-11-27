# 01 - Anchor / Solana toolchain research (as of 2026-11-28)

## 1. TL;DR

- **Current Anchor = 1.2.2.** Latest non-prerelease GitHub release of `otter-sec/anchor` is `v1.2.2` (published 2026-10-28). The official docs use 1.2.2 in all examples. High confidence.
- **Repo:** `github.com/otter-sec/anchor` is what the official docs and releases use. The `solana-install` script builds from the `solana-foundation/anchor` fork instead (pinned to 1.1.2). Do not mix them.
- **Install (Windows):** Official docs say Windows needs WSL. You have no WSL distro, so use Docker Desktop. Official verifiable-build image: `quay.io/ottersec/anchor:v1.2.2`. Docker Hub `solanafoundation/anchor` tags stop at `v1.0.2` (2026-05-02), so it is behind.
- **`solana-install.solana.workers.dev` script:** It runs non-interactively (apt/rustup/npx use `-y`). But it installs Rust, Solana `stable` (unpinned), Anchor 1.1.2 compiled from source, nvm, Node 24.10.0, Surfpool 1.4.0. Each step is `|| log_error`, so failures do not fail the script. Slow and fragile for a Dockerfile. Prefer the prebuilt image.
- **Anchor 1.0 breaking changes that matter:** `CpiContext` has no `program` field; `CpiContext::new(program_id: Pubkey, accounts)`. TS package is `@anchor-lang/core` (replaces `@coral-xyz/anchor`). `anchor test` defaults to Surfpool. IDL build fails on unsupported types (e.g. tuples). Duplicate mutable accounts need `#[account(mut, dup)]`.
- **Client:** Template `solana-foundation/templates/kit/nextjs-anchor` exists (Next.js + Anchor, `codama.json`, `anchor/` workspace, `app/`). Scaffold with `npx -y create-solana-dapp@latest -t solana-foundation/templates/kit/nextjs-anchor`.
- **Tests:** `anchor init` generates a LiteSVM template by default in 1.0.

## 2. Verified facts (with source and confidence)

| # | Fact | Source | Confidence |
|---|---|---|---|
| 2.1 | Anchor docs use `anchor-cli 1.2.2`, `avm install 1.2.2`, and `avm install latest` | https://www.anchor-lang.com/docs/installation (fetched) | High |
| 2.2 | Anchor repo referenced by docs is `https://github.com/otter-sec/anchor`. No solana-foundation repo referenced | same | High |
| 2.3 | Latest GitHub releases for otter-sec/anchor: `v1.2.2` (2026-10-28, not prerelease), `v1.2.1` (2026-10-06), `v0.32.3`, `v0.31.3`, `v0.30.4` (2026-11-03). No `v2` or `rc` in the 8 most recent bodies | https://api.github.com/repos/otter-sec/anchor/releases?per_page=8 (fetched) | High |
| 2.4 | Docs install flow: `cargo install --git https://github.com/otter-sec/anchor avm --force`, then `avm install latest && avm use latest`, then `avm install 1.2.2 && avm use 1.2.2`. Prebuilt binaries are not mentioned | docs installation page | High |
| 2.5 | Docs prerequisites: rustup Rust; Solana CLI via `sh -c "$(curl -sSfL https://release.anza.xyz/stable/install)"`; `agave-install update`. Windows requires WSL. Node + Yarn needed for TS test templates | docs installation page | High |
| 2.6 | Docker: Anchor publishes an image per version on Quay: `quay.io/ottersec/anchor:<version>`; example `docker pull quay.io/ottersec/anchor:v1.2.2`. Build: `anchor build --verifiable` (output `target/verifiable`). Deploy: `anchor program deploy --verifiable`. Verify: `anchor verify -p <lib-name> <program-id>`. Solana CLI version in image not stated | https://www.anchor-lang.com/docs/references/verifiable-builds (fetched) | High (image location), Medium (contents) |
| 2.7 | Docker Hub `solanafoundation/anchor` exists with 17 tags. Newest: `latest` and `v1.0.2` (2026-05-02), `v1.0.1` (2026-04-21), `v1.0.0` (2026-04-02), `v1.0.0-rc.3..5`, `v0.32.0`, `v0.32.1`, `v0.31.0`, `v0.31.1`. No `v1.2.x` tags. Sha-tagged entries also exist | https://hub.docker.com/v2/repositories/solanafoundation/anchor/tags?page_size=100 (fetched via summarizer, JSON parsed) | Medium. Verify with `docker pull solanafoundation/anchor:v1.0.2` |
| 2.8 | Anchor 1.0.0 `CpiContext::new` takes the program ID, not AccountInfo. Before: `CpiContext::new(ctx.accounts.token_program.to_account_info(), cpi_accounts)`. After: `CpiContext::new(Token::id(), cpi_accounts)` | https://www.anchor-lang.com/docs/updates/release-notes/1-0-0 (fetched) | High |
| 2.9 | Source of `anchor-lang` v1.2.2: `pub struct CpiContext<'a,'b,'c,'info,T>` with fields `accounts`, `remaining_accounts`, `program_id: Pubkey`, `signer_seeds: &'a [&'b [&'c [u8]]]`. No `program` field. Methods: `new(program_id: Pubkey, accounts: T)`, `new_with_signer(program_id: Pubkey, accounts: T, signer_seeds)`, `with_signer(self, signer_seeds)` | https://raw.githubusercontent.com/otter-sec/anchor/v1.2.2/lang/src/context.rs (fetched) | High |
| 2.10 | `anchor test` and `anchor localnet` default to Surfpool; `--validator legacy` keeps `solana-test-validator`. Surfpool min recommended v1.1.2. `anchor init` generates LiteSVM template by default; alternatives `--test-template mollusk` or `mocha`. `[hooks]` has `pre_test` / `post_test` | release notes 1.0.0 (fetched) | High |
| 2.11 | Anchor 1.0.0 targets Solana 3.x; recommended Solana version 3.1.10 (`sh -c "$(curl -sSfL https://release.anza.xyz/v3.1.10/install)"`). Projects on Solana 2.x must upgrade. Borsh 1.5.7 | release notes 1.0.0 (fetched) | High |
| 2.12 | TS package renamed: `@coral-xyz/anchor` to `@anchor-lang/core` (`npm install @anchor-lang/core`; `import * as anchor from "@anchor-lang/core"`) | release notes 1.0.0 (fetched) | High |
| 2.13 | IDL: on-chain IDL instructions replaced by Program Metadata Program (PMP). `anchor deploy` and `anchor idl` still upload. Types with unsupported fields (e.g. tuple `(u32, u32)`) now fail the build with "Unsupported type" instead of being dropped. `Program.fetchIdl` fetches from PMP | release notes 1.0.0 (fetched) | High |
| 2.14 | Other 1.0 breaking changes: passing same mutable account twice fails unless `#[account(mut, dup)]`; multiple `#[error_code]` blocks is a compile error; `[registry]` in Anchor.toml not recognized; `anchor login` removed; `interface-instructions` feature and `#[interface]` removed; `solana` binary no longer needs PATH | release notes 1.0.0 (fetched) | High |
| 2.15 | Client template: `solana-foundation/templates/kit/` contains `nextjs-anchor`, `react-vite-anchor`, `nextjs`, `nextjs-das-nfts`, `nextjs-keychain`, `nextjs-subscriptions`, `nextjs-hardware-signin`, `react-vite`, `axum-keychain`. Kit = "modern templates using @solana/kit" | https://api.github.com/repos/solana-foundation/templates/contents/kit (fetched); https://github.com/solana-foundation/templates (fetched) | High |
| 2.16 | `kit/nextjs-anchor` root files: `codama.json`, `anchor/` (Anchor workspace, vault program at `anchor/programs/vault/`), `app/`, `package.json`, `next.config.ts`, `tsconfig.json`, `README.md`. README scaffold: `npx -y create-solana-dapp@latest -t solana-foundation/templates/kit/nextjs-anchor`. README mentions scripts `codama:js`, `setup` (build program + generate TS client), `anchor-build`, `anchor-test` | https://github.com/solana-foundation/templates/tree/main/kit/nextjs-anchor (fetched) | High (files), Medium (script names from README text) |
| 2.17 | Template README form also seen: `gh:solana-foundation/templates/kit/nextjs` | https://github.com/solana-foundation/templates (fetched) | High |
| 2.18 | `solana-install.solana.workers.dev` is a bash script (`set -euo pipefail`). Installs: OS packages (apt/dnf/pacman, `-y`/`--noconfirm`), Rust via rustup `-y` (unpinned), Solana CLI `stable` (unpinned), Anchor CLI `ANCHOR_VERSION="1.1.2"` built with `cargo install --git https://github.com/solana-foundation/anchor --tag $ANCHOR_TAG avm` (AVM tag v1.1.2), nvm v0.40.3, Node 24.10.0, Yarn (unpinned), Surfpool `SURFPOOL_VERSION="1.4.0"`, and `npx -y skills add https://github.com/solana-foundation/solana-dev-skill --skill '*' -y -g`. Takes no flags. Each step is `install_x || log_error` | https://solana-install.solana.workers.dev (fetched; summarized from script) | Medium-High (summary of script, not verbatim) |
| 2.19 | Rust `litesvm` crate v0.18 (needs Rust 1.97.1+; solana-* crates pinned by major). Helpers: `litesvm-token`, `litesvm-loader`, `litesvm-utils`, `anchor-litesvm`. Rust API: `LiteSVM::new()`, `add_program_from_file` (loads .so), `add_program` (bytes), `svm.airdrop(&addr, amount)`, `set_account`. `litesvm-token` builders: `CreateMint`, `CreateAssociatedTokenAccount`, `MintTo`, `Transfer`, `Burn`, `Approve`, `SetAuthority`, `FreezeAccount`, `ThawAccount` | https://github.com/LiteSVM/litesvm (fetched) | High (Rust), Low (TS details not on page) |
| 2.20 | Build gotchas from search: Anchor 1.2.0+ builds SBF v3 by default; 0.30.2 / 0.31.2 / 0.32.2 produce v0. Use the cargo from rustup (Homebrew cargo fails with "no such command" for sbpf). Extra cargo args are passed to IDL build which rejects `--arch`. An OtterSec issue (#3661) reports anchor-syn using an unstable proc-macro2 API, failing with "Building IDL failed". Debug with `ANCHOR_LOG=true anchor idl build` | WebSearch results (Chainstack docs, otter-sec/anchor issue #3661, agentrel compatibility matrix) | Low-Medium (secondary sources) |

## 3. Exact commands and snippets

### 3.1 Recommended path on this Windows machine (Docker Desktop)

```powershell
docker pull quay.io/ottersec/anchor:v1.2.2
# From the project root (Windows path mapped into the container):
docker run --rm -it -v "${PWD}:/workdir" -w /workdir quay.io/ottersec/anchor:v1.2.2 bash
# Inside the container:
anchor --version        # expect anchor-cli 1.2.2
anchor build
```

Notes: `anchor build --verifiable` and `anchor program deploy --verifiable` run Docker-in-Docker (needs `/var/run/docker.sock` mounted). Test this early. Unverified: whether this image also contains the Solana CLI and `cargo build-sbf`. Check with `solana --version` and `cargo build-sbf --version` inside the container. Fallback: `solanafoundation/anchor:v1.0.2` (Docker Hub, unverified).

### 3.2 Native install (only if you can use WSL later)

```bash
curl --proto '=https' --tlsv1.2 -sSfL https://solana-install.solana.workers.dev | bash
# Official docs alternative:
cargo install --git https://github.com/otter-sec/anchor avm --force
avm install 1.2.2 && avm use 1.2.2
anchor --version
```

### 3.3 Dockerfile on ubuntu:24.04 using the workers.dev script (slow, not recommended)

```dockerfile
FROM ubuntu:24.04
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates git build-essential pkg-config libssl-dev libudev-dev sudo && rm -rf /var/lib/apt/lists/*
RUN curl --proto '=https' --tlsv1.2 -sSfL https://solana-install.solana.workers.dev | bash
ENV PATH="/root/.cargo/bin:/root/.local/share/solana/install/active_release/bin:${PATH}"
RUN anchor --version && solana --version   # do not rely on the script's exit code
```

Caveats: builds Anchor 1.1.2 from source (long compile). Installs `sudo` assumed; the script uses sudo on Linux. `|| log_error` means failures are hidden, so the `RUN` line above is the real check.

### 3.4 Anchor 1.x PDA-signed transfer_checked (anchor_spl::token_interface) - UNVERIFIED COMPILE

```rust
use anchor_lang::prelude::*;
use anchor_spl::token_interface::{self, Mint, TokenAccount, TokenInterface, TransferChecked};

#[derive(Accounts)]
pub struct PayOut<'info> {
    #[account(mut, seeds = [b"vault", mint.key().as_ref()], bump)]
    pub vault_pda: SystemAccount<'info>,          // PDA authority (no data)
    #[account(mut, token::mint = mint, token::authority = vault_pda)]
    pub vault_ata: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, token::mint = mint)]
    pub recipient_ata: InterfaceAccount<'info, TokenAccount>,
    pub mint: InterfaceAccount<'info, Mint>,
    pub token_program: Interface<'info, TokenInterface>,
}

pub fn pay_out(ctx: Context<PayOut>, amount: u64) -> Result<()> {
    let mint_key = ctx.accounts.mint.key();
    let bump_bytes = [ctx.bumps.vault_pda];
    let seeds: &[&[u8]] = &[b"vault", mint_key.as_ref(), &bump_bytes];
    let signer_seeds: &[&[&[u8]]] = &[seeds];

    let cpi_accounts = TransferChecked {
        from: ctx.accounts.vault_ata.to_account_info(),
        mint: ctx.accounts.mint.to_account_info(),
        to: ctx.accounts.recipient_ata.to_account_info(),
        authority: ctx.accounts.vault_pda.to_account_info(),
    };
    let cpi_ctx = CpiContext::new_with_signer(
        ctx.accounts.token_program.key(),          // Pubkey in Anchor 1.x
        cpi_accounts,
        signer_seeds,
    );
    token_interface::transfer_checked(cpi_ctx, amount, ctx.accounts.mint.decimals)
}
```

Notes: `CpiContext::new_with_signer(program_id: Pubkey, accounts, signer_seeds)` is confirmed from source. The `.key()` on `token_program` is required. Account struct is standard Anchor 0.30+ style. Not compiled here.

### 3.5 Cargo features and TS

```toml
# Cargo.toml (anchor-lang must match `anchor --version`)
[dependencies]
anchor-lang = "1.2.2"
anchor-spl = "1.2.2"
# init_if_needed: add feature (UNVERIFIED for 1.x, from prior knowledge)
# anchor-lang = { version = "1.2.2", features = ["init-if-needed"] }
```

```bash
npm install @anchor-lang/core
```

```ts
import * as anchor from "@anchor-lang/core";
```

### 3.6 Client scaffold

```bash
npx -y create-solana-dapp@latest -t solana-foundation/templates/kit/nextjs-anchor
# or: npx -y create-solana-dapp@latest -t gh:solana-foundation/templates/kit/nextjs-anchor
```

### 3.7 LiteSVM (TS) - UNVERIFIED API, confirm before use

```ts
// npm install -D litesvm  (from prior knowledge; not verified this session)
import { LiteSVM } from "litesvm";
const svm = new LiteSVM();
svm.addProgramFromFile(programId, "target/deploy/kitty.so");   // .so path
```

Rust (verified from repo page): `LiteSVM::new()`, `svm.add_program_from_file(...)`, `svm.airdrop(&addr, lamports)`.

## 4. Gotchas

1. **Version mismatch:** `solana-install` builds Anchor 1.1.2 from the solana-foundation fork. Docs and releases are otter-sec 1.2.2. Check `anchor --version` and keep `anchor-lang` in Cargo.toml equal to the CLI version.
2. **Silent failures:** the workers.dev script uses `|| log_error`, so a non-zero exit may not show up. Verify each tool after install.
3. **Solana 3.x:** Anchor 1.0 needs Solana 3.x (3.1.10 recommended). Solana `stable` is unpinned in the script.
4. **Windows:** official docs require WSL. Use Docker Desktop with `quay.io/ottersec/anchor`. Docker Hub `solanafoundation/anchor` is older (v1.0.2).
5. **Verifiable builds need Docker-in-Docker** (mount socket). Do not depend on this for the demo unless tested early.
6. **IDL:** unsupported field types now break the build (tuples). Rename or replace with structs. On-chain IDL is gone (PMP).
7. **Tests:** `anchor test` runs Surfpool by default. Install Surfpool (script uses 1.4.0) or use `--validator legacy`.
8. **Duplicate mutable accounts:** need `#[account(mut, dup)]` in 1.0+.
9. **Cargo toolchain:** use rustup's cargo. Homebrew or other cargo breaks `cargo build-sbf` (low-confidence source).
10. **IDL build failure ("Building IDL failed"):** run `ANCHOR_LOG=true anchor idl build` to see the real error. Possible proc-macro2 break (otter-sec issue #3661, unverified fix).
11. **Blake3 pin:** a search result suggests pinning `blake3=1.8.2` and committing `Cargo.lock`. Not verified. Commit `Cargo.lock` regardless.
12. **Anchor 1.2.0+ builds SBF v3 by default**; older CLIs build v0. Keep the CLI version fixed across build and deploy.
13. **Doc bug:** the `new_with_signer` doc example passes `AccountInfo` where a `Pubkey` is required. The example is marked `ignore`, so the compiler does not catch it. Use `.key()`.

## 5. Unknowns

- **`init_if_needed` in 1.x:** not covered by release notes. Prior knowledge: still `features = ["init-if-needed"]` on `anchor-lang`. Confirm with `cargo check`.
- **`emit!` in 1.x:** release notes do not mention changes to `emit!` in the program. Client event parsing changed (`parsers::Event::parse`, `declare_program!`).
- **Exact `litesvm` TS API** (`addProgramFromFile`, `airdrop`, `setAccount`) and TS SPL Token helper package. Not on the repo page. Check `crates/node-litesvm` README or solana.com/docs/tools/litesvm.
- **Docker Hub `solanafoundation/anchor` validity:** tag list came from a summarizer. Confirm with `docker pull`.
- **Solana CLI and `cargo build-sbf` inside `quay.io/ottersec/anchor:v1.2.2`:** not verified.
- **Contents of `codama.json`** in `kit/nextjs-anchor` and `package.json` scripts (`codama:js`, `setup`): not fetched. Read the files after scaffolding.
- **Platform-tools version for Anchor 1.2.2:** not verified.
- **Whether `solana-install` works in Docker as root without sudo:** untested.
- **Edition 2024 status with the current platform-tools:** search result claims cargo in platform-tools v1.48 lacks edition2024 support. Not verified against current release.
