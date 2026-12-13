# Team pilot · Stellar Testnet only

This is a separate prototype from the one-browser judge demo. It uses a CLI fee payer, two independently enrolled passkeys, and a static browser signer. No GitHub Actions or public relayer. The bridge is an explicit JSON handoff: each participant sends their response back to the maintainer. The default walkthrough uses two checked-in demo WASMs. The custom mode below accepts a compatible upgrade from your own build. This pilot does not retrofit existing contracts.

## Run the pilot

From `web/` with Node 22+:

```bash
npm ci
npm run build:hosted
```

Serve `dist/` over an HTTPS origin you control (or localhost for virtual/local tests). Both roles must enroll and sign at the same origin, in their own browser profiles. The reviewer can use their phone at the HTTPS origin. Do not use a LAN IP over plain HTTP for passkeys. The pilot only requests WebAuthn from explicit button clicks.

Choose a private state file outside the checkout. It contains a disposable **Testnet** fee-payer secret; never send or commit it. Use the same path for all CLI operations. Only send the JSON generated in the browser, using an existing trusted person-to-person channel. Do not share private keys or use real funds.

```bash
STATE="$HOME/releaseproof-testnet-pilot.state"
node tools/team.mjs init "$STATE"
```

1. Each participant visits `/review.html?role=maintainer` or `/review.html?role=reviewer`, creates their own passkey, and returns their enrollment JSON. Enrollment does not approve any release. Save the two responses and activate both accounts:
   ```bash
   node tools/team.mjs wallet "$STATE" maintainer maintainer.json
   node tools/team.mjs wallet "$STATE" reviewer reviewer.json
   ```
2. Deploy the gated v1 instance and prepare the exact v2 upgrade:
   ```bash
   node tools/team.mjs prepare "$STATE" https://YOUR-HTTPS-ORIGIN
   ```
   This prints separate signing links for the two enrolled roles, the target address, hash, and expiry ledger. Review those details through your trusted channel before approving. Preparing uploads the WASM and deploys v1; it does not install v2. Each person opens their own link in the same browser they enrolled with, clicks **Approve this exact WASM**, and returns the response JSON. The pages cannot send the transaction. The proposal stays pinned in local state; if the signing window expires, run `node tools/team.mjs refresh "$STATE"` and request fresh approvals from both roles for that same proposal.
3. Confirm the one-approval case (a simulation, not a broadcast); then submit both:
   ```bash
   node tools/team.mjs check "$STATE" maintainer-signed.json
   node tools/team.mjs submit "$STATE" maintainer-signed.json reviewer-signed.json
   ```
   The CLI checks the exact role, invocation, authorization nonce and expiry, then simulates with authorization enforced before submission. It verifies the installed bytes and version over Testnet RPC and returns a public explorer receipt. If a transaction is pending, inspect its receipt rather than repeating commands.

This is a pilot, not a production custody or onboarding flow. It has no shared proposal inbox, on-chain cancellation switch, identity verification, or background release job.

## Optional: notify a reviewer via GitHub

After preparing a signing round, preview an issue from the terminal. This first command stays local and prints the exact recipient and content. It does not call GitHub.

```bash
node tools/team.mjs notify "$STATE" your-team/private-repo reviewer-login
```

Only if the draft looks right, repeat with `--send`. Sending requires GitHub CLI already signed in, a **private** GitHub.com repository with Issues enabled, and a reviewer who can access that repository and the HTTPS signer page. The tool uses the specified login, not the repository owner by default. Prefer a dedicated private repo that will stay private; anyone with access can see proposal metadata. Never post signed JSON, local state, or keys to the issue.

GitHub delivers the request, not the approval. The reviewer opens the link, checks the exact contract and WASM, and signs with their own passkey. The returned JSON still goes privately to the maintainer. If the round expires before both sign, refresh and draft a new notice. If issue creation times out, check the Issues tab before retrying. No Supabase, phone numbers, or GitHub Actions are needed for this pilot.

## Try your own build

Build a candidate that preserves the ReleaseProof interface and both on-chain roles. Use a disposable Testnet instance and independently review both the candidate code and storage compatibility. The CLI checks the interface and exact binary hash; **it does not audit the code, prove its source, or guarantee that the next version keeps the policy**.

```bash
node tools/team.mjs prepare "$STATE" "$SIGNER_ORIGIN" --wasm ./candidate.wasm
```

By default the first invocation deploys the template. Add `--contract C…` to use an existing, explicitly selected direct-WASM Testnet contract with `version`, `nonce`, and `upgrade_public` already configured for the two enrolled wallets. Do not use it as a drop-in upgrade for an unrelated contract. Confirm the target and active/candidate hashes through a trusted channel. The HTTPS signer requires both roles to have enrolled on that exact origin. Keep the same origin and contract for subsequent proposals.

After a verified upgrade, run `prepare` again with a different candidate file from the same state. The CLI reuses the target instead of deploying a new instance. Request a fresh approval round. Run `check` with one fresh approval; a permission rejection and unchanged version are the continuity check for the next candidate. `check` only simulates. Use two new approvals if intentionally submitting the next upgrade. The old approval files do not authorize the next proposal.

### Reproduce the custom-WASM test

From `web/`, run `npm test` and `npm run build:hosted`. Serve the build with `python -m http.server 8800 --bind 127.0.0.1 --directory dist`. In a separate terminal with Python Playwright and its Chromium installed, run `python test/team-custom-e2e.py http://localhost:8800`. It creates disposable Testnet accounts, uses two virtual passkeys, appends distinct custom metadata to the fixture binaries, verifies the first upgrade, then simulates the next proposal with a single fresh approval. This may consume test network resources; it does not use Mainnet, publish issues or demonstrate two human participants.


### Check the installed Team preview

`team-package-e2e.mjs` is opt-in and uses two Chromium virtual
authenticators, not two people. It bootstraps one disposable Testnet contract,
retires the unsigned bootstrap draft locally, then calls the installed CLI's
short command to prepare the candidate for the existing address. It checks the two links, refusal of a one-role
simulation, and the final receipt plus a separate read of the installed bytes.
The extra candidate is a fixture. The test does not use real funds, external
notifications, or existing accounts. It saves no private links in its receipt.

With Playwright Core and Chromium available, serve the hosted build on
localhost:8800. From the repository root, run:

```sh
RUN_RELEASEPROOF_TEAM_TESTNET=1 node web/test/team-package-e2e.mjs \
  /path/to/installed/releaseproof-preview web /private/path/receipt.json
```

Use `CHROMIUM_PATH` for a specific binary. `RP_RPC_RELAY=1` optionally
forwards the browser's allowlisted read/simulation RPC to the same public
Testnet endpoint using Node in a restricted lab; do not treat that run
as an unmediated browser/mobile networking test. The CLI remains the
only process that submits transactions.
