-- Mutable scheduling metadata only. Evidence and outbox records are retained.
CREATE TABLE observation_cursor (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 after_id TEXT NOT NULL,
 through_id TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version>=0)
);
INSERT INTO observation_cursor VALUES(1,'','',0);
CREATE INDEX workload_observation_scan ON product_workloads(network,desired_state,id,expires_at);
CREATE INDEX renewal_attention_scan ON storage_renewal_jobs(state,manual_attention);
CREATE INDEX outbox_pending_scan ON outbox(delivered_at,failed_at);
