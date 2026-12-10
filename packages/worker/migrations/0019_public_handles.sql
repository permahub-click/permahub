-- Account and workspace URL handles share one public namespace, independent of
-- display names. Historical handles stay bound to the same resource forever.
CREATE TABLE public_handles (
  handle TEXT PRIMARY KEY CHECK(length(handle) BETWEEN 1 AND 63 AND handle NOT GLOB '*[^a-z0-9-]*' AND substr(handle,1,1)<>'-' AND substr(handle,-1,1)<>'-'),
  kind TEXT NOT NULL CHECK(kind IN ('account','workspace','reservation')),
  account_id TEXT REFERENCES accounts(id),
  workspace_id TEXT REFERENCES workspaces(id),
  status TEXT NOT NULL CHECK(status IN ('active','alias','reserved')),
  reserved_by_account_id TEXT REFERENCES accounts(id),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK(
    (status IN ('active','alias') AND reserved_by_account_id IS NULL AND
      ((kind='account' AND account_id IS NOT NULL AND workspace_id IS NULL) OR
       (kind='workspace' AND workspace_id IS NOT NULL AND account_id IS NULL)))
    OR
    (status='reserved' AND kind='reservation' AND account_id IS NULL AND workspace_id IS NULL)
  )
);
CREATE UNIQUE INDEX public_handles_account ON public_handles(account_id) WHERE status='active';
CREATE UNIQUE INDEX public_handles_workspace ON public_handles(workspace_id) WHERE status='active';
CREATE INDEX public_handles_reserved ON public_handles(reserved_by_account_id,status);

-- NULL reservation owner denotes an operator-reserved product/system name.
INSERT INTO public_handles(handle,kind,status,created_at,updated_at) VALUES
 ('admin','reservation','reserved',unixepoch(),unixepoch()),
 ('api','reservation','reserved',unixepoch(),unixepoch()),
 ('auth','reservation','reserved',unixepoch(),unixepoch()),
 ('billing','reservation','reserved',unixepoch(),unixepoch()),
 ('bucket','reservation','reserved',unixepoch(),unixepoch()),
 ('buckets','reservation','reserved',unixepoch(),unixepoch()),
 ('docs','reservation','reserved',unixepoch(),unixepoch()),
 ('ed25519','reservation','reserved',unixepoch(),unixepoch()),
 ('git','reservation','reserved',unixepoch(),unixepoch()),
 ('help','reservation','reserved',unixepoch(),unixepoch()),
 ('login','reservation','reserved',unixepoch(),unixepoch()),
 ('logout','reservation','reserved',unixepoch(),unixepoch()),
 ('new','reservation','reserved',unixepoch(),unixepoch()),
 ('permahub','reservation','reserved',unixepoch(),unixepoch()),
 ('projects','reservation','reserved',unixepoch(),unixepoch()),
 ('register','reservation','reserved',unixepoch(),unixepoch()),
 ('root','reservation','reserved',unixepoch(),unixepoch()),
 ('security','reservation','reserved',unixepoch(),unixepoch()),
 ('settings','reservation','reserved',unixepoch(),unixepoch()),
 ('signup','reservation','reserved',unixepoch(),unixepoch()),
 ('support','reservation','reserved',unixepoch(),unixepoch()),
 ('system','reservation','reserved',unixepoch(),unixepoch()),
 ('workspaces','reservation','reserved',unixepoch(),unixepoch()),
 ('www','reservation','reserved',unixepoch(),unixepoch());

-- Opaque defaults cover existing and newly enrolled accounts/workspaces without
-- inferring public identity from a mutable or non-unique display name. A unique
-- constraint collision fails the transaction; never silently skip allocation.
INSERT INTO public_handles(handle,kind,account_id,status,version,created_at,updated_at)
SELECT 'u-' || lower(hex(randomblob(16))), 'account', id, 'active', 1, created_at, created_at FROM accounts;
INSERT INTO public_handles(handle,kind,workspace_id,status,version,created_at,updated_at)
SELECT 'w-' || lower(hex(randomblob(16))), 'workspace', id, 'active', 1, created_at, created_at FROM workspaces;
CREATE TRIGGER public_handles_account_default AFTER INSERT ON accounts BEGIN
  INSERT INTO public_handles(handle,kind,account_id,status,version,created_at,updated_at)
  VALUES('u-' || lower(hex(randomblob(16))),'account',NEW.id,'active',1,NEW.created_at,NEW.created_at);
END;
CREATE TRIGGER public_handles_workspace_default AFTER INSERT ON workspaces BEGIN
  INSERT INTO public_handles(handle,kind,workspace_id,status,version,created_at,updated_at)
  VALUES('w-' || lower(hex(randomblob(16))),'workspace',NEW.id,'active',1,NEW.created_at,NEW.created_at);
END;
CREATE TRIGGER public_handle_binding_immutable BEFORE UPDATE ON public_handles
WHEN OLD.handle<>NEW.handle OR (OLD.status<>'reserved' AND
 (OLD.kind<>NEW.kind OR OLD.account_id IS NOT NEW.account_id OR OLD.workspace_id IS NOT NEW.workspace_id))
BEGIN SELECT RAISE(ABORT,'immutable public handle binding'); END;
CREATE TRIGGER public_handle_no_delete BEFORE DELETE ON public_handles
BEGIN SELECT RAISE(ABORT,'public handles cannot be recycled'); END;
