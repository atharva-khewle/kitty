# DEPLOYMENTS

| Program | Cluster | Program ID | Status |
|---|---|---|---|
| `kitty` | none | `3dCDekcf5PcjAxavNETX956yVPNL6RK5PRwyFEGEDxXt` | not deployed — local only (per user) |

- The program id comes from `keys/kitty-program-keypair.json` (gitignored; copy of `target/deploy/kitty-keypair.json`). `declare_id!` in `programs/kitty/src/lib.rs` and `[programs.localnet]` in `Anchor.toml` match it.
- Local development: the orchestrator's `scripts/localnet.sh` runs a local validator that preloads `target/deploy/kitty.so` at this id.
- Toolchain: `quay.io/ottersec/anchor:v1.2.2` (Anchor CLI 1.2.2, Solana CLI 4.1.2, platform-tools v1.54, rustc 1.99.1).
- Built program: `target/deploy/kitty.so`, about 375 KB.
