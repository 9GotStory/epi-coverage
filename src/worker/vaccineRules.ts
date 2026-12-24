import {
  cloneRulesSchema,
  type RuleAgeGroup,
  type RuleSuggestionsAnswer,
  seedRulesSchema,
  type StoredVaccineRule,
  suggestRulesSchema,
  type VaccineRulesAnswer,
} from '@shared/vaccineRules';
import { type Context, Hono } from 'hono';
import { requireAdmin, requireUser } from './access';
import { addressOf, NO_SUCH_ADDRESS, yearOf } from './address';
import { auditEvent, type Condition } from './auditLog';
import { DEFAULT_VACCINE_RULES, suggestSettings } from './defaultVaccineRules';
import type { AppEnv } from './env';
import { CHANGED_MEANWHILE, decideSave, type SaveRefusal } from './ruleSave';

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

/** In the order staff see them. */
const selectRules = (c: Context<AppEnv>, scope: Condition) =>
  c.env.DB.prepare(
    `SELECT ${COLUMNS.join(', ')} FROM vaccine_rules WHERE ${scope.sql} ORDER BY rowid`,
  ).bind(...scope.params);

export const storedRules = async (c: Context<AppEnv>, scope: Condition) =>
  (await selectRules(c, scope).all<RuleRow>()).results.map(fromRow);

/** SQL for everything stored about the rules of a scope as one text, which any change of them changes. */
export const contentOf = (scope: Condition) =>
  `(SELECT json_group_array(json_array(${COLUMNS.join(', ')}, updated_at))
    FROM (SELECT * FROM vaccine_rules WHERE ${scope.sql} ORDER BY rowid))`;

/** Rules that are written together: those of a Fiscal Year, or of one Age Group in it. */
export const scopeOf = (fiscalYear: number, ageGroup?: RuleAgeGroup): Condition =>
  ageGroup
    ? { sql: 'fiscal_year = ? AND age_group = ?', params: [String(fiscalYear), ageGroup] }
    : { sql: 'fiscal_year = ?', params: [String(fiscalYear)] };

export const ALWAYS: Condition = { sql: 'TRUE', params: [] };

/**
 * Writes the whole set of rules of a scope and its Audit Log event, or nothing when the scope has rules
 * already. Those are deleted first if `replaceIf` holds. Returns whether it wrote.
 */
async function writeRules(
  c: Context<AppEnv>,
  scope: Condition,
  rules: StoredVaccineRule[],
  event: { action: string; details: string },
  replaceIf?: Condition,
) {
  const now = new Date();
  const scopeIsEmpty: Condition = {
    sql: `NOT EXISTS (SELECT 1 FROM vaccine_rules WHERE ${scope.sql})`,
    params: scope.params,
  };
  const results = await c.env.DB.batch([
    ...(replaceIf
      ? [
          c.env.DB.prepare(
            `DELETE FROM vaccine_rules WHERE ${scope.sql} AND ${replaceIf.sql}`,
          ).bind(...scope.params, ...replaceIf.params),
        ]
      : []),
    // The event comes before the rules: they end the condition it is written under
    auditEvent(c, c.var.user, event.action, event.details, now, scopeIsEmpty),
    // One JSON parameter for every row: D1 allows 100 parameters to a statement
    c.env.DB.prepare(
      `INSERT INTO vaccine_rules (${COLUMNS.join(', ')}, updated_at, updated_by)
       SELECT ${COLUMNS.map((column) => `value ->> '${column}'`).join(', ')}, ?, ?
       FROM json_each(?) WHERE ${scopeIsEmpty.sql} ORDER BY key`,
    ).bind(
      now.toISOString(),
      c.var.user.email,
      JSON.stringify(rules.map(toRow)),
      ...scopeIsEmpty.params,
    ),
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
  const address = addressOf(c);
  if (!address) return invalidRequest(c, NO_SUCH_ADDRESS);
  const rules = await storedRules(c, scopeOf(address.fiscal_year, address.age_group));
  return c.json<VaccineRulesAnswer>({ rules });
});

vaccineRules.put('/:fiscalYear/:ageGroup', requireUser, requireAdmin, async (c) => {
  const address = addressOf(c);
  if (!address) return invalidRequest(c, NO_SUCH_ADDRESS);
  const scope = scopeOf(address.fiscal_year, address.age_group);
  const body: unknown = await c.req.json().catch(() => null);

  const [found, fingerprint] = await c.env.DB.batch([
    selectRules(c, scope),
    c.env.DB.prepare(`SELECT ${contentOf(scope)} AS content`).bind(...scope.params),
  ]);
  const stored = (found!.results as RuleRow[]).map(fromRow);
  const decision = decideSave(body, stored, address);
  const refuse = ({ status, code, message }: SaveRefusal) =>
    c.json({ error: { code, message } }, status);
  if ('refusal' in decision) return refuse(decision.refusal);
  const { rules, added, edited, deleted } = decision;

  const elsewhere = await c.env.DB.prepare(
    `SELECT rule_id FROM vaccine_rules
     WHERE rule_id IN (SELECT value FROM json_each(?)) AND NOT (${scope.sql})`,
  )
    .bind(JSON.stringify(added.map((rule) => rule.rule_id)), ...scope.params)
    .first<{ rule_id: string }>();
  if (elsewhere) {
    return invalidRequest(
      c,
      `rule ${elsewhere.rule_id} belongs to another Fiscal Year or Age Group`,
    );
  }

  const nameOf = ({ rule_id, display_name }: StoredVaccineRule) => ({ rule_id, display_name });
  // An edited rule goes by the name it had, which staff know it by
  const edits = edited.map(({ before, changes }) => ({ ...nameOf(before), changes }));
  const written = await writeRules(
    c,
    scope,
    rules,
    {
      action: 'batch_save_rules',
      details:
        `Batch saved ${rules.length} rules for fiscal_year=${address.fiscal_year}, age_group=${address.age_group}; ` +
        `added=${JSON.stringify(added.map(nameOf))}; edited=${JSON.stringify(edits)}; ` +
        `deleted=${JSON.stringify(deleted.map(nameOf))}`,
    },
    // The decision holds only for the rules it was made about
    {
      sql: `${contentOf(scope)} = ?`,
      params: [...scope.params, (fingerprint!.results[0] as { content: string }).content],
    },
  );
  return written ? c.body(null, 204) : refuse(CHANGED_MEANWHILE);
});

/** Reads and writes no stored rule: staff review the suggestions and save them with their draft. */
vaccineRules.post('/suggestions', requireUser, requireAdmin, async (c) => {
  const request = suggestRulesSchema.safeParse(await c.req.json().catch(() => null));
  if (!request.success) {
    return invalidRequest(c, 'rules must be a list of rules with their dose columns.');
  }
  return c.json<RuleSuggestionsAnswer>({ suggestions: suggestSettings(request.data.rules) });
});

vaccineRules.post('/:fiscalYear/defaults', requireUser, requireAdmin, async (c) => {
  const fiscalYear = yearOf(c);
  if (!fiscalYear.success) return invalidRequest(c, 'No such Fiscal Year.');
  const request = seedRulesSchema.safeParse(await c.req.json().catch(() => null));
  if (!request.success) return invalidRequest(c, 'replace must be true or false.');
  const year = fiscalYear.data;

  // Every default starts a metric of its own: a false split is better than a false merge (Decision E)
  const rules = DEFAULT_VACCINE_RULES.map((rule) => {
    const rule_id = crypto.randomUUID();
    return { ...rule, rule_id, fiscal_year: year, metric_key: rule_id };
  });
  const written = await writeRules(
    c,
    scopeOf(year),
    rules,
    {
      action: 'seed_vaccine_rules',
      details: `Seeded ${rules.length} vaccine rules for fiscal_year=${year}`,
    },
    request.data.replace ? ALWAYS : undefined,
  );
  return written ? c.body(null, 204) : rulesExist(c, year);
});

vaccineRules.post('/:fiscalYear/clone', requireUser, requireAdmin, async (c) => {
  const fiscalYear = yearOf(c);
  if (!fiscalYear.success) return invalidRequest(c, 'No such Fiscal Year.');
  const request = cloneRulesSchema.safeParse(await c.req.json().catch(() => null));
  if (!request.success) return invalidRequest(c, 'from must be a Fiscal Year.');
  const { from } = request.data;
  const to = fiscalYear.data;
  if (from === to) return invalidRequest(c, 'A Fiscal Year cannot be cloned into itself.');

  const source = await storedRules(c, scopeOf(from));
  if (source.length === 0) {
    const message = `Fiscal Year ${from} has no Vaccine Rules to clone.`;
    return c.json({ error: { code: 'NO_RULES_TO_CLONE', message } }, 404);
  }

  // The copy is a new rule of the same metric, so metric_key stays (Decision E)
  const copies = source.map((rule) => ({ ...rule, rule_id: crypto.randomUUID(), fiscal_year: to }));
  const written = await writeRules(c, scopeOf(to), copies, {
    action: 'clone_vaccine_rules',
    details: `Cloned ${copies.length} rules from year ${from} to ${to}`,
  });
  return written ? c.body(null, 204) : rulesExist(c, to);
});
