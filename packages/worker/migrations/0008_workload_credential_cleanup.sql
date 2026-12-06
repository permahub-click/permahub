CREATE TABLE workload_credential_cleanup (
 workload_id TEXT NOT NULL REFERENCES product_workloads(id),
 generation INTEGER NOT NULL,
 revoked_at INTEGER NOT NULL,
 PRIMARY KEY(workload_id,generation)
);
