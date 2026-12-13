# Consumer verification — 2026-12-05

> Historical snapshot. The original revision and assumptions below are preserved. See [current capabilities, architecture and quota policy](CAPABILITIES.md) for the current implementation.

Local D1/Worker fixtures only; no provider effect, broadcast or provisioning.

| Task | Initial verification | Regression before | After |
| --- | --- | --- | --- |
| Outbox dispatcher | Existing claim/ack helpers, no sending consumer (git diff, rg dispatchOutbox) | 2 failures: missing dispatch function | 2/2 pass: partial failure/backoff and stale-owner acknowledgement |

Command: isolated HOME, bun run --cwd packages/worker test test/outbox-consumer.test.ts.

Scheduled trusted-port wiring: regression expected one renewal scan and received zero before wiring; after wiring 2/2 tests pass. Credential cleanup regression received only first workload when revoke failed; after per-workload retry containment both workloads attempted. Scoped revocation markers prevent completed rows starving later cleanup. Actual provider credentials are absent; no claim of external revocation.

Additional cleanup invariant: a failed trusted revoke never writes the successful-revocation marker (1/1 fixture test passed).
