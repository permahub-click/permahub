-- Additive v2 authority. Legacy catalog/Repo DO tables are intentionally unchanged.
CREATE TABLE accounts (
 id TEXT PRIMARY KEY, status TEXT NOT NULL CHECK(status IN ('active','suspended')), auth_version INTEGER NOT NULL CHECK(auth_version>=1), created_at INTEGER NOT NULL
);
CREATE TABLE account_keys (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), public_key TEXT NOT NULL UNIQUE,
 role TEXT NOT NULL CHECK(role='owner'), status TEXT NOT NULL CHECK(status IN ('active','revoked')),
 created_at INTEGER NOT NULL, revoked_at INTEGER, UNIQUE(account_id,id)
);
CREATE INDEX account_keys_owner ON account_keys(account_id,status);
CREATE TABLE legacy_owners (owner TEXT PRIMARY KEY, account_id TEXT NOT NULL UNIQUE REFERENCES accounts(id), authority_version INTEGER NOT NULL CHECK(authority_version=2));
CREATE TABLE workspaces (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), name TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('active','archived')),
 version INTEGER NOT NULL CHECK(version>=1), created_at INTEGER NOT NULL, UNIQUE(account_id,id)
);
CREATE INDEX workspaces_account ON workspaces(account_id,id);
CREATE TABLE projects (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL, workspace_id TEXT NOT NULL, slug TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('bucket','sites','fullstack','appforge')), status TEXT NOT NULL CHECK(status IN ('active','archived')),
 version INTEGER NOT NULL CHECK(version>=1), created_at INTEGER NOT NULL,
 FOREIGN KEY(account_id,workspace_id) REFERENCES workspaces(account_id,id), UNIQUE(workspace_id,slug), UNIQUE(account_id,id)
);
CREATE INDEX projects_workspace ON projects(account_id,workspace_id,id);
CREATE TABLE auth_nonces (key_id TEXT NOT NULL REFERENCES account_keys(id), nonce TEXT NOT NULL, expires_at INTEGER NOT NULL, PRIMARY KEY(key_id,nonce));
CREATE INDEX nonce_expiry ON auth_nonces(expires_at);
CREATE TABLE commands (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), key_id TEXT NOT NULL REFERENCES account_keys(id),
 auth_version INTEGER NOT NULL, type TEXT NOT NULL, idempotency_key TEXT NOT NULL, request_hash TEXT NOT NULL,
 resource_id TEXT NOT NULL, resource_version INTEGER NOT NULL CHECK(resource_version>=0),
 status TEXT NOT NULL CHECK(status IN ('accepted','running','succeeded','failed','cancelled')),
 result TEXT NOT NULL, error_code TEXT, created_at INTEGER NOT NULL, deadline_at INTEGER,
 UNIQUE(account_id,type,idempotency_key), UNIQUE(account_id,id)
);
CREATE INDEX commands_account ON commands(account_id,id);
CREATE TABLE command_guards (command_id TEXT NOT NULL, guard_name TEXT NOT NULL, allowed INTEGER NOT NULL CHECK(allowed=1), PRIMARY KEY(command_id,guard_name));
CREATE TABLE audit_events (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), actor TEXT NOT NULL, operation_id TEXT NOT NULL REFERENCES commands(id),
 event_type TEXT NOT NULL, resource_id TEXT NOT NULL, redacted_detail TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX audit_account ON audit_events(account_id,id);
CREATE INDEX audit_resource ON audit_events(account_id,resource_id,id);
CREATE TABLE outbox (
 event_id TEXT PRIMARY KEY, command_id TEXT NOT NULL REFERENCES commands(id), account_id TEXT NOT NULL REFERENCES accounts(id), type TEXT NOT NULL,
 resource_id TEXT NOT NULL, created_at INTEGER NOT NULL, lease_owner TEXT, lease_until INTEGER,
 delivered_at INTEGER, version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1), attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0)
);
CREATE INDEX outbox_due ON outbox(delivered_at,lease_until,created_at);
CREATE TABLE inbox (consumer TEXT NOT NULL, event_id TEXT NOT NULL REFERENCES outbox(event_id), received_at INTEGER NOT NULL, PRIMARY KEY(consumer,event_id));
CREATE TABLE operation_steps (
 command_id TEXT NOT NULL REFERENCES commands(id), step TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('pending','running','waiting_external','outcome_unknown','reconciling','succeeded','failed','manual_attention')),
 version INTEGER NOT NULL CHECK(version>=1), updated_at INTEGER NOT NULL, receipt_ref TEXT, PRIMARY KEY(command_id,step)
);
CREATE TABLE reconcile_jobs (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), command_id TEXT NOT NULL REFERENCES commands(id), resource_id TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('due','running','outcome_unknown','manual_attention','complete')),
 next_run_at INTEGER NOT NULL, deadline_at INTEGER NOT NULL, attempt INTEGER NOT NULL DEFAULT 0 CHECK(attempt>=0),
 lease_owner TEXT, lease_until INTEGER, version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1)
);
CREATE INDEX reconcile_due ON reconcile_jobs(state,next_run_at,lease_until);
-- No default limits, funds, fees, balances or entitlements are seeded.
CREATE TABLE meter_policies (
 account_id TEXT NOT NULL REFERENCES accounts(id), meter TEXT NOT NULL, window TEXT NOT NULL, credit_kind TEXT NOT NULL CHECK(credit_kind IN ('STORAGE_CREDIT','COMPUTE_CREDIT')),
 version INTEGER NOT NULL CHECK(version>=1), limit_amount INTEGER CHECK(limit_amount>=0 AND limit_amount<=9007199254740991),
 approved_by TEXT, approved_at INTEGER, PRIMARY KEY(account_id,meter,window)
);
CREATE TABLE usage_counters (
 account_id TEXT NOT NULL REFERENCES accounts(id), meter TEXT NOT NULL, window TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0 CHECK(used>=0 AND used<=9007199254740991),
 reserved INTEGER NOT NULL DEFAULT 0 CHECK(reserved>=0 AND reserved<=9007199254740991), version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
 PRIMARY KEY(account_id,meter,window), FOREIGN KEY(account_id,meter,window) REFERENCES meter_policies(account_id,meter,window)
);
CREATE TABLE reservations (
 id TEXT PRIMARY KEY, command_id TEXT NOT NULL REFERENCES commands(id), account_id TEXT NOT NULL REFERENCES accounts(id),
 meter TEXT NOT NULL, window TEXT NOT NULL, policy_version INTEGER NOT NULL,
 amount INTEGER NOT NULL CHECK(amount>0 AND amount<=9007199254740991), state TEXT NOT NULL CHECK(state IN ('held','settled','released')),
 consumed INTEGER CHECK(consumed>=0 AND consumed<=amount), expires_at INTEGER NOT NULL,
 UNIQUE(command_id,meter,window), FOREIGN KEY(account_id,meter,window) REFERENCES usage_counters(account_id,meter,window)
);
CREATE TABLE usage_receipts (
 id TEXT PRIMARY KEY, reservation_id TEXT NOT NULL UNIQUE REFERENCES reservations(id), consumed INTEGER NOT NULL CHECK(consumed>=0 AND consumed<=9007199254740991), created_at INTEGER NOT NULL
);
