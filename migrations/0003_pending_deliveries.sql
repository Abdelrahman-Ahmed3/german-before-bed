CREATE INDEX deliveries_pending ON deliveries(due_at) WHERE status IN ('sending', 'retry');
