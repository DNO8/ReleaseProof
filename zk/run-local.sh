#!/usr/bin/env bash
set -euo pipefail
umask 077
d=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
mkdir -p "$d/.cache/run/tmp"
export TMPDIR="$d/.cache/run/tmp" GOTMPDIR="$d/.cache/run/tmp"
export CARGO_TARGET_DIR="$d/.cache/run/target" CARGO_PROFILE_DEV_DEBUG=0
fixture="$d/.cache/run/proof.json"
# Use only a development browser fixture. No wallet secrets, network deploy, or user login.
# This code creates a disposable single-party setup; never rely on it externally.
if [ "$#" -gt 0 ]; then
  input=$(realpath -- "$1")
  (cd "$d/gnark" && go run . "$fixture" "$input")
else
  (cd "$d/gnark" && go run . "$fixture")
fi
(cd "$d/verifier" && cargo build --locked --release --target wasm32v1-none)
export RP_ZK_FIXTURE="$fixture"
export RP_ZK_WASM="$CARGO_TARGET_DIR/wasm32v1-none/release/releaseproof_zk_verifier.wasm"
(cd "$d/verifier" && cargo test --locked --test native_wasm -- --ignored --nocapture)
