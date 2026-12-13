# Permahub local closeout · 2026-12-13

## 1. Executive summary

40 of 42 findings have evidence within the scope recorded in the [matrix](master-remediation-matrix.md). Live provider operation and dependency disposition remain open. No deployment, production migration or paid publication was performed.

## 2. Phase completion

| Phase | Local outcome | Evidence and outstanding work |
|---|---|---|
| 1 | Baseline captured | [Baseline](baseline.md), [architecture](architecture-map.md), 84 commits reviewed. Historical audit failed. |
| 2 | Core local scenarios verified | [Recovery, publication and renewal](phase-2-p0-report.md), [Git lifecycle](git-client-batch.md). External receipts remain unverified. |
| 3 | Partial | [Local integration](phase-3-p1-report.md) includes dashboard and configuration tests. PH-FUNC-001 needs live evidence. |
| 4 | Local checks complete | [Scheduler, retention, Git and rate limits](phase-4-p2-report.md). Review thresholds before rollout. |
| 5 | Partial | Six further findings verified locally. PH-SEC-009 remains open. |

## 3. Findings

The [42 individual rows](master-remediation-matrix.md) record cause, fix, tests, verification and residual risk per ID. [Current capabilities](../../CAPABILITIES.md) distinguishes local, fixture and unconfigured paths. The two open rows are independent release blockers.

### PH-SEC-009 dependency inventory

[The CycloneDX SBOM](sbom.cdx.json) contains 924 npm name/version pairs (19 direct, 905 transitive) and 182 Cargo pairs (15 direct, 167 transitive). This covers the root workspace locks including development and platform alternatives. Workspace sources and the separate providers npm lock are outside this build inventory.

Packages named in the earlier report were compared with local package manifests.

| Relationship | Observed versions |
|---|---|
| Direct | astro 5.18.2, vitest 3.2.7 |
| Transitive | @vitest/mocker 3.2.7, undici 7.18.2 / 7.30.2 / 8.13.1, sharp 0.34.5 / 0.35.5, ws 7.5.14 / 8.18.0 / 8.21.0, zod 3.25.76 |

Of 749 physical versions observed under Bun's package store, 748 matched the inventory. The extra workers-types 5.20261127.1 copy differs from the Worker's linked 5.20261202.1. Store presence alone cannot establish deployment. The original audit exit was 1. Its raw report was unavailable. No fresh advisory scan, reachability or exploitability assessment, package upgrade or post-upgrade regression is claimed.

## 4. Invariants

| Contract | Method | Result and boundary |
|---|---|---|
| Managed HEAD follows the remote default | Local Git clone after feature and tag writes, then D1 default switch | Passed. No public default-change API tested. DO-only records retain legacy semantics. |
| Creation and helper name grammar agree | Shared 21-case JSON corpus and 400 generated TypeScript inputs | Passed. A slash in a three-segment alias can produce a valid four-segment alias. The negative case uses a fully qualified workspace URL. Existing rows were preserved. |
| Published limits match the seeded policy | SQLite migration 0009 compared to eight published values | Passed for the seed. Deployed overrides remain unknown. |

The [invariant catalog](invariant-catalog.md) gives earlier results and assumptions. These are bounded observations. No formal proof is claimed.

## 5. Historical coverage

The [historical ledger](historical-bug-corpus.md) records 52 HB entries, evidence classes and gaps. Seven additional tests exercise five HB contracts, the repository grammar and the quota table. The five randomized checks total 800 seeded examples. No one-to-one conversion of all historical entries is claimed.

## 6. Simplification

Tracked TS, Rust, MJS, Astro, CSS and SQL grew from 38,773 lines at 5146f4c to 45,542 at 275ee5d, including tests and tooling. Phase 5 added 480 and removed 40 in these extensions across 23 files. It consolidated name validation and status documentation while preserving separate legacy authority. No removed dependencies, deleted modules or measured complexity reduction are claimed. See the [decision log](simplification-plan.md).

## 7. Performance

See [reproducible benchmark results](performance-results.md). The CLI upload comparison uses synthetic local hashing. The renewal journal exercises local durable writes. Neither measures provider latency. There is no new production estimate for D1 cost, DO latency, browser loading, memory, scheduler throughput or CI duration.

## 8. Verification matrix

A local clone used a temporary HOME, separate XDG paths, offline Cargo cache, copied installed dependencies and the existing Chromium binary cache. Each dashboard Worker run used a distinct local D1 directory. The Git integration harness ran separately in the source workspace with isolated fixture state. No fresh lockfile installation or remote CI run is implied.

| Command | Outcome | Scope |
|---|---|---|
| `bun run lint`, `bun run format:check` | Pass | 261 linted, 132 formatted within configured scopes |
| `bun run typecheck` | Pass | Eight workspaces. During initial sync Astro logged duplicate IDs for bucket-git and operations. Subsequent docs navigation checks passed. |
| `bun run check:actions`, `bun run sbom --check` | Pass | Workflow, five policy assertions and 1,106 components |
| `bun run test` | Pass before root suite expansion | 170 Bun, 19 adapter, 10 preflight, 378 Worker across 31 Worker files |
| Expanded Bun stage from `scripts/test.ts` | 178/178 | Reran the changed stage separately including history and renewal loopback. Eight extra tests, no double counting. |
| `cargo fmt --check`, offline locked workspace Clippy with warnings denied and `cargo test --workspace --locked --offline` | Pass | 8 unit and 10 integration tests after correcting the ambiguous alias fixture |
| `node scripts/git-push-e2e.mjs` | Pass | 23 local migrations, denied admission with zero uploads, interrupted replay with 17 unique uploads, fast-forward with three new uploads and branch matrix |
| `bun run test:cli:e2e` | Pass | Isolated Worker and D1 lifecycle |
| `bun run build:landing`, `bun run test:docs` | Pass | 16 pages, 19 assets in the standalone check, 10 Chromium cases |
| `bun run --cwd packages/cli build` | Pass | Local executable |
| `bun run --cwd packages/worker preflight:production` | Blocked, exit 1 | Eight missing or invalid production settings |
| `bun audit --json` | Historical failure only | PH-SEC-009 remains unresolved |
| `bun run test:dashboard` | 12/12 | Static dashboard with fixture responses |
| `bun run build`, `bun run --cwd apps/web typecheck` | Pass | Restored normal build after fixture tests. 12 web pages, 37 assets across both apps within the 95,000-byte cap. Web check reported two hints and zero errors. |
| `bun run test:e2e -g 'AppForge\|appforge'` | 5/5 after repair | Initial full run passed 56 of 57. A late draft read overwrote edits. The first guard prevented FormData access on a failed refresh. The final guard retains the selected draft and blocks writes until a valid read. |
| `bun run test:e2e --workers=2 --retries=0 --timeout=90000` | 57/57 in 6.3 minutes at 275ee5d | The preceding rerun found a cancelled workspace owner check. The final run includes both delayed-read regressions and fresh local D1 state. |
| `bun test ./apps/web/src/scripts` | 6/6 at 275ee5d | Web unit subset rerun alongside updated web typecheck, build, format and lint |
| `bun run --cwd packages/worker readiness` | Static diagnostic only | Six unavailable dependencies, three unconfigured policies, liveVerified false |

## 9. Remaining risks

See [remaining risks](remaining-risks.md) for confirmed, environment-dependent, potential and operator decisions. The [Phase 5 report](phase-5-p3-report.md) describes the two additional UI fixes.

## 10. Deployment recommendation

**NOT READY**. Production preflight failed, provider evidence is incomplete and dependency disposition remains open.
