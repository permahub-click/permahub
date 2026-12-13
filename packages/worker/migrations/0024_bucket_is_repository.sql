-- A bucket IS a Git repository. Keep the legacy owner/name immutable: DO refs
-- and permanent objects must never move merely because the human URL changes.
-- Retain the first transport on the original bucket; split any additional old
-- nested repositories into sibling buckets with the same access/deletion state.
CREATE TABLE bucket_git_split (repo_id TEXT PRIMARY KEY, old_bucket TEXT NOT NULL, new_bucket TEXT NOT NULL UNIQUE, bucket_name TEXT NOT NULL);
INSERT INTO bucket_git_split
SELECT br.id,br.bucket_id,'b-'||lower(hex(randomblob(16))),
  CASE WHEN EXISTS(SELECT 1 FROM product_resources sibling WHERE sibling.project_id=r.project_id AND sibling.kind='bucket' AND sibling.name=br.name)
    OR (SELECT COUNT(*) FROM bucket_repositories other JOIN product_resources parent ON parent.id=other.bucket_id WHERE parent.project_id=r.project_id AND other.name=br.name)>1
    THEN substr(br.name,1,80)||'-'||lower(hex(randomblob(16))) ELSE br.name END
FROM bucket_repositories br JOIN product_resources r ON r.id=br.bucket_id
WHERE br.id<>(SELECT first.id FROM bucket_repositories first WHERE first.bucket_id=br.bucket_id ORDER BY first.created_at,first.id LIMIT 1);
INSERT INTO product_resources(id,account_id,project_id,kind,name,version,created_at)
SELECT s.new_bucket,r.account_id,r.project_id,'bucket',s.bucket_name,1,r.created_at FROM bucket_git_split s JOIN product_resources r ON r.id=s.old_bucket;
UPDATE bucket_access SET
 owner_account_id=(SELECT old.owner_account_id FROM bucket_git_split s JOIN bucket_access old ON old.bucket_id=s.old_bucket WHERE s.new_bucket=bucket_access.bucket_id),
 scope=(SELECT old.scope FROM bucket_git_split s JOIN bucket_access old ON old.bucket_id=s.old_bucket WHERE s.new_bucket=bucket_access.bucket_id),
 workspace_id=(SELECT old.workspace_id FROM bucket_git_split s JOIN bucket_access old ON old.bucket_id=s.old_bucket WHERE s.new_bucket=bucket_access.bucket_id),
 version=(SELECT old.version FROM bucket_git_split s JOIN bucket_access old ON old.bucket_id=s.old_bucket WHERE s.new_bucket=bucket_access.bucket_id)
WHERE bucket_id IN (SELECT new_bucket FROM bucket_git_split);
INSERT INTO access_members
SELECT m.scope,s.new_bucket,m.account_id,m.role,m.role_since,m.version,m.removed_at FROM bucket_git_split s JOIN access_members m ON m.scope='bucket' AND m.resource_id=s.old_bucket;
INSERT INTO resource_deletions
SELECT d.kind,s.new_bucket,'split-'||s.new_bucket,d.deleted_at,d.restore_until,d.deleted_by,d.restore_owner,d.status,d.version,d.restored_at
FROM bucket_git_split s JOIN resource_deletions d ON d.kind='bucket' AND d.resource_id=s.old_bucket;
INSERT INTO bucket_restore_locks SELECT s.new_bucket,l.locked_until FROM bucket_git_split s JOIN bucket_restore_locks l ON l.bucket_id=s.old_bucket;
UPDATE bucket_repositories SET bucket_id=(SELECT new_bucket FROM bucket_git_split WHERE repo_id=bucket_repositories.id) WHERE id IN (SELECT repo_id FROM bucket_git_split);
DROP TABLE bucket_git_split;
-- Existing empty buckets become private Git repositories without a second user
-- action. Random transport IDs avoid the old account-wide name collision.
INSERT INTO bucket_repositories(id,account_id,bucket_id,name,visibility,default_branch,authority,version,created_at)
SELECT r.id,r.account_id,r.id,'b-'||lower(hex(randomblob(16))),'private','main','legacy-do',1,r.created_at
FROM product_resources r WHERE r.kind='bucket' AND NOT EXISTS(SELECT 1 FROM bucket_repositories br WHERE br.bucket_id=r.id);
CREATE UNIQUE INDEX bucket_git_one_per_bucket ON bucket_repositories(bucket_id);
-- This table is now transport metadata, not a collection of child repositories.
ALTER TABLE bucket_repositories RENAME TO bucket_git;
