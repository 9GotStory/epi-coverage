-- One row for each Import that was written (docs/schema.md, ADR-0020). A Batch commits together with its
-- records and its Audit Log event, so there is no unfinished one.
CREATE TABLE import_batches (
  -- The command reference of the confirmation: the same one sent again answers with this row.
  batch_id TEXT PRIMARY KEY NOT NULL,
  age_group TEXT NOT NULL CHECK (age_group IN ('1yr', '2yr', '3yr', '5yr')),
  -- In the Buddhist Era.
  fiscal_year INTEGER NOT NULL CHECK (fiscal_year BETWEEN 2500 AND 2999),
  -- 1, 2, 3… within the scope. Two Imports decided on the same records claim the same number, and one fails.
  sequence INTEGER NOT NULL CHECK (sequence > 0),
  mode TEXT NOT NULL CHECK (mode IN ('merge', 'sync')),
  -- SHA-256 of the scope, the administrator and the file.
  fingerprint TEXT NOT NULL,
  -- JSON array: the Facility Codes in the file.
  hoscodes TEXT NOT NULL CHECK (json_type(hoscodes) = 'array'),
  inserted INTEGER NOT NULL CHECK (inserted >= 0),
  updated INTEGER NOT NULL CHECK (updated >= 0),
  deactivated INTEGER NOT NULL CHECK (deactivated >= 0),
  -- As they were then; the User may change later.
  imported_by TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  UNIQUE (age_group, fiscal_year, sequence)
) STRICT;
