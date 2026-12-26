import type { RuleAgeGroup, StoredVaccineRule } from '@shared/vaccineRules';
import type { Condition } from './auditLog';

/** How Vaccine Rules are read from and written to `vaccine_rules` (docs/schema.md §9). */

/** The columns that make up a rule, apart from who changed it and when. */
export const COLUMNS = [
  'rule_id',
  'fiscal_year',
  'age_group',
  'view_type',
  'vaccine_group',
  'display_name',
  'hdc_code',
  'required_fields',
  'logic_type',
  'branch_alt_fields',
  'is_required_for_v2',
  'is_active',
  'target_age_months',
  'note',
  'metric_key',
  'date_checks',
  'born_on_or_after',
  'born_before',
] as const satisfies (keyof StoredVaccineRule)[];

/** A rule as D1 holds it: lists and objects as JSON text, booleans as 0 or 1. */
export type RuleRow = Pick<
  StoredVaccineRule,
  | 'rule_id'
  | 'fiscal_year'
  | 'age_group'
  | 'view_type'
  | 'vaccine_group'
  | 'display_name'
  | 'hdc_code'
  | 'logic_type'
  | 'note'
  | 'metric_key'
> & {
  required_fields: string;
  branch_alt_fields: string;
  is_required_for_v2: number;
  is_active: number;
  target_age_months: number | null;
  date_checks: string | null;
  born_on_or_after: string | null;
  born_before: string | null;
};

export const fromRow = ({
  target_age_months,
  date_checks,
  ...row
}: RuleRow): StoredVaccineRule => ({
  ...row,
  required_fields: JSON.parse(row.required_fields),
  branch_alt_fields: JSON.parse(row.branch_alt_fields),
  is_required_for_v2: row.is_required_for_v2 === 1,
  is_active: row.is_active === 1,
  ...(target_age_months !== null && { target_age_months }),
  ...(date_checks !== null && { date_checks: JSON.parse(date_checks) }),
  born_on_or_after: row.born_on_or_after ?? '',
  born_before: row.born_before ?? '',
});

export const toRow = (rule: StoredVaccineRule): RuleRow => ({
  ...rule,
  required_fields: JSON.stringify(rule.required_fields),
  branch_alt_fields: JSON.stringify(rule.branch_alt_fields),
  is_required_for_v2: rule.is_required_for_v2 ? 1 : 0,
  is_active: rule.is_active ? 1 : 0,
  target_age_months: rule.target_age_months ?? null,
  date_checks: rule.date_checks ? JSON.stringify(rule.date_checks) : null,
  born_on_or_after: rule.born_on_or_after || null,
  born_before: rule.born_before || null,
});

/** In the order staff see them. */
export const selectRules = (db: D1Database, scope: Condition) =>
  db
    .prepare(`SELECT ${COLUMNS.join(', ')} FROM vaccine_rules WHERE ${scope.sql} ORDER BY rowid`)
    .bind(...scope.params);

export const storedRules = async (db: D1Database, scope: Condition) =>
  (await selectRules(db, scope).all<RuleRow>()).results.map(fromRow);

/** SQL for everything stored about the rules of a scope as one text, which any change of them changes. */
export const contentOf = (scope: Condition) =>
  `(SELECT json_group_array(json_array(${COLUMNS.join(', ')}, updated_at))
    FROM (SELECT * FROM vaccine_rules WHERE ${scope.sql} ORDER BY rowid))`;

/** What is stored for a Fiscal Year, or for one Age Group in it. */
export const scopeOf = (fiscalYear: number, ageGroup?: RuleAgeGroup): Condition =>
  ageGroup
    ? { sql: 'fiscal_year = ? AND age_group = ?', params: [String(fiscalYear), ageGroup] }
    : { sql: 'fiscal_year = ?', params: [String(fiscalYear)] };

export const ALWAYS: Condition = { sql: 'TRUE', params: [] };
