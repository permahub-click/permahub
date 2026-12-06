ALTER TABLE source_builds ADD COLUMN dispatch_state TEXT NOT NULL DEFAULT 'created'
  CHECK(dispatch_state IN ('created','authorized','submitted','running','completed'));

-- Preserve the best phase known before this column existed. An attempted submit
-- with no later observation remains authorized/ambiguous and is reconciled by query.
UPDATE source_builds
SET dispatch_state = CASE
  WHEN state IN ('ready','failed','cancelled','expired') THEN 'completed'
  WHEN state IN ('fetching','building','scanning','publishing') THEN 'running'
  WHEN state='queued' AND EXISTS(
    SELECT 1 FROM operation_steps s
    WHERE s.command_id=source_builds.operation_id AND s.step='submit-dispatch' AND s.receipt_ref='attempted'
  ) THEN 'submitted'
  WHEN state='queued' AND EXISTS(
    SELECT 1 FROM operation_steps s
    WHERE s.command_id=source_builds.operation_id AND s.step='submit-dispatch' AND s.receipt_ref='prepared'
  ) THEN 'created'
  ELSE 'created'
END;
