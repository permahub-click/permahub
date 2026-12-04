-- Verified scoped backup evidence only; no independent binary/media payloads.
CREATE TABLE forge_backups (
  command_id TEXT PRIMARY KEY REFERENCES commands(id),
  release_id TEXT NOT NULL REFERENCES forge_releases(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  scope TEXT NOT NULL CHECK(scope='metadata-manifest-references'),
  network TEXT NOT NULL CHECK(network='irys-devnet'),
  locator TEXT NOT NULL,
  content_sha256 TEXT NOT NULL,
  size INTEGER NOT NULL CHECK(size>=0),
  evidence_ref TEXT NOT NULL,
  verified_at INTEGER NOT NULL
);
CREATE INDEX forge_backups_release ON forge_backups(account_id,release_id);
CREATE TRIGGER forge_backups_immutable BEFORE UPDATE ON forge_backups
BEGIN SELECT RAISE(ABORT,'immutable backup evidence'); END;
CREATE TABLE forge_backup_jobs (
  command_id TEXT PRIMARY KEY REFERENCES commands(id),
  release_id TEXT NOT NULL REFERENCES forge_releases(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  document TEXT NOT NULL,
  content_sha256 TEXT NOT NULL,
  size INTEGER NOT NULL CHECK(size>0),
  verification_ref TEXT NOT NULL,
  phase TEXT NOT NULL CHECK(phase IN ('prepared','attempted','verified')),
  version INTEGER NOT NULL
);
