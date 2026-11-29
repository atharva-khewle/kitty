# Deployed

## Solana devnet: `kitty` program

Deployed on 29 Nov 2026.

| Field | Value |
|---|---|
| Cluster | devnet |
| Program ID | `3dCDekcf5PcjAxavNETX956yVPNL6RK5PRwyFEGEDxXt` |
| Explorer | https://explorer.solana.com/address/3dCDekcf5PcjAxavNETX956yVPNL6RK5PRwyFEGEDxXt?cluster=devnet |
| Deploy tx | `4tL2yBBM5QipFCaGNgXPdbFuYngtkW7a82b9BpDpLvtbJTAegPMBcg5o7jxLW4WjssHyXKetipkK98vC7giivFNR` |
| ProgramData account | `D5DJT9Lda1xNRqpPR7Pe9UpCqHipKE5RkjgznbFJzTMT` |
| Upgrade authority (deployer) | `Tm9hdfPrshYXMCF72rN3HFfmnnMN4QNpqXAPM3r4dTC` (`keys/deployer.json`) |
| Program keypair | `keys/kitty-program-keypair.json` |
| Binary | `target/deploy/kitty.so`, 377,608 bytes, built with Anchor 1.2.2 (`quay.io/ottersec/anchor:v1.2.2`) |
| Deployer balance after deploy | 8.08 SOL (devnet). It was 10 SOL before |

How it was deployed:

```bash
solana program deploy target/deploy/kitty.so \
  --program-id keys/kitty-program-keypair.json \
  -k keys/deployer.json -u devnet \
  --with-compute-unit-price 10000 --max-sign-attempts 50
```

It ran inside the Anchor 1.2.2 Docker image.

**Upgrade, 29 Nov 2026:** added `settle_deal` (agent market: vault -> vault USDC between two clubs; agent up to `auto_pay_limit` and the daily auto cap, approvers above). Program data extended by 20,000 bytes, then upgraded in place (same program ID). Upgrade tx `3X2CiYosMcvErDF42BnNMKiBUxSEhce3zafQqs9HUBUVgoBAf8bFHayjyqGLYXaGueCGhLDV2q9j9RtjMf6fxyCM`. Program data length 397,608 bytes.

## Live web app (devnet)

| Field | Value |
|---|---|
| URL | https://kitty-club-ashen.vercel.app |
| Host | Vercel project `kitty-club`, built from `main` of https://github.com/atharva-khewle/kitty (root `web`) |
| Database | Supabase Cloud project `hfthimrtgnibetimsjgs` (migrations 0001-0003 plus default role grants) |
| Chain | devnet, program `3dCDekcf5PcjAxavNETX956yVPNL6RK5PRwyFEGEDxXt` |
| Test USDC mint (devnet) | `4bHAU8Knk7CA57Yff1TSX4fAXrGwHhKNw9Z4NhKfhBxy` |
| Demo club (devnet) | `D5a2LSg81oddXg4VMVe2nNoDHLsWc4uj7bhMAjt7t69d`, vault `CpzjX6b3tFhxs7fAZPzd9Zr9F3smpyEYv3ZTKcNJqSw9`, 1,500 test USDC |
| Supabase club | `2c026021-58cd-48f3-ab30-470e97f4a780` |
| `/api/config` | store `supabase`, chain `live`, cluster `devnet`, agent `mock`, dev wallets off |

Devnet seed command (keys in gitignored `keys/devnet`, env in gitignored `web/.env.devnet`):

```bash
cd web && KITTY_ALLOW_DEVNET=1 KITTY_ENV_FILE=.env.devnet KITTY_KEYS_DIR=keys/devnet KITTY_FUNDER_KEY=keys/deployer.json SOLANA_RPC_URL=https://api.devnet.solana.com npx tsx scripts/seed-localnet.ts
```

## Android APK (devnet)

- https://github.com/atharva-khewle/kitty/releases/download/v0.1.0-devnet/kitty-devnet-arm64-v8a.apk
- arm64-v8a, debug-signed. JS bundle rebuilt with EXPO_PUBLIC_SOLANA_RPC_URL=https://api.devnet.solana.com and EXPO_PUBLIC_API_URL=https://kitty-club-ashen.vercel.app, swapped into the existing release APK (same native build, Hermes bytecode v99) and re-signed.

## Local stack (verified 29 Nov 2026)

| Piece | Where | State |
|---|---|---|
| Local validator | http://127.0.0.1:8899 | `kitty` preloaded at the same program ID |
| Test USDC mint (localnet) | `668HMDQ6tvRn6D1LsdAYfcszv9vJqRLv5eAH8jwBATqG` | 6 decimals, test only |
| Demo club (localnet) | `D5a2LSg81oddXg4VMVe2nNoDHLsWc4uj7bhMAjt7t69d` | vault `CpzjX6b3tFhxs7fAZPzd9Zr9F3smpyEYv3ZTKcNJqSw9`, 1,500 test USDC |
| Supabase (local) | http://127.0.0.1:54321 | club `7cfc8522-4b2b-4153-b42f-0a0ed4c93fa8`, invite `9f3va7z2` |
| Web app | http://localhost:3000 | real mode: chain live, Supabase store, AI in mock mode |
| End-to-end test | `cd web && npm run e2e:local` | 19 of 19 passed |

## Not deployed yet

- Devnet explorer links for one auto-pay, one approval and one rejected duplicate.
- Real AI receipt reading. It needs `ANTHROPIC_API_KEY`.

Devnet only. No mainnet funds.
