#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
# No signing, deployment or writes to ledger. The source Cargo lock stays unchanged.
test -x node_modules/.bin/ctg || { echo 'Run npm ci --ignore-scripts first.' >&2; exit 4; }
test "$(node -p 'require("./node_modules/@caatinga/cli/package.json").version')" = '3.14.1'
test "$(stellar --version | head -1 | cut -d ' ' -f2)" = '30.0.1'
test "$(rustc --version | cut -d ' ' -f2)" = '1.100.1'
unset RELEASEPROOF_CONSTRUCTOR_POLICY_JSON
artifacts_before=$(sha256sum caatinga.artifacts.json)
locked_before=$(sha256sum ../contract/Cargo.lock)
node_modules/.bin/ctg doctor --network testnet
paths=()
for variant in base candidate; do
  export RELEASEPROOF_VARIANT="$variant"
  export CARGO_TARGET_DIR="$PWD/build/$variant"
  node_modules/.bin/ctg build releaseproof
  paths+=("./build/$variant/wasm32v1-none/release/releaseproof_gate.wasm")
done
test "$artifacts_before" = "$(sha256sum caatinga.artifacts.json)"
test "$locked_before" = "$(sha256sum ../contract/Cargo.lock)"
base_checksum=$(sha256sum "${paths[0]}")
candidate_checksum=$(sha256sum "${paths[1]}")
test "${base_checksum%% *}" != "${candidate_checksum%% *}"
printf '%s\n' "$base_checksum" "$candidate_checksum" | tee build/WASM-SHA256SUMS
