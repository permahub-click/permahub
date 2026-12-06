-- Readback proves availability/integrity at checked_at, not receipt signatures,
-- network consensus, paid admission, permanent storage or future retention.
CREATE TABLE product_readback_evidence (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL, generation_id TEXT NOT NULL,
 evidence_sha256 TEXT NOT NULL, manifest_sha256 TEXT NOT NULL,
 verification_scope TEXT NOT NULL CHECK(verification_scope='gateway-content-readback'),
 backend TEXT NOT NULL CHECK(backend='irys'), network TEXT NOT NULL CHECK(network='irys-devnet'),
 gateway TEXT NOT NULL, checked_at INTEGER NOT NULL,
 required_count INTEGER NOT NULL CHECK(required_count>0 AND required_count<=128),
 verified_count INTEGER NOT NULL CHECK(verified_count=required_count),
 total_bytes INTEGER NOT NULL CHECK(total_bytes>=0 AND total_bytes<=9007199254740991),
 receipt_verification TEXT NOT NULL CHECK(receipt_verification='not-performed'), summary_json TEXT NOT NULL,
 FOREIGN KEY(account_id,generation_id) REFERENCES product_generations(account_id,id)
);
CREATE INDEX readback_evidence_owner ON product_readback_evidence(account_id,generation_id,id);
CREATE TRIGGER readback_evidence_no_update BEFORE UPDATE ON product_readback_evidence BEGIN SELECT RAISE(ABORT,'immutable readback evidence'); END;
CREATE TRIGGER readback_evidence_no_delete BEFORE DELETE ON product_readback_evidence BEGIN SELECT RAISE(ABORT,'immutable readback evidence'); END;
ALTER TABLE product_active_generations ADD COLUMN activation_evidence_ref TEXT REFERENCES product_readback_evidence(id);
ALTER TABLE site_activation_history ADD COLUMN evidence_ref TEXT REFERENCES product_readback_evidence(id);

-- Authenticated adapter evidence is append-only. The mutable latest projection
-- never changes desired state or releases spending liability.
CREATE TABLE product_observation_evidence (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL, workload_id TEXT NOT NULL,
 source TEXT NOT NULL, observation_id TEXT NOT NULL, payload_sha256 TEXT NOT NULL,
 payload_json TEXT NOT NULL, observed_at INTEGER NOT NULL, recorded_at INTEGER NOT NULL,
 command_id TEXT NOT NULL REFERENCES commands(id),
 FOREIGN KEY(account_id,workload_id) REFERENCES product_workloads(account_id,id), UNIQUE(source,observation_id)
);
CREATE INDEX observation_evidence_owner ON product_observation_evidence(account_id,workload_id,id);
CREATE TRIGGER observation_evidence_no_update BEFORE UPDATE ON product_observation_evidence BEGIN SELECT RAISE(ABORT,'immutable observation evidence'); END;
CREATE TRIGGER observation_evidence_no_delete BEFORE DELETE ON product_observation_evidence BEGIN SELECT RAISE(ABORT,'immutable observation evidence'); END;
