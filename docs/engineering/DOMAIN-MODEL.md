# Domain Model

This model is derived from the selected strategy (verified continuity), not from the v1 code. It re-evaluates the earlier concepts (`Bucket`, `Project`, `Repository`, `Release`, `Artifact`, `Evidence`, `Deployment`, `Preservation`) and explicitly retires those that no longer carry their weight.

---

## 1. Bounded contexts

```mermaid
flowchart LR
  subgraph Core
    P[Project & Manifest]
    S[Snapshot & Bundle]
    V[Verification]
    E[Evidence / Receipts]
  end
  subgraph Supporting
    I[Identity & Access]
    T[Tenancy & Entitlement]
    D[Distribution & Integrations]
    A[Audit]
  end
  P --> S --> V --> E
  I --> P
  T --> P
  D --> V
  E --> A
```

| Context | Responsibility | Owns |
|---|---|---|
| **Identity & Access** | Users, tokens, scopes, sessions | `User`, `Token`, `Role` |
| **Tenancy & Entitlement** | Workspaces, plans, limits | `Workspace`, `Plan`, `Subscription` |
| **Project & Manifest** | What is being preserved; declared inputs | `Project`, `Manifest` (VO), `EnvironmentSpec` |
| **Snapshot & Bundle** | Immutable capture and storage | `Snapshot`, `Bundle`, `ObjectRef` |
| **Verification** | Dispatching a rebuild and recording what came back | `VerificationRun`, `CheckResult` |
| **Evidence** | Signed, durable record with a declared trust model | `Receipt`, `SigningKey`, `KeyHistory` |
| **Distribution & Integrations** | CI, MCP, exports | `Export`, `CiBinding`, `AgentBinding` |
| **Audit** | Who did what | `AuditEvent` |

**Context boundaries:** Verification does not read the Project aggregate directly; it receives a `VerificationSpec` (manifest + snapshot). Evidence does not know about billing. Entitlement checks happen at the application layer, not inside aggregates.

---

## 2. Aggregates

### 2.1 Workspace (aggregate root)
- **Entities:** `Member`.
- **Value objects:** `WorkspaceId`, `PlanCode`, `SeatCount`, `ProjectQuota`.
- **Invariants:** at least one owner; seat count ≥ members; projects ≤ plan quota; deletion requires ownership transfer or explicit confirmation.
- **Commands:** invite, change role, remove member, upgrade plan.
- **Events:** `WorkspaceCreated`, `MemberInvited`, `MemberRoleChanged`, `PlanChanged`.

### 2.2 Project (aggregate root)
- **Entities:** `ProjectEnvironment` (e.g. production, staging).
- **Value objects:** `ProjectId`, `ProjectSlug`, `Manifest`, `StorageBinding`, `VerificationPolicy`.
- **Invariants:** slug unique per workspace; manifest valid; `verification.cadence ≥ 24h` for paid scheduled plans; referenced storage binding exists.
- **Commands:** create, update manifest, archive, delete.
- **Events:** `ProjectCreated`, `ManifestUpdated`, `ProjectArchived`, `ProjectDeleted`.

### 2.3 Snapshot (aggregate root)
- **Entities:** none mutable; objects are referenced immutably.
- **Value objects:** `SnapshotId` (ULID), `ContentDigest`, `Completeness`, `BundleManifest`, `ObjectRef`, `SourceRevision`.
- **Invariants:** `content_digest` is recomputable from the content set and excludes capture metadata; `completeness` is derived from the exclusion list and is part of identity; every object exists and matches its hash before `status = complete`; the digest is immutable; duplicate content in one workspace returns the existing snapshot.
- **Commands:** create, markComplete, markFailed.
- **Events:** `SnapshotStarted`, `SnapshotCompleted`, `SnapshotFailed`.

### 2.4 VerificationRun (aggregate root, short-lived)
- **Value objects:** `RunId`, `VerificationSpec`, `EnvironmentFingerprint`, `CheckResult[]`, `Outcome`.
- **Invariants:** `outcome` is copied from a signature-verified receipt and is never asserted by the run itself; `observed` is unreachable without a receipt; a run cannot change after `observed`; environment fingerprint recorded; absence past the expected window yields `missed`, which is not a failure.
- **Commands:** request, dispatch, observe, markMissed, markDispatchFailed, cancel.
- **Events:** `VerificationRequested`, `VerificationDispatched`, `VerificationObserved`, `VerificationMissed`, `VerificationDispatchFailed`.

### 2.5 Receipt (aggregate root)
- **Value objects:** `ReceiptId`, `ReceiptBody`, `BodyCanonical`, `Signature`, `IssuerKeyId`, `TrustModel`, `Outcome`.
- **Invariants:** `body_canonical` is the signed artifact and is immutable; `body` is a query index only; signature valid over the canonical bytes; `receipt.content_digest` equals the verified snapshot's digest; `outcome` follows the derivation rule and is never set by hand; one receipt per observed run (retries produce new runs).
- **Commands:** issue, verify (read-only operation modelled as a service).
- **Events:** `ReceiptIssued`, `ReceiptVerifiedExternally`.

---

## 3. Value objects

| VO | Rules |
|---|---|
| `Digest` | `sha256:<64 lowercase hex>`; algorithm-prefixed |
| `ContentDigest` | `Digest` computed over the JCS content set only; capture metadata excluded |
| `Completeness` | `complete` \| `partial` \| `degraded` plus itemised exclusions with fixed reason codes |
| `TrustModel` | `self` \| `notary` \| `keyless`; determines what the signature may be described as |
| `SnapshotId` | ULID, 26 chars, sortable |
| `ProjectSlug` | `[a-z0-9][a-z0-9-]{1,61}[a-z0-9]` |
| `EnvVarName` | `[A-Z_][A-Z0-9_]{0,127}`; value never stored |
| `ToolVersion` | name + version string + optional digest |
| `EnvironmentFingerprint` | image digest + runtime + OS + arch + package manager version |
| `StorageBinding` | provider (`s3`), endpoint, bucket, prefix, region, credential ref (never secret) |
| `FailureCategory` | enum: integrity, dependency, build, runtime, smoke, timeout, environment, config |

---

## 4. Domain services

| Service | Responsibility | Determinism |
|---|---|---|
| `ManifestDetector` | Produce a manifest from a working tree | Heuristic; requires confirmation |
| `SnapshotBuilder` | Create bundle and objects | Deterministic for same inputs |
| `IntegrityVerifier` | Verify object and bundle hashes | Deterministic |
| `RestoreExecutor` | Materialize a bundle in a clean environment | Deterministic given image |
| `CheckRunner` | Run build/smoke with timeouts | Deterministic given inputs |
| `ReceiptIssuer` | Canonicalize + sign | Deterministic signature over body |
| `DriftAnalyzer` | Compare manifests | Deterministic |
| `EntitlementPolicy` | Enforce plan limits | Deterministic |

**Rule:** no domain service calls an LLM. Diagnostic assistance is an application-layer feature that produces suggestions, never state changes.

---

## 5. Domain events and policies

| Event | Consumers | Policy |
|---|---|---|
| `SnapshotCompleted` | Verification scheduler, usage meter | Auto-verify if project policy says `on_snapshot` |
| `VerificationObserved` | Evidence, UI, drift analysis, alerts | Copy `outcome`; update project status; alert on `failed`/`partial` |
| `VerificationMissed` | Alerting, scheduler | Scheduling signal only; never counted as a failure and never changes project status |
| `ReceiptIssued` | Audit, export | Append to project evidence log; immutable |
| `ProjectDeleted` | Storage reaper, audit | Schedule bundle deletion per retention |
| `PlanChanged` | Entitlement, project limits | Apply downgrade at period end, never mid-cycle data loss |

**Idempotency:** consumers must be idempotent by event ID (`snapshot_id`/`run_id`); duplicate delivery is expected.

---

## 6. State machines (summary — full detail in STATE-MACHINES.md)

- **Snapshot:** `started → uploading → verifying → complete | failed`.
- **VerificationRun:** `requested → dispatched → observed | missed | dispatch_failed`; `cancelled` only before dispatch.
- **Project continuity status:** `unknown → pending → verified | partial | failing | stale`.
- **Subscription:** `trialing → active → past_due → canceled | expired`.

---

## 7. Re-evaluation of the earlier domain concepts

| Earlier concept | Decision | Rationale |
|---|---|---|
| **Bucket** | **Retire** → `Workspace` | "Bucket" conflated a storage container with a lifecycle boundary; it confused customers and code. Workspace is the tenant boundary; bundles have their own storage binding. |
| **Project** | **Keep** | Correct unit of value and pricing. |
| **Repository** | **Demote to reference** | A Git repo is an input (`SourceRevision`), not an aggregate; the product must not own Git semantics. |
| **Release** | **Retire as aggregate** → view over `Snapshot + Receipt` | "Release" implied a publishing workflow the product does not own; the verifiable unit is the snapshot/receipt pair. A "release view" may exist in UI. |
| **Artifact** | **Rename** → `Bundle`/`Object` | "Artifact" collided with package/container artifacts and implied registry semantics. |
| **Evidence** | **Keep, narrow** → `Receipt` | Evidence is the product's differentiator, but only as an executed, signed record — not a generic claim store. |
| **Deployment** | **Out of scope** | Deployment is a provider concern; Permahub captures deployment *configuration*, not deployment execution. |
| **PreservationRecord** | **Retire the name** → `Snapshot` + `Receipt` | "Preservation" carried an archival promise the product cannot legally or technically make; "snapshot + verified receipt" is precise. |
| **ProviderReference / ContentIdentity** | **Keep as `StorageRef` + `Digest`** | The separation of content identity from provider location is valuable and should survive. |

**Net effect:** three aggregates (`Project`, `Snapshot`, `VerificationRun`) plus `Receipt` carry the core; everything else is supporting. This is substantially simpler than the earlier bucket/release/preservation model and matches the product's actual value.

---

## 8. Invariants (system-wide)

1. A receipt can never exist without an observed run and a readable snapshot.
2. A snapshot can never be `complete` with a missing or corrupt object, and never without a `completeness` block.
3. `outcome: verified` can never be produced when a required check did not execute, when only trivial behavioural checks ran, or when completeness is not `complete`.
4. Restore never modifies a non-empty target without explicit force.
5. No secret value is ever persisted or transmitted by the system.
6. Cross-tenant access is impossible by construction (workspace-scoped keys and queries).
7. Export is self-sufficient: it never requires the control plane.
8. A project's "verified" status is derived, never stored as an editable flag.

---

## 9. Anti-corruption layers

| External model | Internal mapping |
|---|---|
| GitHub repo/commit | `SourceRevision {provider: github, url_hash, commit}` — URL stored hashed/optional |
| GitHub Actions run | `CiBinding` + `VerificationRun.ci_run_id` / `run_attempt` |
| Ed25519 key + rotation statement | `SigningKey` + `KeyHistory`; published, never deleted |
| S3 object | `ObjectRef {key, size, sha256}` |
| SLSA provenance | Optional `Receipt.attestations[]` mapping; never a substitute for the receipt |
| in-toto statement | Export format only; internal model stays simple |
| Stripe subscription | `Subscription` via webhook mapping; no billing logic in domain |
