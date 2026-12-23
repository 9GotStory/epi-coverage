-- A person whom Google has identified and who has not chosen a Facility yet (docs/schema.md §8.1).
-- One row per Google account, so signing in again and again does not add rows.
CREATE TABLE registrations (
  google_id TEXT PRIMARY KEY NOT NULL,
  -- The browser holds the id; only its SHA-256 is stored, as for a Session (ADR-0017).
  id_hash TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  expires_at TEXT NOT NULL
) STRICT;
