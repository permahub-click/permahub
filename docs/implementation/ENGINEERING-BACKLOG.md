# Engineering Backlog

Stories are traceable: `PB-nnn` → requirement → acceptance criterion → test. Estimates are ideal days for one senior engineer. Priority: P0 (slice), P1 (beta), P2 (GA/later).

---

## Epic E1 — Project manifest and detection

| ID | Story | Req | AC | Est | Pri |
|---|---|---|---|---|---|
| PB-001 | Detect Node/Bun project shape (package manager, scripts, runtime, services) | FR-001 | AC-001 | 3 | P0 |
| PB-002 | Detect Python project shape (poetry/uv/pip, runtime, services) | FR-001 | AC-001 | 3 | P0 |
| PB-003 | Generate `permahub.yaml` with confidence + detected flag | FR-002 | AC-001 | 2 | P0 |
| PB-004 | Validate manifest against JSON Schema with line-level errors | FR-002 | AC-001 | 2 | P0 |
| PB-005 | Manual overrides and `--stack` fallback | FR-001 | AC-011 | 1 | P0 |
| PB-006 | Unsupported-stack detection + clear message | FR-023 | AC-011 | 1 | P0 |

**Tests:** unit fixtures per framework; golden manifests; failure messages snapshot-tested.

---

## Epic E2 — Snapshot and storage

| ID | Story | Req | AC | Est | Pri |
|---|---|---|---|---|---|
| PB-010 | Deterministic file inventory with exclusions | FR-003 | AC-002 | 2 | P0 |
| PB-011 | Git bundle creation (all refs) + tar fallback | FR-003 | AC-001 | 3 | P0 |
| PB-012 | Canonical `bundle.json` + digest | FR-003 | AC-002 | 2 | P0 |
| PB-013 | S3-compatible storage adapter (R2/S3) | FR-004 | AC-001 | 4 | P0 |
| PB-014 | Read-back verification of every object | FR-003 | AC-002 | 2 | P0 |
| PB-015 | Idempotent snapshot by digest | FR-003 | — | 2 | P0 |
| PB-016 | Secret scanner (patterns + entropy) + block | FR-005 | AC-003 | 4 | P0 |
| PB-017 | Storage doctor (auth, bucket policy, public-access check) | FR-004 | — | 2 | P1 |
| PB-018 | Managed storage adapter + AES-256-GCM | FR-004 | — | 5 | P2 |

---

## Epic E3 — Verification and receipts

| ID | Story | Req | AC | Est | Pri |
|---|---|---|---|---|---|
| PB-020 | Clean workspace/container execution | FR-006 | AC-001 | 4 | P0 |
| PB-021 | Lockfile-only dependency install | FR-006 | AC-001 | 3 | P0 |
| PB-022 | Build runner with timeout + redacted output | FR-006 | AC-001 | 3 | P0 |
| PB-023 | Smoke check runner (≥1, optional flags) | FR-006 | AC-001 | 2 | P0 |
| PB-024 | Result judge (PASS only if all required pass) | FR-008 | AC-001 | 2 | P0 |
| PB-025 | Receipt v1 canonicalization + Ed25519 signing | FR-008 | AC-007 | 3 | P0 |
| PB-026 | Failure taxonomy + messages | FR-008 | AC-001 | 2 | P0 |
| PB-027 | Receipt schema + test vector conformance | FR-021 | AC-007 | 2 | P0 |
| PB-028 | Offline verifier CLI | FR-021 | AC-007 | 3 | P1 |
| PB-029 | Environment fingerprint capture | FR-008 | — | 1 | P0 |

**Critical:** PB-025 must reproduce the published vector exactly. Any change to canonicalization is a schema v2 event.

---

## Epic E4 — Restore and export

| ID | Story | Req | AC | Est | Pri |
|---|---|---|---|---|---|
| PB-030 | Integrity-first restore with staging + atomic move | FR-011 | AC-002 | 3 | P0 |
| PB-031 | Non-empty target guard + `--force` confirmation | FR-011 | AC-004 | 1 | P0 |
| PB-032 | `RESTORE.md` generation (snapshot, receipt, steps) | FR-011 | — | 1 | P0 |
| PB-033 | Deterministic export archive | FR-012 | AC-005 | 3 | P1 |
| PB-034 | Account-free restore script in export | FR-012 | AC-005 | 2 | P1 |
| PB-035 | Export checksums + verification | FR-012 | AC-005 | 1 | P1 |

---

## Epic E5 — CLI contract

| ID | Story | Req | AC | Est | Pri |
|---|---|---|---|---|---|
| PB-040 | `--json` output for all commands | FR-013 | AC-006 | 3 | P0 |
| PB-041 | Exit-code taxonomy + tests | FR-013 | AC-006 | 1 | P0 |
| PB-042 | Idempotency keys | FR-013 | — | 2 | P0 |
| PB-043 | No prompts in JSON mode | FR-013 | AC-006 | 1 | P0 |
| PB-044 | Actionable error objects | FR-013 | AC-006 | 2 | P0 |

---

## Epic E6 — Control plane

| ID | Story | Req | AC | Est | Pri |
|---|---|---|---|---|---|
| PB-050 | Postgres schema + migrations + RLS | — | — | 4 | P0 |
| PB-051 | Auth (email/OAuth) + sessions | — | — | 3 | P0 |
| PB-052 | Workspaces/projects API | FR-016 | — | 3 | P0 |
| PB-053 | Snapshots/receipts API + idempotency | FR-008 | AC-006 | 4 | P0 |
| PB-054 | CI/agent tokens + scopes + revocation | FR-024 | AC-010 | 3 | P1 |
| PB-055 | Audit log (append-only) | FR-017 | — | 3 | P1 |
| PB-056 | Entitlements + plan limits | FR-018 | — | 3 | P1 |
| PB-057 | Billing webhooks + reconciliation | FR-018 | — | 4 | P1 |
| PB-058 | Scheduler + dispatch + missed-run detection | FR-009 | AC-008 | 4 | P1 |
| PB-059 | Alerts (email/Slack) | FR-020 | AC-008 | 3 | P1 |
| PB-060 | Drift analyzer | FR-010 | AC-009 | 3 | P1 |
| PB-061 | Deletion + retention jobs | FR-022 | AC-012 | 2 | P1 |

---

## Epic E7 — Integrations

| ID | Story | Req | AC | Est | Pri |
|---|---|---|---|---|---|
| PB-070 | GitHub Action (composite) | FR-015 | AC-001 | 3 | P0 |
| PB-071 | Action outputs + artifact upload | FR-015 | — | 1 | P0 |
| PB-072 | GitLab CI component | FR-015 | — | 3 | P2 |
| PB-073 | MCP server (5 tools) | FR-014 | AC-010 | 4 | P1 |
| PB-074 | `.well-known/permahub.json` | — | — | 1 | P2 |
| PB-075 | Slack app (beyond webhook) | FR-020 | — | 3 | P2 |

---

## Epic E8 — Web console

| ID | Story | Req | AC | Est | Pri |
|---|---|---|---|---|---|
| PB-080 | Projects list + status | FR-019 | — | 3 | P1 |
| PB-081 | Project overview + limitations | FR-023 | AC-011 | 3 | P1 |
| PB-082 | Receipt detail + download | FR-008 | — | 2 | P1 |
| PB-083 | Snapshot detail | FR-003 | — | 2 | P1 |
| PB-084 | Drift view | FR-010 | AC-009 | 2 | P1 |
| PB-085 | Settings (manifest, storage, schedule) | FR-002/004/009 | — | 4 | P1 |
| PB-086 | Tokens page | FR-024 | AC-010 | 2 | P1 |
| PB-087 | Activity/audit | FR-017 | — | 2 | P1 |
| PB-088 | Billing | FR-018 | — | 3 | P1 |
| PB-089 | Public receipt page + WASM verifier | FR-021 | AC-007 | 4 | P2 |

---

## Epic E9 — Security and operations

| ID | Story | Req | AC | Est | Pri |
|---|---|---|---|---|---|
| PB-090 | Cross-tenant isolation tests | NFR | — | 2 | P0 |
| PB-091 | Path traversal/archive bomb protections | NFR | AC-002 | 2 | P0 |
| PB-092 | Redaction pipeline for logs | NFR | — | 3 | P0 |
| PB-093 | Rate limits/quotas | NFR | — | 2 | P1 |
| PB-094 | SLO dashboards + alerts | NFR | — | 3 | P1 |
| PB-095 | Key rotation + key history | NFR | — | 3 | P1 |
| PB-096 | Pen-test remediation | NFR | — | 5 | P2 |
| PB-097 | Status page + incident process | NFR | — | 2 | P2 |

---

## Backlog rules

1. No story without a requirement or an explicit "infrastructure" label.
2. Definition of done: code, tests, docs, telemetry (if applicable), security review for trust surfaces.
3. Trust surfaces (receipts, verification judge, crypto, auth, RLS) require a second reviewer.
4. Estimates are revisited weekly; anything >5 days must be split.
5. P0 scope is frozen for the slice; new ideas go to the P2 list.

---

## Total estimate (rough)

| Epic | P0 days | P1 days | P2 days |
|---|---:|---:|---:|
| E1 Manifest | 12 | 0 | 0 |
| E2 Snapshot/storage | 19 | 4 | 5 |
| E3 Verification/receipts | 25 | 5 | 0 |
| E4 Restore/export | 6 | 5 | 0 |
| E5 CLI contract | 9 | 0 | 0 |
| E6 Control plane | 14 | 21 | 0 |
| E7 Integrations | 4 | 4 | 7 |
| E8 Web console | 0 | 23 | 4 |
| E9 Security/ops | 7 | 8 | 7 |
| **Total** | **96** | **70** | **23** |

With 2 engineers at ~4 productive days/week each: P0 ≈ 12 weeks, matching the implementation plan.
