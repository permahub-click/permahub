CREATE TABLE storage_renewal_jobs (
 source_generation_id TEXT PRIMARY KEY REFERENCES product_generations(id),
 generation_id TEXT NOT NULL UNIQUE,
 owner TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('prepared','publishing','verified','failed','outcome_unknown')),
 receipt_ref TEXT, evidence_ref TEXT, created_at INTEGER NOT NULL
);
