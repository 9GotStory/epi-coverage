-- Vaccine Rules (docs/schema.md §9, CONTEXT.md §19). Staff see the rules of a Fiscal Year and Age Group
-- in the order they were inserted, which is the order of `rowid`.
CREATE TABLE vaccine_rules (
  rule_id TEXT PRIMARY KEY NOT NULL CHECK (rule_id <> ''),
  -- In the Buddhist Era.
  fiscal_year INTEGER NOT NULL CHECK (fiscal_year BETWEEN 2500 AND 2999),
  age_group TEXT NOT NULL CHECK (age_group IN ('1yr', '2yr', '3yr', '5yr')),
  view_type INTEGER NOT NULL CHECK (view_type IN (1, 2)),
  vaccine_group TEXT NOT NULL CHECK (trim(vaccine_group) <> ''),
  display_name TEXT NOT NULL CHECK (trim(display_name) <> ''),
  -- Codes such as 010 keep their zeroes, so they are TEXT.
  hdc_code TEXT NOT NULL,
  -- JSON lists of column names: the Required Fields and the Alternative Branch.
  required_fields TEXT NOT NULL CHECK (json_array_length(required_fields) > 0),
  logic_type TEXT NOT NULL CHECK (logic_type IN ('ALL', 'ANY', 'BRANCH')),
  branch_alt_fields TEXT NOT NULL CHECK (json_type(branch_alt_fields) = 'array'),
  is_required_for_v2 INTEGER NOT NULL CHECK (is_required_for_v2 IN (0, 1)),
  is_active INTEGER NOT NULL CHECK (is_active IN (0, 1)),
  -- NULL: nobody set a Target Age.
  target_age_months INTEGER CHECK (target_age_months >= 0),
  note TEXT NOT NULL,
  -- The same metric in every Fiscal Year; a new rule starts with its own rule_id.
  metric_key TEXT NOT NULL CHECK (metric_key <> ''),
  -- JSON object. NULL: nobody set any, and the rule engine derives them.
  date_checks TEXT CHECK (json_type(date_checks) = 'object'),
  -- The Birth Window (ADR-0008) as yyyy-MM-dd. NULL: no limit on that side.
  born_on_or_after TEXT CHECK (born_on_or_after IS date(born_on_or_after)),
  born_before TEXT CHECK (born_before IS date(born_before)),
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  CHECK (logic_type <> 'BRANCH' OR json_array_length(branch_alt_fields) > 0),
  CHECK (born_on_or_after < born_before)
) STRICT;

CREATE INDEX vaccine_rules_scope ON vaccine_rules (fiscal_year, age_group);

-- Results are keyed by display_name, so two active rules of one name would be counted twice (Issue #80).
CREATE UNIQUE INDEX vaccine_rules_one_active_name ON vaccine_rules (
  fiscal_year,
  age_group,
  view_type,
  trim(display_name)
) WHERE is_active = 1;
