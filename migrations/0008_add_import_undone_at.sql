-- When an Import Undo reversed the Batch. NULL: none did. An Import Undo is progress that makes an open
-- Preflight of the same Facilities stale (CONTEXT.md §52), so the check needs to see it.
ALTER TABLE import_batches ADD COLUMN undone_at TEXT;
