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
