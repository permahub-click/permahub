CREATE TABLE quota_usage_account(
  account_id TEXT NOT NULL REFERENCES accounts(id),
  window TEXT NOT NULL,
  used_bytes INTEGER NOT NULL CHECK(used_bytes>=0 AND used_bytes<=9007199254740991),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(account_id,window)
);

CREATE TABLE quota_usage_global(
  window TEXT PRIMARY KEY,
  used_bytes INTEGER NOT NULL CHECK(used_bytes>=0 AND used_bytes<=9007199254740991),
  updated_at INTEGER NOT NULL
);

CREATE TABLE quota_usage_guards(
  check_id TEXT NOT NULL,
  guard_name TEXT NOT NULL,
  allowed INTEGER NOT NULL CHECK(allowed=1),
  PRIMARY KEY(check_id,guard_name)
);

CREATE TABLE quota_log_rate(
  account_id TEXT NOT NULL REFERENCES accounts(id),
  build_id TEXT NOT NULL,
  second INTEGER NOT NULL,
  used_bytes INTEGER NOT NULL CHECK(used_bytes>=0),
  PRIMARY KEY(account_id,build_id,second)
);
CREATE INDEX quota_log_rate_expiry ON quota_log_rate(second);
