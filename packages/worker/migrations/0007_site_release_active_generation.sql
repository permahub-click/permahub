CREATE TABLE site_release_active_generations(
  release_id TEXT PRIMARY KEY REFERENCES site_releases(id),
  generation_id TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  activated_at TEXT NOT NULL,
  UNIQUE(release_id, generation_id)
);

-- Preserve the original generation for every existing immutable release.
INSERT INTO site_release_active_generations(release_id, generation_id, version, activated_at)
SELECT id, generation_id, 1, created_at
FROM site_releases
WHERE generation_id IS NOT NULL;
