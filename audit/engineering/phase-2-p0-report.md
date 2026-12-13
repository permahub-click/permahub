# Phase 2 · Data and provider correctness

Status IN_PROGRESS. The [matrix](master-remediation-matrix.md) tracks individual decisions. Tests use isolated temporary HOME and XDG directories, local D1/DO, generated fixtures and loopback HTTP. Production configuration and live operations have no verification here.

## Delivery and risk

1. PH-FUNC-002, PH-FUNC-003 and PH-SEC-007. The publisher accepts explicit fields and validates the complete content set. Only the Worker adapter transforms bare digests into the prefixed wire format. Gateway and publisher endpoints are configuration. Redirects, timeouts, body size, authorization and response shape are checked. SQLite persists signed intent, attempt and receipt evidence. The caller must provide a journal in a private, owned directory. Deploy compatible peers together. Commits `75fd5db`, `8211a5e`, `96a8931`.
2. PH-DATA-001. Migration 0021 adds lease, evidence, retry and manual attention fields. The provider status lookup can complete verified readback using an existing receipt. No subsequent network mutation is attempted after an ambiguous write. Unknown writes can retain liability indefinitely. Expired unattempted stages are removed during preparation. A changed prepared identity after expiry requires review. See [scheduler evidence](renewal-scheduler-batch.md).
3. PH-DATA-002 and PH-SEC-004. Commit `a865a23` compares membership and cardinality inside D1, revokes the exact old set and activates the recovery key once. Zero active old keys are supported under the same independent recovery and approval requirements. See [recovery evidence](recovery-batch.md).
4. PH-GIT-001/002/003/005 and PH-SEC-001/002/003 require integrated client, Worker, accounting and ACL evidence. Work is open. The phase cannot close until reviewed.

## Re-executed evidence on 2026-12-13

| Command | Result | Scope |
|---|---|---|
| `bun test ./packages/providers/test ./scripts/renewal-loopback.test.ts` | 27/27 | Includes HTTP, journal reopen, parallel requests, gateway outage and receipt immutability. Create `/tmp/opencode` within the isolated command for a legacy provider fixture. |
| `bun run --cwd packages/worker test test/scheduler-property.test.ts test/recovery-property.test.ts test/renewal-port.test.ts test/site-renewal.test.ts test/storage-renewal.test.ts` | 98/98 | At the 26 scheduler test snapshot, before three additions |
| `bun run --cwd packages/worker test test/recovery.test.ts test/recovery-property.test.ts test/control-plane.test.ts test/d1-parity.test.ts test/account-auth.test.ts` | 39/39 | Includes seven tests shared with the previous command |
| `bun run --cwd packages/worker test test/scheduler-property.test.ts test/storage-attribution.test.ts` | 43/43 | Includes 29 scheduler tests, HB-031/033/036 and eight 60 MiB fixture generations with seven successful renewals and one capacity denial |
| `bun run typecheck` | Passed at interim snapshot | Provider package typecheck passed again after journal optimization. Integrated Git changes still need verification. |

On resumption the initial provider run failed five tests. One needed the fixture parent directory. Two causes in the unfinished publisher were confirmed by failing loopback requests and a generated unknown-key test shrinking to a space at seed 5146. A request never released its occupied slot and successful readback had no durable asset checkpoint. The fixes run cleanup in `finally`, record each verified receipt before reading back, and require all evidence before completion. [Benchmark](performance-results.md) reports the isolated cost and limitations.

These results are bounded tests. A missing receipt after a real provider write still requires reconciliation and can require operator action. No production provider, remote service transaction, deployment or live key was used for these tests.

## Phase 2 loopback addendum

The handoff records a successful `node scripts/git-push-e2e.mjs --large` on the local Git stack. At batch 100 the fixture gateway failed with 77,854 bytes held and no ref update. Resuming the same operation completed 1,600 uploads in total with one settlement and no outstanding reservation. The harness is tracked in 1320b2b. The earlier Rust run passed 17 tests. Neither result is a new live provider run. The current root regression includes the Worker Git tests. Admission and ref decisions are separate in D1 and Durable Objects. These scenarios cannot establish atomicity across both stores or prove all possible interruption schedules.
