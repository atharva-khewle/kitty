#!/usr/bin/env bash
# Start / stop a LOCAL Solana validator (inside Docker) with the Kitty program preloaded.
# Everything stays on this machine. The ledger lives inside the container (RocksDB does not
# work on Windows bind mounts), so `down` + `up` gives a fresh chain. No public clusters.
#   scripts/localnet.sh up      # start (fresh ledger) on http://127.0.0.1:8899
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
    [ -f "$SO" ] || { echo "missing $SO — run: bash docker/run.sh '\''anchor build'\''"; exit 1; }
    [ -f "$KP" ] || KP="target/deploy/kitty-keypair.json"
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    PROGRAM_ID=$(MSYS_NO_PATHCONV=1 docker run --rm -v "$ROOT:/work" -w /work "$IMAGE" solana address -k "$KP")
    echo "program id: $PROGRAM_ID"
    # Agave needs io_uring, which Docker's default seccomp profile blocks.
    MSYS_NO_PATHCONV=1 docker run -d --name "$NAME" --cpus=4 --memory=4g \
      --security-opt seccomp=unconfined --ulimit nofile=1000000:1000000 \
      -p 8899:8899 -p 8900:8900 -v "$ROOT:/work:ro" "$IMAGE" \
      bash -c "solana-test-validator --ledger /root/ledger --reset \
        --bind-address \$(hostname -i | awk '{print \$1}') --rpc-port 8899 \
        --upgradeable-program $PROGRAM_ID /work/$SO none" >/dev/null
    for i in $(seq 1 60); do
      curl -s -X POST -H 'content-type: application/json' \
        -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' http://127.0.0.1:8899 | grep -q '"ok"' && { echo "localnet up: http://127.0.0.1:8899"; exit 0; }
      sleep 1
    done
    echo "validator did not become healthy; last logs:"; docker logs "$NAME" 2>&1 | tail -20; exit 1 ;;
  down) docker rm -f "$NAME" >/dev/null 2>&1 && echo "stopped" || echo "not running" ;;
  logs) docker logs -f "$NAME" ;;
  *) echo "usage: $0 up|down|logs"; exit 2 ;;
esac
