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
| **Verification** | Executing a restore and judging it | `VerificationRun`, `CheckResult` |
| **Evidence** | Signed, durable proof | `Receipt`, `ReceiptVerification` |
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
- **Value objects:** `SnapshotId` (ULID), `SnapshotDigest` (SHA-256), `BundleManifest`, `ObjectRef`, `SourceRevision`.
- **Invariants:** digest matches canonical `bundle.json`; every object exists and matches its hash before `status = complete`; digest immutable; a snapshot belongs to exactly one project.
- **Commands:** create, markComplete, markFailed.
- **Events:** `SnapshotStarted`, `SnapshotCompleted`, `SnapshotFailed`.

### 2.4 VerificationRun (aggregate root, short-lived)
- **Value objects:** `RunId`, `VerificationSpec`, `EnvironmentFingerprint`, `CheckResult[]`, `Result`.
- **Invariants:** result `PASS` requires integrity PASS, dependency PASS, build PASS, and all declared checks PASS; a run cannot change after `completed`; environment fingerprint recorded.
- **Commands:** start, recordCheck, complete, fail.
- **Events:** `VerificationStarted`, `VerificationPassed`, `VerificationFailed`.

### 2.5 Receipt (aggregate root)
- **Value objects:** `ReceiptId`, `ReceiptBody`, `Signature`, `IssuerKeyId`.
- **Invariants:** body immutable; signature valid; `receipt.snapshot_digest` equals the verified snapshot; `receipt.result` equals the run result; one receipt per completed run (retries produce new runs).
- **Commands:** issue, verify (read-only operation modelled as a service).
- **Events:** `ReceiptIssued`, `ReceiptVerifiedExternally`.

---

## 3. Value objects

| VO | Rules |
|---|---|
| `Digest` | `sha256:<64 lowercase hex>`; algorithm-prefixed |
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
| `VerificationFailed` | Alerting, drift analysis | Alert after 1 failure; escalate after 2 consecutive |
| `VerificationPassed` | Evidence, UI, retention | Clear failure streak; update project status |
| `ReceiptIssued` | Audit, export | Append to project evidence log; immutable |
| `ProjectDeleted` | Storage reaper, audit | Schedule bundle deletion per retention |
| `PlanChanged` | Entitlement, project limits | Apply downgrade at period end, never mid-cycle data loss |

**Idempotency:** consumers must be idempotent by event ID (`snapshot_id`/`run_id`); duplicate delivery is expected.

---

## 6. State machines (summary — full detail in STATE-MACHINES.md)

- **Snapshot:** `started → uploading → verifying → complete | failed`.
- **VerificationRun:** `queued → running → passed | failed | timed_out | cancelled`.
- **Project continuity status:** `unknown → pending → verified | failing | stale`.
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

1. A receipt can never exist without a completed verification run and a readable snapshot.
2. A snapshot can never be `complete` with a missing or corrupt object.
3. A `PASS` can never be produced when any declared check did not execute.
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
| GitHub Actions run | `CiBinding` + `VerificationRun.external_id` |
| S3 object | `ObjectRef {key, size, sha256}` |
| SLSA provenance | Optional `Receipt.attestations[]` mapping; never a substitute for the receipt |
| in-toto statement | Export format only; internal model stays simple |
| Stripe subscription | `Subscription` via webhook mapping; no billing logic in domain |
