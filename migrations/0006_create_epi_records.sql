-- Individual EPI Records of all four Age Groups (docs/schema.md, ADR-0019).
CREATE TABLE epi_records (
  -- The order in which records were added.
  id INTEGER PRIMARY KEY NOT NULL,
  age_group TEXT NOT NULL CHECK (age_group IN ('1yr', '2yr', '3yr', '5yr')),
  -- In the Buddhist Era.
  fiscal_year INTEGER NOT NULL CHECK (fiscal_year BETWEEN 2500 AND 2999),
  -- Record Identity (CONTEXT.md §3). A code that lost a leading zero has fewer than 5 digits.
  hoscode TEXT NOT NULL CHECK (hoscode GLOB '[0-9][0-9][0-9][0-9][0-9]'),
  pid TEXT NOT NULL,
  cid TEXT NOT NULL,
  sex TEXT NOT NULL,
  birth TEXT NOT NULL CHECK (birth IS date(birth)),
  check_vhid TEXT NOT NULL,
  -- JSON object: every other column that a source file had, as text. HDC has more columns than D1 allows.
  fields TEXT NOT NULL CHECK (json_type(fields) = 'object'),
  is_active INTEGER NOT NULL CHECK (is_active IN (0, 1)),
  batch_id TEXT NOT NULL,
  last_seen_batch TEXT NOT NULL,
  -- The Full-File Sync that deactivated the record (ADR-0009). NULL: none did.
  deactivated_by_batch TEXT,
  CHECK (is_active = 0 OR deactivated_by_batch IS NULL),
  -- Several people can share one masked CID.
  CHECK (pid <> '' OR (cid <> '' AND cid NOT GLOB '*[^0-9]*'))
) STRICT;

-- One record per person and scope. The CID counts only where there is no PID.
CREATE UNIQUE INDEX epi_records_identity ON epi_records (
  age_group,
  fiscal_year,
  hoscode,
  pid,
  (CASE pid WHEN '' THEN cid ELSE '' END),
  sex,
  birth,
  check_vhid
);

-- Reads the Active Records of a scope in stored order, and lists their Fiscal Years without the records.
CREATE INDEX epi_records_active ON epi_records (fiscal_year, age_group) WHERE is_active = 1;

-- What a `cleanup_epi_data` event is about, so that the As-of Date (CONTEXT.md §31) can be read per scope:
-- the text of the event names only the Batch. NULL for every other event.
ALTER TABLE audit_logs ADD COLUMN age_group TEXT CHECK (age_group IN ('1yr', '2yr', '3yr', '5yr'));
ALTER TABLE audit_logs ADD COLUMN fiscal_year INTEGER CHECK (fiscal_year BETWEEN 2500 AND 2999);

CREATE INDEX audit_logs_imports ON audit_logs (age_group, fiscal_year, timestamp)
  WHERE action = 'cleanup_epi_data';
