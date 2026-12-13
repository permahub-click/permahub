# Permahub capabilities and limits

Updated 2026-12-13. This inventory describes the repository and local evidence. The production gate is blocked. Earlier status, architecture and verification files retain their original revision scope.

## What runs where

The Worker authenticates signed commands and applies resource policy. D1 holds account membership, versions, quotas, reservations and operation records. Durable Objects serialize Git decisions and keep receipts. KV provides projections. The Rust Git helper works with the CLI for signed access. The Astro dashboard submits the same API contracts. Provider work requires separately configured services. D1 transactions do not span the object coordinator, publisher or provider.

| Capability | Status | Scope and evidence |
| --- | --- | --- |
| Accounts, workspace access, resource roles, recovery | Implemented, locally tested | Signed requests and local D1 tests. [Recovery evidence](audit/engineering/recovery-batch.md). |
| WorkOS login and device approval | Implemented, locally tested | Browser tests use a simulated identity provider. A production client, callback, approved origins and credentials are required. |
| Bucket and Git | Implemented, locally tested | Bucket is one Git repository; creating it atomically initializes private Git metadata. Personal URLs are `permahub://owner/bucket`; workspace URLs are `permahub://workspace/project/bucket`. Migration 0024 preserves transport identities and splits old nested repositories with their ACLs and deletion state. Managed push admission, permits, interrupted push recovery, private clone and remote default selection use local Git and fixture storage. New writes to unmanaged legacy repositories are unavailable in the helper. |
| Historical storage and FlashNS | Implemented, locally tested | Compatibility reads and routing have local coverage. Legacy public content may remain accessible outside the API. |
| Native Irys Devnet readback and renewal | Implemented, locally tested | Verified reads check content against the declared digest. Publication and restart tests use local transports and receipts. No production lifetime or availability guarantee. |
| Live storage publication | Beta verified, zero-spend | A fresh unfunded signer completed real chunked push → clone on beta with receipt/readback verification and a zero balance before and after. [Evidence](audit/engineering/free-plan-beta-2026-12-13.md). No Mainnet or paid fallback was enabled. |
| Static Sites | Implemented, locally tested | Site metadata, immutable releases, activation and rollback are separate from network routing and TLS. |
| Fullstack and AppForge | Implemented, locally tested | Pinned service metadata, manifests, artifact references, release records, ACL and replay. Independent AppForge binary upload is unavailable. |
| Trusted builds, registry publication, AppForge backup and Akash execution | Fixture-only | Local adapter contracts and controlled fixtures. No live build, registry push, backup or paid deployment was verified. |
| Akash observations | Implemented, locally tested | Trusted observations, expiry, cleanup and journal snapshots tested locally. A recorded observation does not prove final settlement. |
| Mainnet and billing activation | Unavailable | No deployment, funding, escrow or activation is authorized by a plan row. |
| Dashboard and CLI | Implemented, locally tested | [Browser, CLI and keyboard evidence](audit/engineering/phase-3-p1-report.md). |
| Production deployment | Unavailable | [Static preflight](audit/engineering/provider-readiness.md) rejects the current profile. |

## Free policy

[Migration 0009](packages/worker/migrations/0009_entitlement_versions.sql) seeds the following `free-v1` values. A seeded number describes the control-plane policy. It does not establish that every external service enforces it. Inspect the account response and applicable meter policy before an operation.

| Scope | Seeded values |
| --- | --- |
| Account | 3 active workspaces excluding standalone containers, 100 writes per UTC day |
| Workspace | 10 active projects, 20 repositories, 5 sites, 3 Fullstack apps, 5 AppForge apps |
| Storage | 512 MiB per account, 1 GiB per workspace, 10 GiB globally. All applicable bounds must pass. |
| Monthly egress | 10 GiB per account and 100 GiB globally |
| Build | 60 minutes per month, 15 minutes per build, one concurrent build. Static output 100 MiB and OCI output 200 MiB. |
| Preview | One concurrent preview, 7 days, global concurrency 25. The 5 AKT monthly escrow field is a ceiling only. |
| Logs | 1 MiB, 100 KiB/s and 7 days of retention |
| Renewal | 56-day cycle, preparation day 52, 7-day grace and a rollback setting of 3 generations |

Verified generations count toward **lifetime storage**. Eight verified generations of 60 MiB count as 480 MiB even with just 60 MiB active. Rollback settings and the 30-day attribution field do not remove older verified bytes. Active pointers, channels and retries do not multiply the same registered generation. Preparing content and unresolved publication can hold capacity until reconciliation. See the [storage projection](packages/worker/src/modules/products/API.md) and [Phase 4 operating limits](audit/engineering/phase-4-p2-report.md).

[Local development](DEVELOPMENT.md) · [Finding matrix](audit/engineering/master-remediation-matrix.md) · [Dependency inventory](audit/engineering/sbom.cdx.json)
