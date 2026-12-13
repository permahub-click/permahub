-- Durable, account/resource-scoped Git push admission. One admitted push owns
-- a bounded immutable descriptor manifest; internal object batches do not create
-- additional daily command rows. Attempted/unknown storage liabilities are retained.
CREATE TABLE git_pushes (
  id TEXT PRIMARY KEY REFERENCES commands(id),
  actor_account_id TEXT NOT NULL REFERENCES accounts(id),
  key_id TEXT NOT NULL REFERENCES account_keys(id),
  auth_version INTEGER NOT NULL,
  storage_account_id TEXT NOT NULL REFERENCES accounts(id),
  bucket_id TEXT NOT NULL REFERENCES product_resources(id),
  repo TEXT NOT NULL,
  legacy_owner TEXT NOT NULL,
  request_sha256 TEXT NOT NULL CHECK(length(request_sha256)=64),
  objects_json TEXT NOT NULL,
  batches_json TEXT NOT NULL,
  updates_json TEXT NOT NULL,
  head TEXT,
  object_count INTEGER NOT NULL CHECK(object_count BETWEEN 0 AND 1600),
  reserved_bytes INTEGER NOT NULL CHECK(reserved_bytes>=0),
  state TEXT NOT NULL CHECK(state IN ('admitted','uploading','registering','committing','outcome_unknown','committed','failed','expired','manual_attention')),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  receipt_json TEXT,
  error_code TEXT
);
CREATE INDEX git_pushes_actor ON git_pushes(actor_account_id,created_at DESC);
CREATE INDEX git_pushes_expiry ON git_pushes(state,expires_at);

CREATE TABLE git_push_batches (
  operation_id TEXT NOT NULL REFERENCES git_pushes(id),
  batch_index INTEGER NOT NULL CHECK(batch_index>=0 AND batch_index<100),
  batch_sha256 TEXT NOT NULL CHECK(length(batch_sha256)=64),
  state TEXT NOT NULL CHECK(state IN ('admitted','upload_attempted','registering','registered','outcome_unknown','failed')),
  updated_at INTEGER NOT NULL,
  receipt_json TEXT,
  receipt_sha256 TEXT CHECK(receipt_sha256 IS NULL OR length(receipt_sha256)=64),
  PRIMARY KEY(operation_id,batch_index)
);

-- One immutable SHA is charged once per storage account + Bucket resource.
-- A reservation can expire only while state is still `reserved`: no upload
-- permit was issued. Attempted/unknown claims remain liabilities until verified
-- into the permanent attribution row or explicitly reconciled.
CREATE TABLE git_object_claims (
  storage_account_id TEXT NOT NULL REFERENCES accounts(id),
  bucket_id TEXT NOT NULL REFERENCES product_resources(id),
  sha TEXT NOT NULL CHECK(length(sha)=40 AND sha NOT GLOB '*[^0-9a-f]*'),
  project_id TEXT NOT NULL REFERENCES projects(id),
  workspace_id TEXT REFERENCES workspaces(id),
  size INTEGER NOT NULL CHECK(size>=0),
  object_type TEXT NOT NULL CHECK(object_type IN ('blob','tree','commit','tag')),
  operation_id TEXT REFERENCES git_pushes(id),
  state TEXT NOT NULL CHECK(state IN ('reserved','attempted','outcome_unknown','verified','manual_attention')),
  expires_at INTEGER NOT NULL,
  mapping_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(storage_account_id,bucket_id,sha)
);
CREATE INDEX git_object_claims_operation ON git_object_claims(operation_id,state);
CREATE INDEX git_object_claims_expiry ON git_object_claims(state,expires_at);

-- Settlement is atomic with registration, abort or expiry. A permit is a
-- liability even when the uploader's response was lost. Keep that amount held
-- and only release bytes that never received permission to upload.
CREATE TRIGGER git_finish_reservation AFTER UPDATE OF state ON git_pushes
WHEN NEW.state IN ('committing','failed','expired','outcome_unknown') AND OLD.state<>NEW.state
BEGIN
  UPDATE usage_counters SET
    reserved=reserved-(SELECT amount FROM reservations WHERE command_id=NEW.id AND meter='storage_bytes' AND window='irys-devnet')
       +iif(EXISTS(SELECT 1 FROM git_object_claims WHERE operation_id=NEW.id AND state IN ('attempted','outcome_unknown','manual_attention') AND size>0),
         (SELECT SUM(size) FROM git_object_claims WHERE operation_id=NEW.id AND state<>'reserved'),0),
    used=used+iif(EXISTS(SELECT 1 FROM git_object_claims WHERE operation_id=NEW.id AND state IN ('attempted','outcome_unknown','manual_attention') AND size>0),
         0,COALESCE((SELECT SUM(size) FROM git_object_claims WHERE operation_id=NEW.id AND state='verified'),0)),
    version=version+1
  WHERE account_id=NEW.storage_account_id AND meter='storage_bytes' AND window='irys-devnet'
    AND EXISTS(SELECT 1 FROM reservations WHERE command_id=NEW.id AND state='held' AND meter='storage_bytes' AND window='irys-devnet');
  INSERT INTO usage_receipts(id,reservation_id,consumed,created_at)
    SELECT 'git-'||NEW.id,id,COALESCE((SELECT SUM(size) FROM git_object_claims WHERE operation_id=NEW.id AND state='verified'),0),unixepoch()
    FROM reservations WHERE command_id=NEW.id AND state='held' AND meter='storage_bytes' AND window='irys-devnet'
    AND NOT EXISTS(SELECT 1 FROM git_object_claims WHERE operation_id=NEW.id AND state IN ('attempted','outcome_unknown','manual_attention') AND size>0);
  UPDATE reservations SET consumed=(SELECT consumed FROM usage_receipts WHERE reservation_id=reservations.id),
    state=iif((SELECT consumed FROM usage_receipts WHERE reservation_id=reservations.id)=0,'released','settled')
    WHERE command_id=NEW.id AND state='held' AND EXISTS(SELECT 1 FROM usage_receipts WHERE reservation_id=reservations.id);
  UPDATE reservations SET amount=(SELECT SUM(size) FROM git_object_claims WHERE operation_id=NEW.id AND state<>'reserved')
    WHERE command_id=NEW.id AND state='held' AND meter='storage_bytes' AND window='irys-devnet';
  DELETE FROM git_object_claims WHERE operation_id=NEW.id AND state='reserved';
  UPDATE git_object_claims SET state='outcome_unknown',updated_at=unixepoch() WHERE operation_id=NEW.id AND state='attempted';
  UPDATE commands SET status='failed',result=json_set(result,'$.status','failed','$.git_push_state',NEW.state),
    error_code=iif(NEW.state='outcome_unknown','OUTCOME_UNKNOWN',NEW.error_code)
    WHERE id=NEW.id AND NEW.state<>'committing';
END;

-- Extend the existing attribution view without rewriting verified generation,
-- backup or renewal history. Reserved unattempted claims count only until their
-- TTL; after an upload permit, liability remains until explicit reconciliation.
DROP VIEW storage_byte_attribution;
CREATE VIEW storage_byte_attribution AS
SELECT 'generation' AS source_kind, g.id AS source_id, g.account_id,
       p.workspace_id, r.project_id, g.resource_id, g.state,
       COALESCE(SUM(c.size),0) AS bytes
FROM product_generations g
JOIN product_resources r ON r.id=g.resource_id AND r.account_id=g.account_id
JOIN projects p ON p.id=r.project_id AND p.account_id=r.account_id
LEFT JOIN product_generation_contents c ON c.generation_id=g.id
WHERE g.state IN ('preparing','verified')
GROUP BY g.id, g.account_id, p.workspace_id, r.project_id, g.resource_id, g.state
UNION ALL
SELECT 'forge-backup', j.command_id, j.account_id,
       p.workspace_id, r.project_id, f.app_id,
       CASE WHEN j.phase='verified' THEN 'verified' ELSE 'preparing' END,
       j.size
FROM forge_backup_jobs j
JOIN commands c ON c.id=j.command_id
JOIN forge_releases f ON f.id=j.release_id AND f.account_id=j.account_id
JOIN product_resources r ON r.id=f.app_id AND r.account_id=f.account_id
JOIN projects p ON p.id=r.project_id AND p.account_id=r.account_id
WHERE j.phase IN ('attempted','verified') OR c.status IN ('accepted','running')
UNION ALL
SELECT 'renewal', j.generation_id, g.account_id,
       p.workspace_id, r.project_id, g.resource_id, 'preparing',
       CASE WHEN v.state='settled' THEN v.consumed ELSE v.amount END
FROM storage_renewal_jobs j
JOIN product_generations g ON g.id=j.source_generation_id
JOIN product_resources r ON r.id=g.resource_id AND r.account_id=g.account_id
JOIN projects p ON p.id=r.project_id AND p.account_id=r.account_id
JOIN commands c ON c.id=j.generation_id
JOIN reservations v ON v.command_id=c.id AND v.account_id=g.account_id
  AND v.meter='storage_bytes' AND v.window='irys-devnet'
WHERE j.state IN ('publishing','outcome_unknown') AND v.state IN ('held','settled')
  AND NOT EXISTS(SELECT 1 FROM product_generations n WHERE n.id=j.generation_id)
UNION ALL
SELECT 'git-object', storage_account_id || ':' || bucket_id || ':' || sha,
       storage_account_id, workspace_id, project_id, bucket_id,
       'verified', size
FROM git_object_claims
WHERE state='verified'
UNION ALL
SELECT 'git-push', operation_id || ':' || sha,
       storage_account_id, workspace_id, project_id, bucket_id,
       CASE WHEN state='reserved' THEN 'preparing' ELSE 'outcome_unknown' END,
       size
FROM git_object_claims
WHERE state IN ('attempted','outcome_unknown','manual_attention')
   OR (state='reserved' AND expires_at>unixepoch());
