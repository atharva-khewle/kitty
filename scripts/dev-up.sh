#!/usr/bin/env bash
# Bring the local Kitty stack up for development or a demo, in order. Whatever is already running is left alone:
#   1. Docker            must be running (the validator and Supabase both run in it)
#   2. validator         http://127.0.0.1:8899 (scripts/localnet.sh up). Healthy already -> skipped, not restarted
#   3. local Supabase    npx supabase@3.4.0 start, only when `status` fails
#   4. web/.env.local    must exist and set the Supabase keys and FINGERPRINT_KEY (steps are printed if not)
#   5. seed              cd web && npm run seed:local, when the test USDC mint is not on this validator
#   6. next commands     app, demo reset, phone
#
#   scripts/dev-up.sh            # bring up what is not running yet
#   scripts/dev-up.sh --fresh    # also restart the validator with a FRESH ledger (wipes chain state; seed re-runs)
#
# Prints only whether a variable in web/.env.local is set, never its value. Stop everything with scripts/dev-down.sh.
set -euo pipefail
cd "$(dirname "$0")/.."

FRESH=0
for arg in "$@"; do
  case "$arg" in
    --fresh) FRESH=1 ;;
    -h|--help) awk 'NR>1 && /^set /{exit} NR>1{sub(/^# ?/,""); print}' "$0"; exit 0 ;;
    *) echo "usage: $0 [--fresh]" >&2; exit 2 ;;
  esac
done

RPC="http://127.0.0.1:8899"
SUPABASE="supabase@3.4.0"   # same CLI version as web/scripts/demo-reset.ts (npx supabase@3.4.0)
ENV_FILE="web/.env.local"
LOG_DIR=".cache/dev-up"
mkdir -p "$LOG_DIR"

step() { printf '\n== %s\n' "$1"; }

validator_healthy() {
  local resp
  resp="$(curl -s --max-time 3 -X POST -H 'content-type: application/json' \
    -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' "$RPC" || true)"
  grep -q '"ok"' <<< "$resp"
}

# True when web/.env.local sets NAME to a non-empty value. The value is never printed.
env_set() { [ -f "$ENV_FILE" ] && grep -Eq "^$1=[^[:space:]]" "$ENV_FILE"; }

# Prints the value of NAME from web/.env.local. Only used for the RPC lookup below, never echoed.
env_value() { sed -n "s/^$1=//p" "$ENV_FILE" | head -n 1 | tr -d '\r '; }

# True when the account exists on the local validator (getAccountInfo returns a value, not null).
account_exists() {
  local resp
  resp="$(curl -s --max-time 5 -X POST -H 'content-type: application/json' \
    -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"getAccountInfo\",\"params\":[\"$1\",{\"encoding\":\"base64\"}]}" \
    "$RPC" || true)"
  resp="$(tr -d ' \r\n' <<< "$resp")"
  [[ "$resp" == *'"value":{'* ]]
}

supabase_running() { npx --yes "$SUPABASE" status >/dev/null 2>&1; }

# 1. Docker
step "1. Docker"
if docker info >/dev/null 2>&1; then
  echo "  running"
else
  echo "  Docker is not running. Start Docker Desktop, wait until it says it is running, then run this again."
  exit 1
fi

# 2. Validator
step "2. Validator (http://127.0.0.1:8899)"
if validator_healthy; then HEALTHY=1; else HEALTHY=0; fi
if [ "$HEALTHY" = 1 ] && [ "$FRESH" = 0 ]; then
  echo "  ok (already running, not restarted: chain state is kept)"
else
  if [ "$HEALTHY" = 1 ]; then
    echo "  --fresh: restarting with a FRESH ledger. Chain state is wiped; the seed runs again below."
  else
    echo "  not running: starting it (fresh ledger)"
  fi
  if ! bash scripts/localnet.sh up; then
    echo "  validator failed to start (see the output above)." >&2
    exit 1
  fi
fi

# 3. Local Supabase (keeps its data across stop/start)
step "3. Local Supabase (database, auth, storage)"
if supabase_running; then
  echo "  ok (already running)"
else
  echo "  not running: starting it (the first start downloads Docker images and can take a few minutes)"
  if npx --yes "$SUPABASE" start > "$LOG_DIR/supabase-start.log" 2>&1; then
    rm -f "$LOG_DIR/supabase-start.log"   # success output repeats the local keys, so do not keep it
    echo "  started"
  else
    tail -n 20 "$LOG_DIR/supabase-start.log"
    echo "  supabase start failed. Full log: $LOG_DIR/supabase-start.log" >&2
    exit 1
  fi
fi

# 4. web/.env.local and web/node_modules
step "4. web/.env.local"
if [ ! -f "$ENV_FILE" ]; then
  echo "  $ENV_FILE does not exist yet. Create it once, from the repo root:"
  echo "    cp -n web/.env.example web/.env.local"
  echo "    npx supabase@3.4.0 status      # copy the keys it prints into web/.env.local:"
  echo "                                   #   API URL -> NEXT_PUBLIC_SUPABASE_URL"
  echo "                                   #   anon key -> NEXT_PUBLIC_SUPABASE_ANON_KEY"
  echo "                                   #   service_role key -> SUPABASE_SERVICE_ROLE_KEY"
  echo "    FINGERPRINT_KEY=<any long random string, keep it stable>"
  echo "    SOLANA_RPC_URL=http://127.0.0.1:8899"
  echo "    NEXT_PUBLIC_SOLANA_RPC_URL=http://127.0.0.1:8899"
  echo "  Also run  cd web && npm install  once if web/node_modules is missing. Then run: bash scripts/dev-up.sh"
  exit 1
fi
missing=""
for v in NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_ANON_KEY SUPABASE_SERVICE_ROLE_KEY FINGERPRINT_KEY SOLANA_RPC_URL NEXT_PUBLIC_SOLANA_RPC_URL; do
  if ! env_set "$v"; then missing="$missing $v"; fi
done
if [ -n "$missing" ]; then
  echo "  not set in $ENV_FILE:$missing (names only). Fill them in (see the steps above), then run this again."
  exit 1
fi
echo "  ok (required variables are set; values not shown)"
if [ ! -d web/node_modules ]; then
  echo "  web/node_modules is missing. Run: cd web && npm install   then run this again."
  exit 1
fi

# 5. Seed: test USDC mint, agent key, dev wallets and the demo club
step "5. Seed"
NEED_SEED=0
if ! env_set NEXT_PUBLIC_USDC_MINT || ! env_set NEXT_PUBLIC_KITTY_PROGRAM_ID || ! env_set AGENT_SECRET_KEY; then
  NEED_SEED=1
  echo "  not seeded yet (NEXT_PUBLIC_USDC_MINT, NEXT_PUBLIC_KITTY_PROGRAM_ID or AGENT_SECRET_KEY is not set)"
elif account_exists "$(env_value NEXT_PUBLIC_USDC_MINT)"; then
  echo "  ok (the test USDC mint exists on the validator)"
else
  NEED_SEED=1
  echo "  stale: the test USDC mint is not on this validator (fresh ledger)"
fi
if [ "$NEED_SEED" = 1 ]; then
  echo "  running: npm run seed:local (in web/)"
  if ! (cd web && npm run seed:local); then
    echo "  seed failed (see above). It needs the validator and local Supabase running." >&2
    exit 1
  fi
fi

# 6. Next commands
step "Ready"
cat <<'TXT'
  Validator http://127.0.0.1:8899 and Supabase Studio http://127.0.0.1:54323 are up.

  Next, in separate terminals:
    cd web && npm run dev          # the app on http://localhost:3000 (keep it running)
    cd web && npm run demo:reset   # clean demo state: wipes the local chain and database (about 2 min; app must be running)

  Phone (USB phone or the emulator), after the demo reset:
    bash scripts/phone-setup.sh                              # adb reverse 3000, 8899, 8900
    cd web && npm run demo:phone -- <PHONE_WALLET_PUBKEY>    # the phone wallet becomes an approver

  Stop everything: bash scripts/dev-down.sh
TXT
