# Consumer verification — 2026-12-05

Local D1/Worker fixtures only; no provider effect, broadcast or provisioning.

| Task | Initial verification | Regression before | After |
| --- | --- | --- | --- |
| Outbox dispatcher | Existing claim/ack helpers, no sending consumer (git diff, rg dispatchOutbox) | 2 failures: missing dispatch function | 2/2 pass: partial failure/backoff and stale-owner acknowledgement |

Command: isolated HOME, bun run --cwd packages/worker test test/outbox-consumer.test.ts.
