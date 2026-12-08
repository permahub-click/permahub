-- WorkOS verifies people; Ed25519 keys stay local and authorize device requests.
-- Email is a verified delivery attribute, never an account identity/merge key.
CREATE TABLE account_profiles (
 account_id TEXT PRIMARY KEY REFERENCES accounts(id), workos_user_id TEXT NOT NULL UNIQUE,
 email TEXT NOT NULL, email_verified INTEGER NOT NULL CHECK(email_verified IN (0,1)),
 display_name TEXT NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX account_profiles_email ON account_profiles(email,email_verified);
CREATE TRIGGER account_profiles_identity_immutable BEFORE UPDATE OF account_id,workos_user_id ON account_profiles
 WHEN OLD.account_id<>NEW.account_id OR OLD.workos_user_id<>NEW.workos_user_id
 BEGIN SELECT RAISE(ABORT,'immutable WorkOS identity binding'); END;
CREATE TABLE account_auth_devices (
 id TEXT PRIMARY KEY, public_key TEXT NOT NULL, polling_hash TEXT NOT NULL,
 client_nonce TEXT NOT NULL UNIQUE, client_type TEXT NOT NULL CHECK(client_type IN ('browser','cli')),
 device_name TEXT NOT NULL, user_code TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','approved','denied')),
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, last_poll_at INTEGER,
 account_id TEXT REFERENCES accounts(id), key_id TEXT REFERENCES account_keys(id), approved_at INTEGER
);
CREATE INDEX account_auth_devices_expiry ON account_auth_devices(expires_at);
CREATE TABLE account_auth_states (
 state_hash TEXT PRIMARY KEY, browser_hash TEXT NOT NULL, device_id TEXT NOT NULL REFERENCES account_auth_devices(id),
 code_verifier TEXT NOT NULL, expires_at INTEGER NOT NULL, consumed_at INTEGER
);
CREATE TABLE account_auth_sessions (
 token_hash TEXT PRIMARY KEY, device_id TEXT NOT NULL REFERENCES account_auth_devices(id),
 workos_user_id TEXT NOT NULL, email TEXT NOT NULL, display_name TEXT NOT NULL,
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER
);
CREATE INDEX account_auth_sessions_expiry ON account_auth_sessions(expires_at);
CREATE TABLE account_auth_guards (id TEXT PRIMARY KEY, allowed INTEGER NOT NULL CHECK(allowed=1));
CREATE TABLE account_auth_events (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id),
 workos_user_id TEXT NOT NULL, key_id TEXT NOT NULL REFERENCES account_keys(id),
 event_type TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE account_auth_rate_limits (
 scope TEXT PRIMARY KEY, window_start INTEGER NOT NULL, count INTEGER NOT NULL CHECK(count>=0)
);
