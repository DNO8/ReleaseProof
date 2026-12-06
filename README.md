# ReleaseProof v1: private integration workspace

> **Do not deploy the private proof path.** The initial gnark prototype used a version affected by upstream soundness advisories. The local QA was repeated on patched v0.16.5 with new disposable parameters. Do not use the old revision, the temporary test setup or this unaudited prototype to authorize a live upgrade.

This is a private development workspace, not a public release, a hackathon submission, or an audited production system. Retain build timestamps. Confirm organizers' rules for pre-kickoff work before reusing it in a submission. Never use Mainnet or production upgrade keys for these fixtures.

No agents or x402 form part of the product. Approvals remain human.

[Hosted demo on Vercel](https://releaseproof-stellar.vercel.app/): repeat the transparent Passkey Kit flow on Stellar Testnet. The private ZK flow remains a separate local verification.

## What v1 must demonstrate

1. A reproducible Caatinga workflow for building the original and proposed WASM, recording exact SHA-256 digests, inspecting the active version and reproducing the deployment.
2. Two independently enrolled Passkey Kit credentials authorize the same target, network, version/nonce and WASM. A browser login is not an upgrade approval.
3. A Soroban validator checks a genuine proof that two distinct authorized roles approved the same statement. A relayer submits the private update without either wallet address, signature, credential ID, or approval transaction appearing on chain. The public mode is a separate baseline, not a privacy mode.
4. A verifier independent of the UI can observe the update, including the prior and new WASM hash. GitHub provenance, reproducibility, authorization and ledger execution are separate claims.

## Privacy design and remaining risks

The contract fixes a mutually exclusive policy at construction. A private-policy instance never accepts the public method as a shortcut. The statements bind network ID, target contract, current nonce and proposed bytecode. At an upgrade, reject stale statements before verifying approvals and increment the nonce atomically with the successful WASM update.

For private authorizations, do not post WebAuthn assertions or Stellar wallet approval operations and then claim the ZK proof hides accounts. The proof must check a private credential's membership in the appropriate role and an actual assertion for this exact challenge. Distinctness must be constrained by the circuit or by enforced disjoint enrollment. If role membership is public and there is only one candidate per role, identity is inferable regardless of ZK. Provers may see assertions in a centralized design; state that explicitly, or generate proofs on the approvers' own devices. Do not treat address privacy as network anonymity.

The verification key and verifier must be pinned to an immutable or equivalently guarded contract. Production requires a properly generated and reviewed proof setup, reviewed circuit/origin policy, and a governance policy for future verifier/root changes. The authorized next WASM can change governance semantics: review that separately from proving it came from CI.

## Acceptance matrix

| Scenario | Expected observable outcome |
|---|---|
| One approval | Reject; same installed WASM and nonce |
| Same credential repeated | Reject |
| Credential not authorized for the expected role | Reject |
| Valid signer, wrong WebAuthn origin or challenge | Reject |
| Approval for other release, network, or contract | Reject |
| Already consumed proposal or stale nonce | Reject |
| Signed WASM differs from intended artifact | Reject |
| Two distinct valid approvals | Confirm on Testnet; same contract address, updated WASM and nonce |
| Independent review of private transaction | No approver addresses, raw assertions or signatures exposed; read the active WASM directly from Stellar |
| Wrong or missing proof | Reject; no public signing fallback on private-policy instance |

Do not mark an item passed on the basis of scaffolding, a simulated signer, or an unrelated successful proof. The older Ed25519 fixture remains separate evidence about the threshold policy only.

## Developer entry points

- `contract/`: gate and local Soroban tests. Run `cargo test --locked` from that directory (a single build job may help on smaller machines).
- `tools-caatinga/`: version-pinned build, checksums, and read-only live verification. See its README for exact prerequisites and for the explicitly gated deployment flow.
- `web/`: Passkey Kit Testnet UI and local relayer. Keep private key material in an untracked local secret, never in a `VITE_` variable. See its README for the transparent baseline.
- `zk/`: experimental circuits and verifier. Check their verification status and compatibility before deploying a gate. A proof from a different circuit/key is not interchangeable.

`./reproduce-private-qa.sh` uses the Caatinga-built gate WASMs in an isolated Soroban VM. Without fixture inputs it only prints a challenge for the exact candidate. With both `RP_PRIVATE_FIXTURE` and `RP_VERIFIER_WASM` pointing to the proof JSON and verifier WASM, it verifies that actual proof against the matching candidate, checks private mode has no public bypass, rejects changed bytes and stale nonce, and requires a successful in-place upgrade. This fixture is never a live deployment.

## Recorded verification

- [Transparent Testnet browser flow](web/evidence/testnet-public.json): upload, one-approval simulation rejected, two approvals confirmed and active candidate WASM read independently. This lane exposes approving smart wallets.
- [Private local Soroban VM](evidence/private-soroban-vm.json): real two-passkey proof changed the exact Caatinga-built WASM, and invalid candidate/replay were rejected. No private-mode network deployment.
