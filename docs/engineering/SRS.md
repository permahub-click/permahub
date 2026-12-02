# Software Requirements Specification — Permahub Continuity

| Field | Value |
|---|---|
| Version | 1.0 |
| Date | 2026-12-02 |
| Scope | CLI, control plane, CI integration, receipt format, storage adapters |
| Predecessor | Permahub v1 (`deef923`): permanent public Git/static hosting |
| Traceability | Every requirement maps to `PRD-FR-*` / `PRD-NFR-*` |

This SRS specifies *behaviour*. Architecture and deployment are in `docs/architecture/ARCHITECTURE.md`. Data structures are in `docs/engineering/DATA-MODEL.md` and `SCHEMA-REGISTRY.md`.

---

## 1. Scope and definitions

| Term | Definition |
|---|---|
| **Project** | A named, versioned build target the customer wants to keep recoverable (normally one deployable app). |
| **Manifest** | `permahub.yaml`, the declared inputs and checks for a project. |
| **Snapshot** | An immutable, content-addressed bundle of a project's buildable state, identified by `snapshot_digest`. |
| **Verification** | An executed restore of a snapshot in a clean environment plus build and smoke checks. |
| **Receipt** | A signed JSON record of one verification run and its outcome. |
| **Workspace** | The tenant boundary: members, projects, billing, tokens. |
| **Bundle** | The stored artifact: objects + `bundle.json`. |
| **Drift** | A difference between a snapshot's declared inputs and the current project state. |

**Out of scope:** live infrastructure failover, database state capture, Git hosting, artifact proxying, public web hosting.

---

## 2. Actors

| Actor | Capabilities | Authentication |
|---|---|---|
| Owner | All workspace actions incl. billing/members | Session + optional MFA |
| Member | Snapshot/verify/restore/export, own tokens | Session |
| Viewer | Read receipts, export | Session, invite |
| CI token | Snapshot/verify, read receipts for one project | Scoped bearer token |
| Agent token | Snapshot/verify (allowlisted projects), read receipts | Scoped bearer token, read-only default |
| Operator | Platform operations, no tenant content access by default | SSO + break-glass with audit |

---

## 3. Functional requirements by capability

### 3.1 Project initialization (FR-001/002)

**Preconditions:** local directory readable; Git repo optional; CLI authenticated or operating offline (`--offline`).
**Inputs:** directory, optional `--stack`, `--name`.
**Processing:**
1. Detect package manager from lockfiles (`bun.lock`/`bun.lockb`, `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `poetry.lock`, `uv.lock`, `requirements.txt`+`pyproject.toml`).
2. Detect runtime version (`.nvmrc`, `.tool-versions`, `package.json#engines`, `.python-version`, `pyproject.toml#requires-python`).
3. Detect build/test commands from `package.json#scripts`, `Makefile`, `pyproject.toml`, or framework defaults.
4. Detect services from `docker-compose.yml`, `.env.example` keys (names only), and known ORM config.
5. Detect deploy config from `vercel.json`, `fly.toml`, `render.yaml`, `Procfile`, `Dockerfile`, `wrangler.*`.
6. Write `permahub.yaml` with `detected: true` and a `confidence` per field.
**Outputs:** manifest file, detection report (stdout or `--json`).
**Failure:** unsupported stack → exit 2 with `E_UNSUPPORTED_STACK` and a list of supported stacks; ambiguous commands → require explicit `--build`/`--test`.
**Authorization:** none required to write a local file; control-plane registration requires a token.
**Audit:** `project.created` on registration.
**Acceptance:** PRD-AC-001, PRD-AC-011.

### 3.2 Snapshot creation (FR-003/004/005)

**Preconditions:** valid manifest; storage backend reachable or `--local` bundle path; disk space ≥ 2× bundle size.
**Processing (normative order):**
1. Validate manifest against schema v1.
2. Scan for secrets (`E-SECRET` on high-confidence match).
3. Build file inventory with size and SHA-256; apply `exclude`.
4. Produce source archive: `git bundle create <tmp> --all` when Git is present and `source.mode: git`; else deterministic tar (`--sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner`).
5. Collect declared inputs: lockfiles, runtime version files, Dockerfile/compose, deploy configs, CI config, migrations directory (schema only).
6. Compute canonical `bundle.json` (see SCHEMA-REGISTRY) and `snapshot_digest = SHA-256(canonical bundle.json)`.
7. Write objects with keys `objects/sha256/<hex>`; write `bundles/<digest>/bundle.json`; read back and verify every digest.
8. Register snapshot metadata with the control plane (idempotent by digest).
**Outputs:** `snapshot_id` (ULID), `snapshot_digest`, size, object count, exclusions, warnings.
**Invariants:** a snapshot is never marked `complete` unless all objects and the bundle manifest are readable and hash-valid.
**Failure:** storage write fail → `E_STORAGE`; hash mismatch → `E_INTEGRITY`; secret → `E_SECRET`; oversized → `E_QUOTA`.
**Authorization:** member/CI/agent (agent restricted to allowlist).
**Audit:** `snapshot.created` with digest, size, object count; never contents.
**Acceptance:** PRD-AC-002, PRD-AC-003.

### 3.3 Verification (FR-006/007/008)

**Preconditions:** snapshot exists and is readable; runtime available (local container or CI runner); manifest declares build command and ≥1 smoke check (or `smoke: []` with an explicit `allow_no_smoke: true`).
**Processing:**
1. Resolve snapshot; fetch `bundle.json`; verify `snapshot_digest`.
2. Fetch and verify every object hash before extraction.
3. Create an isolated workspace (temporary directory or container with a clean HOME and no host secrets).
4. Restore source from bundle; verify the commit SHA matches `bundle.json` when present.
5. Install dependencies strictly from lockfiles (fail on lockfile mutation unless `allow_lockfile_update: true`).
6. Execute `build` with `timeout`.
7. Execute each `smoke` check with `timeout`; record exit code, duration, and redacted output tail.
8. Determine result: PASS iff integrity, dependency install, build, and all smoke checks pass.
9. Canonicalize receipt body; sign with the workspace signing key (Ed25519); store; index.
**Outputs:** receipt (JSON), exit code 0 on PASS / 3 on FAIL, human summary.
**Failure taxonomy:** `integrity`, `dependency`, `build`, `runtime`, `smoke`, `timeout`, `environment`, `config`.
**Environment capture:** image digest, OS, runtime version, package manager version, container runtime version, locale, timezone, CPU arch.
**Authorization:** member/CI/agent.
**Audit:** `verification.completed` with result, category, duration, receipt ID.
**Acceptance:** PRD-AC-001, 002, 007, 011.

### 3.4 Restore (FR-011)

**Preconditions:** snapshot readable; target path absent/empty unless `--force`.
**Processing:** verify hashes → extract to staging dir → verify commit → move into target (atomic rename on same filesystem) → write `RESTORE.md` with snapshot/receipt references.
**Outputs:** restored tree; optional `--verify` to immediately run checks.
**Failure:** never partially overwrite a non-empty target; on integrity failure delete staging only.
**Acceptance:** PRD-AC-002, 004.

### 3.5 Export (FR-012)

**Preconditions:** snapshot exists.
**Processing:** build a single archive containing `bundle/`, `bundle.json`, `receipts/*.json`, `RESTORE.md`, `permahub.yaml`, and a checksums file; include the open-source CLI restore script; do not require network access to Permahub.
**Outputs:** `permahub-<project>-<digest>.tar.zst` (+ `.sha256`).
**Invariants:** export must be reproducible byte-for-byte for the same snapshot set (deterministic tar, fixed mtime).
**Acceptance:** PRD-AC-005.

### 3.6 Scheduling and drift (FR-009/010)

**Preconditions:** project has a CI integration or a stored verification token.
**Processing:** scheduler enqueues a verification at cadence; dispatches to the configured CI (repository_dispatch/workflow_dispatch) or to a managed runner if enabled; records dispatch and completion; marks missed runs.
**Drift:** compare latest snapshot manifest to current HEAD manifest (when the repo is reachable) and to the previous snapshot; classify added/removed/changed inputs; severity: `info` (lockfile patch), `warn` (dependency major, runtime change), `high` (build command, service, env name removed).
**Failure:** dispatch failure retried with exponential backoff (max 3); after 3, alert `scheduler_dispatch_failed`.
**Acceptance:** PRD-AC-008, 009.

### 3.7 Receipt verification (FR-021)

**Preconditions:** receipt JSON + issuer public key.
**Processing:** validate schema → canonicalize body → verify Ed25519 signature → check `snapshot_digest` format → optionally cross-check that receipt digest matches a bundle the verifier has → output structured result.
**Invariants:** verification is offline; no network call to Permahub is required or made by the default verifier.
**Acceptance:** PRD-AC-007.

### 3.8 Tokens and authorization (FR-016/024)

**Preconditions:** workspace membership.
**Processing:** tokens are opaque 256-bit random values, stored as SHA-256 hashes, displayed once; scopes `project:read|snapshot|verify|export`, `receipt:read`, `workspace:admin`; expiry ≤24 h for CI, ≤90 days for agent tokens; revocation immediate (denylist cache ≤60 s).
**Authorization rules:** every request resolves `token → workspace → project`; cross-workspace access returns 404 (not 403) to avoid enumeration.
**Acceptance:** PRD-AC-010.

### 3.9 Deletion and retention (FR-022)

**Processing:** soft-delete project (immediate metadata hide) → hard-delete metadata ≤24 h → managed bundles ≤30 days → receipts per retention policy (legal hold excepted) → customer-owned storage untouched with documented instruction.
**Invariants:** deletion is audited; no deletion of another tenant's objects is possible by construction (prefix + credential scoping).

---

## 4. External interface requirements

### 4.1 CLI contract

- Commands: `init`, `snapshot`, `verify`, `restore`, `export`, `receipt verify`, `project status`, `auth login`, `token create`.
- Global flags: `--json`, `--no-color`, `--quiet`, `--config`, `--offline`.
- Exit codes: 0 OK, 2 usage/config, 3 verification failed, 4 integrity, 5 auth, 6 network, 7 quota, 8 unsupported.
- Stdout: machine output in JSON mode only. Stderr: human diagnostics and progress. No prompts in JSON mode.
- Idempotency: `snapshot` and `verify` accept `--idempotency-key`; repeated calls with same key return the same result.

### 4.2 HTTP API (control plane)

- Base: `https://api.permahub.dev/v1` (domain TBD).
- Auth: `Authorization: Bearer <token>`.
- Resources: `/workspaces`, `/projects`, `/projects/{id}/snapshots`, `/snapshots/{digest}`, `/receipts`, `/receipts/{id}`, `/tokens`, `/audit-events`, `/billing/portal`.
- Errors: `{ "error": { "code": "E_...", "message": "...", "details": {...}, "request_id": "..." } }`.
- All mutating endpoints require `Idempotency-Key` (UUIDv4).
- Rate limits: 600 req/min/token; `429` with `Retry-After`.

### 4.3 CI contract

GitHub Action inputs: `project`, `command` (`snapshot|verify`), `smoke`, `timeout`, `storage-backend`, `receipt-artifact`. Outputs: `receipt-id`, `result`, `snapshot-digest`. Action must fail the job on verification FAIL.

### 4.4 MCP contract

Tools: `snapshot.create`, `snapshot.list`, `verify.run`, `receipt.get`, `project.status`. Read-only by default; `snapshot.create`/`verify.run` require an explicitly scoped agent token. No tool deletes or restores. Every tool returns structured content + a human-readable summary; errors use the same code taxonomy.

---

## 5. Non-functional requirements (measurable)

| Area | Requirement | Verification method |
|---|---|---|
| Performance | Snapshot ≤60 s for 500 MB / 20k files on a 4-core laptop | Benchmark in CI |
| Performance | Verification median ≤8 min for supported sample apps | Weekly benchmark |
| Availability | Control plane 99.9%/month; receipt reads unaffected by verification outages | SLO dashboard |
| Durability | Managed: 3 copies, ≥2 locations; customer: documented single-location unless versioned | Architecture review + restore test |
| Integrity | 100% of objects verified before restore; zero partial restores | Fault-injection tests |
| Security | No secret values in bundles; TLS 1.2+; AES-256-GCM at rest; Ed25519 receipts | Threat model + tests |
| Privacy | Telemetry opt-in; no content/filenames/env values | Code review + schema allowlist |
| Portability | Export restores on a clean machine with no Permahub access | Monthly drill |
| Determinism | Same inputs + same image ⇒ same check results (timing excluded) | Repeat-run test ×10 |
| Accessibility | WCAG 2.1 AA on web | Audit before GA |
| Observability | Every request has `request_id`; snapshot/verify traces span phases | Trace inspection |
| Cost | ≤$0.50 variable cost per verification (excluding customer CI) | Cost model review |
| Compatibility | macOS 13+, Ubuntu 22.04+, WSL2 | CI matrix |

---

## 6. Reliability and failure behaviour

- Control plane unavailable: local snapshot/verify continues; receipts queue locally and sync later; restore/export never require the network.
- Storage unavailable: verification fails with `E_STORAGE` and does not consume a verification credit.
- Partial upload: objects are content-addressed and immutable; incomplete bundles are never referenced by a snapshot record.
- Concurrent snapshots of the same digest: deduplicated; second call returns the existing bundle.
- Clock: all timestamps UTC RFC 3339; verification results do not depend on wall-clock ordering.

---

## 7. Security requirements (normative)

1. Receipts: Ed25519, 32-byte keys, signature over the canonical JSON body (RFC 8785-style), hex-encoded 64-byte signature.
2. Managed storage encryption: AES-256-GCM, 96-bit random nonce per object, AAD = `permahub:v1:<workspace_id>:<object_key>`, per-object 256-bit data key wrapped by a workspace KEK (AES-256-GCM), KEK in KMS, rotation ≤90 days.
3. Client-side encryption (V1.5): age v1 (X25519 + ChaCha20-Poly1305 STREAM), recipient key supplied by the customer; Permahub never receives the identity key.
4. Token storage: SHA-256 hash only; constant-time comparison.
5. Tenant isolation: `workspace_id` in every query and storage prefix; automated cross-tenant test in CI.
6. Secret scanning: entropy + pattern rules; block, never auto-redact-and-upload.
7. No execution of untrusted bundle content outside the sandbox; verification containers run as non-root with no host mounts except the workspace.

---

## 8. Traceability matrix (extract)

| PRD | SRS section | Test |
|---|---|---|
| FR-001/002 | 3.1 | Unit + AC-001 |
| FR-003/004/005 | 3.2 | Unit + AC-002/003 |
| FR-006/007/008 | 3.3 | Integration + AC-001/002 |
| FR-009/010 | 3.6 | E2E + AC-008/009 |
| FR-011 | 3.4 | AC-004 |
| FR-012 | 3.5 | AC-005 |
| FR-013 | 4.1 | Contract tests |
| FR-014 | 4.4 | MCP contract tests |
| FR-021 | 3.7 | AC-007 |
| FR-022 | 3.9 | AC-012 |
| FR-024 | 3.8 | AC-010 |

---

## 9. Assumptions and constraints

1. Customers have a container runtime locally or in CI; Permahub does not ship one.
2. Verification is executed by the customer's CI in the MVP; managed runners are optional later.
3. Git is the primary source format; non-Git is a documented fallback.
4. Database *state* is out of scope; migrations/schema are captured.
5. The receipt is evidence of a specific verification run, not a warranty of future availability (see legal disclaimer in `AI-GOVERNANCE`/PRD risks).
6. No LLM output can change a receipt result.
