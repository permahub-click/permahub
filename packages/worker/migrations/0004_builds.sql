-- Source/config metadata is useful before a builder is configured. No policy seed.
CREATE TABLE build_source_snapshots (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL, project_id TEXT NOT NULL,
 archive_ref TEXT NOT NULL, content_sha256 TEXT NOT NULL CHECK(length(content_sha256)=71 AND content_sha256 LIKE 'sha256:%'),
 archive_bytes INTEGER NOT NULL CHECK(archive_bytes>0 AND archive_bytes<=9007199254740991),
 expanded_bytes INTEGER NOT NULL CHECK(expanded_bytes>=0 AND expanded_bytes<=9007199254740991),
 entries_sha256 TEXT NOT NULL CHECK(length(entries_sha256)=71 AND entries_sha256 LIKE 'sha256:%'),
 commit_sha TEXT, created_at TEXT NOT NULL, created_by TEXT NOT NULL REFERENCES account_keys(id),
 verification_state TEXT NOT NULL DEFAULT 'unverified' CHECK(verification_state='unverified'),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version=1),
 FOREIGN KEY(account_id,project_id) REFERENCES projects(account_id,id), UNIQUE(account_id,project_id,id)
);
CREATE INDEX build_sources_owner ON build_source_snapshots(account_id,project_id,id);
CREATE TRIGGER build_sources_immutable BEFORE UPDATE ON build_source_snapshots BEGIN SELECT RAISE(ABORT,'immutable source snapshot'); END;
CREATE TRIGGER build_sources_no_delete BEFORE DELETE ON build_source_snapshots BEGIN SELECT RAISE(ABORT,'immutable source snapshot'); END;

CREATE TABLE build_configurations (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL, project_id TEXT NOT NULL,
 config_json TEXT NOT NULL CHECK(json_valid(config_json)), config_sha256 TEXT NOT NULL,
 recipe_version TEXT NOT NULL, recipe_sha256 TEXT NOT NULL, builder_image_sha256 TEXT NOT NULL,
 created_at TEXT NOT NULL, created_by TEXT NOT NULL REFERENCES account_keys(id), version INTEGER NOT NULL DEFAULT 1 CHECK(version=1),
 FOREIGN KEY(account_id,project_id) REFERENCES projects(account_id,id), UNIQUE(account_id,project_id,id)
);
CREATE INDEX build_configs_owner ON build_configurations(account_id,project_id,id);
CREATE TRIGGER build_configs_immutable BEFORE UPDATE ON build_configurations BEGIN SELECT RAISE(ABORT,'immutable build configuration'); END;
CREATE TRIGGER build_configs_no_delete BEFORE DELETE ON build_configurations BEGIN SELECT RAISE(ABORT,'immutable build configuration'); END;

-- Operator-managed approved policy authority. Clients cannot write these records.
CREATE TABLE build_policies (
 account_id TEXT NOT NULL REFERENCES accounts(id), version TEXT NOT NULL,
 policy_json TEXT NOT NULL CHECK(json_valid(policy_json)), policy_sha256 TEXT NOT NULL,
 approved_by TEXT NOT NULL, approved_at INTEGER NOT NULL,
 max_account_concurrency INTEGER NOT NULL CHECK(max_account_concurrency>0 AND max_account_concurrency<=9007199254740991),
 max_global_concurrency INTEGER NOT NULL CHECK(max_global_concurrency>0 AND max_global_concurrency<=9007199254740991),
 status TEXT NOT NULL CHECK(status IN ('active','disabled')), PRIMARY KEY(account_id,version)
);
CREATE TRIGGER build_policy_immutable BEFORE UPDATE OF account_id,version,policy_json,policy_sha256,approved_by,approved_at,max_account_concurrency,max_global_concurrency ON build_policies BEGIN SELECT RAISE(ABORT,'immutable build policy'); END;

CREATE TABLE source_builds (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL, project_id TEXT NOT NULL,
 source_snapshot_id TEXT NOT NULL, config_id TEXT NOT NULL, operation_id TEXT NOT NULL UNIQUE REFERENCES commands(id),
 request_json TEXT NOT NULL CHECK(json_valid(request_json)), request_sha256 TEXT NOT NULL,
 policy_version TEXT NOT NULL, policy_sha256 TEXT NOT NULL, source_evidence_ref TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('queued','fetching','building','scanning','publishing','ready','failed','cancelled','expired','unknown')),
 cancel_requested INTEGER NOT NULL DEFAULT 0 CHECK(cancel_requested IN (0,1)),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1), observation_sequence INTEGER NOT NULL DEFAULT 0 CHECK(observation_sequence>=0),
 observation_sha256 TEXT, observed_at TEXT, reason_code TEXT,
 image_json TEXT CHECK(image_json IS NULL OR json_valid(image_json)), provenance_json TEXT CHECK(provenance_json IS NULL OR json_valid(provenance_json)),
 provenance_sha256 TEXT, verified_at TEXT, created_at TEXT NOT NULL, deadline_at TEXT NOT NULL,
 FOREIGN KEY(account_id,project_id,source_snapshot_id) REFERENCES build_source_snapshots(account_id,project_id,id),
 FOREIGN KEY(account_id,project_id,config_id) REFERENCES build_configurations(account_id,project_id,id),
 FOREIGN KEY(account_id,policy_version) REFERENCES build_policies(account_id,version),
 CHECK(state<>'ready' OR (cancel_requested=0 AND image_json IS NOT NULL AND provenance_json IS NOT NULL AND provenance_sha256 IS NOT NULL AND verified_at IS NOT NULL)),
 UNIQUE(account_id,id)
);
CREATE INDEX source_builds_owner ON source_builds(account_id,project_id,id);
CREATE INDEX source_builds_pending ON source_builds(state,deadline_at,id);
CREATE TRIGGER source_build_inputs_immutable BEFORE UPDATE OF id,account_id,project_id,source_snapshot_id,config_id,operation_id,request_json,request_sha256,policy_version,policy_sha256,source_evidence_ref,created_at,deadline_at ON source_builds BEGIN SELECT RAISE(ABORT,'immutable build inputs'); END;
CREATE TRIGGER source_build_no_uncancel BEFORE UPDATE OF cancel_requested ON source_builds WHEN OLD.cancel_requested=1 AND NEW.cancel_requested<>1 BEGIN SELECT RAISE(ABORT,'build cancellation is irreversible'); END;
CREATE TRIGGER source_build_terminal BEFORE UPDATE ON source_builds WHEN OLD.state IN ('ready','failed','cancelled','expired') AND NEW.state<>OLD.state BEGIN SELECT RAISE(ABORT,'terminal build observation'); END;
CREATE TRIGGER source_build_no_delete BEFORE DELETE ON source_builds BEGIN SELECT RAISE(ABORT,'build evidence must be retained'); END;
