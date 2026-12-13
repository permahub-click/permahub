# Permahub implementation status — 2026-12-04

> Historical snapshot. The original revision and assumptions below are preserved. See [current capabilities, architecture and quota policy](CAPABILITIES.md) for the current implementation.

The repository now has persistent signed workflows for all four Free domains, connected CLI/dashboard clients, native storage and isolated-build contracts, and an authenticated Akash observation adapter. This is not a complete live storage/compute product. Important provider execution and product integration work remains; local fixture success must not be represented as live deployment success.

All changes remain local and uncommitted. No funding, real-money transaction, Mainnet activity, production deployment or billing activation was performed. Incoming modifications and `docs/` deletions were preserved.

## Unresolved key deletion incident

A delegated key-storage test deleted `/home/bernieweb3/.permahub` outside its fixture. The deleted files remain unrecovered. Read-only bounded searches found no matching backup or accessible deleted open file handles. No replacement identity was created for the real home and no invasive filesystem recovery was attempted. Exact deletion timing and previous directory contents remain unverified because the responsible agent's incident-report continuations failed with connection errors.

See [KEY-DIRECTORY-INCIDENT.md](KEY-DIRECTORY-INCIDENT.md) for evidence and containment. The root test runner now starts a subprocess with an isolated home before imports, and recursive cleanup validates generated fixture paths. This mitigation does not recover the deleted authority.

## Implemented behavior

| Area | Available behavior | Material limits |
| --- | --- | --- |
| Shared control plane | Signed v2 envelopes, account claim, current ownership/role checks, version guards, semantic idempotency, nonce replay protection, command/operation records, reservations, audit/outbox and private paginated queries | Approved entitlement and provider policy is not seeded with invented commercial values |
| Bucket/Git | Bucket/repository metadata, immutable content generations, explicit trusted verification and guarded activation; historical Git transport/refs/clone retained | Repository visibility is metadata intent; legacy reads remain public. New native Git writes are deliberately blocked pending verified native generation activation integration |
| Static Sites | Immutable releases/channels, guarded activation/rollback, history, generation readback evidence; historical hostname routing, rollback and bindings preserved | New v2 Site channel pointers are not connected to legacy hostname routing. CLI native publication fails before uploading with `NATIVE_ACTIVATION_UNAVAILABLE` |
| Fullstack | Digest-pinned releases/specs, workload metadata, Preview/update/renew/stop intents with trusted admission ports; distinct desired and observed states; observation evidence and bounded expiry safety intents | Runtime admission defaults unavailable. No live chain transaction, owned lease executor, runtime log transport or independent signer integration |
| AppForge | Versioned drafts, immutable typed artifact manifests/releases, artifact verification/backup boundaries, exact OCI release linkage into Fullstack Preview commands | Live artifact verification/admission ports are unconfigured. Declaring a digest is not proof of provenance or registry availability |
| Native storage | Exact pinned Irys SDK imports, Devnet-only policy, bounded upload protocol, durable prepared/verified local journal, real SDK receipt verification boundary and readback checks | No live upload/receipt was obtained. Devnet probes returned HTTP 403. Signer and approved finite policy must be provisioned independently |
| Native reads | Explicit backend/network mapping for Git object reads; bounded trusted HTTPS gateway, no native redirects or legacy fallback; reconstructed chunks verified | Native IDs are never inferred from historical ID shape. A configured gateway does not prove provider retention or consensus |
| Generation evidence | Every required native object gets streamed size/SHA-256 verification; immutable evidence rows bind successful verification and activation | Label is `gateway-content-readback`; receipt verification is explicitly `not-performed`. Readback does not establish a fresh 56-day lifetime |
| Source/builds | Owned immutable source/config metadata, strict archive validation package, approved-policy admission, isolated builder client, persistent dispatch/reconciliation/cancellation fences, private bounded logs, signed publisher/OCI verification | No isolated builder/source-verifier/publisher/registry service deployed or configured. Source registration remains `unverified`. No source executes in Workers |
| Akash adapter | Narrow Node service, exact SDK pin, scoped signed requests, durable SQLite inbox/journal, chain identity preflight, generated gRPC deployment reads and explicit unknown outcomes | Create/update/stop are explicitly blocked. There is no signer or transaction executor; credentials alone cannot enable lifecycle execution |
| Dashboard | Signed claim/connect, workspace/project context, forms and histories for all four domains, usage/activity/operations, source/build forms, encrypted v2 key import in memory, preserved legacy reads/rollback/bindings | Workflows expose unavailable policy/provider states. Runtime and storage outcomes remain unproven outside fixtures |
| CLI/key handling | Signed product/build routes, safe local origin handling, bounded input/response parsing, no mutation auto-retry, encrypted new keyfiles, non-overwriting migration copies, Rust helper delegates signing to CLI | Real init requires user passphrase. Legacy plaintext keyfiles remain readable for compatibility; migration does not silently rewrite them |

The three initial defects were fixed: revoked additional keys on v1 mutation authorization, reconciliation incorrectly succeeding after unknown/receipt-loss outcomes, and usage pagination limits/composite boundaries. Their regressions are covered by Worker runtime tests.

## Validation evidence

Executed locally, with generated identities and controlled provider fixtures:

| Check | Result |
| --- | --- |
| `bun install --frozen-lockfile` | Passed; no lockfile changes required |
| `bun run lint` | Passed; 78 files in the declared incremental scope |
| `bun run format:check` | Passed; same incremental scope |
| Workspace typechecks | All eight passed; legacy web script has an unused-variable hint |
| Root isolated test runner | 130 Bun tests, 14 Node adapter tests and 90 Worker tests passed |
| Rust workspace tests | Six unit and two native protocol tests passed |
| `cargo fmt --all -- --check` | Passed |
| Dashboard and landing builds | Passed; generated assets all at most 95,000 bytes |
| Compiled CLI build | Passed |
| CLI lifecycle against isolated local Worker/D1 | Passed: signed claim, semantic retry, four domains, repository, unverified source/config metadata, pinned workload metadata, immutable AppForge release, usage/audit |
| Local Chromium browser tests | Dashboard agent reports all seven passed, including source/build metadata and missing-policy behavior |

An earlier integrated run caught two activation failures, which were resolved and covered by the final 24 product tests. Another run exceeded Bun's default five-second timeout for scrypt subprocess tests under concurrent tooling load, causing cascading mock failures; the isolated runner now uses a bounded 30-second per-test timeout, and the suite passed afterward. The SDK uses its JavaScript bigint fallback in this environment.

Tests do not prove live provider billing, receipt issuance, retention, chain state, registry availability or termination. CI is added but has not run remotely. No claim of exhaustive browser or security coverage is made.

Fixture screenshots, inspected by the parent for desktop Fullstack and mobile AppForge:

- [Bucket desktop](/tmp/opencode/permahub-bucket-desktop.png)
- [Sites desktop](/tmp/opencode/permahub-sites-desktop.png)
- [Fullstack desktop](/tmp/opencode/permahub-fullstack-desktop.png)
- [AppForge desktop](/tmp/opencode/permahub-appforge-desktop.png)
- [AppForge mobile](/tmp/opencode/permahub-appforge-mobile.png)

## Remaining engineering and external dependencies

1. Recover the deleted key material from an existing backup/snapshot or obtain an administrator's recovery assessment. Replacement identities do not restore old authority.
2. Connect native upload locators, verified generations and authorization/accounting to actual Git registration and Site hostname activation before removing the intentional CLI write block. Preserve historical reads and rollback.
3. Implement the independently authorized Akash signer/effect executor, serialized sequence lane, owned deployment/provider transport, confirmation and cleanup. The current observation adapter is not that executor.
4. Connect trusted observation ingestion to authenticated adapter queries and operate an outbox/reconciliation consumer. The exported scheduler commits bounded expiry intent only; it cannot prove external closure or release liability. No deployed cron was configured.
5. Deploy/configure the isolated source verifier, builder, trusted publisher and real OCI registry; wire trusted build dispatch/reconciliation functions to an operated consumer. Verified build completion does not automatically deploy or switch release/channel pointers.
6. Supply founder-approved finite Free allowances/sponsorship, storage/compute policies, Irys Devnet receipt trust/gateway/signer, and explicitly approved isolated Akash Sandbox chain/provider capabilities. No Mainnet or production action is authorized by these local changes.
7. Run an authorized live Sandbox lifecycle and fault/recovery matrix once those gates are satisfied, including renewal generation activation, ambiguous external effects, restart recovery, expiry cleanup and verified liability settlement.

## Preserved authority

The three authoritative files were not edited. Their SHA-256 values still match the starting values:

```text
388b721681cc1e2401609832ec447fa379e79c66872c16ac6d5c5a3c26192610  stage-b-architecture.md
570d8b066b59a6b6505b9821439ee5ce0b0f9aee7e6938351c2c62a34f0914f1  design.md
fedc854a004fe3eb7c1e12c5f02858fe761eb4ae86b99d536e5958371ed3fb92  design-tokens.css
```

For local commands and safe fixture execution, see [DEVELOPMENT.md](DEVELOPMENT.md). Provider version/integrity evidence and integration contracts are under [providers](packages/providers/README.md), [Akash adapter](packages/akash-adapter/README.md), [product APIs](packages/worker/src/modules/products/API.md), and [source/build APIs](packages/worker/src/modules/builds/API.md).
