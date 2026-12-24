-- The latest event of one action: how the last OpenData sync went and when one was last started by hand
-- (docs/spec.md §3.1). The app asks again every few seconds while a sync runs.
CREATE INDEX audit_logs_action ON audit_logs (action, timestamp);
