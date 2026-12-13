# Phase 4 local verification

Scope covers scheduler reporting, observation fairness, journal retention, device admission, Git reads and validation coverage. Earlier keyboard, auth recovery and test isolation results are in [the local integration report](phase-3-p1-report.md). The [matrix](master-remediation-matrix.md) tracks independent findings. No production settings, external credentials or live transactions were used.

## Scheduler and retention

Apply migrations 0022 and 0023 in order through the existing migration workflow before releasing the Worker. Only local D1 applied them in this verification.

Each scheduled consumer emits a `scheduler.consumer` event with name, completion status, alert flag and allowlisted integer counters. Alert on `alert=true`. Investigate skips against intended adapter configuration, failed tasks, unresolved publication, manual attention, cursor conflicts and saturated backlog samples. Counts refer to each consumer's own task. A successful dispatch or expiry does not imply provider completion. The backlog sample runs alongside work. It can include rows processed by the same tick. Queue samples saturate at 101, except device capacity at 1,000. The renewal sample covers existing jobs and excludes generations for which a job has yet to be created. The observation sample counts eligible running workloads.

A persistent versioned cursor scans up to 25 eligible sandbox workloads in ID order with one row of lookahead. Each sweep freezes its highest ID and wraps after its last page. Newly eligible earlier IDs wait for wraparound. Failed attempts advance with the page. A competing tick cannot overwrite a newer cursor, although overlapping ticks can still attempt the same observation. Expiry is checked at page selection. This is bounded evidence for a stable population, not a starvation proof under continuous churn or hung adapters.

Three simulated days covered 51 eligible workloads and one expired workload. Each day scanned pages of 25, 25 and 1. Fifty failed observations per day did not block the successful one. Three fresh receipts added exactly three immutable evidence rows and three outbox events. Seven simulated adapter days with 51 operations per day produced 357 operations and 357 inbox records. The source and compact snapshot both replayed every record and rejected new work at the configured operation limit without retaining a partial inbox insert. See [journal maintenance](../../packages/akash-adapter/README.md). No approved deletion policy exists. Snapshotting does not solve long-term logical growth.

## Device and public Git controls

The [device policy](../../packages/worker/src/modules/account-auth/API.md) uses provisional deployment thresholds. Local D1 tests included concurrent admission for one remaining slot, expiry, one-day diagnostic cleanup and the shared minute boundary. Historical rows and completed requests do not occupy active pending slots.

A public lookup deduplicates up to 256 input hashes before both authorization and catalog lookup. Its traversal shares a limit of 512 owner checks, 512 repository candidates, 4,096 queued object identities and 64 MiB of verified graph content. A repeated SHA within one graph occupies one slot. Different repositories retain independent authorization checks. A sufficiently large legitimate request may now return 429 and should be divided into smaller batches. The byte limit measures graph content, excluding transport overhead and the final response. Non-target blobs require scoped catalog metadata only. Targets and parent objects still require integrity verification. Test fixtures omit the unrelated blob's gateway response and verify that the requested object remains readable.

The production package preflight requires a unique `GIT_READ_LIMITER` entry in `ratelimits` with a numeric namespace string and positive integer limit per 10 or 60 seconds. Select the namespace and rate in the operator-reviewed profile. The runtime uses the binding when available on public object lookup and download. Requests without a connecting IP share the fallback key. No binding has been provisioned here. The [production preflight report](provider-readiness.md) records the remaining release conditions.

## Validation scope

Biome uses the existing error rules for files under apps, packages and scripts. Generated output, dependency directories and VCS-ignored files remain excluded. Formatting retains the earlier narrower scope to avoid unrelated rewrites. CI now checks Rust formatting and Clippy across the locked workspace and all targets. The local checks used the offline Cargo cache.

## Results on 2026-12-13

| Check | Local evidence |
| --- | --- |
| Root regression | 573 passed. Bun 170, Node adapter 19, preflight 10, Worker 374 across 31 files in 176.01 seconds for the Worker portion. |
| Additional Git and auth integration run | 32/32, including one later regression with 16 preceding historical repositories and 80 one-MiB sibling mappings. Only target and tree bytes were served. The other 31 overlap root coverage. |
| Rust | 17/17 offline. Formatting and Clippy with warnings denied passed. |
| Biome | 255 lint files and 127 format files. An explicit run over the 187 tracked TS, MTS, JS, MJS and TSX files under apps, packages and scripts also passed. The file count is not code coverage. |
| Typecheck and builds | Eight workspace typechecks, web and CLI builds passed. Asset check covered 37 files across the two existing app outputs. |
| Renewal fixtures | One loopback test passed, 18 assertions. The local journal benchmark completed 1, 16 and 64 asset cases. No production performance claim. |
| Deployment guard | Real local profile returned exit 1 with eight missing requirements. No deploy callback was invoked. |

The first root attempt recorded three failures. The running Worker had loaded the earlier module when two new device tests were added. An independent integration test also expected an unredacted error argument. The updated test requires a structured failure event, no exception text and continued renewal scanning. The successful root invocation started with the runtime changes in place. The last Git fixture was checked separately as listed above. Phase 4 evidence is local. Production admission, alerts, live provider behavior and irreversible retention decisions remain outside this verification.
