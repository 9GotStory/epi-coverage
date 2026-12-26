import {
  dashboardSummarySchema,
  summaryPeriodSchema,
  type SummaryRegeneration,
} from '@shared/dashboardSummaries';
import { type StoredEpiRecord, toEpiRecord } from '@shared/epiRecords';
import { thaiCalendarDay } from '@shared/vaccine/calendarDay';
import { cohortBirthRange } from '@shared/vaccine/cohortBirthRange';
import { getRuleDateChecks } from '@shared/vaccine/dateWarnings';
import { calcGroupSummary } from '@shared/vaccine/groupSummary';
import { AGE_OF } from '@shared/vaccine/hdcSourceFields';
import { evaluateDynamicV1, evaluateDynamicV2, markSourceAware } from '@shared/vaccine/ruleEngine';
import {
  type RuleAgeGroup,
  ruleAgeGroupSchema,
  type StoredVaccineRule,
} from '@shared/vaccineRules';
import type { Scope } from './address';
import type { Condition } from './auditLog';
import { ALWAYS, contentOf, scopeOf, storedRules } from './storedRules';

/**
 * Computes and writes Dashboard Summaries (`CONTEXT.md` §44). The rule engine cannot run inside a D1
 * transaction, so whoever changes records or Vaccine Rules computes the summaries as they will be, and then
 * writes both together on the condition that nothing they depend on has changed (ADR-0020).
 */

/** How often a write is decided again before it fails. Each time, somebody else has to get in between. */
const MAX_ATTEMPTS = 5;

/** SQL for a text that every change of the records of a scope changes: only a Batch or its Import Undo makes one. */
export const recordsOf = (scope: Condition): Condition => ({
  sql: `json_array((SELECT count(*) + count(undone_at) FROM import_batches WHERE ${scope.sql}))`,
  params: scope.params,
});

/** The same for the records and the Vaccine Rules. */
export const recordsAndRulesOf = (scope: Condition): Condition => ({
  sql: `json_array(${recordsOf(scope).sql}, ${contentOf(scope)})`,
  params: [...scope.params, ...scope.params],
});

/**
 * Runs `write` with a condition that holds while `basis` is still what it was before it started. `write` has
 * to throw and write nothing when the condition does not hold inside its transaction; it then runs again. It
 * throws what `write` throws for any other reason.
 */
export async function whileUnchanged<Result>(
  db: D1Database,
  basis: Condition,
  write: (unchanged: Condition) => Promise<Result>,
): Promise<Result> {
  for (let attempt = 1; ; attempt++) {
    const seen = await db
      .prepare(`SELECT ${basis.sql} AS basis`)
      .bind(...basis.params)
      .first<string>('basis');
    const unchanged = { sql: `${basis.sql} = ?`, params: [...basis.params, seen!] };
    try {
      return await write(unchanged);
    } catch (error) {
      const holds = await db
        .prepare(`SELECT ${unchanged.sql} AS holds`)
        .bind(...unchanged.params)
        .first<number>('holds');
      if (holds || attempt === MAX_ATTEMPTS) throw error;
    }
  }
}

export type SelectedRecord = StoredEpiRecord & { is_active: number };

/** The records of the scope for which `condition` holds, in stored order. */
export async function selectRecords(
  db: D1Database,
  { fiscal_year, age_group }: Scope,
  condition: Condition,
): Promise<SelectedRecord[]> {
  const { results } = await db
    .prepare(
      `SELECT hoscode, pid, cid, sex, birth, check_vhid, fields, is_active FROM epi_records
     WHERE age_group = ? AND fiscal_year = ? AND (${condition.sql}) ORDER BY id`,
    )
    .bind(age_group, fiscal_year, ...condition.params)
    .all<Omit<SelectedRecord, 'fields'> & { fields: string }>();
  return results.map((row) => ({ ...row, fields: JSON.parse(row.fields) }));
}

/**
 * The summaries of the whole Fiscal Year and of each quarter, or none at all when there are no Active
 * Records. `activeRecords` and `vaccineRules` are all those of the scope.
 */
export function summarize(
  scope: Scope,
  activeRecords: StoredEpiRecord[],
  vaccineRules: StoredVaccineRule[],
  at: Date,
) {
  if (activeRecords.length === 0) return [];
  const { fiscal_year, age_group } = scope;
  const stored = markSourceAware(vaccineRules);
  // The engine works out missing date checks again for every child, which takes most of its time
  const rules = stored.map((rule) => ({ ...rule, date_checks: getRuleDateChecks(rule, stored) }));
  const evaluationDay = thaiCalendarDay(at);
  // Every child is in the whole year and in one quarter, but is evaluated only once
  const evaluated = activeRecords.map((record) => {
    const child = toEpiRecord(record, age_group);
    const view1 = evaluateDynamicV1(child, rules, evaluationDay);
    return { child, view1, view2: evaluateDynamicV2(child, rules, evaluationDay) };
  });
  const resultOf = new Map(evaluated.map((result) => [result.child, result]));

  return summaryPeriodSchema.options.map((period) => {
    const { start, end } = cohortBirthRange(fiscal_year, AGE_OF[age_group], period);
    const summary = calcGroupSummary(
      evaluated
        .filter((_, index) => {
          const { birth } = activeRecords[index]!;
          return birth >= start && birth <= end;
        })
        .map(({ child }) => child),
      (child) => resultOf.get(child)!.view1,
      (child) => resultOf.get(child)!.view2,
      fiscal_year,
      rules,
    );
    // One row that does not fit makes every reading of it fail (docs/schema.md §10)
    return { ...scope, period, summary: dashboardSummarySchema.parse(summary) };
  });
}

export type SummaryRow = ReturnType<typeof summarize>[number];

/** Replaces every summary of the scope. An Age Group without a row in `rows` is left without a summary. */
export const replaceSummaries = (
  db: D1Database,
  scope: Condition,
  rows: SummaryRow[],
  at: Date,
  onlyIf = ALWAYS,
) => [
  db
    .prepare(`DELETE FROM dashboard_summaries WHERE ${scope.sql} AND ${onlyIf.sql}`)
    .bind(...scope.params, ...onlyIf.params),
  db
    .prepare(
      `INSERT INTO dashboard_summaries (age_group, fiscal_year, period, summary, computed_at)
     SELECT value ->> 'age_group', value ->> 'fiscal_year', value ->> 'period', value ->> 'summary', ?
     FROM json_each(?) WHERE ${onlyIf.sql}`,
    )
    .bind(at.toISOString(), JSON.stringify(rows), ...onlyIf.params),
];

/** The summaries that the stored records of these Age Groups give under `vaccineRules`. */
export async function summarizeStored(
  db: D1Database,
  fiscal_year: number,
  ageGroups: readonly RuleAgeGroup[],
  vaccineRules: StoredVaccineRule[],
  at: Date,
): Promise<SummaryRow[]> {
  const rows: SummaryRow[] = [];
  for (const age_group of ageGroups) {
    const scope = { fiscal_year, age_group };
    const active = await selectRecords(db, scope, { sql: 'is_active = 1', params: [] });
    const rules = vaccineRules.filter((rule) => rule.age_group === age_group);
    rows.push(...summarize(scope, active, rules, at));
  }
  return rows;
}

/** The first statement of a transaction that writes only while `condition` holds: whether it does. */
export const checkOf = (db: D1Database, condition: Condition) =>
  db.prepare(`SELECT ${condition.sql} AS holds`).bind(...condition.params);

export function throwUnlessHeld(check: D1Result | undefined) {
  if (!(check?.results[0] as { holds: number } | undefined)?.holds) {
    throw new Error('Records or Vaccine Rules changed meanwhile');
  }
}

/**
 * Summary Regeneration (`CONTEXT.md` §45): computes the summaries of a Fiscal Year again from the stored records,
 * and writes them all or none, together with the Audit Log event that `eventOf` makes, if any.
 */
export const regenerate = (
  db: D1Database,
  fiscal_year: number,
  eventOf?: (ageGroups: RuleAgeGroup[], at: Date, onlyIf: Condition) => D1PreparedStatement,
): Promise<SummaryRegeneration> => {
  const scope = scopeOf(fiscal_year);
  return whileUnchanged(db, recordsAndRulesOf(scope), async (unchanged) => {
    const now = new Date(); // one evaluation date for every Age Group
    const ageGroups = ruleAgeGroupSchema.options;
    const rules = await storedRules(db, scope);
    const rows = await summarizeStored(db, fiscal_year, ageGroups, rules, now);
    const age_groups = ageGroups.filter((group) => rows.some((row) => row.age_group === group));

    const [check] = await db.batch([
      checkOf(db, unchanged),
      ...(eventOf ? [eventOf(age_groups, now, unchanged)] : []),
      ...replaceSummaries(db, scope, rows, now, unchanged),
    ]);
    throwUnlessHeld(check);
    return { fiscal_year, age_groups, computed_at: now.toISOString() };
  });
};
