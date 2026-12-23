-- Facilities (docs/schema.md §5). A Facility Code is an identifier with leading zeroes, so it is TEXT;
-- STRICT makes D1 refuse any other storage class.
CREATE TABLE facilities (
  hoscode TEXT PRIMARY KEY NOT NULL,
  hosname TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1))
) STRICT;
