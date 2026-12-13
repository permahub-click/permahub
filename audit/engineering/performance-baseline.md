# Performance baseline

Measured before remediation at HEAD `5146f4c2d3b6a74f23a663c3bce715580be94a74`, Bun 1.4.2 / Node 24.22.1 / Rust 1.96.1 on this host. No existing tracked project benchmark suite was found.

## Methodology

Commands use an allowlisted environment and isolated HOME/XDG directories. Wall times use Python `time.monotonic()`, one cold run per command, with stdout/stderr written to logs. Other independent baseline commands ran concurrently; these are descriptive baselines, not statistically controlled claims of speedup. Repeated isolated trials and comparable workloads are required before performance claims.

| Critical command | Baseline wall time | Result |
|---|---:|---|
| Full workspace typecheck | 67.288 s | pass |
| Allowlist lint (113 files) | 0.667 s | pass |
| Format check | 1.164 s | fails on 3 files |
| Dashboard static build + assets | 16.049 s | pass |
| Landing/docs build + assets | 12.746 s | pass |
| Compiled CLI build | 1.361 s | pass |
| CLI/D1/Worker lifecycle | 49.314 s | pass |
| Worker tests | 90.84 s | 294 tests, 26 files |

## Measured structural costs from current implementation

These are algorithmic operation counts derived from source, not latency benchmarks:

- Git closure of 1,600 objects at 16 registrations/batch produces 100 admission commands plus one refs mutation. At a 100-command daily ceiling this fails due to batching overhead.
- Object reachability reads every visited object's complete bytes before identifying its children. A tree with four 20 MiB sibling blobs crosses the 64 MiB authorization traversal limit, even when only one blob is requested.
- Anonymous lookup accepts 256 SHAs and does not deduplicate checks or share budgets across graph traversals.
- Root Bun test discovery by a non-`./` pattern includes an ignored historical checkout under target. Current root explicit paths avoid this; web orchestration must preserve explicit paths.
- Worker startup applies all 19 migration files per isolated test environment; correctness isolation must not be removed to shorten startup.

## Benchmark plan

1. Git graph traversal: fixed seed graphs, shared objects, 4 × 20 MiB sibling payloads; record visited graph nodes, provider byte reads, DO calls and median/p95 time. Compare existing traversal against metadata-assisted implementation on the same authorized graphs. Verify private siblings never leak.
2. Push admission: 0/1/32/1,600 unique objects, duplicates/replays, denied actors, concurrent operations; record command count, storage accounting and fake uploader calls. A denied push must always have zero uploads.
3. Scheduler: deterministic due workload sets across multiple simulated days; record fairness, query count, backlog and publication calls under injected faults.
4. Frontend index: fixed product query latencies and partial failures; record time to preserved usable results, request count, stale/error behavior.

No 100× claim is made. Bottlenecks, workload scope and correctness limits will be retained in performance-results.md.
