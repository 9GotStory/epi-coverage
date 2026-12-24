-- Coverage Goals (docs/schema.md §7, CONTEXT.md §55). Staff set them straight in the database, so the
-- constraints here are the only check on what they enter.
CREATE TABLE coverage_goals (
  -- In the Buddhist Era; a Gregorian year would never match. NULL: every Fiscal Year without a goal of its own.
  fiscal_year INTEGER CHECK (fiscal_year BETWEEN 2500 AND 2999),
  quarter INTEGER NOT NULL CHECK (quarter BETWEEN 1 AND 4),
  -- A goal is for one view, for one vaccine, or for neither.
  view INTEGER CHECK (view IN (1, 2)),
  vaccine_group TEXT CHECK (vaccine_group <> '' AND vaccine_group = trim(vaccine_group)),
  percent REAL NOT NULL CHECK (percent BETWEEN 0 AND 100),
  description TEXT,
  CHECK (view IS NULL OR vaccine_group IS NULL)
) STRICT;

-- NULLs are distinct in a unique index, so each one is indexed as a value that no goal can have.
CREATE UNIQUE INDEX coverage_goals_one_per_scope ON coverage_goals (
  coalesce(fiscal_year, 0),
  quarter,
  coalesce(view, 0),
  coalesce(vaccine_group, '')
);
