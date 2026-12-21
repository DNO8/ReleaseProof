# ReleaseProof

**Deploy exactly what you approved.**

ReleaseProof helps teams upgrading Soroban contracts prevent a file swap after code review. A maintainer and reviewer approve the same WASM file with separate passkeys. The contract checks both approvals before installing it. An AI assistant can suggest code, but never signs.

[Try the app without signing](https://releaseproof-stellar.vercel.app/#playground) · [Demo video (0:59, MP4)](https://raw.githubusercontent.com/DNO8/ReleaseProof/main/presentation/ReleaseProof-demo.mp4) · [Pitch deck (PDF)](presentation/ReleaseProof.pdf)

**Builder tools:** [Offline setup CLI on npm](https://www.npmjs.com/package/releaseproof-setup-preview) · [ZK proof in a local Soroban VM](zk/RESULT.md)

**Stellar Testnet:** [Inspect the receipt](https://releaseproof-stellar.vercel.app/#evidence) · [Transaction](https://stellar.expert/explorer/testnet/tx/1ab73dc8e22aa080375ed97700161b090332ce683ef792729aff3c62f4644984) · [Contract](https://stellar.expert/explorer/testnet/contract/CBEIMXI3HCLQITSWECTIW4QD6PSCTSGH67NBH77L5HFHWB6X3SJV2ZR5)

[![Browser simulation: a different WASM hash blocks the upgrade and requires two new approvals.](presentation/blocked.png)](https://releaseproof-stellar.vercel.app/#playground)

## Judge walkthrough · about one minute

**Try replacing the approved file.** Open the [hosted playground](https://releaseproof-stellar.vercel.app/#playground). This is an in-memory simulation: no wallet, WASM execution or transaction. The hosted interface differs from the [local checkout](#run-locally).

1. Choose **View Rust diff** to inspect the new `increment_by(amount)` method. Close the diff. Select **Review as maintainer** → **Simulate approval** → **Test blocking**. One approval cannot upgrade the contract.
2. Choose **Swap WASM**. The replacement has **0/2** approvals. **Restore original v2** brings back the original approval and takes you to the reviewer.
3. Choose **Review as reviewer** → **Simulate approval** → **Simulate upgrade**. The counter stays at **7**. **Increment counter +1** reaches **8**; **Simulate increment_by(5)** reaches **13**.

**Check the separate Testnet run.** In the [recorded run](web/evidence/vercel-testnet.json), one authorization failed simulation without a broadcast. With two approvals, ledger **6100670** recorded an upgrade at the same address. The installed WASM matched the approved SHA-256. Approvals bind the network, contract, proposal nonce and file hash. [Verify the result independently](#verify-the-result).

The historical run used different builds and two distinct test credentials in one browser, not two independent reviewers or devices. If Testnet resets, the record remains evidence of that run, not of the current contract state.

## Try the published setup CLI

[releaseproof-setup-preview@0.2.0-setup.3](https://www.npmjs.com/package/releaseproof-setup-preview/v/0.2.0-setup.3) helps a developer review the upgrade policy **before a first deployment**. With Node.js 22+, run this from a test contract directory:

```sh
npx --yes releaseproof-setup-preview@0.2.0-setup.3 .
```

The first run may download the package. The CLI inspects the directory offline without changing the contract. Add `--diff` to preview the patch for an exact supported Stellar starter or OpenZeppelin Ownable example. Other sources get a manual review plan. This preview does not sign, deploy or change an existing on-chain contract.

## How a team would use it

Imagine a team adding payout receipts to a payments contract that other apps already call. The payout feature is just context: the demo does not process payouts or issue payout receipts.

- **Maintainer:** compile the successor, upload the candidate WASM, prepare the proposal and give the first authorization. Uploading alone does not upgrade the existing contract.
- **Reviewer:** independently review the proposed change and authorize the same network, target, proposal nonce and WASM hash with their enrolled account. The maintainer cannot finish with only their own approval.
- **Execution:** after both authorizations, submit the upgrade and compare the installed WASM to the approved digest while checking that the contract address stayed the same.

### Contract requirements

Soroban exposes an upgrade primitive, but **contracts do not automatically have an upgrade function**. To use ReleaseProof, the target must have an on-chain upgrade path that enforces both enrolled accounts' authorization for the exact candidate WASM and proposal nonce. No other path should be able to install code without that rule. The [ReleaseProof example contract](contract/src/lib.rs) uses `upgrade_public` to check both accounts before installing the new WASM at the same address.

| Current contract | Can I use ReleaseProof? |
| --- | --- |
| New contract | Use the example gate or implement the same policy in your upgrade path before deployment. |
| Already upgradeable, but controlled by another policy | Not directly. Use the contract's existing, authorized upgrade process to install a compatible policy first. An admin-only path left active would bypass ReleaseProof. |
| Deployed with no upgrade mechanism | No in-place integration. Deploy a new compatible instance and plan migration separately. |

For the team pilot's `--contract` option, the target must be a compatible direct-WASM Testnet instance exposing `upgrade_public`, `nonce` and `version`. Preserve the policy and state in subsequent candidates. The CLI checks the interface and the approved hash; it does not audit an arbitrary contract or prove that no alternate upgrade path exists. See [Stellar's upgrade guide](https://developers.stellar.org/docs/build/guides/conventions/upgrading-contracts).

### Terminal-to-passkey pilot

The [team pilot](web/TEAM-PILOT.md) lets a maintainer prepare a compatible upgrade from a local WASM file and send separate, short-lived review links. Each role approves with its enrolled passkey and returns the JSON privately; the CLI verifies both approvals and the installed bytes. GitHub is an optional notification channel, not an authority. The private-repository issue command defaults to a local draft, and the landing notification is only a simulation. No GitHub Actions, server-side signing or automatic approval relay.

In a [separate Testnet run](https://stellar.expert/explorer/testnet/tx/55abc16865e5117aeb24a0e2ac425a29c872f711e4b53e8ca920ed7f77749186), two independent browser profiles with virtual passkeys upgraded a disposable contract with a WASM supplied by file. The installed hash matched, and one fresh approval still could not authorize a subsequent upgrade. This was an automated pilot, not a physical two-person or notification-delivery test.

## Try the live Testnet flow

The [demo](https://releaseproof-stellar.vercel.app/) opens in English. Choose **Español** in the language selector or open the [Spanish version](https://releaseproof-stellar.vercel.app/?lang=es). Choose **See real proof · no setup** for the read-only evidence, or **Try both roles with passkeys** to run both roles in one browser. The live demo uses a temporary fee payer, not a personal wallet or real funds.

1. Select **Start demo**. Friendbot supplies test XLM for the temporary account. Keep the tab open: the fee key exists only in that page's memory.
2. Create two distinct passkeys, one for the maintainer and one for the reviewer. Creating a passkey does not approve an update. Prepare the v1-to-v2 proposal to deploy your test contract.
3. Approve as the maintainer and select **Check what happens with one approval**. Soroban refuses the simulation, the contract stays in v1, and no upgrade transaction is sent.
4. Approve as the reviewer and select **Run upgrade with two approvals**. On the hosted demo, review the upgrade fee before choosing **Confirm and send**. The receipt keeps both approvals, the observed version change, the verified WASM and the explorer link together.

## Two ways to check the evidence

- **Passkey Kit on Stellar Testnet:** [Ledger 6100670](web/evidence/vercel-testnet.json) records the public upgrade result. The two wallet authorizations were visible on-chain. This was not a ZK transaction.
- **ZK on Soroban, local VM only:** Two distinct test credentials approved the same proposal in a separate experiment, not the hosted demo. A Soroban verifier running as WASM accepted a **384-byte proof** without receiving the individual signatures. Changing the candidate or replaying the proof failed. See the [proof measurements](zk/RESULT.md) and [local upgrade receipt](evidence/private-soroban-vm.json). The setup was disposable and must not be used on a network.

## Verify the result

| Evidence | What it shows |
| --- | --- |
| [Testnet transaction](https://stellar.expert/explorer/testnet/tx/1ab73dc8e22aa080375ed97700161b090332ce683ef792729aff3c62f4644984) · [Contract](https://stellar.expert/explorer/testnet/contract/CBEIMXI3HCLQITSWECTIW4QD6PSCTSGH67NBH77L5HFHWB6X3SJV2ZR5) | Two Passkey Kit wallet approvals changed the same contract from v1 to v2. One approval was rejected in an earlier simulation. |
| [Vercel browser run](web/evidence/vercel-testnet.json) · [Earlier Testnet run](web/evidence/testnet-public.json) | The Vercel run exercised both passkeys at a mobile-width viewport. The earlier receipt also records setup and before/after WASM digests. |
| [Local ZK receipt](evidence/private-soroban-vm.json) · [Proof results](zk/RESULT.md) | The local verifier accepted the exact proposal and rejected an altered candidate and proof replay. |
| [Caatinga build instructions](tools-caatinga/README.md) | Rebuild both WASMs with pinned tooling and independently check the executable returned by Testnet RPC. |

<details>
<summary>Check the currently installed WASM for the recorded contract via Stellar RPC</summary>

```sh
cd tools-caatinga
npm ci --ignore-scripts
node verify-live-testnet.mjs \
  CBEIMXI3HCLQITSWECTIW4QD6PSCTSGH67NBH77L5HFHWB6X3SJV2ZR5 \
  c843d205aea2353a7d7add77888d34717b09bd51062cf87e1b2d3448c1acb56a
```

The script compares the active hash at the ledger it reads with the approved candidate and recomputes SHA-256 from the WASM returned by RPC. That is a current state check, separate from confirming the past upgrade transaction. If the contract changed again or Testnet reset, the current lookup will not reproduce the earlier state.

</details>

## Run locally

Requires Node.js 22+ and a passkey-capable browser. Use `http://localhost:5173` exactly for the local passkeys.

```sh
git clone https://github.com/DNO8/ReleaseProof.git
cd ReleaseProof/web
npm ci
npm test
npm run build:hosted
npm exec vite preview -- --host localhost --port 5173 --strictPort
```

- [`web/`](web/README.md): Passkey Kit, browser flow, and a separate loopback-only development mode.
- [`contract/`](contract/src/lib.rs): Rust/Soroban upgrade gate; the public and private policies are mutually exclusive.
- [`tools-caatinga/`](tools-caatinga/README.md): pinned builds, deployment plan and read-only ledger verifier.
- [`zk/`](zk/README.md): experimental two-role proof and reproduction guidance.

## Why Stellar?

Passkey Kit gives maintainers browser approvals without seed phrases. Soroban is the enforcement point: a deployment operator cannot complete the gated upgrade with only one of the two required authorizations. The updated executable can be checked from the ledger without relying on the dashboard. Caatinga produces the exact build that the parties approve. No agent decides or signs; no x402 payment is involved.

> [!WARNING]
> **Prototype only.** Do not use Mainnet, real funds or production upgrade keys. The local ZK circuit uses disposable test parameters; neither that setup nor old prototype revisions are suitable for production. ReleaseProof proves approval and execution of specific bytes, not that those bytes are secure or correspond to a GitHub commit. Independent CI provenance and a security audit are not included.

## Build Your Bridge submission

**Challenge:** Build Your Bridge. **Track:** Open / Builder Tools.

| Tool | How ReleaseProof uses it |
| --- | --- |
| Passkey Kit / Smart Wallets | Two separate passkeys authorize the same upgrade in the [Stellar Testnet demo](web/evidence/vercel-testnet.json). |
| ZK on Soroban | A proof of two distinct approvals authorizes an upgrade in a [local Soroban VM](evidence/private-soroban-vm.json). |
| Caatinga | Compiles the original and candidate WASM artifacts. The [build guide](tools-caatinga/README.md) explains how to reproduce them. |

> [!NOTE]
> Initial prototyping and Testnet verification predate the announced Dec 8 building period. The Git history preserves that timeline; this repository is not a claim of eligibility or a completed submission.

## Brand assets

[Brand board (PDF)](web/public/brand/brandboard.pdf) · [Symbol (SVG)](web/public/brand/mark.svg) · [Logo for dark surfaces (SVG)](web/public/brand/logo-dark-surface.svg) · [Logo for light surfaces (SVG)](web/public/brand/logo-light-surface.svg).
