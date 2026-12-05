ALTER TABLE outbox ADD COLUMN failed_at INTEGER;
ALTER TABLE outbox ADD COLUMN failure_reason TEXT;
CREATE INDEX outbox_failed_delivery ON outbox(failed_at,created_at);
