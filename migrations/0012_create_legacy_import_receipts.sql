-- Import receipts of the GAS platform that are not completed Batches (docs/schema.md §2.3): uploads that never
-- finished, Preflights that were never confirmed, and Batches whose numbers were never recorded. Kept as history,
-- as the sheet had them. Only the data migration writes here, and the app does not read it: `import_batches` has
-- no unfinished Batch (ADR-0020).
CREATE TABLE legacy_import_receipts (
  batch_id TEXT PRIMARY KEY NOT NULL CHECK (batch_id <> ''),
  target_table TEXT NOT NULL,
  fiscal_year TEXT NOT NULL,
  mode TEXT NOT NULL,
  total_chunks TEXT NOT NULL,
  completed_chunks TEXT NOT NULL,
  hoscodes TEXT NOT NULL,
  status TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  preflight TEXT NOT NULL,
  finalize TEXT NOT NULL,
  undo TEXT NOT NULL
) STRICT;
