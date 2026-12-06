CREATE TABLE recovery_policies(
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  recovery_public_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE recovery_requests(
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  state TEXT NOT NULL CHECK(state IN ('pending','cancelled','finalized','expired')),
  recovery_public_key TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  finalized_at TEXT,
  admin_review_required INTEGER NOT NULL DEFAULT 0 CHECK(admin_review_required IN (0,1)),
  admin_reviewed_by TEXT,
  admin_reviewed_at TEXT
);

CREATE UNIQUE INDEX one_active_recovery_per_account
ON recovery_requests(account_id) WHERE state='pending';

CREATE TABLE recovery_admin_flags(
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  flagged_by TEXT NOT NULL,
  reason TEXT NOT NULL,
  flagged_at TEXT NOT NULL
);
