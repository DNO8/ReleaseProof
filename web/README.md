# ReleaseProof v1: two Passkey Kit smart-wallet approvals

Private Testnet prototype. `passkey-kit@0.20.1` and `@stellar/stellar-sdk@16.3.0` are pinned in the npm lock. The browser never sees the sponsoring Stellar secret. The local sponsor is capped and **must not be exposed to the internet**. Do not use this on Mainnet or accept production wallet keys. Passkey Kit's README designates its wallet and SDK as unaudited.

## Run

Requires Node.js 22+, an authenticator/browser that supports WebAuthn, local port 5173, official Stellar Testnet RPC, and a freshly funded disposable Testnet payer you control:

```sh
npm ci
npm test
npm run build
cp .env.example .env
# Privately set RELEASEPROOF_TESTNET_RELAYER_SECRET in .env (never VITE_*).
node --env-file=.env node_modules/vite/bin/vite.js --host localhost --strictPort
```

Use one stable origin (e.g. http://localhost:5173; do not switch hostnames mid-run). Keep the same tab if restarting the server. Setup is deliberately split because wallet addresses are needed as contract constructor inputs:

1. Create the two wallets in the local UI. Each uses real Passkey Kit registration, an address-bound creation proof, Testnet deployment, verified wallet birth, and fresh reconnect. A second role needs a different credential and smart wallet. Separate people or authenticator devices are recommended for a real review. Two keys controlled by one person don't demonstrate independent human review.
2. Copy the public addresses from the roles shown and deploy the compatible ReleaseProof public ABI (`nonce()`, `statement(hash, nonce)`, `upgrade_public(hash, nonce)`) with those two addresses. See the contract's documentation for constructor inputs. Upload the candidate WASM. Add the contract ID, hash, and exact two public role addresses to `.env` and restart the local server. The same tab can reconnect with the same keys. The previous experimental Ed25519 fixture is intentionally not compatible.
3. Enter the contract and candidate WASM SHA-256 in the UI. The client asks Testnet for two root authorizations and refuses unexpected roles, nested calls or any change of contract/method/hash/nonce before asking for a signature. Rebuild the proposal if it expires. With one signature, try the enforce-mode simulation; check the diagnostic and compare the live nonce. This negative test does not broadcast a transaction. With two signatures, the app simulates again and the private loopback sponsor only broadcasts the explicitly pinned call. The receipt links to Stellar Expert and the UI checks the actual success status and nonce. Confirm the live installed WASM separately if documenting a deployment.
4. `npm run build` emits only the frontend. Production hosting, fee sponsorship and secret management are deliberately not provided.

## Privacy boundary

The transparent on-chain approval mode exposes smart-wallet identities and its authorizations. Do not represent it as private. `src/private-approval.js` is a separate in-memory bridge for a trusted local prover: it requests a specific enrolled passkey, forces user verification, then returns the candidate WebAuthn transcript **only to its local caller**. It never submits assertions or credentials to Stellar. The caller must supply a public 32-byte domain-separated challenge tied to the private protocol, and verify the transcript/challenge/origin/RP/key/role binding in its proof or authenticated admission step. The bridge does not establish those facts on its own; this UI does not claim an end-to-end private upgrade.

## Verified public Testnet run

The private QA runner used Chromium and its virtual authenticator, **not** two independently observed humans or physical devices. At a mobile-size viewport, the browser enrolled and confirmed two separate smart-wallet contracts using Passkey Kit, reconnected both using fresh assertions, and prepared the exact same upgrade for both:

- One approval: Testnet's enforce-mode simulation reported an authorization denial. The direct live read remained version 1 and nonce 0. The denial was a simulation; it was not a transaction.
- Two approvals: [the signed upgrade transaction](https://stellar.expert/explorer/testnet/tx/1870a4749d277a4eb9950c593e4c9e025c80d75ae16f3e6c4d9215d03f13f235) was broadcast and confirmed. A separate live read confirmed the contract remained at the same address and changed to version 2, nonce 1, and the exact Caatinga candidate digest. See [sanitized evidence](evidence/testnet-public.json).

The expiry is derived from the successful RPC simulation's ledger sequence rather than decoding full ledger-header XDR. This also avoids a newer protocol extension not understood by this pinned SDK. No ZK assertion or proof was used in this **public** Testnet transaction.

## Hosted Testnet demo

[Open the Vercel demo](https://releaseproof-stellar.vercel.app/). Use the canonical
hostname for passkeys. In this mode there is no application server, relayer
secret, production key or Mainnet option. The browser creates one disposable
fee payer in memory and sends its public address to Stellar's official Friendbot
when the visitor starts a run. If the faucet is temporarily unavailable, the site
can still show the historical verified receipt without submitting anything.
Do not refresh while a run is active. Testnet wallets and authorization events
are public; the two credentials in a one-person demo are not independent humans.

After the faucet confirms, create both passkeys. ReleaseProof creates a fresh
contract with those role addresses and locks the proposal to the Caatinga build.
Confirm one approval and test the refusal; it does not broadcast. Confirm the
other approval and explicitly execute. Success requires both the expected ledger
nonce and the SHA-256 of the installed WASM to match. The local-only ZK flow is
documented on the page; no hosted private verification or upgrade is implied.

Reproduce the frontend from the repository root with:

```sh
cd web
npm ci
npm test
npm run build:hosted
```

Only the built frontend, two public demo WASMs and sanitized test summaries
are served by Vercel. Never deploy the loopback sponsoring API
as a public web route or publish local witness material.
