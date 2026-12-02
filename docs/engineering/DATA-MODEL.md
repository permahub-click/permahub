# Data Model

**Database:** PostgreSQL 16 (control plane). **Object storage:** S3-compatible (customer or managed). **Rule:** no customer source code, file names, env values or logs are stored in the control-plane database.

---

## 1. Entity relationship diagram

```mermaid
erDiagram
  USERS ||--o{ MEMBERSHIPS : has
  WORKSPACES ||--o{ MEMBERSHIPS : has
  WORKSPACES ||--o{ PROJECTS : owns
  WORKSPACES ||--o{ TOKENS : issues
  WORKSPACES ||--o| SUBSCRIPTIONS : has
  PROJECTS ||--o{ PROJECT_ENVIRONMENTS : has
  PROJECTS ||--o{ STORAGE_BINDINGS : uses
  PROJECTS ||--o{ SNAPSHOTS : captures
  PROJECTS ||--o{ CI_BINDINGS : integrates
  SNAPSHOTS ||--o{ BUNDLE_OBJECTS : contains
  SNAPSHOTS ||--o{ VERIFICATION_RUNS : verified_by
  VERIFICATION_RUNS ||--o{ CHECK_RESULTS : records
  VERIFICATION_RUNS ||--o| RECEIPTS : issues
  RECEIPTS ||--o{ RECEIPT_VERIFICATIONS : checked_by
  SNAPSHOTS ||--o{ EXPORTS : exported_as
  WORKSPACES ||--o{ AUDIT_EVENTS : logs
```

---

## 2. Tables

### 2.1 `users`
| Column | Type | Constraints |
|---|---|---|
| id | uuid | PK, default gen_random_uuid() |
| email | citext | UNIQUE NOT NULL |
| email_verified_at | timestamptz | NULL |
| display_name | text | NOT NULL |
| created_at | timestamptz | NOT NULL default now() |
| last_seen_at | timestamptz | NULL |

### 2.2 `workspaces`
| Column | Type | Constraints |
|---|---|---|
| id | uuid | PK |
| name | text | NOT NULL, length 1–80 |
| slug | citext | UNIQUE NOT NULL, `^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$` |
| plan_code | text | NOT NULL CHECK in ('free','team','agency','enterprise') |
| region | text | NOT NULL default 'us' CHECK in ('us','eu') |
| created_at | timestamptz | NOT NULL |
| deleted_at | timestamptz | NULL (soft delete) |

### 2.3 `memberships`
| Column | Type | Constraints |
|---|---|---|
| workspace_id | uuid | FK workspaces ON DELETE CASCADE |
| user_id | uuid | FK users |
| role | text | CHECK in ('owner','member','viewer') |
| created_at | timestamptz | NOT NULL |
| PK (workspace_id, user_id) | | |
| Index | | `(user_id)` for "my workspaces" |

**Invariant:** at least one owner per workspace, enforced by a deferred constraint trigger.

### 2.4 `tokens`
| Column | Type | Constraints |
|---|---|---|
| id | uuid | PK |
| workspace_id | uuid | FK |
| project_id | uuid | FK NULL (null = workspace-scoped) |
| kind | text | CHECK in ('ci','agent','personal') |
| name | text | NOT NULL |
| token_hash | bytea | NOT NULL UNIQUE (SHA-256 of the opaque token) |
| scopes | text[] | NOT NULL, CHECK subset of allowed scopes |
| expires_at | timestamptz | NOT NULL |
| revoked_at | timestamptz | NULL |
| created_by | uuid | FK users |
| created_at | timestamptz | NOT NULL |

**Index:** `(token_hash)` unique; `(workspace_id, expires_at)`.

### 2.5 `projects`
| Column | Type | Constraints |
|---|---|---|
| id | uuid | PK |
| workspace_id | uuid | FK |
| slug | citext | NOT NULL, unique per workspace |
| name | text | NOT NULL |
| manifest | jsonb | NOT NULL (validated against schema v1) |
| manifest_hash | bytea | NOT NULL (SHA-256 of canonical manifest) |
| status | text | NOT NULL default 'unknown' CHECK in ('unknown','pending','verified','failing','stale','archived') |
| last_receipt_id | uuid | NULL |
| verification_cadence | interval | NULL |
| created_at / updated_at | timestamptz | NOT NULL |
| archived_at | timestamptz | NULL |
| deleted_at | timestamptz | NULL |
| UNIQUE (workspace_id, slug) | | |
| CHECK | | `status <> 'verified' OR last_receipt_id IS NOT NULL` |

**Index:** `(workspace_id, status)`, `(workspace_id, updated_at DESC)`.

### 2.6 `storage_bindings`
| Column | Type | Constraints |
|---|---|---|
| id | uuid | PK |
| workspace_id | uuid | FK |
| project_id | uuid | FK NULL |
| provider | text | CHECK in ('s3','r2','managed') |
| endpoint | text | NULL |
| bucket | text | NOT NULL |
| prefix | text | NOT NULL default '' |
| region | text | NULL |
| credential_ref | text | NOT NULL (reference to secret store; never the secret) |
| created_at | timestamptz | NOT NULL |

**Constraint:** `(workspace_id, project_id, provider, bucket, prefix)` unique.

### 2.7 `snapshots`
| Column | Type | Constraints |
|---|---|---|
| id | text | PK (ULID) |
| workspace_id | uuid | FK |
| project_id | uuid | FK |
| digest | bytea | NOT NULL (32 bytes) |
| size_bytes | bigint | NOT NULL CHECK > 0 |
| object_count | integer | NOT NULL CHECK > 0 |
| source_provider | text | CHECK in ('git','tar') |
| source_commit | char(40) | NULL (SHA-1 hex) |
| storage_binding_id | uuid | FK |
| bundle_key | text | NOT NULL |
| status | text | CHECK in ('started','uploading','complete','failed') |
| created_by_token | uuid | NULL |
| created_at | timestamptz | NOT NULL |
| completed_at | timestamptz | NULL |
| UNIQUE (workspace_id, digest) | | dedupe |
| CHECK | | `status <> 'complete' OR completed_at IS NOT NULL` |

**Index:** `(project_id, created_at DESC)`, `(workspace_id, created_at DESC)`.

### 2.8 `bundle_objects`
| Column | Type | Constraints |
|---|---|---|
| snapshot_id | text | FK snapshots ON DELETE CASCADE |
| object_key | text | NOT NULL |
| sha256 | bytea | NOT NULL |
| size_bytes | bigint | NOT NULL |
| PK (snapshot_id, object_key) | | |

**Note:** this table can be large (20k+ rows per snapshot). For MVP it is acceptable; at scale, store the object list only in `bundle.json` and keep a count/hash in `snapshots`. Flagged as a scaling decision in ADR-0005.

### 2.9 `verification_runs`
| Column | Type | Constraints |
|---|---|---|
| id | text | PK (ULID) |
| workspace_id | uuid | FK |
| project_id | uuid | FK |
| snapshot_id | text | FK |
| trigger | text | CHECK in ('manual','schedule','snapshot','agent','ci') |
| status | text | CHECK in ('queued','running','passed','failed','timed_out','cancelled') |
| result | text | NULL CHECK in ('pass','fail') |
| failure_category | text | NULL CHECK in ('integrity','dependency','build','runtime','smoke','timeout','environment','config') |
| environment | jsonb | NOT NULL |
| started_at / finished_at | timestamptz | NULL |
| duration_ms | integer | NULL |
| external_run_url | text | NULL (hashed/optional) |
| CHECK | | `result IS NULL OR result = 'pass' AND failure_category IS NULL OR result = 'fail' AND failure_category IS NOT NULL` |

**Index:** `(project_id, started_at DESC)`, `(status)` partial where status in ('queued','running').

### 2.10 `check_results`
| Column | Type | Constraints |
|---|---|---|
| run_id | text | FK ON DELETE CASCADE |
| check_id | text | NOT NULL |
| kind | text | CHECK in ('integrity','dependency','build','smoke','custom') |
| result | text | CHECK in ('pass','fail','skipped') |
| duration_ms | integer | NOT NULL |
| command | text | NULL (redacted) |
| output_tail | text | NULL (redacted, ≤8 KB) |
| PK (run_id, check_id) | | |

### 2.11 `receipts`
| Column | Type | Constraints |
|---|---|---|
| id | text | PK (ULID) |
| workspace_id | uuid | FK |
| project_id | uuid | FK |
| run_id | text | FK, UNIQUE |
| snapshot_digest | bytea | NOT NULL |
| body | jsonb | NOT NULL (signed content, sans signature) |
| body_sha256 | bytea | NOT NULL |
| signature | bytea | NOT NULL (64 bytes) |
| issuer_key_id | text | NOT NULL |
| result | text | CHECK in ('pass','fail') |
| issued_at | timestamptz | NOT NULL |
| expires_at | timestamptz | NULL (retention, not validity) |

**Index:** `(project_id, issued_at DESC)`, `(workspace_id, result)`.

### 2.12 `receipt_verifications`
| Column | Type | Constraints |
|---|---|---|
| id | uuid | PK |
| receipt_id | text | FK |
| verified_at | timestamptz | NOT NULL |
| verifier | text | NOT NULL ('cli','ci','third-party') |
| result | text | CHECK in ('valid','invalid') |
| key_id | text | NULL |

### 2.13 `exports`
| Column | Type | Constraints |
|---|---|---|
| id | text | PK (ULID) |
| workspace_id / project_id / snapshot_id | | FKs |
| format | text | CHECK in ('tar.zst','zip') |
| size_bytes | bigint | NOT NULL |
| sha256 | bytea | NOT NULL |
| created_at | timestamptz | NOT NULL |
| expires_at | timestamptz | NOT NULL (download link) |

### 2.14 `ci_bindings`
| Column | Type | Constraints |
|---|---|---|
| id | uuid | PK |
| project_id | uuid | FK |
| provider | text | CHECK in ('github','gitlab') |
| repo_ref_hash | bytea | NOT NULL (HMAC of repo identifier; not plaintext) |
| workflow_ref | text | NULL |
| token_id | uuid | FK tokens |
| created_at | timestamptz | NOT NULL |

### 2.15 `audit_events`
| Column | Type | Constraints |
|---|---|---|
| id | bigserial | PK |
| workspace_id | uuid | NOT NULL |
| actor_type | text | CHECK in ('user','token','system') |
| actor_id | text | NOT NULL |
| action | text | NOT NULL |
| object_type | text | NOT NULL |
| object_id | text | NOT NULL |
| metadata | jsonb | NOT NULL (no secrets, no filenames) |
| ip_hash | bytea | NULL |
| created_at | timestamptz | NOT NULL default now() |

**Append-only:** no UPDATE/DELETE grants; retention 12 months (enterprise configurable); monthly partitions.

### 2.16 `subscriptions` / `usage_counters`

`subscriptions`: `workspace_id PK`, `provider_customer_id`, `provider_subscription_id`, `plan_code`, `status`, `current_period_end`, `cancel_at`, `created_at`, `updated_at`.

`usage_counters`: `(workspace_id, period_start, metric)` PK, `value bigint`; metrics `projects`, `seats`, `verifications`, `storage_bytes`; updated transactionally with an advisory lock per workspace to avoid lost updates.

---

## 3. Storage layout (object keys)

```
<prefix>/v1/objects/sha256/<first2>/<hex>          # content-addressed, immutable
<prefix>/v1/bundles/<digest-hex>/bundle.json
<prefix>/v1/exports/<export-id>.tar.zst
<prefix>/v1/manifests/<project-id>/<snapshot-id>.json   # optional copy
```

**Rules:** no customer-supplied path segments; keys generated server-side; immutable objects (no overwrite); lifecycle rules may transition to infrequent access but never delete before retention.

---

## 4. Multi-tenancy and security

1. Every table with tenant data carries `workspace_id`; row-level security (RLS) enabled with `current_setting('app.workspace_id')`.
2. Application role cannot bypass RLS; migrations run as a separate role.
3. `credential_ref` points to a secrets manager; credentials never in the database.
4. `repo_ref_hash` uses HMAC-SHA256 with a server key, so a database leak does not reveal customer repo names.
5. Audit metadata must never include env values, file names, or log content.

---

## 5. Retention and deletion

| Data | Retention | Deletion |
|---|---|---|
| Snapshots (metadata) | Life of project + 30 days | Hard delete after soft delete |
| Bundles (managed) | Life of project + 30 days | Object deletion with verification |
| Receipts | Plan: 7d free, 12mo paid, configurable enterprise | Purge job; export available before |
| Audit events | 12 months | Partition drop |
| Verification logs | 30 days (redacted tail) | Purge |
| Tokens | Until expiry/revocation + 30 days | Hard delete |

**Customer-owned storage:** Permahub cannot delete; deletion instructions and prefix manifest are provided.

---

## 6. Migration strategy

- **Tool:** plain SQL migrations in `migrations/NNNN_description.sql`, applied by a runner with an advisory lock; every migration idempotent and forward-only.
- **Expand/contract:** add nullable columns → backfill in batches → switch reads → drop old column in a later release.
- **No destructive migration in the same release as a code change that depends on it.**
- **Verification:** `migrate --check` in CI against a production-like dump; rollback plan documented per migration.

---

## 7. Scaling notes (explicit, not premature)

| Concern | MVP approach | Trigger to change |
|---|---|---|
| `bundle_objects` row count | Keep rows | >50M rows → drop table, rely on `bundle.json` + digest (ADR-0005) |
| Audit volume | Monthly partitions | >10M events/month → move to object storage + query layer |
| Snapshot metadata | Single Postgres | >5k writes/s → shard by workspace |
| Receipt reads | Postgres + CDN cache | p95 >200 ms → read replica/cache |

No message broker, no microservices, no separate search cluster at MVP. See `docs/architecture/ADR/`.
