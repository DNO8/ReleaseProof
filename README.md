# ReleaseProof

**Two people approve the exact WASM. Soroban decides whether the contract can upgrade.**

ReleaseProof is a Stellar builder tool for teams that maintain upgradeable smart contracts. A review in GitHub can say the code was approved, but it does not enforce which binary gets installed. ReleaseProof makes two distinct approvals a condition of the upgrade itself, bound to the network, contract, proposal nonce and SHA-256 of the candidate WASM. A reviewer can independently check what ended up on-chain.

## Judge walkthrough · about one minute

> [!TIP]
> **No second device, wallet, or signing required.** Open the [demo](https://releaseproof-stellar.vercel.app/) and click through **Prepare → Await review → Updated** in the terminal. This is a manual replay with illustrated roles and evidence from a real Testnet run, not a recording of two people.

1. **Maintainer:** the existing contract runs v1. The maintainer prepares the v2 WASM, proposes its SHA-256 for that same contract, and waits for the reviewer.
2. **Waiting for review:** one authorization was not enough. Soroban rejected the simulation, no upgrade transaction was broadcast, and v1 stayed active.
3. **Reviewer and result:** the reviewer authorizes that same candidate with a separate passkey. The successful upgrade kept the contract address and installed the approved WASM. Open the [confirmed transaction](https://stellar.expert/explorer/testnet/tx/1ab73dc8e22aa080375ed97700161b090332ce683ef792729aff3c62f4644984) and compare the candidate hash in the [recorded run](web/evidence/vercel-testnet.json) with the [read-only ledger check](#verify-the-result).

The historical run used two distinct test credentials in one browser, not two independent reviewers or devices. If a Testnet reset makes the historical transaction unavailable, the fixture remains a record of the earlier test, not a live proof. The interactive demo can generate a fresh receipt.

### External contract: one evidence page

After building the web app, open `/proof.html` for a no-signing walkthrough of
the separate December 10 V3 run using Stellar's upgradeable example. Do not
confuse it with the landing page's V1 → V2 template replay. The [V3 transaction](https://stellar.expert/explorer/testnet/tx/2cb2767e6c811145eb5b7ed185a33af34d656ffca00b299d760b970ae72e3b1e)
and [Horizon operation](https://horizon-testnet.stellar.org/operations/26542403968106497)
are already public. The external run used two virtual passkeys, not two independent human reviewers. To independently match the indexed version, successful operation and downloaded hash, run `node web/tools/verify-byo-receipt.mjs`. This is a read-only historical check; unavailable history is not a negative result.

### Read-only setup preview

This is a separate setup-only prototype, not the team upgrade CLI. The local
package exposes `releaseproof-setup` so it does not replace the upgrade CLI
command `releaseproof`. The combined preflight preview also exposes
`releaseproof-preview`. Neither preview is published to npm.

After installing the setup preview locally, start with one argument:

```sh
releaseproof-setup ./my-undeployed-contract
releaseproof-setup ./candidate.wasm
```

The short form prints a summary. Add `--diff` to view a source patch or
`--json` for a complete report. This never starts an approval or sends a transaction.

Without installing, run from a checkout with Node.js 22 or newer:

```sh
node cli/releaseproof.mjs setup --source ./my-undeployed-contract
node cli/releaseproof.mjs setup --wasm ./deployed.wasm --json
```

- **New source:** shows a review-only diff for one byte-pinned upstream Stellar
  example. Other Rust layouts get a manual plan, not a patch. The proposed
  example changes the constructor; it is not a storage migration for an
  existing deployment.
- **Existing WASM:** reports recognizable exports and a SHA-256. A match
  does not verify the deployed address, argument types, current authority,
  storage, or whether other routes can also upgrade. Use the existing authorized
  path only after reviewing those conditions.
- **No recognized route:** stops without proposing an in-place change. An
  immutable deployment cannot be made upgradeable at the same address.

> [!IMPORTANT]
> This preview does not write files, install anything, sign, send a transaction,
> or publish a public package. It does not replace the team pilot. It is not a
> compatibility or code safety audit. The optional patch is a starting point for
> reviewing a fresh example, not a production-ready upgrade.

Optional continuity rehearsal: `bash cli/test/soroban/check-stateful.sh` (Rust
1.92, `wasm32v1-none`, Node 22+). It builds two real WASMs from a synthetic
variant of the template, then checks V1 → V2 with the same client and
persistent state in the local Soroban VM. It uses SDK mock authorizations, not
passkeys or a separate team, and submits nothing to Testnet.

### Check a prepared target from the same preview package

```sh
releaseproof-preview setup --source ./my-undeployed-contract
releaseproof-preview upgrade ./candidate.wasm
```

The second command is **preflight only by default**. Add a local
`.releaseproof.json` with exactly `network: "stellar:testnet"`, `contract`
(the existing contract address), and `activeSha256` (the independently
reviewed hash already expected there). Do not add keys or credentials.
The CLI reads the active code from Stellar Testnet, refuses a changed hash
or a no-op and compares the three upgrade interface signatures against
the installed WASM. It does not establish administrator authority, safety
or business-state compatibility. The default command does not upload,
request signatures or execute an upgrade.

### Prepare private review links on Testnet

After the maintainer and reviewer have enrolled as described in the
[team pilot](web/TEAM-PILOT.md), use the same installed preview:

```sh
releaseproof-preview upgrade ./candidate.wasm --prepare --state ./team.state --origin https://signer.example
```

This explicitly authorizes preparation on **Testnet** only. The command
rechecks both hashes and always targets the existing contract pinned in the
profile. It can upload the candidate bytes, then returns distinct private URLs
for the two roles. It never deploys a replacement or executes this upgrade.
Send the appropriate link privately and collect the two approval files.
Use `releaseproof-preview team check STATE MAINTAINER_FILE` for the single-role
simulation, then explicitly run
`releaseproof-preview team submit STATE MAINTAINER_FILE REVIEWER_FILE`.
The transaction receipt includes the verified installed hash. No automatic
notification, production use or real funds.

To build the Team preview archive with the existing scoped engine and the
locked dependency bundle, run `npm --prefix cli run pack:team -- /path/to/output`.
Plain `npm pack` from a checkout does not stage the Team engine. Keep your
Testnet state file outside the repository and never share it or sign with
two roles as one human in a real team review.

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
4. Approve as the reviewer and select **Run upgrade with two approvals**. The receipt keeps both approvals, the observed version change, the verified WASM and the explorer link together.

> [!IMPORTANT]
> **Testnet and local ZK are separate results.** The hosted flow makes both smart-wallet approvals visible on Stellar Testnet. The private flow verified actual two-passkey approvals with a real ZK proof and changed the WASM in a **local Soroban VM**; it is not deployed or runnable from the public demo. Two test credentials are not proof that two people independently reviewed the code.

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
