# Hosted review recovery (Testnet candidate)

The public repository is the home for the review recovery code and regression
tests. This module is not wired to the public demo, and does not publish a
Vercel function, request a passkey, or broadcast a transaction.

- The CLI journal saves an unsigned request before contacting the host. If a
  response is lost, the same request can recover the original links and deadline.
- Ticket rotation uses conditional storage writes. The storage adapter reads
  authoritative metadata separately from the downloaded representation.
- The server handler requires a configured HTTPS origin and operator authorization
  for issue and retire. The CLI sends credentials only to an explicitly pinned
  HTTPS origin. Use trusted deployment configuration for that pin, not request
  data or a user-provided URL.
- The pilot deployment, its environment configuration, tokens, state, and
  operator credentials are intentionally not included. The host must supply the
  storage adapter, proposal validator, and Testnet ledger reader.

Run from the repository root with Node.js 22+:

```sh
node --test web/test/review-recovery.test.mjs
```

The fixtures use synthetic roles and storage. A recovered link does not extend
the deadline. Ticket rotation is not on-chain signature revocation. A hosted
run with two independent passkeys, including staggered approvals and renewal
of only the expired role, is still a release gate. This is not the live
browser playground.
