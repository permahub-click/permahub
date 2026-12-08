-- Resource authority is separate from the immutable storage/billing account.
CREATE TABLE workspace_access (
 workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id), owner_account_id TEXT NOT NULL REFERENCES accounts(id),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1)
);
CREATE TABLE bucket_access (
 bucket_id TEXT PRIMARY KEY REFERENCES product_resources(id), owner_account_id TEXT NOT NULL REFERENCES accounts(id),
 scope TEXT NOT NULL CHECK(scope IN ('workspace','standalone')), workspace_id TEXT REFERENCES workspaces(id),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1), CHECK((scope='workspace' AND workspace_id IS NOT NULL) OR (scope='standalone' AND workspace_id IS NULL))
);
CREATE TABLE access_members (
 scope TEXT NOT NULL CHECK(scope IN ('workspace','bucket')), resource_id TEXT NOT NULL, account_id TEXT NOT NULL REFERENCES accounts(id),
 role TEXT NOT NULL CHECK(role IN ('viewer','collaborator','admin','owner')), role_since INTEGER NOT NULL,
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1), removed_at INTEGER,
 PRIMARY KEY(scope,resource_id,account_id), CHECK(scope='workspace' OR role IN ('viewer','collaborator','owner'))
);
CREATE INDEX access_members_account ON access_members(account_id,scope,removed_at,resource_id);
INSERT INTO workspace_access(workspace_id,owner_account_id) SELECT id,account_id FROM workspaces;
INSERT INTO access_members(scope,resource_id,account_id,role,role_since) SELECT 'workspace',id,account_id,'owner',created_at FROM workspaces;
INSERT INTO bucket_access(bucket_id,owner_account_id,scope,workspace_id) SELECT r.id,r.account_id,'workspace',p.workspace_id FROM product_resources r JOIN projects p ON p.id=r.project_id WHERE r.kind='bucket';
CREATE TRIGGER initialize_workspace_access AFTER INSERT ON workspaces BEGIN
 INSERT INTO workspace_access(workspace_id,owner_account_id) VALUES(NEW.id,NEW.account_id);
 INSERT INTO access_members(scope,resource_id,account_id,role,role_since) VALUES('workspace',NEW.id,NEW.account_id,'owner',NEW.created_at);
END;
CREATE TRIGGER initialize_bucket_access AFTER INSERT ON product_resources WHEN NEW.kind='bucket' BEGIN
 INSERT INTO bucket_access(bucket_id,owner_account_id,scope,workspace_id) SELECT NEW.id,NEW.account_id,'workspace',workspace_id FROM projects WHERE id=NEW.project_id;
END;
CREATE TABLE standalone_bucket_projects (project_id TEXT PRIMARY KEY REFERENCES projects(id));
CREATE TABLE standalone_bucket_containers (account_id TEXT PRIMARY KEY REFERENCES accounts(id), workspace_id TEXT NOT NULL UNIQUE REFERENCES workspaces(id), project_id TEXT NOT NULL UNIQUE REFERENCES projects(id));
CREATE TABLE access_invitations (
 id TEXT PRIMARY KEY, scope TEXT NOT NULL CHECK(scope IN ('workspace','bucket')), resource_id TEXT NOT NULL,
 recipient_account_id TEXT REFERENCES accounts(id), recipient_email TEXT, role TEXT NOT NULL CHECK(role IN ('viewer','collaborator')),
 invited_by TEXT NOT NULL REFERENCES accounts(id), owner_at_invite TEXT NOT NULL REFERENCES accounts(id), created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('pending','accepted','revoked')), version INTEGER NOT NULL DEFAULT 1,
 accepted_by TEXT REFERENCES accounts(id), accepted_at INTEGER, CHECK(recipient_account_id IS NOT NULL OR recipient_email IS NOT NULL)
);
CREATE INDEX access_invitation_inbox ON access_invitations(recipient_account_id,recipient_email,status,expires_at);
CREATE TABLE access_promotions (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), account_id TEXT NOT NULL REFERENCES accounts(id),
 member_version INTEGER NOT NULL, requested_by TEXT NOT NULL REFERENCES accounts(id), owner_at_request TEXT NOT NULL REFERENCES accounts(id),
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','approved','cancelled')),
 version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX access_promotions_workspace ON access_promotions(workspace_id,status);
CREATE TABLE resource_deletions (
 kind TEXT NOT NULL CHECK(kind IN ('bucket','workspace')), resource_id TEXT NOT NULL, deletion_id TEXT NOT NULL UNIQUE,
 deleted_at INTEGER NOT NULL, restore_until INTEGER NOT NULL, deleted_by TEXT NOT NULL REFERENCES accounts(id),
 restore_owner TEXT NOT NULL REFERENCES accounts(id), status TEXT NOT NULL CHECK(status IN ('deleted','restored')),
 version INTEGER NOT NULL CHECK(version>=1), restored_at INTEGER, PRIMARY KEY(kind,resource_id), CHECK(restore_until>deleted_at)
);
CREATE INDEX resource_deletions_owner ON resource_deletions(restore_owner,status,restore_until);
CREATE TABLE deletion_history (
 id TEXT PRIMARY KEY, kind TEXT NOT NULL, resource_id TEXT NOT NULL, deletion_id TEXT NOT NULL, action TEXT NOT NULL CHECK(action IN ('delete','restore')),
 actor_account_id TEXT NOT NULL REFERENCES accounts(id), happened_at INTEGER NOT NULL, restore_until INTEGER NOT NULL
);
CREATE TABLE delete_cooldowns (scope_key TEXT PRIMARY KEY, next_delete_at INTEGER NOT NULL);
CREATE TABLE bucket_restore_locks (bucket_id TEXT PRIMARY KEY REFERENCES product_resources(id), locked_until INTEGER NOT NULL);
-- Tombstones and cooldowns deliberately survive membership removal, role changes and restoration.
-- No physical deletion of immutable generation/legacy bytes occurs in this migration.
