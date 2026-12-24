import {
  cloneRulesSchema,
  fiscalYearSchema,
  ruleAgeGroupSchema,
  seedRulesSchema,
  type StoredVaccineRule,
  type VaccineRulesAnswer,
} from '@shared/vaccineRules';
import { type Context, Hono } from 'hono';
import { requireAdmin, requireUser } from './access';
import { auditEvent } from './auditLog';
import { DEFAULT_VACCINE_RULES } from './defaultVaccineRules';
import type { AppEnv } from './env';

/** The columns that make up a rule, apart from who changed it and when. */
const COLUMNS = [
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
type RuleRow = Pick<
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

const fromRow = ({ target_age_months, date_checks, ...row }: RuleRow): StoredVaccineRule => ({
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

const toRow = (rule: StoredVaccineRule): RuleRow => ({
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

/**
 * Writes the whole set of rules of a Fiscal Year and its Audit Log event, or nothing when the year has
 * rules already and `replace` is not set. Returns whether it wrote.
 */
async function writeYear(
  c: Context<AppEnv>,
  fiscalYear: number,
  rows: RuleRow[],
  event: { action: string; details: string },
  { replace = false } = {},
) {
  const now = new Date();
  const yearIsEmpty = 'NOT EXISTS (SELECT 1 FROM vaccine_rules WHERE fiscal_year = ?)';
  const results = await c.env.DB.batch([
    ...(replace
      ? [c.env.DB.prepare('DELETE FROM vaccine_rules WHERE fiscal_year = ?').bind(fiscalYear)]
      : []),
    // The event comes before the rules: they end the condition it is written under
    auditEvent(c, c.var.user, event.action, event.details, now, {
      sql: yearIsEmpty,
      params: [String(fiscalYear)],
    }),
    // One JSON parameter for every row: D1 allows 100 parameters to a statement
    c.env.DB.prepare(
      `INSERT INTO vaccine_rules (${COLUMNS.join(', ')}, updated_at, updated_by)
       SELECT ${COLUMNS.map((column) => `value ->> '${column}'`).join(', ')}, ?, ?
       FROM json_each(?) WHERE ${yearIsEmpty} ORDER BY key`,
    ).bind(now.toISOString(), c.var.user.email, JSON.stringify(rows), fiscalYear),
  ]);
  return (results.at(-1)?.meta.changes ?? 0) > 0;
}

const rulesExist = (c: Context<AppEnv>, fiscalYear: number) =>
  c.json(
    {
      error: {
        code: 'RULES_EXIST',
        message: `Fiscal Year ${fiscalYear} already has Vaccine Rules. Nothing was changed.`,
      },
    },
    409,
  );

const invalidRequest = (c: Context<AppEnv>, message: string) =>
  c.json({ error: { code: 'INVALID_VACCINE_RULES_REQUEST', message } }, 400);

/** Vaccine Rules (docs/features.md §3.1). */
export const vaccineRules = new Hono<AppEnv>();

/** Public, as on the GAS backend; so it does not say who changed a rule. */
vaccineRules.get('/:fiscalYear/:ageGroup', async (c) => {
  const fiscalYear = fiscalYearSchema.safeParse(Number(c.req.param('fiscalYear')));
  const ageGroup = ruleAgeGroupSchema.safeParse(c.req.param('ageGroup'));
  if (!fiscalYear.success || !ageGroup.success) {
    return invalidRequest(c, 'No such Fiscal Year or Age Group.');
  }
  const { results } = await c.env.DB.prepare(
    `SELECT ${COLUMNS.join(', ')} FROM vaccine_rules
     WHERE fiscal_year = ? AND age_group = ? ORDER BY rowid`,
  )
    .bind(fiscalYear.data, ageGroup.data)
    .all<RuleRow>();
  return c.json<VaccineRulesAnswer>({ rules: results.map(fromRow) });
});

vaccineRules.post('/:fiscalYear/defaults', requireUser, requireAdmin, async (c) => {
  const fiscalYear = fiscalYearSchema.safeParse(Number(c.req.param('fiscalYear')));
  if (!fiscalYear.success) return invalidRequest(c, 'No such Fiscal Year.');
  const request = seedRulesSchema.safeParse(await c.req.json().catch(() => null));
  if (!request.success) return invalidRequest(c, 'replace must be true or false.');
  const year = fiscalYear.data;

  // Every default starts a metric of its own: a false split is better than a false merge (Decision E)
  const rows = DEFAULT_VACCINE_RULES.map((rule) => {
    const rule_id = crypto.randomUUID();
    return toRow({ ...rule, rule_id, fiscal_year: year, metric_key: rule_id });
  });
  const written = await writeYear(
    c,
    year,
    rows,
    {
      action: 'seed_vaccine_rules',
      details: `Seeded ${rows.length} vaccine rules for fiscal_year=${year}`,
    },
    request.data,
  );
  return written ? c.body(null, 204) : rulesExist(c, year);
});

vaccineRules.post('/:fiscalYear/clone', requireUser, requireAdmin, async (c) => {
  const fiscalYear = fiscalYearSchema.safeParse(Number(c.req.param('fiscalYear')));
  if (!fiscalYear.success) return invalidRequest(c, 'No such Fiscal Year.');
  const request = cloneRulesSchema.safeParse(await c.req.json().catch(() => null));
  if (!request.success) return invalidRequest(c, 'from must be a Fiscal Year.');
  const { from } = request.data;
  const to = fiscalYear.data;
  if (from === to) return invalidRequest(c, 'A Fiscal Year cannot be cloned into itself.');

  const { results: source } = await c.env.DB.prepare(
    `SELECT ${COLUMNS.join(', ')} FROM vaccine_rules WHERE fiscal_year = ? ORDER BY rowid`,
  )
    .bind(from)
    .all<RuleRow>();
  if (source.length === 0) {
    const message = `Fiscal Year ${from} has no Vaccine Rules to clone.`;
    return c.json({ error: { code: 'NO_RULES_TO_CLONE', message } }, 404);
  }

  // The copy is a new rule of the same metric, so metric_key stays (Decision E)
  const rows = source.map((row) => ({ ...row, rule_id: crypto.randomUUID(), fiscal_year: to }));
  const written = await writeYear(c, to, rows, {
    action: 'clone_vaccine_rules',
    details: `Cloned ${rows.length} rules from year ${from} to ${to}`,
  });
  return written ? c.body(null, 204) : rulesExist(c, to);
});
