-- Additive recovery metadata; existing immutable generations and renewal states remain valid.
ALTER TABLE storage_renewal_jobs ADD COLUMN lease_until INTEGER;
ALTER TABLE storage_renewal_jobs ADD COLUMN next_run_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE storage_renewal_jobs ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0);
ALTER TABLE storage_renewal_jobs ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1);
ALTER TABLE storage_renewal_jobs ADD COLUMN manual_attention INTEGER NOT NULL DEFAULT 0 CHECK(manual_attention IN (0,1));
ALTER TABLE storage_renewal_jobs ADD COLUMN last_error TEXT;
ALTER TABLE storage_renewal_jobs ADD COLUMN prepared_manifest_sha256 TEXT;
ALTER TABLE storage_renewal_jobs ADD COLUMN prepared_contents TEXT;
ALTER TABLE storage_renewal_jobs ADD COLUMN target_snapshot TEXT;
ALTER TABLE storage_renewal_jobs ADD COLUMN policy_version INTEGER;
ALTER TABLE storage_renewal_jobs ADD COLUMN publication_attempted_at INTEGER;
ALTER TABLE storage_renewal_jobs ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0;

-- Old attempted jobs have no durable prepared content set. Preserve their liability
-- and require explicit operator/provider reconciliation; never guess or resubmit.
UPDATE storage_renewal_jobs
SET manual_attention=1,last_error='LEGACY_RENEWAL_REQUIRES_RECONCILIATION',updated_at=created_at
WHERE state IN ('publishing','outcome_unknown');
UPDATE storage_renewal_jobs SET next_run_at=created_at,updated_at=created_at
WHERE state IN ('prepared','failed');
CREATE INDEX storage_renewal_due ON storage_renewal_jobs(manual_attention,state,next_run_at,lease_until);
