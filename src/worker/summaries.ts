import { dashboardSummarySchema, summaryPeriodSchema } from '@shared/dashboardSummaries';
import { type StoredEpiRecord, toEpiRecord } from '@shared/epiRecords';
import { thaiCalendarDay } from '@shared/vaccine/calendarDay';
import { cohortBirthRange } from '@shared/vaccine/cohortBirthRange';
import { getRuleDateChecks } from '@shared/vaccine/dateWarnings';
import { calcGroupSummary } from '@shared/vaccine/groupSummary';
import { AGE_OF } from '@shared/vaccine/hdcSourceFields';
import { evaluateDynamicV1, evaluateDynamicV2, markSourceAware } from '@shared/vaccine/ruleEngine';
import type { Context } from 'hono';
import type { Scope } from './address';
import type { Condition } from './auditLog';
import type { AppEnv } from './env';
import { ALWAYS, contentOf, scopeOf, storedRules } from './vaccineRules';

/**
 * Computes and writes Dashboard Summaries (`CONTEXT.md` §44). The rule engine cannot run inside a D1
 * transaction, so whoever changes records computes the summaries of the records as they will be, and then
 * writes both together on the condition that nothing they depend on has changed (ADR-0020).
 */

/** How often a write is decided again before it fails. Each time, somebody else has to get in between. */
const MAX_ATTEMPTS = 5;

/** Records change only with a Batch or its Import Undo, so their number stands for the records. */
const basisOf = (scope: Condition): Condition => ({
  sql: `json_array(
    (SELECT count(*) + count(undone_at) FROM import_batches WHERE ${scope.sql}), ${contentOf(scope)})`,
  params: [...scope.params, ...scope.params],
});

/**
 * Runs `write` with a condition that holds while the records and Vaccine Rules of the scope are still those
 * from before it started. `write` has to throw and write nothing when the condition does not hold inside its
 * transaction; it then runs again. It throws what `write` throws for any other reason.
 */
export async function whileUnchanged<Result>(
  c: Context<AppEnv>,
  scope: Condition,
  write: (unchanged: Condition) => Promise<Result>,
): Promise<Result> {
  const basis = basisOf(scope);
  for (let attempt = 1; ; attempt++) {
    const seen = await c.env.DB.prepare(`SELECT ${basis.sql} AS basis`)
      .bind(...basis.params)
      .first<string>('basis');
    const unchanged = { sql: `${basis.sql} = ?`, params: [...basis.params, seen!] };
    try {
      return await write(unchanged);
    } catch (error) {
      const holds = await c.env.DB.prepare(`SELECT ${unchanged.sql} AS holds`)
        .bind(...unchanged.params)
        .first<number>('holds');
      if (holds || attempt === MAX_ATTEMPTS) throw error;
    }
  }
}

export type SelectedRecord = StoredEpiRecord & { is_active: number };

/** The records of the scope for which `condition` holds, in stored order. */
export async function selectRecords(
  c: Context<AppEnv>,
  { fiscal_year, age_group }: Scope,
  condition: Condition,
): Promise<SelectedRecord[]> {
  const { results } = await c.env.DB.prepare(
    `SELECT hoscode, pid, cid, sex, birth, check_vhid, fields, is_active FROM epi_records
     WHERE age_group = ? AND fiscal_year = ? AND (${condition.sql}) ORDER BY id`,
  )
    .bind(age_group, fiscal_year, ...condition.params)
    .all<Omit<SelectedRecord, 'fields'> & { fields: string }>();
  return results.map((row) => ({ ...row, fields: JSON.parse(row.fields) }));
}

/**
 * The summaries of the whole Fiscal Year and of each quarter, or none at all when there are no Active
 * Records. `activeRecords` are all those of the scope.
 */
export async function summarize(
  c: Context<AppEnv>,
  scope: Scope,
  activeRecords: StoredEpiRecord[],
  at: Date,
) {
  if (activeRecords.length === 0) return [];
  const { fiscal_year, age_group } = scope;
  const stored = markSourceAware(await storedRules(c, scopeOf(fiscal_year, age_group)));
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

export type SummaryRow = Awaited<ReturnType<typeof summarize>>[number];

/** Replaces every summary of the scope. An Age Group without a row in `rows` is left without a summary. */
export const replaceSummaries = (
  c: Context<AppEnv>,
  scope: Condition,
  rows: SummaryRow[],
  at: Date,
  onlyIf = ALWAYS,
) => [
  c.env.DB.prepare(`DELETE FROM dashboard_summaries WHERE ${scope.sql} AND ${onlyIf.sql}`).bind(
    ...scope.params,
    ...onlyIf.params,
  ),
  c.env.DB.prepare(
    `INSERT INTO dashboard_summaries (age_group, fiscal_year, period, summary, computed_at)
     SELECT value ->> 'age_group', value ->> 'fiscal_year', value ->> 'period', value ->> 'summary', ?
     FROM json_each(?) WHERE ${onlyIf.sql}`,
  ).bind(at.toISOString(), JSON.stringify(rows), ...onlyIf.params),
];
