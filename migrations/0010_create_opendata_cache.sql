-- Aggregate HDC OpenData (docs/schema.md, ADR-0002): counts per Facility and area, never individual
-- records. Only the sync writes here (src/worker/openDataSync.ts).
CREATE TABLE opendata_cache (
  -- The order in which MOPH answered.
  id INTEGER PRIMARY KEY NOT NULL,
  table_name TEXT NOT NULL CHECK (
    table_name IN ('s_epi1', 's_epi2', 's_epi3', 's_epi5', 's_epi_complete')
  ),
  -- In the Buddhist Era: the year that was asked for.
  fiscal_year INTEGER NOT NULL CHECK (fiscal_year BETWEEN 2500 AND 2999),
  -- As MOPH sent them, so not checked: '' for a row about an area only.
  hospcode TEXT NOT NULL,
  areacode TEXT NOT NULL,
  -- The whole upstream record.
  raw_json TEXT NOT NULL CHECK (json_type(raw_json) = 'object'),
  -- The sync that wrote the row, and when. NULL: a migrated row from before these were kept.
  sync_id TEXT,
  updated_at TEXT
) STRICT;

CREATE INDEX opendata_cache_dataset ON opendata_cache (table_name, fiscal_year);

-- The sync that is running, or no row. One that was cut off gives way when its time is up.
CREATE TABLE opendata_sync (
  id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
  sync_id TEXT NOT NULL,
  expires_at TEXT NOT NULL
) STRICT;
