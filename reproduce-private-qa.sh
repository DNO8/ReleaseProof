#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
root="$PWD"
export RP_GATE_BASE="$root/tools-caatinga/build/base/wasm32v1-none/release/releaseproof_gate.wasm"
export RP_GATE_CANDIDATE="$root/tools-caatinga/build/candidate/wasm32v1-none/release/releaseproof_gate.wasm"
if [[ -n "${RP_PRIVATE_FIXTURE:-}" || -n "${RP_VERIFIER_WASM:-}" ]]; then
    [[ "${RP_PRIVATE_FIXTURE:-}" = /* && "${RP_VERIFIER_WASM:-}" = /* ]] ||
        { echo 'Set both RP_PRIVATE_FIXTURE and RP_VERIFIER_WASM to absolute paths.' >&2; exit 2; }
fi
cd contract
cargo test --locked --test private_integration -- --ignored --nocapture
