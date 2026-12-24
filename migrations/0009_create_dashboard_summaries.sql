-- Dashboard Summaries (docs/schema.md, CONTEXT.md §44): counts only, never individual records. An Age Group
-- without Active Records in a Fiscal Year has no rows here, not rows of zeroes.
CREATE TABLE dashboard_summaries (
  age_group TEXT NOT NULL CHECK (age_group IN ('1yr', '2yr', '3yr', '5yr')),
  -- In the Buddhist Era.
  fiscal_year INTEGER NOT NULL CHECK (fiscal_year BETWEEN 2500 AND 2999),
  -- The whole Fiscal Year, or one quarter of it.
  period TEXT NOT NULL CHECK (period IN ('all', '1', '2', '3', '4')),
  -- JSON object (src/shared/dashboardSummaries.ts). Without these three numbers nothing can be shown, and the
  -- year must not be offered. json_type is NULL for a missing key, which a CHECK alone would let through.
  summary TEXT NOT NULL CHECK (
    coalesce(json_type(summary, '$.total') IN ('integer', 'real'), 0)
    AND coalesce(json_type(summary, '$.view2Coverage') IN ('integer', 'real'), 0)
    AND coalesce(json_type(summary, '$.view2Passed') IN ('integer', 'real'), 0)
  ),
  -- When it was computed, not the As-of Date (CONTEXT.md §31).
  computed_at TEXT NOT NULL,
  PRIMARY KEY (age_group, fiscal_year, period)
) STRICT;
