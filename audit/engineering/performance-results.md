# Measured performance results

## Phase 2 renewal publisher journal

Run `bun scripts/benchmark-renewal-journal.ts` at `75fd5db` and at the following journal optimization. Bun 1.4.2, local SQLite WAL, synchronous FULL, temporary private directory and one database per size. Each row is the median of five measured trials after one warm-up. Each trial uses one new operation and deterministic 16 KiB raw fixture transactions per asset, encoded in base64. Timing includes prepare, claim, receipt and readback persistence, completion and reloading all verified asset proofs. It excludes network, signing, signature verification and Worker processing. The script fails on missing proof, mismatched locator or missing verified readback.

| Assets | Prior median ms (range) | New median ms (range) | Ratio |
|---|---:|---:|---:|
| 1 | 2.776 (2.551–3.904) | 1.695 (1.432–3.425) | 1.64× |
| 16 | 182.159 (169.154–207.959) | 24.281 (19.254–25.884) | 7.50× |
| 64 | 3174.339 (2919.131–3690.487) | 82.607 (76.417–97.920) | 38.43× |

Previously, each acknowledgement serialized and updated all signed payloads twice per asset. A separate table now keys each proof by generation and locator. SQLite accepts updates only during publication, fixes the receipt identity and permits the readback flag to advance monotonically. The final transaction still requires evidence for every asset. Local regression cases cover concurrent publication, changed proof, replay, failed readback, process restart, stale claim and missing assets.

Small sample count, shared CPU and local temporary filesystem limit inference. The single-asset ranges overlap. Results apply only to this synchronous journal workload. Large manifests still require full-document writes at prepare, claim and completion. There is no end-to-end 100× result.

## Phase 5 local rerun at 14b7a98

After browser and build workloads exited, `bun scripts/benchmark-renewal-journal.ts` returned medians of 1.232, 12.635 and 47.853 ms for 1, 16 and 64 assets. The 64-asset range was 44.031–52.865 ms. Host load differs from Phase 2. Use the paired Phase 2 comparison above for the journal change.

Run `bun scripts/benchmark-chunks.ts` to compare a synthetic SHA-256 upload per position against the CLI's existing coalescing path. Each case has 64 positions of 90,000 bytes. One warm-up precedes seven trials with alternating execution order. The benchmark asserts request counts and ordered output equality.

| Distinct chunks | Reference calls → CLI calls | Reference bytes → CLI bytes | Reference median ms | CLI median ms |
|---:|---:|---:|---:|---:|
| 1 | 64 → 1 | 5,760,000 → 90,000 | 21.628 | 15.091 |
| 8 | 64 → 8 | 5,760,000 → 720,000 | 20.196 | 14.290 |
| 64 | 64 → 64 | 5,760,000 → 5,760,000 | 20.031 | 31.830 |

At eight unique chunks, the CLI passed 87.5% fewer bytes to the stub. With all unique chunks, the extra hashing cost 11.799 ms and saved no bytes. This isolates an existing trade-off. No real provider, billing or network speedup follows from these numbers.
