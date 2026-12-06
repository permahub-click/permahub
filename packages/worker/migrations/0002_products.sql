-- New v2 product authority only. Legacy object/ref/site routing stays in its DOs.
CREATE TABLE product_resources (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL, project_id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('bucket','site','service','forge_app')),
 name TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>=1), created_at INTEGER NOT NULL,
 FOREIGN KEY(account_id,project_id) REFERENCES projects(account_id,id), UNIQUE(account_id,id), UNIQUE(project_id,kind,name)
);
CREATE INDEX product_resources_owner ON product_resources(account_id,kind,id);
CREATE TABLE bucket_repositories (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL, bucket_id TEXT NOT NULL, name TEXT NOT NULL,
 visibility TEXT NOT NULL CHECK(visibility IN ('private','public')), default_branch TEXT NOT NULL,
 authority TEXT NOT NULL CHECK(authority='legacy-do'), version INTEGER NOT NULL CHECK(version>=1), created_at INTEGER NOT NULL,
 FOREIGN KEY(account_id,bucket_id) REFERENCES product_resources(account_id,id), UNIQUE(bucket_id,name), UNIQUE(account_id,name)
);
CREATE INDEX bucket_repositories_owner ON bucket_repositories(account_id,bucket_id,id);
CREATE TABLE product_generations (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL, resource_id TEXT NOT NULL, predecessor_id TEXT,
 state TEXT NOT NULL CHECK(state IN ('preparing','verified','failed')), content_scope TEXT NOT NULL CHECK(content_scope IN ('objects','site-assets','metadata-manifest-references')),
 network TEXT NOT NULL CHECK(network='irys-devnet'), manifest_sha256 TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version>=1), created_at INTEGER NOT NULL, verified_at INTEGER, evidence_ref TEXT,
 prepare_due_at INTEGER, cycle_due_at INTEGER,
 FOREIGN KEY(account_id,resource_id) REFERENCES product_resources(account_id,id), UNIQUE(account_id,id), UNIQUE(resource_id,id)
);
CREATE INDEX product_generations_owner ON product_generations(account_id,resource_id,id);
CREATE TABLE product_generation_contents (
 generation_id TEXT NOT NULL REFERENCES product_generations(id), path TEXT NOT NULL, locator TEXT NOT NULL,
 content_sha256 TEXT NOT NULL, size INTEGER NOT NULL CHECK(size>=0 AND size<=9007199254740991),
 PRIMARY KEY(generation_id,path)
);
CREATE TRIGGER generation_contents_frozen_update BEFORE UPDATE ON product_generation_contents BEGIN SELECT RAISE(ABORT,'immutable generation contents'); END;
CREATE TRIGGER generation_contents_frozen_delete BEFORE DELETE ON product_generation_contents BEGIN SELECT RAISE(ABORT,'immutable generation contents'); END;
CREATE TRIGGER generation_contents_frozen_insert BEFORE INSERT ON product_generation_contents WHEN (SELECT state FROM product_generations WHERE id=NEW.generation_id)<>'preparing' BEGIN SELECT RAISE(ABORT,'frozen generation'); END;
CREATE TABLE product_active_generations (
 resource_id TEXT PRIMARY KEY, account_id TEXT NOT NULL, generation_id TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>=1),
 FOREIGN KEY(account_id,resource_id) REFERENCES product_resources(account_id,id), FOREIGN KEY(resource_id,generation_id) REFERENCES product_generations(resource_id,id)
);
CREATE TABLE site_releases (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL, site_id TEXT NOT NULL, generation_id TEXT NOT NULL,
 label TEXT NOT NULL, created_at INTEGER NOT NULL, created_by TEXT NOT NULL,
 FOREIGN KEY(account_id,site_id) REFERENCES product_resources(account_id,id), FOREIGN KEY(site_id,generation_id) REFERENCES product_generations(resource_id,id),
 UNIQUE(site_id,label), UNIQUE(site_id,id)
);
CREATE INDEX site_releases_owner ON site_releases(account_id,site_id,id);
CREATE TABLE site_channels (
 site_id TEXT NOT NULL, account_id TEXT NOT NULL, branch TEXT NOT NULL, active_release_id TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>=1),
 PRIMARY KEY(site_id,branch), FOREIGN KEY(account_id,site_id) REFERENCES product_resources(account_id,id), FOREIGN KEY(site_id,active_release_id) REFERENCES site_releases(site_id,id)
);
CREATE TABLE site_activation_history (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL, site_id TEXT NOT NULL, branch TEXT NOT NULL,
 release_id TEXT NOT NULL, operation_id TEXT NOT NULL REFERENCES commands(id), action TEXT NOT NULL CHECK(action IN ('activate','rollback')), created_at INTEGER NOT NULL,
 FOREIGN KEY(site_id,release_id) REFERENCES site_releases(site_id,id)
);
CREATE INDEX site_activation_owner ON site_activation_history(account_id,site_id,id);
CREATE TABLE service_releases (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL, service_id TEXT NOT NULL, label TEXT NOT NULL,
 image TEXT NOT NULL, digest TEXT NOT NULL, spec_json TEXT NOT NULL, spec_sha256 TEXT NOT NULL,
 created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
 FOREIGN KEY(account_id,service_id) REFERENCES product_resources(account_id,id), UNIQUE(service_id,label), UNIQUE(service_id,id)
);
CREATE INDEX service_releases_owner ON service_releases(account_id,service_id,id);
CREATE TABLE product_workloads (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL, service_id TEXT NOT NULL, desired_release_id TEXT NOT NULL,
 desired_state TEXT NOT NULL CHECK(desired_state IN ('running','stopped')), desired_generation INTEGER NOT NULL CHECK(desired_generation>=1),
 network TEXT NOT NULL CHECK(network='akash-sandbox'), chain_id TEXT, expires_at INTEGER,
 policy_version TEXT, artifact_evidence_ref TEXT, version INTEGER NOT NULL CHECK(version>=1), created_at INTEGER NOT NULL,
 FOREIGN KEY(account_id,service_id) REFERENCES product_resources(account_id,id), FOREIGN KEY(service_id,desired_release_id) REFERENCES service_releases(service_id,id), UNIQUE(account_id,id)
);
CREATE INDEX product_workloads_owner ON product_workloads(account_id,service_id,id);
CREATE INDEX product_workloads_expiry ON product_workloads(desired_state,expires_at);
CREATE TABLE product_workload_observations (
 workload_id TEXT PRIMARY KEY REFERENCES product_workloads(id), observed_generation INTEGER NOT NULL,
 chain_id TEXT NOT NULL, deployment_id TEXT, provider_id TEXT, lease_id TEXT,
 chain_state TEXT NOT NULL CHECK(chain_state IN ('unknown','pending','confirmed','failed')),
 lease_state TEXT NOT NULL CHECK(lease_state IN ('unknown','open','active','closing','closed')),
 runtime_state TEXT NOT NULL CHECK(runtime_state IN ('unknown','starting','ready','unhealthy','stopped')),
 endpoint TEXT, endpoint_reachable INTEGER CHECK(endpoint_reachable IN (0,1)), observed_at INTEGER NOT NULL, evidence_ref TEXT NOT NULL
);
CREATE TABLE forge_drafts (
 app_id TEXT PRIMARY KEY, account_id TEXT NOT NULL, metadata_json TEXT NOT NULL, manifest_json TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version>=1), updated_at INTEGER NOT NULL,
 FOREIGN KEY(account_id,app_id) REFERENCES product_resources(account_id,id)
);
CREATE TABLE forge_releases (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL, app_id TEXT NOT NULL, label TEXT NOT NULL,
 metadata_json TEXT NOT NULL, manifest_json TEXT NOT NULL, manifest_sha256 TEXT NOT NULL,
 created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
 FOREIGN KEY(account_id,app_id) REFERENCES product_resources(account_id,id), UNIQUE(app_id,label), UNIQUE(account_id,id)
);
CREATE INDEX forge_releases_owner ON forge_releases(account_id,app_id,id);
CREATE TABLE forge_verifications (
 release_id TEXT PRIMARY KEY REFERENCES forge_releases(id), account_id TEXT NOT NULL,
 scope TEXT NOT NULL CHECK(scope='referenced-bytes'), evidence_ref TEXT NOT NULL, verified_at INTEGER NOT NULL, manifest_sha256 TEXT NOT NULL
);
CREATE TABLE forge_deployment_links (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL, release_id TEXT NOT NULL, artifact_path TEXT NOT NULL,
 service_release_id TEXT NOT NULL REFERENCES service_releases(id), workload_id TEXT NOT NULL,
 operation_id TEXT NOT NULL REFERENCES commands(id), created_at INTEGER NOT NULL,
 FOREIGN KEY(account_id,release_id) REFERENCES forge_releases(account_id,id), FOREIGN KEY(account_id,workload_id) REFERENCES product_workloads(account_id,id)
);
CREATE INDEX forge_links_owner ON forge_deployment_links(account_id,release_id,id);
CREATE TRIGGER site_release_immutable BEFORE UPDATE ON site_releases BEGIN SELECT RAISE(ABORT,'immutable release'); END;
CREATE TRIGGER service_release_immutable BEFORE UPDATE ON service_releases BEGIN SELECT RAISE(ABORT,'immutable release'); END;
CREATE TRIGGER forge_release_immutable BEFORE UPDATE ON forge_releases BEGIN SELECT RAISE(ABORT,'immutable release'); END;
CREATE TRIGGER site_release_no_delete BEFORE DELETE ON site_releases BEGIN SELECT RAISE(ABORT,'immutable release'); END;
CREATE TRIGGER service_release_no_delete BEFORE DELETE ON service_releases BEGIN SELECT RAISE(ABORT,'immutable release'); END;
CREATE TRIGGER forge_release_no_delete BEFORE DELETE ON forge_releases BEGIN SELECT RAISE(ABORT,'immutable release'); END;
CREATE TRIGGER verified_generation_immutable BEFORE UPDATE ON product_generations WHEN OLD.state='verified' BEGIN SELECT RAISE(ABORT,'immutable verified generation'); END;
CREATE TRIGGER verified_generation_no_delete BEFORE DELETE ON product_generations WHEN OLD.state='verified' BEGIN SELECT RAISE(ABORT,'immutable verified generation'); END;
