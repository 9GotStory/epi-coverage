import { thaiCalendarDay, thaiFiscalYear } from '@shared/vaccine/calendarDay';
import {
  cloneRulesSchema,
  type RuleAgeGroup,
  ruleAgeGroupSchema,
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
import {
  ALWAYS,
  COLUMNS,
  contentOf,
  fromRow,
  type RuleRow,
  scopeOf,
  selectRules,
  storedRules,
  toRow,
} from './storedRules';
import {
  checkOf,
  recordsOf,
  replaceSummaries,
  summarizeStored,
  throwUnlessHeld,
  whileUnchanged,
} from './summaries';

/**
 * Writes the whole set of rules of a Fiscal Year, or of one Age Group in it, and its Audit Log event, or nothing
 * when there are rules already. Those are deleted first if `replaceIf` holds. Returns whether it wrote.
 *
 * The Dashboard Summaries of the current and of later years are written with the rules. An earlier year may have
 * been reported already, so its summaries change only when an administrator asks (`CONTEXT.md` §45).
 */
function writeRules(
  c: Context<AppEnv>,
  { fiscal_year, age_group }: { fiscal_year: number; age_group?: RuleAgeGroup },
  rules: StoredVaccineRule[],
  event: { action: string; details: string },
  replaceIf?: Condition,
): Promise<boolean> {
  const db = c.env.DB;
  const scope = scopeOf(fiscal_year, age_group);
  const ageGroups = age_group ? [age_group] : ruleAgeGroupSchema.options;
  const scopeIsEmpty: Condition = {
    sql: `NOT EXISTS (SELECT 1 FROM vaccine_rules WHERE ${scope.sql})`,
    params: scope.params,
  };
  // Changed rules refuse the request; changed records only mean that the summaries are computed again
  return whileUnchanged(db, recordsOf(scope), async (unchanged) => {
    const now = new Date();
    const summaries =
      fiscal_year >= thaiFiscalYear(thaiCalendarDay(now))
        ? await summarizeStored(db, fiscal_year, ageGroups, rules, now)
        : null;
    const and = (condition: Condition): Condition => ({
      sql: `${condition.sql} AND ${unchanged.sql}`,
      params: [...condition.params, ...unchanged.params],
    });
    const mayReplace = replaceIf && and(replaceIf);
    const mayInsert = and(scopeIsEmpty);
    const results = await db.batch([
      checkOf(db, unchanged),
      // Before the rules, which end the condition that all of this is written under
      ...(summaries ? replaceSummaries(db, scope, summaries, now, mayReplace ?? mayInsert) : []),
      ...(mayReplace
        ? [
            db
              .prepare(`DELETE FROM vaccine_rules WHERE ${scope.sql} AND ${mayReplace.sql}`)
              .bind(...scope.params, ...mayReplace.params),
          ]
        : []),
      auditEvent(c, c.var.user, event.action, event.details, now, mayInsert),
      // One JSON parameter for every row: D1 allows 100 parameters to a statement
      db
        .prepare(
          `INSERT INTO vaccine_rules (${COLUMNS.join(', ')}, updated_at, updated_by)
           SELECT ${COLUMNS.map((column) => `value ->> '${column}'`).join(', ')}, ?, ?
           FROM json_each(?) WHERE ${mayInsert.sql} ORDER BY key`,
        )
        .bind(
          now.toISOString(),
          c.var.user.email,
          JSON.stringify(rules.map(toRow)),
          ...mayInsert.params,
        ),
    ]);
    throwUnlessHeld(results[0]);
    return (results.at(-1)?.meta.changes ?? 0) > 0;
  });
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

/** Public, so it does not say who changed a rule. */
vaccineRules.get('/:fiscalYear/:ageGroup', async (c) => {
  const address = addressOf(c);
  if (!address) return invalidRequest(c, NO_SUCH_ADDRESS);
  const rules = await storedRules(c.env.DB, scopeOf(address.fiscal_year, address.age_group));
  return c.json<VaccineRulesAnswer>({ rules });
});

vaccineRules.put('/:fiscalYear/:ageGroup', requireUser, requireAdmin, async (c) => {
  const address = addressOf(c);
  if (!address) return invalidRequest(c, NO_SUCH_ADDRESS);
  const scope = scopeOf(address.fiscal_year, address.age_group);
  const body: unknown = await c.req.json().catch(() => null);

  const [found, fingerprint] = await c.env.DB.batch([
    selectRules(c.env.DB, scope),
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
    address,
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
    { fiscal_year: year },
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

  const source = await storedRules(c.env.DB, scopeOf(from));
  if (source.length === 0) {
    const message = `Fiscal Year ${from} has no Vaccine Rules to clone.`;
    return c.json({ error: { code: 'NO_RULES_TO_CLONE', message } }, 404);
  }

  // The copy is a new rule of the same metric, so metric_key stays (Decision E)
  const copies = source.map((rule) => ({ ...rule, rule_id: crypto.randomUUID(), fiscal_year: to }));
  const written = await writeRules(c, { fiscal_year: to }, copies, {
    action: 'clone_vaccine_rules',
    details: `Cloned ${copies.length} rules from year ${from} to ${to}`,
  });
  return written ? c.body(null, 204) : rulesExist(c, to);
});
