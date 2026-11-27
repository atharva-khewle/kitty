#!/usr/bin/env bash
# Start / stop a LOCAL Solana validator (inside Docker) with the Kitty program preloaded.
# Everything stays on this machine: ledger lives in .localnet/ (gitignored). No public clusters.
#   scripts/localnet.sh up      # start (reset ledger) on http://127.0.0.1:8899
#   scripts/localnet.sh down    # stop
#   scripts/localnet.sh logs    # follow logs
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$(pwd -W 2>/dev/null || pwd)"   # Windows-style path under Git Bash
IMAGE="quay.io/ottersec/anchor:v1.2.2"
NAME="kitty-localnet"
SO="target/deploy/kitty.so"
KP="keys/kitty-program-keypair.json"

case "${1:-up}" in
  up)
    [ -f "$SO" ] || { echo "missing $SO — run: scripts/anchor.sh build"; exit 1; }
    [ -f "$KP" ] || KP="target/deploy/kitty-keypair.json"
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    rm -rf .localnet && mkdir -p .localnet
    PROGRAM_ID=$(MSYS_NO_PATHCONV=1 docker run --rm -v "$ROOT:/work" -w /work "$IMAGE" solana address -k "$KP")
    echo "program id: $PROGRAM_ID"
    MSYS_NO_PATHCONV=1 docker run -d --name "$NAME" --cpus=4 --memory=4g \
      -p 8899:8899 -p 8900:8900 -v "$ROOT:/work" -w /work "$IMAGE" \
      solana-test-validator --ledger /work/.localnet/ledger --reset --quiet \
        --bind-address 0.0.0.0 --rpc-port 8899 \
        --upgradeable-program "$PROGRAM_ID" "/work/$SO" none >/dev/null
    for i in $(seq 1 40); do
      curl -s -X POST -H 'content-type: application/json' \
        -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' http://127.0.0.1:8899 | grep -q '"ok"' && { echo "localnet up: http://127.0.0.1:8899"; exit 0; }
      sleep 1
    done
    echo "validator did not become healthy; see: docker logs $NAME"; exit 1 ;;
  down) docker rm -f "$NAME" >/dev/null 2>&1 && echo "stopped" || echo "not running" ;;
  logs) docker logs -f "$NAME" ;;
  *) echo "usage: $0 up|down|logs"; exit 2 ;;
esac
