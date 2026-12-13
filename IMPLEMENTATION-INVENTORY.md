# Permahub implementation evidence

> Historical snapshot. The original revision and assumptions below are preserved. See [current capabilities, architecture and quota policy](CAPABILITIES.md) for the current implementation.

Inspected 2026-12-04 on `product-discovery` at `3ca0b19`, before implementation changes in this session. The branch was three commits ahead of its upstream. The three authoritative root documents were read and remain unchanged.

## Preserved incoming work

The working tree already contained modified dashboard files, Worker compatibility authorization changes, shared v2 exports, untracked v2 contracts/control-plane/migration/test files, and deletions throughout the former `docs/` tree. These are incoming changes, not cleanup targets. No reset, checkout, document restoration, or deletion was performed.

## Initial inventory

| Area | Evidence | Actual initial state |
| --- | --- | --- |
| Workspace | Root `package.json`, `bun.lock`, `Cargo.lock` | Bun workspaces; Astro web/landing; Hono Worker; Bun CLI; Rust Git helper. Dependencies already installed. No CI workflow or lint/format gate. |
| Legacy Bucket/Git | Worker `coordinators.ts`, `core.ts`, `index.ts`; Rust helper | Signed registration, hash-verified object retrieval, refs with atomic CAS, ancestry checks, anonymous clone and annotated tags implemented. New writes still use hand-built ANS-104/Turbo. No native Irys writer or renewable generations. |
| Static Sites | CLI `index.ts`; Worker catalog/hosting; web `legacy-api.ts` | Local-output upload, path manifest activation/history, signed rollback and compatible bindings implemented. Activation validates manifest syntax but does not verify hashes of every asset. No v2 persistent Site model, source builder, or renewal. |
| Fullstack | Web `Dashboard.astro` capability gates | Explanations and disabled controls only. No service/release/workload schema, OCI builder/registry, Akash adapter/signer, or verified compute operation. |
| AppForge | Web `Dashboard.astro` capability gates | Explanations only. No applications/drafts/releases/artifact verification/backups/deployment links. |
| Identity/control plane | Shared `contracts/v2`; Worker `modules/control-plane`; `0001_control_plane.sql` | Signed v2 envelopes, account claim, owner keys, revocation/rotation, workspaces/projects, transaction guards, nonce/idempotency, quota reservations, audit/outbox/inbox/reconcile primitives. Recovery intentionally unconfigured. |
| Dashboard | Astro shell/components, navigation/controller, canonical-token import | All four routes and responsive/theme foundations; useful public Git/static exploration and legacy signed changes. No signed v2 account/workspace/usage/activity connection. |
| CLI | `packages/cli/src` | Init, local static deployment, legacy binding, DNS/HTTP resolver. No v2 product commands. Local keys protected by filesystem permissions, not encrypted storage. |
| Providers | Dependency manifests and upload entry points | No Irys-native/Akash SDK dependency or adapter package. Legacy reads use Turbo/Arweave gateway with bounded reads and redirect allowlist. |
| Persistence | Wrangler configs, migration, DO constructors | Local D1 configured; production config has existing KV/DOs but no v2 D1. SQL migrations applied during runtime tests. No production migration executed. |

## Confirmed priority defects

1. `assertLegacyOwnerAuthorized` queries a claimed legacy alias only, allowing revoked additional account keys to fall through as unclaimed owners.
2. `finishReconcileStep` permits `complete: true` for an unknown external outcome and overwrites an existing receipt with null.
3. `/usage/query` returns its `limit+1` lookahead, has no next cursor, and uses only the meter as a boundary despite sorting by meter and window.

## Executed baseline validation

- `bun run typecheck`: passed for all five workspaces; one existing unused-variable hint in dashboard.
- `bun run test`: 30 shared/CLI tests and 39 Worker runtime tests passed, including D1 migrations, legacy authorization, quota/idempotency races and hosting.
- `cargo test --workspace`: six unit and two protocol/anonymous-clone tests passed.
- Builds, browser tests, native providers and complete four-domain lifecycles were not validated at inventory time.

## External gates

No approved numerical quota/sponsorship matrix, approved Sandbox chain/provider credentials, isolated builder service, OCI registry, signer service or native Irys upload credentials is present in the inspected configuration. Code and fixture-based contract tests can proceed. Live uploads/provisioning, funding, Mainnet and production operations are not authorized by this inventory. Missing policy must remain explicit, never be replaced with invented success or unlimited capacity.

Session changes and executed checks are recorded separately in `IMPLEMENTATION-STATUS.md`.
