#!/usr/bin/env bash
# Run a command inside the pinned Anchor toolchain image, with the repo mounted at /work.
# Usage (Git Bash, repo root):   bash docker/run.sh "anchor build"
#                                bash docker/run.sh "cargo test -p kitty"
# The cargo registry cache is a bind mount inside the repo (.cache/, gitignored).
set -euo pipefail

IMAGE="quay.io/ottersec/anchor:v1.2.2"   # pinned: quay `latest` is a 2.0 release candidate
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -W 2>/dev/null || pwd)"
mkdir -p "$REPO/.cache/cargo-registry" "$REPO/.localnet"

# Resource caps keep the PC responsive; override with KITTY_DOCKER_CPUS / KITTY_DOCKER_MEM.
MSYS_NO_PATHCONV=1 docker run --rm --cpus="${KITTY_DOCKER_CPUS:-10}" --memory="${KITTY_DOCKER_MEM:-12g}" \
  -v "$REPO:/work" \
  -v "$REPO/.cache/cargo-registry:/root/.cargo/registry" \
  -w /work \
  "$IMAGE" bash -lc "$1"
