#!/usr/bin/env bash
# Run any anchor/solana/cargo command inside the pinned toolchain image (Windows-friendly).
#   scripts/anchor.sh build | scripts/anchor.sh test | scripts/anchor.sh bash -lc "cargo test -p kitty"
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$(pwd -W 2>/dev/null || pwd)"
IMAGE="quay.io/ottersec/anchor:v1.2.2"
mkdir -p .cache/cargo-registry .cache/cargo-git
CARGO_HOME_IN_IMAGE="${CARGO_HOME_IN_IMAGE:-/root/.cargo}"
MSYS_NO_PATHCONV=1 docker run --rm --cpus=10 --memory=12g \
  -v "$ROOT:/work" -w /work \
  -v "$ROOT/.cache/cargo-registry:$CARGO_HOME_IN_IMAGE/registry" \
  -v "$ROOT/.cache/cargo-git:$CARGO_HOME_IN_IMAGE/git" \
  "$IMAGE" "$@"
