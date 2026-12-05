CREATE TABLE build_artifacts (
  id TEXT PRIMARY KEY,
  build_id TEXT NOT NULL REFERENCES source_builds(id),
  artifact_type TEXT NOT NULL CHECK(artifact_type IN ('oci_image','static_bundle')),
  digest TEXT NOT NULL CHECK(length(digest)=71 AND digest LIKE 'sha256:%'),
  registry_ref TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE(build_id,artifact_type,digest)
);
CREATE INDEX idx_build_artifacts_build ON build_artifacts(build_id);
CREATE INDEX idx_build_artifacts_digest ON build_artifacts(digest);
