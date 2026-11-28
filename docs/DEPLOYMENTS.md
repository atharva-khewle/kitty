# DEPLOYMENTS

| Program | Cluster | Program ID | Status |
|---|---|---|---|
| `kitty` | devnet | `3dCDekcf5PcjAxavNETX956yVPNL6RK5PRwyFEGEDxXt` | deployed 29 Nov 2026. Deploy tx `4tL2yBBM5QipFCaGNgXPdbFuYngtkW7a82b9BpDpLvtbJTAegPMBcg5o7jxLW4WjssHyXKetipkK98vC7giivFNR`. ProgramData `D5DJT9Lda1xNRqpPR7Pe9UpCqHipKE5RkjgznbFJzTMT`. Upgrade authority `Tm9hdfPrshYXMCF72rN3HFfmnnMN4QNpqXAPM3r4dTC` |
| `kitty` | localnet | same ID | preloaded by `scripts/localnet.sh` |

- The program id comes from `keys/kitty-program-keypair.json` (gitignored; copy of `target/deploy/kitty-keypair.json`). `declare_id!` in `programs/kitty/src/lib.rs` and `[programs.localnet]` in `Anchor.toml` match it.
- Local development: the orchestrator's `scripts/localnet.sh` runs a local validator that preloads `target/deploy/kitty.so` at this id.
- Toolchain: `quay.io/ottersec/anchor:v1.2.2` (Anchor CLI 1.2.2, Solana CLI 4.1.2, platform-tools v1.54, rustc 1.99.1).
- Built program: `target/deploy/kitty.so`, about 375 KB.
