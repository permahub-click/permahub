# Failure Modes and Effects Analysis

**Scoring:** Severity (S) and Likelihood (L) 1–5; Detection (D) 1–5 where 5 = easily detected before impact. **RPN = S × L × (6 − D)**; higher is worse. Every mode has a detection signal and a runbook.

---

## 1. Failure mode table

| ID | Failure | S | L | D | RPN | Detection | Mitigation / recovery |
|---|---|---|---|---|---|---|---|
| F1 | Snapshot uploads partially, then network dies | 3 | 4 | 4 | 18 | CLI reports incomplete; no snapshot record | Objects are immutable and content-addressed; resume/re-upload; incomplete bundles never referenced |
| F2 | Bundle object corrupted in storage | 4 | 2 | 2 | 32 | Hash mismatch at verify/restore | Fail closed; restore from another copy/snapshot; alert |
| F3 | `bundle.json` missing or unreadable | 4 | 2 | 4 | 16 | Verify fails immediately | Re-snapshot from source; keep metadata index |
| F4 | Env var missing during verification | 3 | 5 | 5 | 12 | `environment` failure category with missing names | Manifest declares required names; actionable message |
| F5 | Dependency registry outage | 3 | 3 | 4 | 18 | `dependency` failure; registry error in log | Retry with backoff; cached verification image; report upstream |
| F6 | Build is flaky/non-deterministic | 4 | 3 | 3 | 36 | Same snapshot alternates pass/fail | Require deterministic checks; retries recorded; flag flaky project |
| F7 | Verification times out | 3 | 3 | 5 | 15 | `timeout` category | Raise timeout; optimize; split checks |
| F8 | Control-plane Postgres loss | 4 | 1 | 3 | 20 | Health checks; API errors | PITR (RPO ≤5 min, RTO ≤4 h); local restore unaffected |
| F9 | Managed object storage region outage | 4 | 1 | 3 | 20 | Provider status; read errors | Cross-region copy for managed bundles; customer buckets unaffected |
| F10 | Customer bucket credentials revoked | 3 | 4 | 4 | 24 | `E_AUTH`/`E_STORAGE` on verify | Storage doctor; re-auth; receipts remain |
| F11 | Scheduler stops dispatching | 3 | 2 | 3 | 27 | "stale" status; missed-run counter | Leader election; heartbeat alert; manual trigger |
| F12 | CI provider outage | 3 | 3 | 5 | 9 | Runs queued, not started | Delay only; local verify possible; alert |
| F13 | Receipt signing key compromised | 5 | 1 | 2 | 60 | Anomalous receipts; key audit | Revoke key ID; publish advisory; re-issue going forward; old receipts marked "key revoked", not deleted |
| F14 | Malicious/corrupt archive (zip bomb, traversal) | 5 | 2 | 3 | 45 | Extraction limits; path checks | Size/entry caps; reject symlinks/`..`; sandbox |
| F15 | Secret committed and snapshotted | 5 | 3 | 3 | 60 | Pre-upload scanner | Block; rotate secret; incident process; never "redact after upload" |
| F16 | Billing webhook lost | 2 | 3 | 3 | 18 | Reconciliation job | Daily reconcile with provider; grace period; never delete data |
| F17 | Cross-tenant data access bug | 5 | 1 | 2 | 75 | Automated test; anomaly detection | RLS + 404s; incident response; disclosure |
| F18 | CLI distribution compromised (supply chain) | 5 | 1 | 3 | 45 | Signature/provenance of releases | Signed releases, SLSA provenance, 2FA publishing, reproducible builds |
| F19 | DNS/TLS outage for control plane | 3 | 2 | 4 | 12 | External monitors | Local-first; restore unaffected; status page |
| F20 | Customer deletes bucket prefix | 4 | 3 | 2 | 48 | Verify/restore fails | Documented warning; optional managed copy; versioning guidance |

---

## 2. Highest-risk modes (RPN ≥ 45)

| ID | Why it matters | Required action |
|---|---|---|
| F17 | Cross-tenant leak is existential for trust | Mandatory automated isolation tests; external pen test; no launch without |
| F13 | Receipt trust is the product | KMS, rotation, transparency log (V2), incident runbook |
| F15 | A leaked secret in a "backup" is catastrophic for the customer | Scanner must be conservative (block), env values never captured, `.env*` excluded |
| F14 | Archives are attacker-controlled input | Hard extraction limits and path validation |
| F18 | CLI is the supply chain | Signed releases + provenance + pinned dependencies |
| F20 | The product cannot protect a bucket it does not own | Clear warnings, versioning recommendation, optional managed copy |

---

## 3. Recovery objectives

| Scenario | RPO | RTO | Notes |
|---|---|---|---|
| Control plane metadata | ≤5 min (PITR) | ≤4 h | Receipts can be re-derived? No — receipts are immutable records; PITR is the only source. Export nightly. |
| Managed bundles | 0 (sync copy) or ≤15 min (async) | ≤2 h | Cross-region copy |
| Customer bundles | Last snapshot (customer-owned) | Depends on customer | Documented; Permahub cannot guarantee |
| Signing keys | 0 | ≤1 h | KMS-backed, versioned, rotation tested quarterly |
| Scheduler | 0 (idempotent jobs) | ≤1 h | Missed runs detected and re-enqueued |

**Explicit limitation:** a lost customer private key cannot be recovered. Permahub must state this at onboarding, offer key backup guidance, and never imply account recovery.

---

## 4. Incident runbooks (summary)

### R1 — Integrity failure on restore
1. Do not overwrite target. 2. Identify object key and expected/actual hash. 3. Check storage versioning/lifecycle. 4. Try another snapshot/replica. 5. If widespread, declare incident and pause verification.

### R2 — Signing key compromise
1. Revoke key ID; publish advisory. 2. Rotate to new key; re-sign only new receipts. 3. Mark affected receipts `key_revoked` (retain body). 4. Notify customers and verifiers. 5. Post-mortem.

### R3 — Cross-tenant suspected access
1. Freeze affected endpoints. 2. Audit query logs and RLS policies. 3. Identify scope. 4. Notify affected tenants per DPA timeline. 5. Fix + regression test + external review.

### R4 — Storage provider outage
1. Confirm scope (managed vs customer). 2. Surface status in UI/API. 3. Local restore continues. 4. Failover to replica region for managed. 5. Backfill receipts after recovery.

### R5 — Scheduler stall
1. Check leader lock. 2. Re-enqueue missed runs idempotently. 3. Alert customers with "overdue" status. 4. Add jitter/backoff.

---

## 5. Chaos and drill plan

| Drill | Frequency | Pass criteria |
|---|---|---|
| Delete random object, run verify | Weekly (CI) | Fails with `E_INTEGRITY`, no partial restore |
| Kill control plane during restore | Monthly | Restore completes locally |
| Simulate CI outage | Quarterly | Runs queue and resume; no duplicate receipts |
| Key rotation | Quarterly | New receipts verify; old still verify |
| Cross-tenant probe | Every PR + quarterly pen test | 404/403, no data leakage |
| Restore an export on a clean VM | Monthly | Builds with no Permahub access |
| Postgres PITR restore | Quarterly | RPO/RTO met, receipts intact |

---

## 6. Known single points of failure (accepted at MVP)

1. Single Postgres primary (mitigated by PITR).
2. Single control-plane region (mitigated by local-first).
3. One signing key per workspace without transparency log (mitigated by rotation + audit; transparency in V2).
4. Customer bucket (not controlled; documented).
5. Founder/engineer bus factor (mitigated by runbooks and docs).
