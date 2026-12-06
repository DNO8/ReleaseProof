# ReleaseProof: reproducible Soroban build with Caatinga

This private development integration uses Caatinga for compiling and preparing the initial deployment, not for authorizing in-place upgrades. The released policy must remain the only path to change the executable.

```sh
cd tools-caatinga
npm ci --ignore-scripts
npm run build:contracts
sha256sum --check build/WASM-SHA256SUMS
```

Build requirements: Node 24.22.3 and npm 11.19.1 were tested. Use Stellar CLI 30.0.1 and Rust 1.100.1 with the `wasm32v1-none` target. The locked npm dependencies select Caatinga CLI/core 3.14.1 and Stellar SDK 16.0.1. Caatinga warns that its last-tested Stellar CLI version is 28.0.0; local compilation nevertheless passed with the pinned 30.0.1. The build command checks the Rust and npm pins, compiles both versions via `ctg build`, checks `Cargo.lock` and the deployment artifacts file did not change, and produces SHA-256 digests. It does not sign or submit anything.

## Deploy a fresh baseline to Stellar Testnet

After creating the real Passkey Kit wallet addresses and selecting public mode, save their distinct public C-addresses in a JSON document shaped like `{"Public":{"maintainer":"<C-ID>","reviewer":"<C-ID>"}}`. For private mode, additionally deploy and independently validate its verifier and the approved policy root; use `{"Private":{"verifier":"<C-ID>","policy_root":"<64 lowercase hex chars>"}}`. Never copy a roster opening, witness, wallet secret or private key to this file. Use an existing disposable funded Testnet alias held by Stellar CLI.

```sh
node deploy-testnet.mjs releaseproof-testnet ./policy.json --plan
# Only after reviewing the simulated plan:
node deploy-testnet.mjs releaseproof-testnet ./policy.json --execute
```

Do not invoke `ctg upgrade`: its single-admin `upgrade --new_wasm_hash` interface does not satisfy this contract's gate. Do not use `ctg deploy --upgrade` either: that creates a replacement instance instead of enforcing the upgrade on the original address. The separately authorized workflow uploads the exact candidate Wasm and invokes the gated entrypoint. Keep Caatinga's generated artifact manifest intact. It records the initial deployment, not our custom in-place upgrade history. Its `inspect` command checks reachability and local artifact digest, which is not the same as verifying the live executable.

## Verify the executable without relying on an explorer

```sh
node verify-live-testnet.mjs '<contract C-address>' '<approved WASM SHA-256>'
```

The script retrieves the contract instance and expected code in one Testnet RPC call. It compares the active code hash to the independently supplied expectation and recomputes SHA-256 over the returned bytecode. It is read-only and fails closed on absent or mismatched data. This is not a substitute for checking approvals or CI attestation.

## Private QA, 2026-12-06 UTC

- Both variants compiled with `ctg build`; their ABI XDR streams matched (`b9fa9d526bf866077f426b8e9561f652a15d7faa956310c230484c4f4db38e1c`). Base WASM SHA-256 was `4325ed5f04c533f220ef55493e8ccd76e7c1a1e7c8e497814041430428a2a3e8`; candidate was `c843d205aea2353a7d7add77888d34717b09bd51062cf87e1b2d3448c1acb56a`. Both exact digests matched after removing the crate's output files and rebuilding on the same host. This is not a build reproduced on an independent host.
- The independent verifier read historic Ed25519 fixture `CCJOPHR5N3JSC4M3KLSYUDN6VZKT7V5CGCLLIXJPSGBEWXFV7ZUH7N5D` at ledger 6099893 and recomputed the active digest `7733c505b338d44a93e0333310454b179cdd8f4ed08d804d5f2dafa40a1a8133`. This was not the new v1 deployment.
- The new artifact file remains empty; `ctg inspect` correctly refuses to report a deployment. The initial Caatinga deployment plan needs the new Passkey Kit wallets or verifier configuration and was not verified by this run.
