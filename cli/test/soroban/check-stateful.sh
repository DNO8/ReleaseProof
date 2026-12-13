#!/usr/bin/env bash
# Local Soroban VM only: fabricated state and SDK mock authorizations.
set -eu
root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../.." && pwd)"
lab="$(mktemp -d)"
trap 'rm -rf -- "$lab"' EXIT
mkdir -p "$lab/src" "$lab/tests"
cp "$root/contract/Cargo.toml" "$root/contract/Cargo.lock" "$lab/"
cp "$root/cli/test/soroban/stateful.rs" "$lab/tests/"
node --input-type=module - "$root/cli/setup-templates/stellar-example-next.rs" "$lab/src/lib.rs" <<'JS'
import {readFileSync,writeFileSync} from "node:fs";
import assert from "node:assert/strict";
const [src,dst]=process.argv.slice(2);
let text=readFileSync(src,"utf8");
for(const [before,after] of [
 ["    ReleaseProofNonce,","    ReleaseProofNonce,\n    SampleTotal,"],
 ["        1\n    }","        if cfg!(feature = \"demo_next\") { 2 } else { 1 }\n    }\n\n    pub fn set_total(e: Env, total: u64) {\n        e.storage().persistent().set(&DataKey::SampleTotal, &total);\n    }\n\n    pub fn total(e: Env) -> u64 {\n        e.storage().persistent().get(&DataKey::SampleTotal).unwrap_or(0)\n    }"]
]) {
  assert.equal(text.split(before).length,2);
  text=text.replace(before,after);
}
writeFileSync(dst,text);
JS
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$lab/target}"
cargo_bin="${CARGO:-cargo}"
wasm="$CARGO_TARGET_DIR/wasm32v1-none/release/releaseproof_gate.wasm"
"$cargo_bin" build --manifest-path "$lab/Cargo.toml" --locked --target wasm32v1-none --release
cp "$wasm" "$lab/v1.wasm"
"$cargo_bin" build --manifest-path "$lab/Cargo.toml" --locked --target wasm32v1-none --release --features demo_next
cp "$wasm" "$lab/v2.wasm"
RP_BASE_WASM="$lab/v1.wasm" RP_NEXT_WASM="$lab/v2.wasm" "$cargo_bin" test --manifest-path "$lab/Cargo.toml" --locked --test stateful
